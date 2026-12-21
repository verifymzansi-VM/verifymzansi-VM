import { renderToStaticMarkup } from "react-dom/server";
import { runInNewContext } from "node:vm";
import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue({
    get: vi.fn((name: string) => {
      if (name === "x-nonce") return "nonce-123";
      if (name === "x-csrf-token") return "a".repeat(64);
      return null;
    }),
  }),
  cookies: vi.fn().mockResolvedValue({ getAll: () => [] }),
}));

vi.mock("next/font/google", () => ({
  Source_Serif_4: () => ({
    className: "source-serif",
    variable: "--font-display",
    style: {},
  }),
  Plus_Jakarta_Sans: () => ({ className: "jakarta", variable: "--font-body", style: {} }),
}));

vi.mock("@/components/providers/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/components/providers/public-runtime-config", () => ({
  PublicRuntimeConfigBridge: () => <div data-testid="runtime-config" />,
}));

vi.mock("@/components/layout/desktop-page-shell", () => ({
  DesktopPageShell: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/components/ui/toaster", () => ({
  Toaster: () => <div data-testid="toaster" />,
}));

vi.mock("@/components/service-worker-registrar", () => ({
  ServiceWorkerRegistrar: () => <div data-testid="service-worker-registrar" />,
}));

// The "Launching soon" pop-up's switch, turned on and off per test.
const prelaunch = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/lib/prelaunch-banner", () => ({
  get PRELAUNCH_BANNER_ENABLED() {
    return prelaunch.enabled;
  },
}));

import RootLayout from "./layout";
import { headers } from "next/headers";

describe("RootLayout", () => {
  it.each([
    { saved: null, systemDark: true, expected: "dark" },
    { saved: null, systemDark: false, expected: "light" },
    { saved: "system", systemDark: true, expected: "dark" },
    { saved: "light", systemDark: true, expected: "light" },
    { saved: "dark", systemDark: false, expected: "dark" },
    { saved: "blocked", systemDark: true, expected: "dark" },
  ])(
    "applies $expected before the streamed body ($saved, OS dark: $systemDark)",
    async ({ saved, systemDark, expected }) => {
      const markup = renderToStaticMarkup(await RootLayout({ children: <div>Content</div> }));
      const head = new DOMParser().parseFromString(markup, "text/html").head;
      const bootstrap = head.querySelector("script#theme-bootstrap");

      expect(bootstrap).not.toBeNull();
      expect(bootstrap?.getAttribute("nonce")).toBe("nonce-123");
      expect(bootstrap?.getAttribute("data-cfasync")).toBe("false");
      expect(head.querySelector("style")?.getAttribute("nonce")).toBe("nonce-123");

      const root = document.createElement("html");
      root.classList.add("font-class");
      // No body or React hydration exists yet, as during a streamed response.
      runInNewContext(bootstrap!.textContent!, {
        document: { documentElement: root },
        localStorage: {
          getItem: () => {
            if (saved === "blocked") throw new Error("Storage unavailable");
            return saved;
          },
        },
        window: { matchMedia: () => ({ matches: systemDark }) },
      });

      expect(root.classList.contains(expected)).toBe(true);
      expect(root.classList.contains("font-class")).toBe(true);
      expect(root.style.colorScheme).toBe(expected);
    }
  );

  async function launchPage(path: string) {
    vi.mocked(headers).mockResolvedValueOnce({
      get: (name: string) => (name === "x-current-pathname" ? path : null),
    } as unknown as Awaited<ReturnType<typeof headers>>);
    const markup = renderToStaticMarkup(await RootLayout({ children: <div>Page</div> }));
    return new DOMParser().parseFromString(markup, "text/html");
  }

  function installedWindow() {
    const storage = new Map<string, string>();
    return async (
      path: string,
      options: {
        standalone?: boolean;
        ios?: boolean;
        phone?: boolean;
        type?: string;
        referrer?: string;
        blocked?: boolean;
        search?: string;
      } = {}
    ) => {
      const page = await launchPage(path);
      const root = page.documentElement;
      Object.defineProperty(page, "referrer", { value: options.referrer ?? "" });
      const window = Object.assign(new EventTarget(), {
        matchMedia: (query: string) => ({
          matches: query.includes("display-mode")
            ? (options.standalone ?? true)
            : query.includes("coarse") && (options.phone ?? true),
        }),
      });
      runInNewContext(page.querySelector("#theme-bootstrap")!.textContent!, {
        document: page,
        window,
        location: { pathname: path, search: options.search },
        navigator: { standalone: options.ios },
        performance: { getEntriesByType: () => [{ type: options.type ?? "navigate" }] },
        sessionStorage: {
          getItem: (key: string) => storage.get(key),
          setItem: (key: string, value: string) => {
            if (options.blocked) throw new Error("Storage unavailable");
            storage.set(key, value);
          },
        },
      });
      return { page, window, active: () => root.hasAttribute("data-vm-launch") };
    };
  }

  it("plays once per fresh installed phone window and clears before history restoration", async () => {
    const open = installedWindow();
    const first = await open("/");
    expect(first.page.querySelector(".app-launch")).toBeTruthy();
    expect(first.active()).toBe(true);
    first.window.dispatchEvent(new Event("pagehide"));
    expect(first.active()).toBe(false);
    expect((await open("/mzansi-market")).page.querySelector(".app-launch")).toBeNull();
    expect((await open("/")).active()).toBe(false);
    expect((await installedWindow()("/", { standalone: false, ios: true })).active()).toBe(true);
  });

  it("does not play on a shortcut or a later return from it", async () => {
    const open = installedWindow();
    const shortcut = await open("/dashboard");
    expect(shortcut.page.querySelector(".app-launch")).toBeNull();
    expect(shortcut.active()).toBe(false);
    expect((await open("/")).active()).toBe(false);
  });

  it.each([
    { standalone: false },
    { phone: false },
    { type: "reload" },
    { type: "back_forward" },
    { referrer: "https://verifymzansi.com/login" },
    { search: "?q=events" },
    { blocked: true },
  ])("skips other visits %j", async (options) => {
    expect((await installedWindow()("/", options)).active()).toBe(false);
  });

  it("renders the __name bootstrap script before the app shell", async () => {
    const markup = renderToStaticMarkup(
      await RootLayout({
        children: <div id="page-content">Marketplace</div>,
      })
    );

    const scriptIndex = markup.indexOf("var __name=globalThis.__name;");
    const skipLinkIndex = markup.indexOf('href="#main-content"');

    expect(markup).toContain('nonce="nonce-123"');
    expect(markup).toContain(`<meta name="csrf-token" content="${"a".repeat(64)}"/>`);
    expect(markup).toContain("globalThis.__name");
    expect(scriptIndex).toBeGreaterThan(-1);
    expect(scriptIndex).toBeLessThan(skipLinkIndex);
    expect(markup).toContain("Marketplace");
  });

  const shellComponentNames = async () => {
    const tree = await RootLayout({ children: <div id="page-content">Marketplace</div> });
    const names: string[] = [];
    const visit = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!isValidElement(node)) return;
      const type = node.type as string | { name?: string; displayName?: string };
      names.push(typeof type === "string" ? type : (type.displayName ?? type.name ?? ""));
      visit((node.props as { children?: ReactNode }).children);
    };
    visit(tree);
    return names;
  };

  it("adds the 'launching soon' pop-up to the app shell while its switch is on", async () => {
    prelaunch.enabled = true;
    const names = await shellComponentNames();

    expect(names).toContain("MobileNav");
    expect(names).toContain("PrelaunchBanner");
  });

  it("opens straight on the page with no pop-up when the switch is off", async () => {
    prelaunch.enabled = false;
    try {
      const tree = await RootLayout({ children: <div id="page-content">Marketplace</div> });
      const names = await shellComponentNames();

      expect(names).toContain("MobileNav");
      expect(names.filter((name) => /prelaunch|launch|banner/i.test(name))).toEqual([]);
      const markup = renderToStaticMarkup(tree);
      expect(markup).not.toMatch(/launching soon|early preview/i);
      expect(markup).not.toContain("data-full-screen-popup");
    } finally {
      prelaunch.enabled = true;
    }
  });

  it("leaves the pop-up out of Playwright runs", async () => {
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", "1");
    try {
      expect(await shellComponentNames()).not.toContain("PrelaunchBanner");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("injects auth cache recovery before the app shell on auth pages", async () => {
    vi.mocked(headers).mockResolvedValueOnce({
      get: vi.fn((name: string) => {
        if (name === "x-nonce") return "nonce-123";
        if (name === "x-csrf-token") return "a".repeat(64);
        if (name === "x-current-pathname") return "/register";
        return null;
      }),
    } as unknown as Awaited<ReturnType<typeof headers>>);

    const markup = renderToStaticMarkup(
      await RootLayout({
        children: <div id="page-content">Create your account</div>,
      })
    );

    const recoveryIndex = markup.indexOf("vmzAuthCacheReset");
    const pageIndex = markup.indexOf("Create your account");

    expect(recoveryIndex).toBeGreaterThan(-1);
    expect(recoveryIndex).toBeLessThan(pageIndex);
    expect(markup).toContain("serviceWorker");
    expect(markup).toContain("verifymzansi-");
  });
});
