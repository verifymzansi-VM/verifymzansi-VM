/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { run, schedule } = vi.hoisted(() => ({
  run: vi.fn(async () => ({ claimed: 0 })),
  schedule: vi.fn(),
}));
vi.mock("./operation-jobs", () => ({ runFoundationOperationJobs: run }));
vi.mock("../utils/background-task", () => ({ scheduleBackgroundTask: schedule }));
// src/test/setup.ts mocks this module for every other test.
vi.unmock("./send-queued-emails");

import { SEND_SOON_SPACING_MS, sendQueuedEmailsSoon } from "./send-queued-emails";

describe("sendQueuedEmailsSoon", () => {
  it("runs the emails after an answered request, at most once per window, never for a refusal", () => {
    const at = 1_000_000_000;
    const refused = new Response(null, { status: 403 });
    expect(sendQueuedEmailsSoon(refused, at)).toBe(refused);
    expect(run).not.toHaveBeenCalled();

    const ok = Response.json({ success: true });
    expect(sendQueuedEmailsSoon(ok, at)).toBe(ok);
    expect(run).toHaveBeenCalledExactlyOnceWith(undefined, undefined, {
      scope: "emails",
      afterResponse: true,
    });
    expect(schedule).toHaveBeenCalledOnce();
    expect(schedule.mock.calls[0]![1]).toBe("queued emails");

    sendQueuedEmailsSoon(Response.json({}), at + SEND_SOON_SPACING_MS - 1);
    expect(run).toHaveBeenCalledOnce();
    sendQueuedEmailsSoon(Response.json({}), at + SEND_SOON_SPACING_MS);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
