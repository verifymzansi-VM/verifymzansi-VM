import "server-only";

import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";
import { fetchWithoutRedirects } from "@/lib/utils/fetch-without-redirects";
import {
  getOzowAccessToken,
  getOzowBaseUrlContext,
  isMockOzowEnabled,
  type OzowClientCredentials,
} from "./ozow";

/**
 * Ozow refunds through One API (hub.ozow.com, "Request refunds"):
 * POST /v1/refunds, GET /v1/refunds/{id} and GET /v1/refunds by date. Tokens
 * need the "refunds" scope; this module uses its own Ozow API key
 * (OZOW_REFUND_CLIENT_ID / OZOW_REFUND_CLIENT_SECRET, Worker secrets), so the
 * payment key never holds refund rights. Ozow refuses that key (403) on every
 * /v1/transactions/{id}/refunds address, which needs a transactions scope
 * (Ozow, 17 December 2026): never call those here.
 *
 * Nothing here decides whether a refund may be made: the database approves it
 * (src/lib/foundation/ozow-refunds.ts) and hands the sender one Idempotency-Key
 * per refund record, reused on every retry so Ozow never makes a second
 * refund for the same record. Mock Ozow never contacts Ozow and refuses here.
 */

const log = createLogger("OzowRefunds");

/** The switch: only the exact value "true" turns API refunds on. */
export const OZOW_API_REFUNDS_SWITCH = "OZOW_API_REFUNDS_ENABLED";
const REFUND_SCOPE = "refunds";
const REQUEST_TIMEOUT_MS = 15_000;
/** Ozow lists at most 50 refunds a page; the daily check reads 40 pages at most. */
const PAGE_SIZE = 50;
const LIST_PAGE_LIMIT = 40;
/** How far back a transaction's refunds are read when no send time is known:
 * longer than Ozow's 14-day refund window. */
const TRANSACTION_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
/** South Africa is two hours ahead of UTC all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

type Environment = Record<string, string | undefined>;

function refundCredentials(environment: Environment): OzowClientCredentials {
  return {
    clientId: environment.OZOW_REFUND_CLIENT_ID?.trim() || undefined,
    clientSecret: environment.OZOW_REFUND_CLIENT_SECRET?.trim() || undefined,
    names: ["OZOW_REFUND_CLIENT_ID", "OZOW_REFUND_CLIENT_SECRET"],
  };
}

/**
 * Whether staff refunds go to Ozow through the API. Off unless the switch is
 * exactly "true" AND the refund key is set; never with mock Ozow. While off,
 * staff record refunds as before (Ozow's reference), and no refund request,
 * notice or check reaches Ozow.
 */
/**
 * Whether the refund key is set (and Ozow is not mocked): enough to read
 * refunds back from Ozow (follow-ups, the daily check, dashboard records),
 * never to send one; sending needs the switch too.
 */
export function ozowRefundKeyConfigured(environment: Environment = process.env): boolean {
  const credentials = refundCredentials(environment);
  return Boolean(credentials.clientId && credentials.clientSecret) && !isMockOzowEnabled();
}

export function ozowApiRefundsEnabled(environment: Environment = process.env): boolean {
  const credentials = refundCredentials(environment);
  return (
    environment[OZOW_API_REFUNDS_SWITCH] === "true" &&
    Boolean(credentials.clientId && credentials.clientSecret) &&
    !isMockOzowEnabled()
  );
}

/** The refund webhook's own signing secret (Svix, "whsec_..."), or null. */
export function ozowRefundWebhookSecret(environment: Environment = process.env): string | null {
  const secret = environment.OZOW_REFUND_WEBHOOK_SECRET?.trim();
  return secret ? secret : null;
}

/** Ozow's refund statuses, as text (the API and full notices) or as numbers. */
export const OZOW_REFUND_STATUSES = [
  "Pending",
  "Submitted",
  "Complete",
  "Failed",
  "Cancelled",
  "Returned",
  "Invalid",
  "PendingInvestigation",
  "Error",
] as const;
export type OzowRefundStatus = (typeof OZOW_REFUND_STATUSES)[number];
const NUMBERED: Record<string, OzowRefundStatus> = {
  "0": "Pending",
  "1": "Complete",
  "2": "Submitted",
  "3": "Failed",
  "4": "Cancelled",
  "5": "Returned",
  "-1": "Invalid",
  "-2": "PendingInvestigation",
  "-3": "Error",
};
const BY_NAME = new Map(OZOW_REFUND_STATUSES.map((status) => [status.toLowerCase(), status]));

/** Ozow's status in any of its forms, or null when it is not one of them. */
export function readOzowRefundStatus(value: unknown): OzowRefundStatus | null {
  if (typeof value === "number" && Number.isInteger(value)) return NUMBERED[String(value)] ?? null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^-?[0-9]$/.test(text)) return NUMBERED[text] ?? null;
  return BY_NAME.get(text.toLowerCase()) ?? null;
}

/** One Ozow refund as this site stores it. */
export type OzowRefundFact = {
  refundId: string;
  transactionId: string;
  amountCents: number;
  status: OzowRefundStatus;
  requestedAt: string | null;
  completedAt: string | null;
};

const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const instant = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)))
  .transform((value) => new Date(value).toISOString());

/** Rands to cents, only when the value is a whole number of cents. */
export function randsToCents(value: unknown): number | null {
  const rands = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof rands !== "number" || !Number.isFinite(rands) || rands <= 0) return null;
  const cents = Math.round(rands * 100);
  return Math.abs(cents - rands * 100) < 1e-6 && Number.isSafeInteger(cents) ? cents : null;
}

/** An Ozow Refund resource (or list item), checked; null when unusable. */
export function readOzowRefund(raw: unknown): OzowRefundFact | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const amount =
    record.amount && typeof record.amount === "object" && !Array.isArray(record.amount)
      ? (record.amount as Record<string, unknown>)
      : null;
  const refundId = uuid.safeParse(record.id);
  const transactionId = uuid.safeParse(record.transactionId);
  const status = readOzowRefundStatus(record.status);
  const amountCents = randsToCents(amount?.value);
  const currency = amount?.currency;
  const requested = record.requested == null ? null : instant.safeParse(record.requested);
  const completed = record.completed == null ? null : instant.safeParse(record.completed);
  if (
    !refundId.success ||
    !transactionId.success ||
    !status ||
    amountCents === null ||
    (currency !== undefined && currency !== "ZAR") ||
    (requested && !requested.success) ||
    (completed && !completed.success)
  )
    return null;
  return {
    refundId: refundId.data,
    transactionId: transactionId.data,
    amountCents,
    status,
    requestedAt: requested?.success ? requested.data : null,
    completedAt: completed?.success ? completed.data : null,
  };
}

/** The most of an error body read for the log; Ozow's errors are small. */
const ERROR_BODY_LIMIT = 4_096;
const errorText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;

/**
 * Logs why Ozow said no, then drops the body; the status alone decides what
 * happens. Ozow's error object (`code`, `title`, `detail`, and the
 * `meta.correlationId` to quote to Ozow support) names the check that failed,
 * such as a token without the scope the call needs. It carries Ozow's ids and
 * fixed wording, never the payer's details, and is cut short.
 */
async function logRefusal(operation: string, response: Response, correlationId: string) {
  let body: Record<string, unknown> | null = null;
  try {
    // A body larger than any Ozow error is not read at all.
    if (Number(response.headers.get("Content-Length") ?? 0) > ERROR_BODY_LIMIT)
      throw new Error("error body too large to log");
    const text = (await response.text()).slice(0, ERROR_BODY_LIMIT);
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      body = parsed as Record<string, unknown>;
  } catch {
    // An empty, unreadable or oversized body: the status is still logged.
    await response.body?.cancel().catch(() => {
      // Already read or closed.
    });
  }
  const meta =
    body?.meta && typeof body.meta === "object" && !Array.isArray(body.meta)
      ? (body.meta as Record<string, unknown>)
      : null;
  log.warn("Ozow refused a refund call", {
    operation,
    status: response.status,
    // Not "code": the logger hides fields of that name (verification codes).
    ozowErrorCode: errorText(body?.code, 60),
    title: errorText(body?.title, 120),
    detail: errorText(body?.detail, 300),
    correlationId:
      errorText(meta?.correlationId, 80) ??
      errorText(response.headers.get("X-Correlation-ID"), 80) ??
      correlationId,
  });
}

export class OzowRefundUnavailableError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null
  ) {
    super(message);
    this.name = "OzowRefundUnavailableError";
  }
}

/** Ozow answered 404 for a refund id: it has no such refund. */
export class OzowRefundNotFoundError extends Error {
  constructor() {
    super("Ozow has no such refund");
    this.name = "OzowRefundNotFoundError";
  }
}

export type OzowRefundClient = {
  /** Gets a refunds token before anything is claimed: a missing or refused
   * refund key stops the send before the record is marked sent. */
  prepare: () => Promise<void>;
  create: (input: OzowRefundSend) => Promise<OzowRefundSendResult>;
  /** One refund; OzowRefundNotFoundError when Ozow has no such refund. */
  get: (refundId: string) => Promise<OzowRefundFact>;
  /** The refunds raised against one transaction since a time (null: the last
   * 30 days), only from a list read in full. */
  transactionRefunds: (transactionId: string, since: Date | null) => Promise<OzowRefundFact[]>;
  /** Refunds requested in a period; entries it cannot read are counted. */
  list: (from: Date, to: Date) => Promise<{ facts: OzowRefundFact[]; unreadable: number }>;
};

export type OzowRefundSend = {
  transactionId: string;
  amountCents: number;
  /** Fixed words with a reason code; never staff notes or member details. */
  reason: string;
  idempotencyKey: string;
};

export type OzowRefundSendResult =
  | { outcome: "accepted"; fact: OzowRefundFact }
  | { outcome: "refused"; failureReason: "ozow_refused" | "ozow_auth"; status: number }
  | { outcome: "unknown"; status: number | null };

type Fetcher = typeof fetch;

/**
 * The total Ozow gives for a refund list (meta.totalItems): a number, null
 * when Ozow gives none, undefined when it is not a usable count.
 */
function listTotal(data: Record<string, unknown>): number | null | undefined {
  const meta =
    data.meta && typeof data.meta === "object" && !Array.isArray(data.meta)
      ? (data.meta as Record<string, unknown>)
      : null;
  const value = meta?.totalItems;
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Ozow's answer to one requested refund: a list of one (200) or the refund
 * itself (201). Any other number of refunds is not an answer to this request.
 */
function onlyRefund(data: unknown): OzowRefundFact | null {
  if (!Array.isArray(data)) return readOzowRefund(data);
  return data.length === 1 ? readOzowRefund(data[0]) : null;
}

/**
 * The One API refund client. `fetcher` and `environment` exist for tests,
 * which pass fakes: nothing in the test suite reaches Ozow.
 */
export function createOzowRefundClient({
  environment = process.env,
  fetcher = globalThis.fetch,
}: {
  environment?: Environment;
  fetcher?: Fetcher;
} = {}): OzowRefundClient {
  const credentials = refundCredentials(environment);
  const ready = () => {
    if (isMockOzowEnabled())
      throw new OzowRefundUnavailableError("Ozow refunds are disabled while mock Ozow is enabled");
    if (!credentials.clientId || !credentials.clientSecret)
      throw new OzowRefundUnavailableError("The Ozow refund key is not configured");
    return getOzowBaseUrlContext();
  };
  const token = (force: boolean) => getOzowAccessToken(REFUND_SCOPE, force, credentials);

  /**
   * One request with a fresh token after a 401; never follows a redirect.
   * Each call carries its own correlation id, which Ozow echoes in an error so
   * the log can be matched with Ozow support. Ozow's error guide names the
   * header Correlation-Id and its API spec X-Correlation-ID: both are sent.
   */
  async function send(
    url: URL,
    init: { method: "GET" | "POST"; body?: string; idempotencyKey?: string },
    correlationId: string = crypto.randomUUID()
  ): Promise<Response> {
    const once = async (force: boolean) =>
      fetchWithoutRedirects(
        url,
        {
          method: init.method,
          headers: {
            Authorization: `Bearer ${await token(force)}`,
            Accept: "application/json",
            "Correlation-Id": correlationId,
            "X-Correlation-ID": correlationId,
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
          },
          body: init.body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
        fetcher
      );
    const response = await once(false);
    // An expired cached token: Ozow did nothing, so the same request (same
    // Idempotency-Key) is sent once more with a new token.
    return response.status === 401 ? once(true) : response;
  }

  function apiUrl(base: string, path: string) {
    const url = new URL(path, base);
    if (url.origin !== new URL(base).origin || !url.pathname.startsWith("/v1/"))
      throw new OzowRefundUnavailableError("Invalid Ozow refund link");
    return url;
  }

  /** Every refund Ozow lists for these filters, or an error: never a part. */
  async function readRefundList(
    operation: "list" | "transaction_refunds",
    filters: { fromDate: string; toDate: string; siteCode?: string }
  ): Promise<{ facts: OzowRefundFact[]; unreadable: number }> {
    const { baseUrl } = ready();
    const query = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE), offset: "0" });
    const facts = new Map<string, OzowRefundFact>();
    let unreadable = 0;
    let total: number | null = null;
    // Ozow's pages by offset (limit 50), until the total Ozow gives
    // (meta.totalItems). Without a total, only a page shorter than the limit
    // ends the list; a full page without one could hide more refunds.
    for (let page = 0; page < LIST_PAGE_LIMIT; page++) {
      const offset = page * PAGE_SIZE;
      query.set("offset", String(offset));
      const correlationId = crypto.randomUUID();
      let response: Response;
      try {
        response = await send(
          apiUrl(baseUrl, `/v1/refunds?${query}`),
          { method: "GET" },
          correlationId
        );
      } catch {
        throw new OzowRefundUnavailableError("Ozow refund list failed");
      }
      if (!response.ok) {
        await logRefusal(operation, response, correlationId);
        throw new OzowRefundUnavailableError("Ozow refund list failed", response.status);
      }
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data || !Array.isArray(data.results) || data.results.length > PAGE_SIZE)
        throw new OzowRefundUnavailableError("Invalid Ozow refund list");
      const reported = listTotal(data);
      if (reported === undefined) throw new OzowRefundUnavailableError("Invalid Ozow refund list");
      // The list changed while it was read: offsets no longer line up.
      if (total !== null && reported !== total)
        throw new OzowRefundUnavailableError("Ozow refund list changed while it was read");
      total = reported;
      for (const item of data.results) {
        // One entry this site cannot read (a new status, another currency)
        // must not stop the check of the others: it is counted and logged.
        const fact = readOzowRefund(item);
        if (fact) facts.set(fact.refundId, fact);
        else unreadable++;
      }
      const seen = offset + data.results.length;
      if (total === null) {
        if ((data.links as { next?: unknown } | null | undefined)?.next)
          throw new OzowRefundUnavailableError("Ozow refund list is not complete");
        if (data.results.length < PAGE_SIZE) return { facts: [...facts.values()], unreadable };
        throw new OzowRefundUnavailableError("Ozow refund list gives no total for a full page");
      }
      if (seen >= total) {
        // Every entry Ozow counted, once: a page repeated (an offset Ozow
        // ignored) is not the whole list.
        if (facts.size + unreadable < total)
          throw new OzowRefundUnavailableError("Ozow refund list repeated entries");
        return { facts: [...facts.values()], unreadable };
      }
      if (data.results.length < PAGE_SIZE)
        throw new OzowRefundUnavailableError("Ozow refund list is shorter than its total");
    }
    throw new OzowRefundUnavailableError("Ozow refund list is longer than one check reads");
  }

  return {
    async prepare() {
      ready();
      try {
        await token(false);
      } catch {
        throw new OzowRefundUnavailableError("No Ozow refunds token");
      }
    },

    async create(input) {
      const { baseUrl } = ready();
      if (!uuid.safeParse(input.transactionId).success || !Number.isSafeInteger(input.amountCents))
        throw new OzowRefundUnavailableError("Invalid refund request");
      const url = apiUrl(baseUrl, "/v1/refunds");
      // Ozow takes a list here; one refund per request, so the answer and the
      // Idempotency-Key always belong to exactly one record.
      const body = JSON.stringify([
        {
          transactionId: input.transactionId,
          amount: { currency: "ZAR", value: input.amountCents / 100 },
          reason: input.reason,
          realTimePayment: false,
        },
      ]);
      // One POST per claim. A lost answer, a conflict (409: the same key still
      // being handled), 429 or a server error leaves the outcome unknown; the
      // database then decides whether the record is sent again with the same
      // Idempotency-Key, so a refusal is only ever the answer to a request
      // that is the first one Ozow saw for this key.
      const correlationId = crypto.randomUUID();
      let response: Response;
      try {
        response = await send(
          url,
          { method: "POST", body, idempotencyKey: input.idempotencyKey },
          correlationId
        );
      } catch {
        return { outcome: "unknown", status: null };
      }
      if (response.ok) {
        const fact = onlyRefund(await response.json().catch(() => null));
        if (
          fact &&
          fact.transactionId === input.transactionId.toLowerCase() &&
          fact.amountCents === input.amountCents
        )
          return { outcome: "accepted", fact };
        // Ozow answered yes with something this site cannot match: it may
        // have made a refund, so the outcome stays unknown.
        log.error("Ozow refund answer could not be read", { status: response.status });
        return { outcome: "unknown", status: response.status };
      }
      await logRefusal("create", response, correlationId);
      if (response.status === 401 || response.status === 403)
        return { outcome: "refused", failureReason: "ozow_auth", status: response.status };
      if ([400, 404, 405, 415, 422].includes(response.status))
        return { outcome: "refused", failureReason: "ozow_refused", status: response.status };
      return { outcome: "unknown", status: response.status };
    },

    async transactionRefunds(transactionId, since) {
      ready();
      const tx = uuid.safeParse(transactionId);
      if (!tx.success) throw new OzowRefundUnavailableError("Invalid Ozow transaction id");
      // Ozow has no filter by transaction, so its list by date is read in full
      // and filtered here. Ozow counts whole days without naming the time zone:
      // from the start of the UTC day to the end of the South African day holds
      // both readings. No site filter, so nothing can be left out by it.
      const now = Date.now();
      const from = new Date(since ? since.getTime() : now - TRANSACTION_LOOKBACK_MS);
      const day = (time: number) => new Date(time).toISOString().slice(0, 10);
      const { facts, unreadable } = await readRefundList("transaction_refunds", {
        fromDate: `${day(from.getTime())}T00:00:00.000Z`,
        toDate: `${day(now + SAST_OFFSET_MS)}T23:59:59.999Z`,
      });
      // An entry this site cannot read could be this transaction's refund: only
      // a list read in full may say "no such refund".
      if (unreadable > 0) throw new OzowRefundUnavailableError("Invalid Ozow refund list item");
      return facts.filter((fact) => fact.transactionId === tx.data);
    },

    async get(refundId) {
      const { baseUrl } = ready();
      const id = uuid.safeParse(refundId);
      if (!id.success) throw new OzowRefundUnavailableError("Invalid Ozow refund id");
      const correlationId = crypto.randomUUID();
      let response: Response;
      try {
        response = await send(
          apiUrl(baseUrl, `/v1/refunds/${encodeURIComponent(id.data)}`),
          { method: "GET" },
          correlationId
        );
      } catch {
        throw new OzowRefundUnavailableError("Ozow refund lookup failed");
      }
      if (response.status === 404) {
        await response.body?.cancel().catch(() => {
          // A 404 is an answer ("no such refund"), not a refusal to log.
        });
        throw new OzowRefundNotFoundError();
      }
      if (!response.ok) {
        await logRefusal("get", response, correlationId);
        throw new OzowRefundUnavailableError("Ozow refund lookup failed", response.status);
      }
      const fact = readOzowRefund(await response.json().catch(() => null));
      if (!fact || fact.refundId !== id.data)
        throw new OzowRefundUnavailableError("Ozow returned an invalid refund");
      return fact;
    },

    async list(from, to) {
      const siteCode = environment.OZOW_SITE_CODE?.trim();
      return readRefundList("list", {
        fromDate: from.toISOString(),
        toDate: to.toISOString(),
        ...(siteCode ? { siteCode } : {}),
      });
    },
  };
}
