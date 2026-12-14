import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { z } from "zod";
import { parseFoundationAccountContext, type FoundationAccountContext } from "./account-context";
import { digestFoundationToken, toBase64Url } from "./page-session-digest";

/**
 * One sign-in check per page view. The page gate (page-access.ts) verifies the
 * session with Auth and reads the account context once; the page render of the
 * same request reuses that answer (server-session.ts) instead of asking again.
 *
 * The answer travels as a request header from the proxy to the render only;
 * request headers are never sent back to the browser. The proxy deletes any
 * copy a browser sent and then decides the header's final value on every
 * request it lets through (forwardFoundationPageSession), so only the gate can
 * set it. The page still accepts it only for the exact access token its own
 * cookies carry, and otherwise checks in full as before. Nothing is stored
 * beyond the request: the pending value is keyed by the request object.
 */
export const FOUNDATION_PAGE_SESSION_HEADER = "x-vm-page-session";

/** A larger answer is not handed over; the page then checks in full. */
const MAX_HEADER_LENGTH = 16_384;
/** Handed-off gate answers are valid only for the single in-flight render. */
const HANDOFF_TTL_MS = 30_000;
const HANDOFF_DOMAIN = "vm-page-session-v1\0";
const OVERRIDE_HEADER = "x-middleware-override-headers";
const FORWARDED_PREFIX = "x-middleware-request-";

const pending = new WeakMap<Request, string>();
const strippedIncoming = new WeakSet<Request>();
let fallbackDevKeyMaterial: Uint8Array<ArrayBuffer> | null = null;
let cachedSigningKey: { rawKey: string; key: CryptoKey } | null = null;

const envelope = z.strictObject({
  v: z.literal(1),
  exp: z.number().int().positive(),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  account: z.unknown(),
  user: z.looseObject({ id: z.uuid(), is_anonymous: z.boolean().optional() }),
});

function isValidHexSecret(value: string | undefined): value is string {
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) return false;
  const lower = value.toLowerCase();
  if (lower === "0".repeat(64) || lower === "cafebabe".repeat(8)) return false;
  return new Set(lower).size >= 8;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function resolveSigningKey(): Promise<CryptoKey | null> {
  const configured = process.env.HMAC_SECRET?.trim();
  if (isValidHexSecret(configured)) {
    const cacheId = configured.toLowerCase();
    if (cachedSigningKey?.rawKey === cacheId) return cachedSigningKey.key;
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(cacheId),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );
    cachedSigningKey = { rawKey: cacheId, key };
    return key;
  }
  // In production, never sign or trust a handoff without the shared HMAC_SECRET.
  // The page render cleanly falls back to full Auth + DB verification.
  if (process.env.NODE_ENV === "production") return null;
  if (!fallbackDevKeyMaterial) {
    fallbackDevKeyMaterial = new Uint8Array(new ArrayBuffer(32));
    crypto.getRandomValues(fallbackDevKeyMaterial);
  }
  const cacheId = "__dev_ephemeral__";
  if (cachedSigningKey?.rawKey === cacheId) return cachedSigningKey.key;
  const key = await crypto.subtle.importKey(
    "raw",
    fallbackDevKeyMaterial,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  cachedSigningKey = { rawKey: cacheId, key };
  return key;
}

function encode(value: unknown) {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decode(value: string): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64Url(value)));
}

/** Gate only: hand this request's verified account to its page render. */
export async function rememberFoundationPageSession(
  request: NextRequest,
  verified: { tokenDigest: string; account: FoundationAccountContext; user: User }
) {
  const key = await resolveSigningKey();
  if (!key) return;
  const payload = encode({
    v: 1,
    exp: Date.now() + HANDOFF_TTL_MS,
    token: verified.tokenDigest,
    account: verified.account,
    user: verified.user,
  });
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${HANDOFF_DOMAIN}${payload}`)
  );
  const value = `${payload}.${toBase64Url(new Uint8Array(mac))}`;
  if (value.length <= MAX_HEADER_LENGTH) pending.set(request, value);
}

/** Proxy entry: no code in the proxy may read a browser-supplied copy. */
export function dropIncomingFoundationPageSession(request: NextRequest) {
  if (request.headers.has(FOUNDATION_PAGE_SESSION_HEADER)) {
    strippedIncoming.add(request);
  }
  try {
    request.headers.delete(FOUNDATION_PAGE_SESSION_HEADER);
  } catch {
    // forwardFoundationPageSession removes it from what reaches the page anyway.
  }
}

/**
 * Proxy exit, for every response. A response that lets the request through
 * forwards an explicit list of request headers (Next.js and OpenNext both drop
 * every header not on the list). The list always ends without the incoming
 * header and carries only the value the gate remembered for this request.
 */
export function forwardFoundationPageSession(request: NextRequest, response: NextResponse) {
  const value = pending.get(request);
  pending.delete(request);
  const hadIncoming = strippedIncoming.has(request);
  strippedIncoming.delete(request);
  // Only a pass-through or a rewrite reaches a render; both get an explicit list.
  if (
    response.headers.get("x-middleware-next") !== "1" &&
    !response.headers.has("x-middleware-rewrite")
  )
    return response;
  // Fast-path: when no session was handed over, no browser-supplied header was
  // present, and no override list exists yet (e.g. /api/* pass-throughs), skip
  // allocating a synthetic NextResponse.next() clone.
  if (
    !value &&
    !hadIncoming &&
    !response.headers.has(OVERRIDE_HEADER) &&
    !request.headers.has(FOUNDATION_PAGE_SESSION_HEADER)
  ) {
    return response;
  }
  if (!response.headers.has(OVERRIDE_HEADER)) {
    // A plain next() or rewrite() would forward the incoming headers as sent.
    const explicit = NextResponse.next({ request: { headers: request.headers } });
    for (const [name, header] of explicit.headers)
      if (name === OVERRIDE_HEADER || name.startsWith(FORWARDED_PREFIX))
        response.headers.set(name, header);
  }
  const names = (response.headers.get(OVERRIDE_HEADER) ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name && name !== FOUNDATION_PAGE_SESSION_HEADER);
  response.headers.delete(FORWARDED_PREFIX + FOUNDATION_PAGE_SESSION_HEADER);
  if (value) {
    names.push(FOUNDATION_PAGE_SESSION_HEADER);
    response.headers.set(FORWARDED_PREFIX + FOUNDATION_PAGE_SESSION_HEADER, value);
  }
  response.headers.set(OVERRIDE_HEADER, names.join(","));
  return response;
}

/** Page render: the gate's answer for exactly this access token, or null. */
export async function readFoundationPageSession(
  value: string | null | undefined,
  token: string
): Promise<{ account: FoundationAccountContext; user: User } | null> {
  if (!value || value.length > MAX_HEADER_LENGTH) return null;
  try {
    const dot = value.indexOf(".");
    if (dot <= 0 || dot !== value.lastIndexOf(".")) return null;
    const payload = value.slice(0, dot);
    const sig = value.slice(dot + 1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
    const key = await resolveSigningKey();
    if (!key) return null;
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(sig),
      new TextEncoder().encode(`${HANDOFF_DOMAIN}${payload}`)
    );
    if (!valid) return null;
    const handed = envelope.parse(decode(payload));
    const now = Date.now();
    if (handed.exp < now || handed.exp > now + HANDOFF_TTL_MS + 5_000) return null;
    if (handed.token !== (await digestFoundationToken(token))) return null;
    const account = parseFoundationAccountContext(handed.account);
    if (handed.user.id !== account.account_id || handed.user.is_anonymous) return null;
    return { account, user: handed.user as unknown as User };
  } catch {
    return null;
  }
}
