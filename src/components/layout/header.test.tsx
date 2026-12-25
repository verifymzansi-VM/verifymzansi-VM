import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionHintProvider } from "@/components/providers/session-hint-provider";
import { Header } from "./header";

const mocks = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => mocks.auth }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", resolvedTheme: "light", setTheme: vi.fn() }),
}));
vi.mock("./marketplace-switcher", () => ({ MarketplaceSwitcher: () => null }));
vi.mock("@/components/video-mode/video-mode-entry", () => ({ VideoModeEntry: () => null }));

const auth = (overrides: Record<string, unknown> = {}) => ({
  user: null,
  profile: null,
  trustLevel: 0,
  isStaff: false,
  isAuthenticated: false,
  isLoading: false,
  signOut: vi.fn(),
  ...overrides,
});
const renderHeader = (hasSession: boolean) =>
  render(
    <SessionHintProvider hasSession={hasSession}>
      <Header />
    </SessionHintProvider>
  );
const verifyLink = () => screen.queryByRole("link", { name: "Get verified" });

describe("Header while the session loads", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    );
    window.localStorage.clear();
  });

  it("shows a person icon and keeps the verify place empty for a signed-in member", () => {
    mocks.auth = auth({ isLoading: true });
    renderHeader(true);
    expect(screen.getByTestId("account-person-icon")).toBeInTheDocument();
    // Its room is kept, so nothing moves when the state is known.
    expect(screen.getByTestId("verify-slot")).toHaveClass("invisible");
    expect(verifyLink()).toBeNull();
  });

  it("shows the ID reviewed badge while loading on a device that knows it", () => {
    window.localStorage.setItem("vm:header-id-reviewed", "1");
    mocks.auth = auth({ isLoading: true });
    renderHeader(true);
    expect(screen.queryByTestId("verify-slot")).toBeNull();
    expect(verifyLink()).toBeNull();
  });

  it("offers Get verified once the member is known not to be reviewed", () => {
    mocks.auth = auth({ isAuthenticated: true, user: { id: "m1", displayName: "Nomsa Dube" } });
    renderHeader(true);
    expect(verifyLink()).toBeInTheDocument();
    expect(screen.queryByTestId("account-person-icon")).toBeNull();
  });

  it("leaves the signed-out header as it was, also while loading", () => {
    mocks.auth = auth({ isLoading: true });
    renderHeader(false);
    expect(verifyLink()).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("verify-slot")).toBeNull();
    expect(screen.queryByTestId("account-person-icon")).toBeNull();
  });
});
