/** @vitest-environment jsdom */
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { fetchPostingAllowance } from "./posting-allowance-client";
const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({ auth: { getUser } }),
}));
const owner = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const account = (id: string) => ({ data: { user: { id } }, error: null });
const body = (id = owner) => ({
  posting: {
    account_id: id,
    profile_exists: true,
    capacity: 0,
    used: 0,
    creation_remaining: 0,
    max_photos: 10,
    max_videos: 1,
    tier: "free",
    trial_ends_at: null,
    trial_used: false,
    package_running: false,
    trial_offer: {
      eligible: true,
      sevenDayAvailable: true,
      thirtyDayAvailable: true,
      remaining: null,
      launchEnabled: true,
      shortDays: 7,
      longDays: 30,
    },
  },
  catalogue: { plans: [], addons: [] },
});
const fetcher = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetcher);
  getUser.mockResolvedValue(account(owner));
  fetcher.mockImplementation(async () => Response.json(body()));
});
afterEach(() => vi.unstubAllGlobals());
it("reads the current self-only API without old table reads or account parameters", async () => {
  expect((await fetchPostingAllowance("PROMOTIONS_EVENTS")).account_id).toBe(owner);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/billing/allowance?area=PROMOTIONS_EVENTS", {
    cache: "no-store",
    credentials: "same-origin",
  });
});
it("rejects another account's reply and an account switch during a read", async () => {
  fetcher.mockImplementationOnce(async () => Response.json(body(other)));
  await expect(fetchPostingAllowance("MZANSI_MARKET")).rejects.toThrow("not_authenticated");
  getUser.mockResolvedValueOnce(account(owner)).mockResolvedValueOnce(account(other));
  await expect(fetchPostingAllowance("MZANSI_MARKET")).rejects.toThrow("not_authenticated");
});
it("does not reuse another caller's cached allowance or fabricate success on failure", async () => {
  await fetchPostingAllowance("MZANSI_MARKET");
  getUser.mockResolvedValue(account(other));
  fetcher.mockImplementationOnce(async () => Response.json(body(other)));
  expect((await fetchPostingAllowance("MZANSI_MARKET")).account_id).toBe(other);
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));
  await expect(fetchPostingAllowance("MZANSI_MARKET")).rejects.toThrow("failed");
});
it("shares one running read per account and area, and keeps nothing once it settles", async () => {
  let answer!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const first = fetchPostingAllowance("MZANSI_MARKET");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  // Another area is its own read; the same area joins the one running.
  await fetchPostingAllowance("MZANSI_BUSINESS");
  expect(fetcher).toHaveBeenCalledTimes(2);
  const second = fetchPostingAllowance("MZANSI_MARKET");
  await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(4));
  answer(Response.json(body()));
  expect(await second).toBe(await first);
  expect(fetcher).toHaveBeenCalledTimes(2);
  await fetchPostingAllowance("MZANSI_MARKET");
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("never shares a running read with another account", async () => {
  let answerFirst!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
  const first = fetchPostingAllowance("MZANSI_MARKET");
  const firstResult = expect(first).rejects.toThrow("not_authenticated");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  getUser.mockResolvedValue(account(other));
  fetcher.mockImplementationOnce(async () => Response.json(body(other)));
  expect((await fetchPostingAllowance("MZANSI_MARKET")).account_id).toBe(other);
  expect(fetcher).toHaveBeenCalledTimes(2);
  answerFirst(Response.json(body()));
  await firstResult;
});
it("calls a dropped connection a failure, not a sign-out", async () => {
  getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { name: "AuthRetryableFetchError" },
  });
  await expect(fetchPostingAllowance("MZANSI_MARKET")).rejects.toThrow("failed");
  getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { name: "AuthSessionMissingError" },
  });
  await expect(fetchPostingAllowance("MZANSI_MARKET")).rejects.toThrow("not_authenticated");
});
