import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  readFoundationServerSession,
  readFoundationPayment,
  readFoundationServicePayment,
  reconcileFoundationPayment,
} = vi.hoisted(() => ({
  readFoundationServerSession: vi.fn(),
  readFoundationPayment: vi.fn(),
  readFoundationServicePayment: vi.fn(),
  reconcileFoundationPayment: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-session", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readFoundationServerSession,
}));
vi.mock("@/lib/foundation/billing-runtime", () => ({
  paymentCheckFailureReason: () => "provider_unavailable",
  readFoundationPayment,
  readFoundationServicePayment,
  reconcileFoundationPayment,
}));
vi.mock("@/lib/foundation/service-api", () => ({ createFoundationServiceApi: () => service }));

import { FoundationServerSessionError } from "@/lib/foundation/server-session";
import { resolveCurrentUserPaymentStatus } from "./resolve-payment-status";

const PAYMENT_ID = "550e8400-e29b-41d4-a716-446655440000";
const REFERENCE = "0123456789abcdef0123456789abcdef";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const api = { rpc: vi.fn() };
const service = { service: true };

describe("resolveCurrentUserPaymentStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readFoundationServerSession.mockResolvedValue({ api, user: { id: OWNER_ID } });
  });

  it("returns missing for an absent or malformed payment id without a read", async () => {
    await expect(resolveCurrentUserPaymentStatus(undefined)).resolves.toBe("missing");
    await expect(resolveCurrentUserPaymentStatus("not-a-payment")).resolves.toBe("missing");
    expect(readFoundationServerSession).not.toHaveBeenCalled();
  });

  it("reads the caller's own payment and keeps funds and access apart", async () => {
    readFoundationPayment.mockResolvedValue({
      status: "complete",
      fulfillment_status: "fulfilled",
    });
    await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID)).resolves.toBe("complete");
    expect(readFoundationPayment).toHaveBeenCalledExactlyOnceWith(api, PAYMENT_ID);

    readFoundationPayment.mockResolvedValue({ status: "complete", fulfillment_status: "pending" });
    await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID)).resolves.toBe("needs_reconciliation");

    readFoundationPayment.mockResolvedValue(null);
    await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID)).resolves.toBe("missing");
  });

  it("returns missing when signed out and pending when the read fails", async () => {
    readFoundationServerSession.mockRejectedValueOnce(new FoundationServerSessionError(401));
    await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID)).resolves.toBe("missing");

    readFoundationPayment.mockRejectedValueOnce(new Error("down"));
    await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID)).resolves.toBe("pending");
  });

  describe("Ozow cancel return without our payment id", () => {
    const stored = (status: string) => ({
      id: PAYMENT_ID,
      owner_id: OWNER_ID,
      status,
      provider_request_id: "ozow-request-1",
    });

    it("refuses a malformed reference without any read", async () => {
      for (const reference of ["", "not-a-reference", `${REFERENCE}0`, "g".repeat(32)])
        await expect(resolveCurrentUserPaymentStatus(undefined, reference)).resolves.toBe(
          "missing"
        );
      expect(readFoundationServerSession).not.toHaveBeenCalled();
      expect(readFoundationServicePayment).not.toHaveBeenCalled();
    });

    it("finds the member's pending payment by reference and checks it with Ozow once", async () => {
      readFoundationServicePayment.mockResolvedValue(stored("pending"));
      readFoundationPayment.mockResolvedValue({
        status: "failed",
        fulfillment_status: "unfulfilled",
      });
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("failed");
      expect(readFoundationServicePayment).toHaveBeenCalledExactlyOnceWith(service, {
        reference: REFERENCE,
      });
      expect(reconcileFoundationPayment).toHaveBeenCalledExactlyOnceWith(PAYMENT_ID, service);
      expect(readFoundationPayment).toHaveBeenCalledExactlyOnceWith(api, PAYMENT_ID);
    });

    it("does not check a payment that is no longer pending", async () => {
      readFoundationServicePayment.mockResolvedValue(stored("expired"));
      readFoundationPayment.mockResolvedValue({
        status: "expired",
        fulfillment_status: "unfulfilled",
      });
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("expired");
      expect(reconcileFoundationPayment).not.toHaveBeenCalled();
    });

    it("keeps the stored state when the check with Ozow fails", async () => {
      readFoundationServicePayment.mockResolvedValue(stored("pending"));
      reconcileFoundationPayment.mockRejectedValueOnce(new Error("down"));
      readFoundationPayment.mockResolvedValue({
        status: "pending",
        fulfillment_status: "unfulfilled",
      });
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("pending");
      expect(readFoundationPayment).toHaveBeenCalledOnce();
    });

    it("never reveals or checks another member's payment", async () => {
      readFoundationServicePayment.mockResolvedValue({
        ...stored("pending"),
        owner_id: PAYMENT_ID,
      });
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("missing");
      readFoundationServicePayment.mockResolvedValue(null);
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("missing");
      expect(reconcileFoundationPayment).not.toHaveBeenCalled();
      expect(readFoundationPayment).not.toHaveBeenCalled();
    });

    it("uses our payment id when present and ignores the reference", async () => {
      readFoundationPayment.mockResolvedValue({
        status: "pending",
        fulfillment_status: "unfulfilled",
      });
      await expect(resolveCurrentUserPaymentStatus(PAYMENT_ID, REFERENCE)).resolves.toBe("pending");
      expect(readFoundationServicePayment).not.toHaveBeenCalled();
      expect(reconcileFoundationPayment).not.toHaveBeenCalled();
    });

    it("returns missing for a signed-out return", async () => {
      readFoundationServerSession.mockRejectedValueOnce(new FoundationServerSessionError(401));
      await expect(resolveCurrentUserPaymentStatus(undefined, REFERENCE)).resolves.toBe("missing");
      expect(readFoundationServicePayment).not.toHaveBeenCalled();
    });
  });
});
