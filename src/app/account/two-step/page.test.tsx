import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FoundationSessionError, readFoundationRequestCaller } from "@/lib/foundation/request-api";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import MemberTwoStepPage from "./page";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [] }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-api", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readFoundationRequestCaller: vi.fn(),
}));
vi.mock("@/components/shared/brand-logo", () => ({ BrandLogo: () => null }));
vi.mock("@/components/auth/two-step-client", () => ({
  TwoStepClient: ({ next, verifiedFactorId }: { next: string; verifiedFactorId?: string }) => (
    <p>
      client returns to {next}
      {verifiedFactorId ? ` with app ${verifiedFactorId}` : ""}
    </p>
  ),
}));

const caller = vi.mocked(readFoundationRequestCaller);
const signedIn = (factors: unknown[]) =>
  caller.mockResolvedValue({ user: { factors } } as unknown as Awaited<
    ReturnType<typeof readFoundationRequestCaller>
  >);
const page = async (params: Record<string, string | string[]>) =>
  render(await MemberTwoStepPage({ searchParams: Promise.resolve(params) }));

describe("member two-step page", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks an account that must have an app to set one up, with no way to skip it", async () => {
    signedIn([]);
    await page({ next: "/dashboard/organisation/abc", setup: "1" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Two-step sign-in");
    expect(screen.getByText("Your account needs an authenticator app.")).toBeInTheDocument();
    expect(screen.getByText("client returns to /dashboard/organisation/abc")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Not now" })).toBeNull();
    expect(screen.queryByText(/Lost your authenticator app\?/)).toBeNull();
  });

  it("offers optional setup with a way back to the page asked for", async () => {
    signedIn([{ factor_type: "totp", status: "unverified" }]);
    await page({ next: "/dashboard/profile#account" });
    expect(
      screen.getByText("Ask for a code from an authenticator app when you sign in.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute(
      "href",
      "/dashboard/profile#account"
    );
  });

  it("asks for the code when the account has an app, even if setup was asked", async () => {
    signedIn([{ id: "factor-1", factor_type: "totp", status: "verified" }]);
    await page({ next: "/admin/dsar", setup: "1" });
    expect(screen.getByText("Enter the code from your authenticator app.")).toBeInTheDocument();
    // The code box needs no second read in the browser.
    expect(screen.getByText("client returns to /admin/dsar with app factor-1")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Not now" })).toBeNull();
    expect(screen.getByText(/Lost your authenticator app\?/)).toHaveTextContent(
      `Lost your authenticator app? Email ${SUPPORT_CONTACT_EMAIL} and we will help you get back in.`
    );
    expect(screen.getByRole("link", { name: SUPPORT_CONTACT_EMAIL })).toHaveAttribute(
      "href",
      `mailto:${SUPPORT_CONTACT_EMAIL}`
    );
  });

  it.each([
    [{ next: "https://evil.example/" }],
    [{ next: ["/dashboard/posts", "/admin"] }],
    [{ next: "//evil.example/x" }],
    [{}],
  ])("returns only to a page on this site, else the dashboard %#", async (params) => {
    signedIn([]);
    await page(params);
    expect(screen.getByText("client returns to /dashboard")).toBeInTheDocument();
  });

  it("sends a signed-out visitor to sign in and back here", async () => {
    caller.mockRejectedValue(new FoundationSessionError(401));
    await expect(page({ next: "/dashboard", setup: "1" })).rejects.toThrow(
      `redirect:/login?returnUrl=${encodeURIComponent("/account/two-step?next=%2Fdashboard&setup=1")}`
    );
    caller.mockRejectedValue(new FoundationSessionError(503));
    await expect(page({})).rejects.toThrow("redirect:/error?reason=unavailable");
  });
});
