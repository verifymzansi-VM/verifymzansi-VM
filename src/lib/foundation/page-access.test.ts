import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  type FoundationAccountContext,
  FoundationAccountContextError,
  readFoundationAccountContext,
} from "./account-context";
import { createFoundationRequestCaller, FoundationSessionError } from "./request-api";
import { checkFoundationPageAccess } from "./page-access";
import { readMyRestrictionStatus } from "./enforcement";

vi.mock("server-only", () => ({}));
vi.mock("./runtime-connection", () => ({ readFoundationRuntimeConnection: () => ({}) }));
vi.mock("./request-api", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createFoundationRequestCaller: vi.fn(),
}));
vi.mock("./account-context", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readFoundationAccountContext: vi.fn(),
}));
vi.mock("./enforcement", () => ({ readMyRestrictionStatus: vi.fn() }));
const id = "00000000-0000-4000-8000-000000000001";
const base = {
  account_id: id,
  phone: "+27820000000",
  staff: null,
} as FoundationAccountContext;
const call = vi.mocked(createFoundationRequestCaller);
const read = vi.mocked(readFoundationAccountContext);
const status = vi.mocked(readMyRestrictionStatus);
beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({ accountId: id, api: {} } as Awaited<
    ReturnType<typeof createFoundationRequestCaller>
  >);
  read.mockResolvedValue(base);
  status.mockResolvedValue(null);
});
const request = (path: string, cookie?: string) =>
  new NextRequest("https://verifymzansi.com" + path, cookie ? { headers: { cookie } } : {});
function privateResponse(response: Response) {
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
}
it("rejects an old-project cookie and preserves the intended page in a same-origin login redirect", async () => {
  call.mockRejectedValue(new FoundationSessionError(401));
  const response = await checkFoundationPageAccess(
    request("/dashboard?tab=posts", "sb-tnygdgormnofpgjknlhr-auth-token=source"),
    false
  );
  const location = new URL(response.headers.get("location")!);
  expect(location.origin).toBe("https://verifymzansi.com");
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("returnUrl")).toBe("/dashboard?tab=posts");
  expect(read).not.toHaveBeenCalled();
  privateResponse(response);
});
it("leaves sign-in available when there is no London session", async () => {
  call.mockRejectedValue(new FoundationSessionError(401));
  expect(
    (await checkFoundationPageAccess(request("/login"), true)).headers.get("x-middleware-next")
  ).toBe("1");
});
it("forwards every refreshed chunk and deletion both downstream and to the browser", async () => {
  call.mockImplementation(async (_, cookies) => {
    await cookies.setAll(
      [
        {
          name: "sb-gntzjtuncsyefujajmjy-auth-token.0",
          value: "new-chunk",
          options: { secure: true, path: "/" },
        },
        {
          name: "sb-gntzjtuncsyefujajmjy-auth-token.1",
          value: "",
          options: { path: "/", maxAge: 0 },
        },
      ],
      {}
    );
    return { accountId: id, api: {} } as Awaited<ReturnType<typeof createFoundationRequestCaller>>;
  });
  const incoming = request("/dashboard", "sb-gntzjtuncsyefujajmjy-auth-token.1=obsolete");
  const response = await checkFoundationPageAccess(incoming, false);
  expect(incoming.cookies.get("sb-gntzjtuncsyefujajmjy-auth-token.0")?.value).toBe("new-chunk");
  expect(response.headers.get("x-middleware-request-cookie")).toContain("new-chunk");
  expect(response.cookies.get("sb-gntzjtuncsyefujajmjy-auth-token.1")?.value).toBe("");
  expect(response.cookies.get("sb-gntzjtuncsyefujajmjy-auth-token.0")?.secure).toBe(true);
  privateResponse(response);
});
it("ignores a stale phone hint and routes only missing verified phones to completion", async () => {
  read.mockResolvedValue({ ...base, phone: null });
  const response = await checkFoundationPageAccess(
    request("/post?area=market", "x-phone-ok=1"),
    false
  );
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname).toBe("/dashboard/complete-profile");
  expect(location.searchParams.get("returnUrl")).toBe("/post?area=market");
  expect(
    (await checkFoundationPageAccess(request("/dashboard/complete-profile"), false)).headers.get(
      "x-middleware-next"
    )
  ).toBe("1");
});
it("does not send an unready staff account into the admin area", async () => {
  read.mockResolvedValue({
    ...base,
    staff: { role: "admin", can_access: false, assigned_capabilities: ["queue:view"] },
  });
  const response = await checkFoundationPageAccess(request("/admin/moderation"), false);
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname).toBe("/staff/two-step");
  expect(location.searchParams.get("next")).toBe("/admin/moderation");
  const api = await checkFoundationPageAccess(request("/api/admin/users"), false);
  expect(api.status).toBe(403);
  // Staff screens read this answer and send the person to the two-step page.
  expect(await api.json()).toEqual({
    error: "Verify with your authenticator app to continue.",
    code: "mfa_required",
    verifyUrl: "/staff/two-step",
    redirectUrl: "/staff/two-step",
  });
  privateResponse(api);
  // The staff routes under /api/foundation/staff give the same answer.
  const foundationApi = await checkFoundationPageAccess(
    request("/api/foundation/staff/partners"),
    false
  );
  expect(foundationApi.status).toBe(403);
  expect((await foundationApi.json()).code).toBe("mfa_required");
  expect(
    (await checkFoundationPageAccess(request("/staff/two-step"), false)).headers.get(
      "x-middleware-next"
    )
  ).toBe("1");
});
it.each(["moderator", "governor", "admin"] as const)(
  "accepts the canonical ready %s role without legacy role aliases",
  async (role) => {
    read.mockResolvedValue({
      ...base,
      staff: { role, can_access: true, assigned_capabilities: ["queue:view"] },
    });
    expect(
      (await checkFoundationPageAccess(request("/admin"), false)).headers.get("x-middleware-next")
    ).toBe("1");
  }
);
it("refuses an ordinary account access to staff setup and admin APIs", async () => {
  expect(
    (await checkFoundationPageAccess(request("/staff/two-step"), false)).headers.get("location")
  ).toBe("https://verifymzansi.com/dashboard");
  expect((await checkFoundationPageAccess(request("/api/admin"), false)).status).toBe(403);
  expect(
    (await checkFoundationPageAccess(request("/api/foundation/staff/costs"), false)).status
  ).toBe(403);
});
it.each([
  [new FoundationSessionError(401), 401],
  [new FoundationSessionError(503), 503],
  [new Error("transport unavailable"), 503],
] as const)("fails closed on protected APIs for %s", async (error, status) => {
  call.mockRejectedValue(error);
  const response = await checkFoundationPageAccess(request("/api/account"), false);
  expect(response.status).toBe(status);
  privateResponse(response);
});
it("refuses revoked or suspended accounts even when the Auth session itself verifies", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden"));
  expect((await checkFoundationPageAccess(request("/api/account"), false)).status).toBe(403);
  expect(
    (await checkFoundationPageAccess(request("/dashboard"), false)).headers.get("location")
  ).toBe("https://verifymzansi.com/error?reason=forbidden");
});
it("routes confirmed bans to the original page and keeps protected APIs closed", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden"));
  status.mockResolvedValue({ account_id: id, status: "banned", ends_at: null });
  expect(
    (await checkFoundationPageAccess(request("/dashboard"), false)).headers.get("location")
  ).toBe("https://verifymzansi.com/banned");
  expect(
    (await checkFoundationPageAccess(request("/banned"), false)).headers.get("x-middleware-next")
  ).toBe("1");
  expect((await checkFoundationPageAccess(request("/api/content"), false)).status).toBe(403);
  expect(
    (await checkFoundationPageAccess(request("/appeals/new"), false)).headers.get(
      "x-middleware-next"
    )
  ).toBe("1");
  const appeal = new NextRequest("https://verifymzansi.com/api/appeals", { method: "POST" });
  expect((await checkFoundationPageAccess(appeal, false)).headers.get("x-middleware-next")).toBe(
    "1"
  );
  expect((await checkFoundationPageAccess(request("/api/appeals"), false)).status).toBe(403);
});
it("uses the canonical suspension date and only allows the original suspension landing", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden"));
  const ends = "2026-11-10T11:00:00Z";
  status.mockResolvedValue({ account_id: id, status: "suspended", ends_at: ends });
  const response = await checkFoundationPageAccess(request("/post?until=spoofed"), false);
  const target = new URL(response.headers.get("location")!);
  expect(target.pathname).toBe("/dashboard");
  expect(target.searchParams.get("suspended")).toBe("true");
  expect(target.searchParams.get("until")).toBe(ends);
  expect(
    (await checkFoundationPageAccess(request(target.pathname + target.search), false)).headers.get(
      "x-middleware-next"
    )
  ).toBe("1");
  expect((await checkFoundationPageAccess(request("/api/account"), false)).status).toBe(403);
});
it("rejects an inconsistent account response instead of displaying another account", async () => {
  read.mockResolvedValue({ ...base, account_id: "00000000-0000-4000-8000-000000000002" });
  expect((await checkFoundationPageAccess(request("/api/account"), false)).status).toBe(503);
});
it("sends a session the database asks for the second sign-in step to the member two-step page", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden", "code"));
  const page = await checkFoundationPageAccess(request("/dashboard/posts?tab=live"), false);
  const location = new URL(page.headers.get("location")!);
  expect(location.pathname).toBe("/account/two-step");
  expect(location.searchParams.get("next")).toBe("/dashboard/posts?tab=live");
  expect(location.searchParams.has("setup")).toBe(false);
  expect(status).not.toHaveBeenCalled();
  privateResponse(page);

  read.mockRejectedValue(new FoundationAccountContextError("forbidden", "setup"));
  const setup = new URL(
    (await checkFoundationPageAccess(request("/dashboard"), false)).headers.get("location")!
  );
  expect(setup.searchParams.get("setup")).toBe("1");
  expect(setup.searchParams.get("next")).toBe("/dashboard");

  const api = await checkFoundationPageAccess(request("/api/dashboard/stats"), false);
  expect(api.status).toBe(403);
  expect(await api.json()).toEqual({
    error: "Set up an authenticator app to continue.",
    code: "second_step_required",
    verifyUrl: "/account/two-step?next=%2Fdashboard&setup=1",
    redirectUrl: "/account/two-step?next=%2Fdashboard&setup=1",
  });
  // Sign-in pages stay usable, so the person can sign in as someone else.
  expect(
    (await checkFoundationPageAccess(request("/login"), true)).headers.get("x-middleware-next")
  ).toBe("1");
});
it("sends staff without the second step to the member two-step page and back to the staff page", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden", "code"));
  const admin = new URL(
    (await checkFoundationPageAccess(request("/admin/moderation"), false)).headers.get("location")!
  );
  expect(admin.pathname).toBe("/account/two-step");
  expect(admin.searchParams.get("next")).toBe("/admin/moderation");
  const staffPage = new URL(
    (
      await checkFoundationPageAccess(request("/staff/two-step?next=/admin/dsar"), false)
    ).headers.get("location")!
  );
  expect(staffPage.searchParams.get("next")).toBe("/admin/dsar");
  // Staff screens keep their own answer and its two-step link.
  const api = await checkFoundationPageAccess(request("/api/admin/users"), false);
  expect(api.status).toBe(403);
  expect((await api.json()).code).toBe("mfa_required");
});
it("lets the member two-step page through with a signed-in session only", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden", "setup"));
  const response = await checkFoundationPageAccess(request("/account/two-step?setup=1"), false);
  expect(response.headers.get("x-middleware-next")).toBe("1");
  expect(read).not.toHaveBeenCalled();
  privateResponse(response);
  call.mockRejectedValue(new FoundationSessionError(401));
  const signedOut = new URL(
    (await checkFoundationPageAccess(request("/account/two-step"), false)).headers.get("location")!
  );
  expect(signedOut.pathname).toBe("/login");
});
it("asks a restricted account for the second step before showing its restriction", async () => {
  read.mockRejectedValue(new FoundationAccountContextError("forbidden"));
  status.mockRejectedValue(new FoundationAccountContextError("forbidden", "code"));
  const location = new URL(
    (await checkFoundationPageAccess(request("/dashboard"), false)).headers.get("location")!
  );
  expect(location.pathname).toBe("/account/two-step");
  expect(location.searchParams.get("next")).toBe("/dashboard");
});
