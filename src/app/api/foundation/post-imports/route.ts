import type { NextRequest } from "next/server";
import { handlePostImport } from "@/lib/foundation/post-imports";

/**
 * POST /api/foundation/post-imports
 * Spreadsheet upload (plan B4): up to 100 checked rows become private Mzansi
 * Market drafts. Body: { postingTerms, termsAccepted: true, rows: [{
 * postRequestId, ...the post form's listing fields }] }. Per-row results with
 * the draft's id; photos are added afterwards with the normal upload and edit.
 */
export async function POST(request: NextRequest) {
  return handlePostImport(request);
}
