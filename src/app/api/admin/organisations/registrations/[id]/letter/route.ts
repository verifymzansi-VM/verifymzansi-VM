import type { NextRequest } from "next/server";
import { readRegistrationLetter } from "@/lib/foundation/institution-registration-route";

/**
 * GET /api/admin/organisations/registrations/[id]/letter
 * Decrypts and serves an institution registration's letter to staff with
 * organisation:manage. Files with active content are never served.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return readRegistrationLetter(request, (await params).id);
}
