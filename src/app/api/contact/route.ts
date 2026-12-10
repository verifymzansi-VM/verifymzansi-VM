import type { NextRequest } from "next/server";
import { sendQueuedEmailsSoon } from "@/lib/foundation/send-queued-emails";
import { postFoundationContactEnquiry } from "@/lib/foundation/contact-enquiry-route";

export async function POST(request: NextRequest) {
  return sendQueuedEmailsSoon(await postFoundationContactEnquiry(request));
}
