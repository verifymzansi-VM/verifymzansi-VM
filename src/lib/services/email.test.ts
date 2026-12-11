import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Use vi.hoisted to ensure mockSend is available in the mock factory
const { mockSend, noteEmailsSentToday } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  noteEmailsSentToday: vi.fn(async () => true),
}));
vi.mock("@/lib/monitoring/cost-alerts", () => ({ noteEmailsSentToday }));

vi.mock("resend", () => {
  class MockResend {
    emails = { send: mockSend };
  }
  return { Resend: MockResend };
});

import {
  sendAccountEnforcementEmail,
  sendPaymentFailedEmail,
  sendVerificationApprovedEmail,
  sendVerificationRejectedEmail,
  sendVerificationResubmissionEmail,
  sendPaymentReceiptEmail,
  sendDsarCompletedEmail,
  sendDsarSubmissionEmail,
  sendContactFormNotification,
  sendSupportRequestNotification,
  sendSupportAcknowledgement,
  sendModerationNoticeEmail,
  sendDsarExtensionEmail,
  sendPlatformNotice,
  sendLostEmailAlert,
  sendStaffDeadlineEmail,
  sendStaffOperationsEmail,
} from "./email";

describe("email service", () => {
  it("hands the provider's count of today's sends to the 80 cost alert", async () => {
    noteEmailsSentToday.mockClear();
    mockSend.mockResolvedValueOnce({
      data: { id: "m-79" },
      error: null,
      headers: { "x-resend-daily-quota": "79" },
    });
    await sendStaffOperationsEmail({
      to: ["ops@example.invalid"],
      idempotencyKey: "quota/79",
      subject: "s",
      title: "t",
      intro: "i",
      sections: [],
      closing: "c",
      reason: "r",
      tone: "info",
    });
    await vi.dynamicImportSettled();
    expect(noteEmailsSentToday).not.toHaveBeenCalled();
    mockSend.mockResolvedValueOnce({
      data: { id: "m-80" },
      error: null,
      headers: { "x-resend-daily-quota": "80" },
    });
    await sendStaffOperationsEmail({
      to: ["ops@example.invalid"],
      idempotencyKey: "quota/80",
      subject: "s",
      title: "t",
      intro: "i",
      sections: [],
      closing: "c",
      reason: "r",
      tone: "info",
    });
    await vi.waitFor(() =>
      expect(noteEmailsSentToday).toHaveBeenCalledWith(
        80,
        expect.any(Date),
        sendStaffOperationsEmail
      )
    );
  });
  it("sends the full escaped account-warning reason with the durable event key", async () => {
    const reason = "Review <script>not executable</script> & keep the complete explanation.";
    await sendPlatformNotice(
      "owner@example.invalid",
      "account_warning",
      "foundation-outbox/synthetic",
      reason
    );
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0].html).toContain(
      "&lt;script&gt;not executable&lt;/script&gt; &amp;"
    );
    expect(mockSend.mock.calls[0][0].html).not.toContain("<script>");
    expect(mockSend.mock.calls[0][0].text).toContain(reason);
    expect(mockSend.mock.calls[0][1].idempotencyKey).toBe("foundation-outbox/synthetic");
    await expect(
      sendPlatformNotice("owner@example.invalid", "account_warning", "foundation-outbox/missing")
    ).rejects.toThrow("details unavailable");
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("tells owners of expired, sold and kept posts when they will be deleted", async () => {
    const deletesAt = "2026-11-12T08:30:00Z"; // 10:30 in South Africa
    await sendPlatformNotice("owner@example.invalid", "post_expired", "outbox/expired", undefined, {
      deletesAt,
      holdsSlot: false,
    });
    await sendPlatformNotice("owner@example.invalid", "post_sold", "outbox/sold", undefined, {
      deletesAt,
      holdsSlot: true,
    });
    await sendPlatformNotice("owner@example.invalid", "post_sold", "outbox/early", undefined, {
      deletesAt,
      holdsSlot: false,
    });
    await sendPlatformNotice("owner@example.invalid", "post_kept", "outbox/kept", undefined, {
      deletesAt,
    });
    const [expired, sold, soldEarlier, kept] = mockSend.mock.calls.map(([message]) => message);
    expect(expired.subject).toBe("Your post has expired");
    expect(expired.text).toMatch(/deleted, with its photos and videos, on 12 November 2026.*10:30/);
    expect(expired.text).toContain("ended or was cancelled");
    expect(expired.text).toContain("buy a plan and reactivate it");
    expect(sold.subject).toBe("Your post is marked as sold");
    expect(sold.text).toMatch(/on 12 November 2026/);
    expect(sold.text).toContain("delete the post yourself to free the slot sooner");
    expect(soldEarlier.text).not.toContain("slot");
    expect(kept.subject).toBe("Your post is kept after your payment");
    expect(kept.text).toMatch(/kept until 12 November 2026/);
    expect(sold.text).toContain("/dashboard");
  });
  it("tells the member when the free introductory post ends", async () => {
    await sendPlatformNotice("owner@example.invalid", "trial_started", "outbox/trial", undefined, {
      trialEndsAt: "2026-11-17T08:30:00Z", // 10:30 in South Africa
      trialFundsPost: true,
    });
    await sendPlatformNotice("owner@example.invalid", "trial_started", "outbox/earlier");
    const [dated, undated] = mockSend.mock.calls.map(([message]) => message);
    expect(dated.subject).toBe("Your introductory posting allowance is ready");
    expect(dated.text).toMatch(/live until 17 November 2026.*10:30 \(South African time\)/);
    expect(dated.text).toContain("buy a plan within 3 days to reactivate it");
    expect(dated.html).toContain("17 November 2026");
    expect(undated.subject).toBe(dated.subject);
    expect(undated.text).toContain("Your eligible introductory allowance is now recorded");
    expect(undated.text).not.toMatch(/until [0-9]/);
  });
  it("words a staff or service grant that pays for no post without a post", async () => {
    for (const trialFundsPost of [false, null, undefined])
      await sendPlatformNotice(
        "owner@example.invalid",
        "trial_started",
        "outbox/grant",
        undefined,
        {
          trialEndsAt: "2026-11-17T08:30:00Z",
          trialFundsPost,
        }
      );
    for (const [message] of mockSend.mock.calls) {
      expect(message.subject).toBe("Your introductory posting allowance is ready");
      expect(message.text).toMatch(
        /Your introductory posting allowance runs until 17 November 2026.*10:30 \(South African time\)\./
      );
      expect(message.text).not.toMatch(/post is live|reactivate|deleted/);
    }
  });
  it("words lifecycle notices without a date when the job does not know it", async () => {
    await sendPlatformNotice("owner@example.invalid", "post_expired", "outbox/expired");
    await sendPlatformNotice("owner@example.invalid", "post_sold", "outbox/sold", undefined, {
      deletesAt: "not a date",
    });
    const [expired, sold] = mockSend.mock.calls.map(([message]) => message);
    expect(expired.text).not.toMatch(/ on [0-9]/);
    expect(expired.text).toContain("otherwise it will be deleted");
    expect(sold.text).toContain("deleted, with its photos and videos, shortly");
    expect(`${expired.text}${sold.text}`).not.toMatch(/3 days|30 days/);
  });
  it("sends the payment receipt under the outbox key, or a plain notice without one", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "payment_completed",
      "foundation-outbox/paid",
      undefined,
      {
        receipt: {
          kind: "plan",
          invoiceNumber: "INV-20261113-ABCDEF1234",
          paidAt: "2026-11-13T07:15:00+00:00",
          item: "Individual slot — 30 days",
          amountCents: 6900,
          bankReference: "abcdef12345678",
        },
      }
    );
    await sendPlatformNotice(
      "member@example.invalid",
      "payment_completed",
      "foundation-outbox/plain"
    );
    const [[receipt, receiptOptions], [plain, plainOptions]] = mockSend.mock.calls.slice(-2);
    expect(receipt.subject).toBe("Payment received");
    expect(receipt.text).toContain("Invoice number: INV-20261113-ABCDEF1234");
    expect(receipt.text).toContain("Amount paid: R 69.00");
    expect(receiptOptions.idempotencyKey).toBe("foundation-outbox/paid");
    expect(plain.subject).toBe("Payment received");
    expect(plain.text).toContain(
      "We received your payment. Need your invoice? Reply to this email."
    );
    expect(plain.text).toContain("https://verifymzansi.com/dashboard");
    expect(`${receipt.text}${plain.text}`).not.toContain("/billing");
    expect(plainOptions.idempotencyKey).toBe("foundation-outbox/plain");
    vi.unstubAllEnvs();
  });
  it("tells a member their ID was sent back and links to verification, without the reason", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "verification_returned",
      "foundation-outbox/returned"
    );
    const [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your ID check needs another look");
    expect(message.text).toContain("We could not complete your ID check");
    expect(message.text).toContain("https://verifymzansi.com/verification");
    expect(message.html).toContain("https://verifymzansi.com/verification");
    expect(options.idempotencyKey).toBe("foundation-outbox/returned");
    vi.unstubAllEnvs();
  });
  it("tells a member their event has ended, not that a post was deleted", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice("member@example.invalid", "event_ended", "foundation-outbox/event");
    const [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your event has ended");
    expect(message.text).toBe(
      "Your event has ended\n\nYour event has ended, so it was removed from your account. You can post a new event from your dashboard.\n\nSign in to view the details: https://verifymzansi.com/dashboard"
    );
    expect(message.html).toContain("https://verifymzansi.com/dashboard");
    expect(message.text).not.toMatch(/post deleted/i);
    expect(options.idempotencyKey).toBe("foundation-outbox/event");
    vi.unstubAllEnvs();
  });
  it("reminds a member that a slot ends, with its date and a renew link (P3)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    const slot = "00000000-0000-4000-8000-0000000000a1";
    await sendPlatformNotice(
      "member@example.invalid",
      "slot_renewal_reminder",
      "foundation-outbox/reminder",
      undefined,
      { slotEndsAt: "2026-11-17T12:00:00Z", slotRenewAll: false, renewSlotId: slot }
    );
    let [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your slot ends soon");
    expect(message.text).toContain("Your Individual slot ends on 17 November 2026");
    expect(message.text).toContain("Nothing renews automatically.");
    expect(message.text).toContain(
      `Renew my slot: https://verifymzansi.com/billing/checkout?renew=${slot}`
    );
    expect(message.html).toContain(`https://verifymzansi.com/billing/checkout?renew=${slot}`);
    expect(options.idempotencyKey).toBe("foundation-outbox/reminder");
    // More than one slot ending within 7 days: "Renew all".
    await sendPlatformNotice(
      "member@example.invalid",
      "slot_renewal_reminder",
      "foundation-outbox/reminder-all",
      undefined,
      { slotEndsAt: "2026-11-17T12:00:00Z", slotRenewAll: true, renewSlotId: slot }
    );
    [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.text).toContain("another of your slots ends within 7 days");
    expect(message.text).toContain(
      "Renew all: https://verifymzansi.com/billing/checkout?renew=soon"
    );
    // Without a date: the plain wording, and My slots without a slot id.
    await sendPlatformNotice("member@example.invalid", "slot_renewal_reminder", "outbox/plain");
    [message] = mockSend.mock.calls.at(-1)!;
    expect(message.text).toContain("One of your Individual slots ends within 3 days.");
    expect(message.text).toContain("https://verifymzansi.com/dashboard/slots");
    vi.unstubAllEnvs();
  });
  it("reminds a package owner that the package ends, with a link to My slots (plan B4)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "slot_renewal_reminder",
      "foundation-outbox/package",
      undefined,
      {
        slotEndsAt: "2026-12-30T12:00:00Z",
        slotRenewAll: null,
        renewSlotId: "00000000-0000-4000-8000-0000000000a3",
        renewalKind: "package",
      }
    );
    const [message] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your Multi-listing package ends soon");
    expect(message.text).toContain("Your Multi-listing package ends on 30 December 2026");
    expect(message.text).toContain("the posts in your package are hidden when it ends");
    expect(message.text).toContain("Renew my package: https://verifymzansi.com/dashboard/slots");
    expect(message.text).not.toContain("billing/checkout");
    vi.unstubAllEnvs();
  });
  it("invites a member to a package team, with what joining means (plan B4)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "package_team_invite",
      "foundation-outbox/invite",
      undefined,
      { teamOwnerName: "Lerato M." }
    );
    const [message] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Lerato M. added you to their package team");
    expect(message.text).toContain("become theirs if you leave or are removed");
    expect(message.text).toContain("See my slots: https://verifymzansi.com/dashboard/slots");
    vi.unstubAllEnvs();
  });
  it("tells a member a long paid term ends, that nothing renews, and how to buy again (item 68b)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "term_ending_notice",
      "foundation-outbox/term",
      undefined,
      { termEndsAt: "2027-02-14T10:00:00Z", termKind: "individual" }
    );
    let [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your paid term is ending");
    expect(message.text).toContain("Your Individual slot ends on 14 February 2027");
    expect(message.text).toContain(
      "Nothing renews automatically and you will not be charged again."
    );
    expect(message.text).toContain("renew this slot from My slots from 14 days before it ends");
    expect(message.text).toContain("See my slots: https://verifymzansi.com/dashboard/slots");
    expect(message.html).toContain("https://verifymzansi.com/dashboard/slots");
    expect(options.idempotencyKey).toBe("foundation-outbox/term");
    // A package: buy again on Billing.
    await sendPlatformNotice(
      "member@example.invalid",
      "term_ending_notice",
      "foundation-outbox/term-package",
      undefined,
      { termEndsAt: "2027-02-14T10:00:00Z", termKind: "package" }
    );
    [message] = mockSend.mock.calls.at(-1)!;
    expect(message.text).toContain("Your Multi-listing package ends on 14 February 2027");
    expect(message.text).toContain("To keep posting after that date, buy again on Billing.");
    expect(message.text).toContain("Go to Billing: https://verifymzansi.com/billing");
    expect(message.text).not.toContain("My slots");
    // Without a date nothing is sent (the job retries, then reports it).
    const sent = mockSend.mock.calls.length;
    await expect(
      sendPlatformNotice("member@example.invalid", "term_ending_notice", "outbox/term-plain")
    ).rejects.toThrow("Notice details unavailable");
    expect(mockSend.mock.calls.length).toBe(sent);
    vi.unstubAllEnvs();
  });
  it("tells a slot owner whose package outlasts the slot that its post moves in if a place is free, without renew or buy", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "term_ending_notice",
      "foundation-outbox/term-into-package",
      undefined,
      {
        termEndsAt: "2027-02-14T10:00:00Z",
        termKind: "individual",
        termHasAccess: true,
        termPackageContinues: true,
      }
    );
    const [message] = mockSend.mock.calls.at(-1)!;
    expect(message.text).toBe(
      "Your paid term is ending\n\nYour Individual slot ends on 14 February 2027 at 12:00 (South African time). Nothing renews automatically and you will not be charged again.\n\nIts post then moves into your Multi-listing package if the package has a free place on that date. If it has none, the post is hidden then and deleted 3 days later, so keep a place free or add one from My slots.\n\nSee my slots: https://verifymzansi.com/dashboard/slots"
    );
    expect(message.html).toContain("https://verifymzansi.com/dashboard/slots");
    expect(message.html).not.toContain("Billing");
    expect(message.html).not.toContain("renew this slot");
    vi.unstubAllEnvs();
  });
  it("tells a banned or suspended member only that the term ends, without renew or buy", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "term_ending_notice",
      "foundation-outbox/term-no-access",
      undefined,
      { termEndsAt: "2027-02-14T10:00:00Z", termKind: "individual", termHasAccess: false }
    );
    const [message] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your paid term is ending");
    expect(message.text).toBe(
      "Your paid term is ending\n\nYour Individual slot ends on 14 February 2027 at 12:00 (South African time). Nothing renews automatically and you will not be charged again.\n\nYou do not need to do anything."
    );
    expect(message.html).toContain("You do not need to do anything.");
    expect(message.html).not.toContain("My slots");
    expect(message.html).not.toContain("Billing");
    expect(message.html).not.toContain("https://verifymzansi.com/dashboard/slots");
    expect(message.html).not.toContain("https://verifymzansi.com/billing");
    expect(message.html).not.toContain("vm-button");
    vi.unstubAllEnvs();
  });
  it("reminds a member that their free credits end, with the date and My slots (item 70b)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    await sendPlatformNotice(
      "member@example.invalid",
      "free_credit_reminder",
      "foundation-outbox/credit",
      undefined,
      { creditEndsAt: "2026-12-20T10:00:00Z" } // 12:00 in South Africa
    );
    const [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your free credits end soon");
    expect(message.text).toBe(
      "Your free credits end soon\n\nYour free credits from VerifyMzansi end on 20 December 2026 at 12:00 (South African time).\n\nThe posts they cover are then hidden. Unless you reactivate them in another slot, they are deleted 3 days later, with their photos and videos.\n\nSee my slots: https://verifymzansi.com/dashboard/slots"
    );
    expect(message.html).toContain("20 December 2026 at 12:00 (South African time)");
    expect(message.html).toContain("deleted 3 days later, with their photos and videos");
    expect(message.html).toContain("https://verifymzansi.com/dashboard/slots");
    expect(message.html).toContain("See my slots");
    // No renewal, purchase or further gift is offered.
    for (const part of [message.text, message.html]) {
      expect(part).not.toMatch(/renew|Billing|another gift|more free|coming soon/i);
    }
    expect(options.idempotencyKey).toBe("foundation-outbox/credit");
    // Without a date nothing is sent (the job retries, then reports it).
    const sent = mockSend.mock.calls.length;
    await expect(
      sendPlatformNotice("member@example.invalid", "free_credit_reminder", "outbox/credit-plain")
    ).rejects.toThrow("Notice details unavailable");
    expect(mockSend.mock.calls.length).toBe(sent);
    vi.unstubAllEnvs();
  });
  it("reminds a business owner 30 days before a badge ends, with the renewal page (item 40)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    const business = "00000000-0000-4000-8000-0000000000b1";
    await sendPlatformNotice(
      "owner@example.invalid",
      "sticker_renewal_reminder",
      "foundation-outbox/sticker",
      undefined,
      { stickerKind: "cipc", stickerEndsAt: "2026-12-20T10:00:00Z", stickerBusinessId: business }
    );
    const [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Your VerifyMzansi badge needs renewing soon");
    expect(message.text).toBe(
      `Your VerifyMzansi badge needs renewing soon

The CIPC registered badge on one of your businesses ends on 20 December 2026 at 12:00 (South African time).

Renew it now from the business's verification page so the badge does not lapse. Our team checks your company against CIPC's records again. A renewed badge lasts 365 days from the day it is approved.

Renew my badge: https://verifymzansi.com/dashboard/businesses/${business}/verification`
    );
    expect(message.html).toContain(
      `https://verifymzansi.com/dashboard/businesses/${business}/verification`
    );
    expect(options.idempotencyKey).toBe("foundation-outbox/sticker");
    await sendPlatformNotice(
      "owner@example.invalid",
      "sticker_renewal_reminder",
      "foundation-outbox/seen",
      undefined,
      { stickerKind: "seen", stickerEndsAt: "2026-12-20T10:00:00Z", stickerBusinessId: business }
    );
    const [seen] = mockSend.mock.calls.at(-1)!;
    expect(seen.text).toContain(
      "The Seen by VerifyMzansi badge on one of your businesses ends on 20 December 2026"
    );
    expect(seen.text).toContain(
      "Book a new Seen check now from the business's verification page so the badge does not lapse. A renewed badge lasts 365 days from the day it is approved."
    );
    expect(seen.text).toContain(
      `Book a Seen check: https://verifymzansi.com/dashboard/businesses/${business}/verification`
    );
    // Without the sticker or its end nothing is sent (the job retries, then reports it).
    const sent = mockSend.mock.calls.length;
    for (const details of [
      { stickerKind: "cipc" as const },
      { stickerEndsAt: "2026-12-20T10:00:00Z" },
    ])
      await expect(
        sendPlatformNotice(
          "owner@example.invalid",
          "sticker_renewal_reminder",
          "outbox/x",
          undefined,
          details
        )
      ).rejects.toThrow("Notice details unavailable");
    expect(mockSend.mock.calls.length).toBe(sent);
    vi.unstubAllEnvs();
  });
  it("sends the invoice with its payment link, and nothing without the invoice (items 34, 38)", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    const linkToken = "B".repeat(43);
    await sendPlatformNotice(
      "member@example.invalid",
      "invoice_issued",
      "foundation-outbox/invoice/0123456789abcdef",
      undefined,
      {
        invoice: {
          invoiceNumber: "VM-2026-000012",
          item: "3 × Individual slot — 90 days",
          totalCents: 62100,
          dueOn: "2026-12-03",
          linkToken,
        },
      }
    );
    const [message, options] = mockSend.mock.calls.at(-1)!;
    expect(message.subject).toBe("Invoice VM-2026-000012 from VerifyMzansi");
    expect(message.text).toContain(
      `View and pay invoice: https://verifymzansi.com/pay-invoice?token=${linkToken}`
    );
    expect(options.idempotencyKey).toBe("foundation-outbox/invoice/0123456789abcdef");
    const sent = mockSend.mock.calls.length;
    await expect(
      sendPlatformNotice("member@example.invalid", "invoice_issued", "outbox/x")
    ).rejects.toThrow("Notice details unavailable");
    expect(mockSend.mock.calls.length).toBe(sent);
    vi.unstubAllEnvs();
  });
  it("passes durable job keys to Resend for repeatable notices", async () => {
    await sendModerationNoticeEmail({
      email: "user@example.com",
      accountName: "Thando",
      template: "account_ban",
      decisionId: "decision-1",
      idempotencyKey: "operation-job/job-1",
    });
    await sendDsarExtensionEmail(
      "user@example.com",
      "DSAR-12345678",
      "2026-11-01T00:00:00Z",
      "Records in two systems",
      "operation-job/job-2"
    );
    expect(mockSend.mock.calls.map(([, options]) => options.idempotencyKey)).toEqual([
      "operation-job/job-1",
      "operation-job/job-2",
    ]);
  });
  it("routes enquiry replies to the buyer rather than support", async () => {
    await sendContactFormNotification(
      "seller@example.com",
      "Seller",
      "Buyer",
      "buyer@example.com",
      "Is this still available?",
      "Garden cottage"
    );
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: "seller@example.com", replyTo: "buyer@example.com" }),
      expect.objectContaining({ idempotencyKey: expect.any(String) })
    );
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RESEND_API_KEY", "re_test_mock_key");
    mockSend.mockResolvedValue({ data: { id: "msg-123" }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("sendVerificationApprovedEmail", () => {
    it("sends email with correct subject", async () => {
      const result = await sendVerificationApprovedEmail("user@example.com", "Thabo");

      expect(result.success).toBe(true);
      expect(result.messageId).toBe("msg-123");
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "user@example.com",
          subject: expect.stringContaining("ID has been reviewed"),
        }),
        expect.objectContaining({ idempotencyKey: expect.any(String) })
      );
    });

    it("includes the account holder name in email body", async () => {
      await sendVerificationApprovedEmail("user@example.com", "Zanele");

      const call = mockSend.mock.calls[0][0];
      expect(call.html).toContain("Zanele");
      expect(call.text).toContain("Zanele");
    });

    it("names the ID reviewed badge and links to the verification page", async () => {
      await sendVerificationApprovedEmail("user@example.com", "Zanele");

      const call = mockSend.mock.calls[0][0];
      expect(call.text).toContain("your account now shows the ID reviewed badge.");
      expect(call.text).toContain("See your badges: https://verifymzansi.com/verification");
      expect(call.html).toContain("https://verifymzansi.com/verification");
      expect(call.text).not.toContain("sticker");
    });
  });

  describe("sendVerificationRejectedEmail", () => {
    it("sends rejection email with reason", async () => {
      const result = await sendVerificationRejectedEmail(
        "user@example.com",
        "Sipho",
        "ID document blurry"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.html).toContain("ID document blurry");
      expect(call.text).toContain("ID document blurry");
    });
  });

  describe("sendVerificationResubmissionEmail", () => {
    it("sends resubmission email with reason", async () => {
      const result = await sendVerificationResubmissionEmail(
        "user@example.com",
        "Sipho",
        "Please upload a clearer selfie"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toContain("resubmission");
      expect(call.html).toContain("Please upload a clearer selfie");
    });
  });

  describe("sendPaymentReceiptEmail", () => {
    it("sends receipt with amount and plan name", async () => {
      const result = await sendPaymentReceiptEmail(
        "user@example.com",
        "Nomsa",
        199.0,
        "Mzansi Market Pro"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.html).toContain("199.00");
      expect(call.html).toContain("Mzansi Market Pro");
    });

    it("includes invoice URL when provided", async () => {
      await sendPaymentReceiptEmail(
        "user@example.com",
        "Lebo",
        99.0,
        "Starter",
        "https://example.com/invoice/123"
      );

      const call = mockSend.mock.calls[0][0];
      expect(call.html).toContain("https://example.com/invoice/123");
    });

    it("states the expiry date and that plans do not auto-renew for subscriptions", async () => {
      await sendPaymentReceiptEmail(
        "user@example.com",
        "Nomsa",
        199.0,
        "Mzansi Market Pro",
        undefined,
        { expiresAt: "2026-05-24T10:00:00.000Z" }
      );

      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toBe("Payment Receipt - Mzansi Market Pro");
      expect(call.html).toContain("24 May 2026");
      expect(call.html).toContain("do not auto-renew");
      expect(call.html).not.toContain("renew automatically");
      // Post lifecycle rules (9 November 2026): ended posts are deleted after 3 days.
      for (const body of [call.html, call.text])
        expect(body).toContain(
          "When your plan ends, its posts are hidden and deleted 3 days later unless you buy a new plan and reactivate them."
        );
      expect(call.text).toContain("24 May 2026");
      expect(call.text).not.toContain("renew automatically");
    });
  });

  describe("sendPaymentFailedEmail", () => {
    it("sends failed payment template with billing retry link", async () => {
      const result = await sendPaymentFailedEmail(
        "user@example.com",
        "Nomsa",
        149,
        "Mzansi Business"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toContain("Payment failed");
      expect(call.html).toContain("Retry payment");
    });
  });

  describe("sendAccountEnforcementEmail", () => {
    it("sends suspension account update with reason", async () => {
      const result = await sendAccountEnforcementEmail({
        email: "user@example.com",
        accountName: "Lebo",
        action: "suspend",
        reason: "Repeated policy violations",
        suspendedUntil: "2026-04-01T10:00:00.000Z",
      });

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toContain("Account suspended");
      expect(call.html).toContain("Repeated policy violations");
    });
  });

  describe("sendContactFormNotification", () => {
    it("sends contact notification with all details", async () => {
      const result = await sendContactFormNotification(
        "account@example.com",
        "Andile",
        "Buyer Guy",
        "buyer@example.com",
        "Is this still available?",
        "Toyota Hilux 2022"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.html).toContain("Toyota Hilux 2022");
      expect(call.html).toContain("Buyer Guy");
      expect(call.html).toContain("Is this still available?");
      expect(call.subject).toContain("Toyota Hilux 2022");
    });
  });

  describe("sendDsarSubmissionEmail", () => {
    it("sends DSAR confirmation with reference and due date", async () => {
      const result = await sendDsarSubmissionEmail(
        "user@example.com",
        "DSAR-1234ABCD",
        "2026-04-16T00:00:00.000Z"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toContain("DSAR-1234ABCD");
      expect(call.html).toContain("DSAR-1234ABCD");
      expect(call.text).toContain("DSAR-1234ABCD");
    });
  });

  describe("sendDsarCompletedEmail", () => {
    it("sends DSAR completion with summary when provided", async () => {
      const result = await sendDsarCompletedEmail(
        "user@example.com",
        "DSAR-1234ABCD",
        "Your account export was delivered securely"
      );

      expect(result.success).toBe(true);
      const call = mockSend.mock.calls[0][0];
      expect(call.subject).toContain("DSAR-1234ABCD");
      expect(call.html).toContain("Your account export was delivered securely");
      expect(call.text).toContain("Your account export was delivered securely");
    });
  });

  describe("error handling", () => {
    it("retries a timeout with the same key and clears the timer after acceptance", async () => {
      vi.useFakeTimers();
      mockSend.mockImplementationOnce(() => new Promise(() => {}));
      const pending = sendVerificationApprovedEmail("user@example.com", "Test");
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await pending).toMatchObject({ success: true });
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend.mock.calls[0][1]).toEqual(mockSend.mock.calls[1][1]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("retries a structured 503 even when the message has no status code", async () => {
      vi.useFakeTimers();
      mockSend.mockResolvedValueOnce({
        data: null,
        error: { statusCode: 503, message: "Unavailable" },
      });
      const pending = sendVerificationApprovedEmail("user@example.com", "Test");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await pending).toMatchObject({ success: true });
      expect(mockSend).toHaveBeenCalledTimes(2);
    });

    it("does not retry validation errors containing numbers", async () => {
      mockSend.mockResolvedValue({
        data: null,
        error: { statusCode: 422, message: "Invalid address 503" },
      });
      expect((await sendVerificationApprovedEmail("user@example.com", "Test")).success).toBe(false);
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it("does not report acceptance without a provider message ID", async () => {
      mockSend.mockResolvedValue({ data: null, error: null });
      expect((await sendVerificationApprovedEmail("user@example.com", "Test")).success).toBe(false);
    });

    it("uses separate keys for independent emails", async () => {
      await sendVerificationApprovedEmail("user@example.com", "Test");
      await sendVerificationApprovedEmail("user@example.com", "Test");
      expect(mockSend.mock.calls[0][1]).not.toEqual(mockSend.mock.calls[1][1]);
    });

    it("stops after three timeouts without leaking timers", async () => {
      vi.useFakeTimers();
      mockSend.mockImplementation(() => new Promise(() => {}));
      const pending = sendVerificationApprovedEmail("user@example.com", "Test");
      await vi.advanceTimersByTimeAsync(27_000);
      expect(await pending).toMatchObject({ success: false, error: "Email send timed out" });
      expect(mockSend).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("makes one attempt when asked for no retries (a run after a request's answer)", async () => {
      vi.useFakeTimers();
      mockSend.mockImplementation(() => new Promise(() => {}));
      const pending = sendPlatformNotice(
        "owner@example.invalid",
        "post_expired",
        "foundation-outbox/synthetic",
        undefined,
        undefined,
        { maxRetries: 0 }
      );
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await pending).toMatchObject({ success: false, error: "Email send timed out" });
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(["concurrent_idempotent_requests", "invalid_idempotent_request"])(
      "reports a repeated-request refusal (%s) as an unknown outcome, not a failure",
      async (name) => {
        mockSend.mockResolvedValue({
          data: null,
          error: { name, message: "Same idempotency key", statusCode: 409 },
        });
        const result = await sendPlatformNotice(
          "owner@example.invalid",
          "post_expired",
          "foundation-outbox/synthetic"
        );
        expect(result).toMatchObject({ success: false, outcomeUnknown: true });
        expect(mockSend).toHaveBeenCalledOnce();
      }
    );

    const lostAlert = {
      claim: "00000000-0000-4000-8000-0000000000a1",
      total: 3,
      items: [
        {
          source: "outbox" as const,
          id: "00000000-0000-4000-8000-00000000000b",
          kind: "payment_completed",
          attempts: 8,
          queued_at: "2026-11-25T08:00:00+00:00",
          last_error: "delivery_failed",
        },
        {
          source: "outbox" as const,
          id: "00000000-0000-4000-8000-00000000000c",
          kind: "post_kept",
          attempts: 8,
          queued_at: "2026-11-25T08:30:00+00:00",
          last_error: "outcome_unknown",
        },
      ],
    };

    it("alerts the support address about lost emails, keyed by the alert, without recipients", async () => {
      await sendLostEmailAlert(lostAlert);
      await sendLostEmailAlert(lostAlert);
      const [payload, options] = mockSend.mock.calls[0];
      expect(payload).toMatchObject({
        to: "support@verifymzansi.com",
        subject: expect.stringContaining("3 queued emails"),
        text: expect.stringContaining(
          "payment completed: 00000000-0000-4000-8000-00000000000b, queued 25 Nov 2026"
        ),
      });
      expect(payload.subject).toContain("(1 payment)");
      expect(payload.text).toContain("1 more is not listed here.");
      expect(payload.text).toContain("/admin/operations");
      expect(options.idempotencyKey).toBe("lost-email-alert/00000000-0000-4000-8000-0000000000a1");
      // The same alert gives the same email.
      expect(mockSend.mock.calls[1][1].idempotencyKey).toBe(options.idempotencyKey);
      expect(mockSend.mock.calls[1][0].text).toBe(payload.text);
    });

    it("counts every lost payment email in the subject, not only the listed ones", async () => {
      await sendLostEmailAlert({ ...lostAlert, total: 60, payments: 52 });
      expect(mockSend.mock.calls[0][0].subject).toContain("(52 payment)");
      await sendLostEmailAlert({ ...lostAlert, payments: 0 });
      expect(mockSend.mock.calls[1][0].subject).not.toContain("payment");
      // An alert made before the database counted them: the listed ones.
      await sendLostEmailAlert({ ...lostAlert, payments: null });
      expect(mockSend.mock.calls[2][0].subject).toContain("(1 payment)");
    });

    it("says how many more lost emails are not listed, in singular or plural", async () => {
      await sendLostEmailAlert({ ...lostAlert, total: 4 });
      expect(mockSend.mock.calls[0][0].text).toContain("2 more are not listed here.");
      await sendLostEmailAlert({ ...lostAlert, total: 2 });
      expect(mockSend.mock.calls[1][0].text).not.toContain("not listed here");
    });

    it("marks lost emails that may have been delivered in the alert", async () => {
      await sendLostEmailAlert(lostAlert);
      expect(mockSend.mock.calls[0][0].text).toContain(
        "post kept (may have been delivered): 00000000-0000-4000-8000-00000000000c"
      );
      expect(mockSend.mock.calls[0][0].html).toContain("may have been delivered");
    });

    const deadline = {
      itemId: "00000000-0000-4000-8000-0000000000d1",
      itemType: "fake_listing",
      severity: "high" as const,
      receivedAt: "2026-11-27T13:00:00+00:00",
      dueAt: "2026-12-01T13:00:00+00:00",
    };

    it("tells a staff member about a new report and its deadline, with only its type and reference", async () => {
      await sendStaffDeadlineEmail(
        "staff@example.invalid",
        "staff_report",
        "foundation-outbox/synthetic",
        deadline
      );
      const [payload, options] = mockSend.mock.calls[0];
      expect(options).toEqual({ idempotencyKey: "foundation-outbox/synthetic" });
      expect(payload.to).toBe("staff@example.invalid");
      expect(payload.subject).toBe(
        "VerifyMzansi staff: new report (fake listing, high priority), due 01 Dec 2026, 15:00"
      );
      expect(payload.text).toContain("Reference: VM-00000000-0000-4000-8000-0000000000D1");
      expect(payload.text).toContain("Received: 27 Nov 2026, 15:00");
      expect(payload.text).toContain("Deadline: 01 Dec 2026, 15:00");
      expect(payload.text).toContain("skipping weekends but not public holidays");
      expect(payload.text).toContain("/admin/reports");
    });

    it.each([
      ["staff_privacy_request", "privacy request", "/admin/dsar"],
      ["staff_appeal", "appeal", "/admin/governance/appeals/00000000-0000-4000-8000-0000000000d1"],
    ] as const)("links %s to its staff page", async (kind, noun, path) => {
      await sendStaffDeadlineEmail("staff@example.invalid", kind, "foundation-outbox/synthetic", {
        ...deadline,
        itemType: "access",
        severity: null,
      });
      const [payload] = mockSend.mock.calls[0];
      expect(payload.subject).toContain(`new ${noun} (access), due`);
      expect(payload.text).toContain(path);
      expect(payload.html).toContain(path);
    });

    it.each([
      ["an unknown type", { itemType: "Scam <b>" }],
      ["a missing deadline", { dueAt: "" }],
      ["a missing item", { itemId: "" }],
    ])("refuses a staff email with %s, sending nothing", async (_label, change) => {
      await expect(
        sendStaffDeadlineEmail("staff@example.invalid", "staff_report", "foundation-outbox/x", {
          ...deadline,
          ...change,
        })
      ).rejects.toThrow("Staff deadline details unavailable");
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("sends a staff operations email to every staff address with escaped content", async () => {
      await sendStaffOperationsEmail({
        to: ["owner@example.test", "deputy@example.test"],
        idempotencyKey: "payment-alert/synthetic",
        subject: "VerifyMzansi payment alert: 1 payment needs attention (wrong amount)",
        title: "A payment needs attention",
        intro: "The payment checks flagged the payment below.",
        sections: [
          { heading: "Wrong amount", rows: [["Payment number", "<b>id</b>"]] },
          { rows: [["Amount", "R 50.00"]] },
        ],
        closing: "Look it up.",
        reason: "Sent to the payment alert addresses.",
        tone: "warning",
      });
      const [payload, options] = mockSend.mock.calls[0];
      expect(payload.to).toEqual(["owner@example.test", "deputy@example.test"]);
      expect(options).toEqual({ idempotencyKey: "payment-alert/synthetic" });
      expect(payload.text).toBe(
        [
          "The payment checks flagged the payment below.",
          "Wrong amount\nPayment number: <b>id</b>",
          "Amount: R 50.00",
          "Look it up.",
        ].join("\n\n")
      );
      expect(payload.html).toContain("&lt;b&gt;id&lt;/b&gt;");
      expect(payload.html).not.toContain("<b>id</b>");
    });

    it("routes payment support to billing with an authenticated queue link", async () => {
      await sendSupportRequestNotification("payment_refund", "request-123");
      expect(mockSend.mock.calls[0][0]).toMatchObject({
        to: "billing@verifymzansi.com",
        text: expect.stringContaining("/admin/support"),
      });
    });

    it("acknowledges with a stable reference and category reply address", async () => {
      await sendSupportAcknowledgement("sender@example.com", "request-123", "privacy_popia");
      expect(mockSend.mock.calls[0][0]).toMatchObject({
        to: "sender@example.com",
        replyTo: "privacy@verifymzansi.com",
        text: expect.stringContaining("VM-REQUEST-123"),
      });
      expect(mockSend.mock.calls[0][1]).toEqual({ idempotencyKey: "support-ack/request-123" });
    });
    it("returns error when Resend responds with error", async () => {
      mockSend.mockResolvedValue({
        data: null,
        error: { message: "Invalid email" },
      });

      const result = await sendVerificationApprovedEmail("bad-email", "Test");

      expect(result.success).toBe(false);
      expect(result.error).toBe("Invalid email");
    });

    it("returns error when send throws", async () => {
      mockSend.mockRejectedValue(new Error("Network timeout"));

      const result = await sendVerificationApprovedEmail("user@example.com", "Test");

      expect(result.success).toBe(false);
      expect(result.error).toBe("Network timeout");
    });
  });
});
