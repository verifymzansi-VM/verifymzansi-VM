import "server-only";
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleFoundationOwnerRoute, type FoundationRefusal } from "@/lib/foundation/owner-route";
import { createLogger } from "../utils/logger";
import { hasDatabaseReason } from "./error-reasons";
import { readFoundationAccountContext, FoundationAccountContextError } from "./account-context";
import { createFoundationServiceApi } from "./service-api";
import { buildRestoredPostInput, RestoredPostInputError } from "./restored-post-input";
import { LocalityInputError } from "./restored-locality";
import type { Json } from "../../../database/foundation/api.types";
import { SHEET_CHECK_PHOTO } from "../posting/spreadsheet-import";

const log = createLogger("PostImports");

/** Rows in one spreadsheet upload (plan B4, part 4; D7). */
const POST_IMPORT_MAX_ROWS = 100;
/** The rows as text, never the file (D7: 512 KB per request). */
const POST_IMPORT_MAX_BYTES = 524_288;

/**
 * One upload: the posting terms accepted once on the confirm step (D13) and
 * the ready rows, each in the post form's own listing fields with its own
 * postRequestId (the browser keeps it, so a repeated upload of the same rows
 * returns the same drafts). Photos are added afterwards through the normal
 * upload and edit path (D10), so rows carry none.
 */
export const postImportInput = z.strictObject({
  postingTerms: z.strictObject({ version: z.string(), document_hash: z.string() }),
  termsAccepted: z.literal(true),
  rows: z
    .array(z.looseObject({ postRequestId: z.uuid() }))
    .min(1)
    .max(POST_IMPORT_MAX_ROWS)
    .refine(
      (rows) => new Set(rows.map((r) => r.postRequestId.toLowerCase())).size === rows.length,
      {
        message: "Each row once",
      }
    ),
});

const answerSchema = z.strictObject({
  results: z
    .array(
      z.union([
        z.strictObject({
          request_id: z.uuid(),
          ok: z.literal(true),
          id: z.uuid(),
          status: z.string(),
          revision: z.number().int().positive(),
        }),
        z.strictObject({
          request_id: z.uuid(),
          ok: z.literal(false),
          code: z.string().regex(/^[0-9A-Z]{5}$/),
          reason: z.string().max(2000).nullable(),
        }),
      ])
    )
    .max(POST_IMPORT_MAX_ROWS),
});

export type PostImportRowResult =
  | { postRequestId: string; ok: true; id: string; status: string; revision: number }
  | { postRequestId: string; ok: false; message: string };

/** Why a row did not become a draft, in the member's words. */
export function postImportRefusal(code: string, reason: string | null): string {
  if (code === "PT429")
    return "You have as many drafts as your account may hold. Finish or delete some drafts first.";
  if (
    code === "PT409" &&
    (reason === "posting_terms_required" || reason === "posting_terms_changed")
  )
    return "Refresh the page, review the current posting terms and upload the unsaved rows again.";
  if (code === "PT409") return "This row changed since it was checked. Upload the file again.";
  if (code === "42501") return "Posting is unavailable for this account.";
  return "Check this row's details and upload it again.";
}

/** One row as the single-post command it is staged as: the post form's own
 * checks, a new private draft, no media. The post form needs a photo; drafts
 * get theirs afterwards, so the check uses a placeholder and the payload
 * carries none. */
export function importRowPayload(
  row: Record<string, unknown>,
  requestId: string,
  postingTerms: { version: string; document_hash: string },
  phone: string | null | undefined
) {
  const normalized = buildRestoredPostInput(
    "listings",
    {
      ...row,
      postRequestId: requestId,
      postingTerms,
      termsAccepted: true,
      images: [SHEET_CHECK_PHOTO],
      videos: [],
      logo_url: undefined,
      videoThumbnail: undefined,
    },
    undefined,
    false,
    phone,
    { imported: true }
  );
  return { ...normalized, media: [], presentation_media: [] };
}

class ImportRefusal extends Error {
  override name = "ImportRefusal";
  constructor(readonly refusal: FoundationRefusal) {
    super(refusal.error);
  }
}

/**
 * POST /api/foundation/post-imports: up to 100 spreadsheet rows become private
 * Mzansi Market drafts. Each row is checked with the post form's own rules
 * (buildRestoredPostInput) and staged as a single-post form command, then
 * api.import_my_listing_drafts saves them as drafts in one call. A row that
 * fails is reported and does not stop the others. Sending for review uses the
 * bulk action (send_for_review).
 */
export function handlePostImport(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "listing_create",
    mutate: true,
    maxBytes: POST_IMPORT_MAX_BYTES,
    unavailableMessage: "Your drafts could not be confirmed. Reload My posts before trying again.",
    signInMessage: "Sign in to add posts",
    refusal: (error) =>
      error instanceof ImportRefusal
        ? error.refusal
        : error instanceof z.ZodError
          ? { status: 422, error: "Check the file and upload it again", reason: "invalid_import" }
          : error instanceof FoundationAccountContextError && error.reason === "forbidden"
            ? {
                status: 403,
                error: "Account access is unavailable",
                reason: "account_access_unavailable",
              }
            : null,
    command: async (api, input) => {
      const value = postImportInput.parse(input);
      const account = await readFoundationAccountContext(api);
      const results = new Map<string, PostImportRowResult>();
      const staged: { requestId: string; payload: Record<string, unknown>; digest: string }[] = [];
      for (const row of value.rows) {
        const requestId = row.postRequestId.toLowerCase();
        try {
          const payload = importRowPayload(row, requestId, value.postingTerms, account.phone);
          const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
          staged.push({ requestId, payload, digest });
        } catch (error) {
          if (
            error instanceof z.ZodError ||
            error instanceof RestoredPostInputError ||
            error instanceof LocalityInputError
          )
            results.set(requestId, {
              postRequestId: requestId,
              ok: false,
              message:
                error instanceof z.ZodError
                  ? (error.issues[0]?.message ?? "Check this row's details")
                  : error.message,
            });
          else throw error;
        }
      }
      if (staged.length) {
        // The website's server vouches for each checked row, as for one post.
        const service = createFoundationServiceApi();
        for (let i = 0; i < staged.length; i += 10) {
          const chunk = staged.slice(i, i + 10);
          const answers = await Promise.all(
            chunk.map((row) =>
              service.rpc("stage_frontend_post_command", {
                p_owner: account.account_id,
                p_request: row.requestId,
                p_digest: row.digest,
                p_payload: row.payload as unknown as Json,
              })
            )
          );
          answers.forEach((answer, index) => {
            const row = chunk[index]!;
            if (answer.error && hasDatabaseReason(answer.error, "post_request_changed"))
              results.set(row.requestId, {
                postRequestId: row.requestId,
                ok: false,
                message: "This row changed since it was uploaded. Upload the file again.",
              });
            else if (answer.error || answer.data !== true)
              throw new Error("Import stage unavailable");
          });
        }
        const ready = staged.filter((row) => !results.has(row.requestId)).map((r) => r.requestId);
        if (ready.length) {
          const imported = await api.rpc(
            "import_my_listing_drafts",
            { p_requests: ready },
            { get: false }
          );
          if (imported.error) {
            if (
              imported.error.code === "PT402" &&
              hasDatabaseReason(imported.error, "package_required")
            )
              throw new ImportRefusal({
                status: 403,
                error: "Spreadsheet upload is for accounts with a running Multi-listing package.",
                reason: "package_required",
              });
            throw imported.error;
          }
          for (const r of answerSchema.parse(imported.data).results)
            results.set(
              r.request_id,
              r.ok
                ? {
                    postRequestId: r.request_id,
                    ok: true,
                    id: r.id,
                    status: r.status,
                    revision: r.revision,
                  }
                : {
                    postRequestId: r.request_id,
                    ok: false,
                    message: postImportRefusal(r.code, r.reason),
                  }
            );
        }
      }
      return {
        results: value.rows.map(
          (row) =>
            results.get(row.postRequestId.toLowerCase()) ?? {
              postRequestId: row.postRequestId.toLowerCase(),
              ok: false as const,
              message: "This row was not saved. Upload it again.",
            }
        ),
      };
    },
  });
}
