import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// Remove inherited live provider authority before application modules load.
// Absence (rather than an empty string) preserves optional-config validation;
// provider-specific tests explicitly supply their own synthetic credentials.
for (const key of [
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ACCESS_TOKEN",
  "CLOUDFLARE_API_TOKEN",
  "FOUNDATION_SUPABASE_URL",
  "FOUNDATION_PROJECT_REF",
  "FOUNDATION_SUPABASE_PUBLISHABLE_KEY",
  "FOUNDATION_SUPABASE_SECRET_KEY",
  "FOUNDATION_PHONE_OTP_KEY",
  "FOUNDATION_PASSWORD_AUTH_MODE",
  "FOUNDATION_REGISTRATION_ENABLED",
  "FOUNDATION_AUTH_CALLBACK_ENABLED",
  "FOUNDATION_RECOVERY_ENABLED",
  "INTERNAL_JOBS_SECRET",
  "OPS_JOBS_SECRET",
  "KYC_WEBHOOK_SECRET",
  "OTP_RATE_LIMITER_URL",
  "RATE_LIMITER_API_KEY",
  "RESEND_API_KEY",
]) {
  delete process.env[key];
}

// Mock out `server-only` so server modules can be imported in jsdom tests
vi.mock("server-only", () => ({}));

// Staff MFA is enforced on every back-office API route. Route tests default to
// a session that satisfies it; src/lib/auth/staff-mfa-guard.test.ts and the
// step-up assertions in route tests cover the real behaviour.
vi.mock("@/lib/auth/staff-mfa-guard", () => ({
  checkStaffApiMfa: vi.fn(async () => null),
}));

// A successful change starts a background email run after its answer. Route
// tests default to none (it would use their mocked database calls);
// src/lib/foundation/send-queued-emails.test.ts covers the real one.
vi.mock("@/lib/foundation/send-queued-emails", () => ({
  SEND_SOON_SPACING_MS: 15_000,
  sendQueuedEmailsSoon: vi.fn((response: Response) => response),
}));

// Queue screens read claims from the foundation. Page tests default to no
// claims; src/lib/services/queue-claims.test.ts covers the real reads.
vi.mock("@/lib/services/queue-claims", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getClaimsForItems: vi.fn(async () => ({})),
  countMyClaims: vi.fn(async () => 0),
  getMyClaimedItems: vi.fn(async () => []),
}));

// jsdom cannot load media, so the picked-video format check would wait for its
// timeout. Tests default to a showable video; src/lib/media/video-decode-client.test.ts
// covers the real check, and media-upload tests override it per case.
vi.mock("@/lib/media/video-decode-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  canBrowserShowVideo: vi.fn(async () => true),
}));

// Mock next/font/google — the font loader only runs at Next.js build time;
// under vitest it returns undefined unless mocked.
vi.mock("next/font/google", () => {
  const createFont = () => () => ({
    className: "mocked-font",
    variable: "mocked-font-variable",
    style: { fontFamily: "mocked-font" },
  });
  return new Proxy(
    {},
    {
      get: () => createFont(),
    }
  );
});
vi.mock("next/font/local", () => ({
  default: () => ({
    className: "mocked-font",
    variable: "mocked-font-variable",
    style: { fontFamily: "mocked-font" },
  }),
}));

// Polyfill IntersectionObserver for jsdom (not available in jsdom by default)
if (typeof globalThis.IntersectionObserver === "undefined") {
  globalThis.IntersectionObserver = class IntersectionObserver {
    readonly root: Element | null = null;
    readonly rootMargin: string = "";
    readonly thresholds: ReadonlyArray<number> = [];
    constructor(private callback: IntersectionObserverCallback) {}
    observe() {
      // Immediately trigger as visible in tests
      this.callback(
        [{ isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry],
        this as unknown as globalThis.IntersectionObserver
      );
    }
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });

  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
}

if (typeof HTMLMediaElement !== "undefined") {
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    value: vi.fn().mockResolvedValue(undefined),
    writable: true,
    configurable: true,
  });

  Object.defineProperty(HTMLMediaElement.prototype, "pause", {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });

  Object.defineProperty(HTMLMediaElement.prototype, "load", {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });
}
