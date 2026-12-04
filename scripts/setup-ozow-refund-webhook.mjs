#!/usr/bin/env node
/**
 * One-off setup for staff refunds through Ozow (docs/RUNBOOK.md, "Switching on
 * Ozow refunds"). The owner runs it once, in their own terminal:
 *
 *   node scripts/setup-ozow-refund-webhook.mjs            # set up
 *   node scripts/setup-ozow-refund-webhook.mjs --dry-run  # list webhooks only
 *
 * It asks for the Ozow refund key (client ID and secret, typed with hidden
 * input; never read from files or the environment), gets a One API token with
 * the refunds and webhooks scopes, lists the webhooks, creates the
 * refund.complete webhook for the production refund notice address only when
 * none exists, fetches that webhook's signing secret and passes it on stdin to
 * `pnpm wrangler secret put OZOW_REFUND_WEBHOOK_SECRET --env production`.
 * The key, the token and the signing secret are never printed or logged.
 *
 * One API (hub.ozow.com): POST /v1/token, GET and POST /v1/webhooks
 * ({ endpoint, eventType, messageType }), GET /v1/webhooks/{id}/secret.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const OZOW_BASE_URL = "https://one.ozow.com";
export const REFUND_WEBHOOK_ENDPOINT = "https://verifymzansi.com/api/webhooks/ozow/refunds";
const REFUND_EVENT_TYPE = "refund.complete";
const TOKEN_SCOPE = "refunds webhooks";
const SECRET_NAME = "OZOW_REFUND_WEBHOOK_SECRET";
/** Ozow lists at most 50 webhooks a page; more than 20 pages means something is wrong. */
const PAGE_SIZE = 50;
const PAGE_LIMIT = 20;

/** The create-webhook body. Thin notices name the refund; the site reads the rest back from Ozow. */
export function buildWebhookBody(endpoint = REFUND_WEBHOOK_ENDPOINT) {
  return { endpoint, eventType: REFUND_EVENT_TYPE, messageType: "thin" };
}

/** The webhook items of a list answer ({ results: [...] }, or a bare array). */
export function webhookItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
}

function sameEndpoint(left, right) {
  try {
    const a = new URL(left);
    const b = new URL(right);
    const path = (url) => url.pathname.replace(/\/+$/, "");
    return (
      a.protocol === b.protocol &&
      a.host.toLowerCase() === b.host.toLowerCase() &&
      path(a) === path(b) &&
      a.search === b.search
    );
  } catch {
    return false;
  }
}

/** The existing refund.complete webhook for the endpoint, or null. */
export function findRefundWebhook(items, endpoint = REFUND_WEBHOOK_ENDPOINT) {
  return (
    items.find(
      (item) =>
        typeof item?.id === "string" &&
        item.id &&
        String(item.eventType ?? "").toLowerCase() === REFUND_EVENT_TYPE &&
        sameEndpoint(String(item.endpoint ?? ""), endpoint)
    ) ?? null
  );
}

/**
 * A printer that refuses any line containing a value it was told to hide (the
 * refund key, the token, the signing secret), so a mistake fails loudly
 * instead of leaking. Returns { hide, say }.
 */
export function createSafePrinter(write = (line) => process.stdout.write(`${line}\n`)) {
  const hidden = new Set();
  return {
    hide(value) {
      if (typeof value === "string" && value.length >= 4) hidden.add(value);
    },
    say(line) {
      const text = String(line);
      for (const value of hidden) {
        if (text.includes(value)) throw new Error("Refused to print a line holding a secret.");
      }
      write(text);
    },
  };
}

/** Reads one line from the terminal without showing what is typed. */
function askHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    return Promise.reject(new Error("Run this in a terminal: the key is typed, never piped in."));
  }
  return new Promise((resolve, reject) => {
    let value = "";
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value.trim());
    };
    function onData(chunk) {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u0003") return finish(new Error("Cancelled."));
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    }
    stdin.on("data", onData);
  });
}

function headers(token, extra = {}) {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "X-Correlation-ID": crypto.randomUUID(),
    ...extra,
  };
}

/** Ozow's error title and code only: never the body, which could echo request data. */
async function failure(step, response) {
  let detail = "";
  try {
    const body = await response.json();
    detail = [body?.code, body?.title].filter((part) => typeof part === "string").join(": ");
  } catch {
    // no readable body
  }
  return new Error(`${step} failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}.`);
}

async function getToken(clientId, clientSecret) {
  const response = await fetch(`${OZOW_BASE_URL}/v1/token`, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "X-Correlation-ID": crypto.randomUUID(),
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      scope: TOKEN_SCOPE,
    }),
  });
  if (!response.ok) throw await failure("Token request", response);
  const body = await response.json();
  const token = body?.access_token || body?.token;
  if (typeof token !== "string" || !token) throw new Error("Token answer held no token.");
  return token;
}

async function listWebhooks(token) {
  const items = [];
  for (let page = 0; page < PAGE_LIMIT; page += 1) {
    const url = `${OZOW_BASE_URL}/v1/webhooks?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`;
    const response = await fetch(url, { headers: headers(token), redirect: "error" });
    if (!response.ok) throw await failure("Listing webhooks", response);
    const body = await response.json();
    const pageItems = webhookItems(body);
    items.push(...pageItems);
    const totalPages = Number(body?.meta?.totalPages);
    if (pageItems.length < PAGE_SIZE || !(page + 1 < totalPages)) return items;
  }
  throw new Error(`More than ${PAGE_LIMIT * PAGE_SIZE} webhooks listed; stopping.`);
}

async function createWebhook(token) {
  const response = await fetch(`${OZOW_BASE_URL}/v1/webhooks`, {
    method: "POST",
    redirect: "error",
    headers: headers(token, {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    }),
    body: JSON.stringify(buildWebhookBody()),
  });
  if (!response.ok) throw await failure("Creating the webhook", response);
  const body = await response.json();
  if (typeof body?.id !== "string" || !body.id) throw new Error("Create answer held no id.");
  return body;
}

async function getWebhookSecret(token, id) {
  const response = await fetch(`${OZOW_BASE_URL}/v1/webhooks/${encodeURIComponent(id)}/secret`, {
    headers: headers(token),
    redirect: "error",
  });
  if (!response.ok) throw await failure("Fetching the webhook secret", response);
  const body = await response.json();
  const secret = typeof body?.secret === "string" ? body.secret.trim() : "";
  if (!secret) throw new Error("Secret answer held no secret.");
  return secret;
}

/** Stores the secret through Wrangler's stdin; it never reaches the command line or the screen. */
function putWorkerSecret(secret) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["wrangler", "secret", "put", SECRET_NAME, "--env", "production"], {
      stdio: ["pipe", "inherit", "inherit"],
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`wrangler secret put exited with ${code}.`))
    );
    child.stdin.end(secret);
  });
}

async function main(args) {
  const dryRun = args.includes("--dry-run");
  const out = createSafePrinter();
  out.say(`Ozow One API: ${OZOW_BASE_URL}`);
  out.say(`Refund notice address: ${REFUND_WEBHOOK_ENDPOINT}`);
  if (dryRun) out.say("Dry run: lists webhooks only; nothing is created or stored.");

  const clientId = await askHidden("Ozow refund client ID (hidden): ");
  out.hide(clientId);
  const clientSecret = await askHidden("Ozow refund client secret (hidden): ");
  out.hide(clientSecret);
  if (!clientId || !clientSecret) throw new Error("Both the client ID and secret are needed.");

  out.say("1. Requesting a token (scopes: refunds, webhooks)...");
  const token = await getToken(clientId, clientSecret);
  out.hide(token);

  out.say("2. Listing webhooks...");
  const items = await listWebhooks(token);
  out.say(`   ${items.length} webhook(s):`);
  for (const item of items) {
    out.say(`   - ${item?.id ?? "?"}  ${item?.eventType ?? "?"}  ${item?.endpoint ?? "?"}`);
  }
  const existing = findRefundWebhook(items);
  if (dryRun) {
    out.say(
      existing
        ? `Refund webhook already exists: ${existing.id}`
        : "No refund webhook exists yet for the notice address."
    );
    return;
  }

  let webhookId;
  if (existing) {
    webhookId = existing.id;
    out.say(`3. Refund webhook already exists: ${webhookId} (not created again).`);
  } else {
    out.say("3. Creating the refund.complete webhook...");
    webhookId = (await createWebhook(token)).id;
    out.say(`   Created webhook ${webhookId}.`);
  }

  out.say("4. Fetching its signing secret (not shown)...");
  const secret = await getWebhookSecret(token, webhookId);
  out.hide(secret);

  out.say(`5. Storing it as the Worker secret ${SECRET_NAME} (production)...`);
  await putWorkerSecret(secret);
  out.say(`Done. Webhook id: ${webhookId}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`ERROR: ${error instanceof Error ? error.message : "unknown"}\n`);
    process.exit(1);
  });
}
