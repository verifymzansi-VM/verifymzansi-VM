/** @vitest-environment node */
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ note: vi.fn(async () => true), send: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../monitoring/cost-alerts", () => ({ noteSignInEmailLimit: mocks.note }));
vi.mock("../services/email", () => ({ sendStaffOperationsEmail: mocks.send }));

import { reachedAuthEmailLimit } from "./auth-email-limit";

const code = "over_email_send_rate_limit";
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  mocks.note.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

it("alerts staff when the hourly total of emails is reached", async () => {
  expect(reachedAuthEmailLimit({ code, message: "email rate limit exceeded" }, "recovery")).toBe(
    true
  );
  await vi.waitFor(() => expect(mocks.note).toHaveBeenCalledWith(expect.any(Date), mocks.send));
});

it("does not alert when one address asked twice within a minute", async () => {
  const message = "For security purposes, you can only request this after 42 seconds.";
  expect(reachedAuthEmailLimit({ code, message }, "registration")).toBe(true);
  await settled();
  expect(mocks.note).not.toHaveBeenCalled();
});

it("ignores every other refusal", async () => {
  expect(reachedAuthEmailLimit({ code: "over_request_rate_limit" }, "registration")).toBe(false);
  await settled();
  expect(mocks.note).not.toHaveBeenCalled();
});
