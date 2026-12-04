/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { revealFoundationContact } from "@/lib/foundation/contact-reveal-route";

vi.mock("@/lib/foundation/contact-reveal-route", () => ({ revealFoundationContact: vi.fn() }));

it("hands the contact reveal to the foundation handler", async () => {
  const answer = NextResponse.json({ methods: [] });
  vi.mocked(revealFoundationContact).mockResolvedValueOnce(answer);
  const request = new NextRequest("https://verifymzansi.com/api/contact/reveal", {
    method: "POST",
  });
  expect(await POST(request)).toBe(answer);
  expect(revealFoundationContact).toHaveBeenCalledExactlyOnceWith(request);
});
