import type { NextRequest } from "next/server";
import { registerInstitution } from "@/lib/foundation/institution-registration-route";

/**
 * POST /api/organisations/register
 * An ID-reviewed member registers an institution with its letter on
 * letterhead (multipart form). Staff review it before anything is public.
 */
export function POST(request: NextRequest) {
  return registerInstitution(request);
}
