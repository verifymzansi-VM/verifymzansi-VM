import type { NextRequest } from "next/server";
import { readViewingSelfie } from "@/lib/foundation/seen-media-route";
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return readViewingSelfie(request, (await params).id);
}
