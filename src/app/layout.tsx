import "@/styles/app-launch.css";
import phoneScreens from "@/lib/phone-screens.json";
import type { Metadata, Viewport } from "next";
import { AcquisitionCapture } from "@/components/analytics/acquisition-capture";
import { cookies, headers } from "next/headers";
import { Plus_Jakarta_Sans, Source_Serif_4 } from "next/font/google";
import { CSRF_HEADER_NAME } from "@/lib/utils/csrf";
import { SERVICE_WORKER_VERSION } from "@/lib/service-worker-version";

// Only the 600 weight ships: font-bold / font-extrabold on headings all
// resolve to it (synthetic bold is off in globals.css), keeping titles calm.
const fontDisplay = Source_Serif_4({
  subsets: ["latin"],
  weight: ["600"],
  variable: "--font-display",
  display: "swap",
  fallback: ["Georgia", "Cambria", "Times New Roman", "serif"],
});

const fontBody = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
  fallback: ["Segoe UI", "system-ui", "sans-serif"],
});
import { ThemeProvider } from "@/components/providers/theme-provider";
import { SessionHintProvider } from "@/components/providers/session-hint-provider";
import { hasAuthSessionCookie } from "@/lib/supabase/auth-session-cookie";
import { PublicRuntimeConfigBridge } from "@/components/providers/public-runtime-config";
import { VideoPlaybackProvider } from "@/contexts/video-playback-context";
import { Toaster } from "@/components/ui/toaster";
import { ContactChallengeHost } from "@/components/contact/contact-challenge-host";
import { AutoReveal } from "@/components/marketing/auto-reveal";
import { ServiceWorkerRegistrar } from "@/components/service-worker-registrar";
import { DeferredPwaInstallPrompt } from "@/components/pwa-install-prompt-deferred";
import { EARLY_INSTALL_PROMPT_CAPTURE } from "@/lib/pwa/install-prompt-store";
import { DesktopPageShell } from "@/components/layout/desktop-page-shell";
import { MobileNav } from "@/components/layout/mobile-nav";
import { PrelaunchBanner } from "@/components/layout/prelaunch-banner";
import { PRELAUNCH_BANNER_ENABLED } from "@/lib/prelaunch-banner";
import { FeedSourceCapture } from "@/components/immersive/feed-source-capture";
import { HELLO_CONTACT_EMAIL } from "@/lib/contact-email";
import { VERIFY_MZANSI_SITE_DESCRIPTION } from "@/lib/seo/public-categories";
import "@/styles/globals.css";

// Run in the head: streaming can paint the body before next-themes' script arrives.
// Keep the storage key and system default in sync with ThemeProvider below.
const THEME_BOOTSTRAP = `
(function () {
  var theme;
  try { theme = localStorage.getItem("theme"); } catch (_) {}
  if (theme !== "light" && theme !== "dark") {
    theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  var root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.style.colorScheme = theme;
})();
`;

// Run once per document before paint. Record *every* installed entry, including
// shortcuts, so returning home later can never turn into a launch. If storage
// is unavailable, skip the optional intro instead of replaying it on every visit.
const MOBILE_LAUNCH = `
(function () {
  try {
    if (!navigator.standalone && !window.matchMedia("(display-mode: standalone)").matches) return;
    var key = "vm-mobile-session";
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    if (location.pathname !== "/" || location.search || location.hash || /^https?:/i.test(document.referrer)) return;
    if (!window.matchMedia("(max-width: 1023px) and (pointer: coarse) and (prefers-reduced-motion: no-preference)").matches) return;
    var nav = performance.getEntriesByType("navigation")[0];
    if (nav ? nav.type !== "navigate" : performance.navigation && performance.navigation.type !== 0) return;

    var root = document.documentElement;
    function finish(event) {
      if (event.animationName && event.animationName !== "vm-launch-out") return;
      root.removeAttribute("data-vm-launch");
      document.removeEventListener("animationend", finish);
      document.removeEventListener("visibilitychange", finish);
      window.removeEventListener("pagehide", finish);
    }
    document.addEventListener("animationend", finish);
    document.addEventListener("visibilitychange", finish);
    window.addEventListener("pagehide", finish);
    root.setAttribute("data-vm-launch", "");
  } catch (_) {}
})();
`;

// Paint the document canvas even before the body or external styles arrive.
// Fallback colors match the --background tokens in globals.css.
const THEME_CANVAS_CSS = `
html { background-color: hsl(var(--background, 60 11.1% 96.5%)); }
html.dark { background-color: hsl(var(--background, 210 10.5% 7.5%)); }
`;

const TURBOPACK_NAME_POLYFILL =
  'if(typeof globalThis.__name!=="function"){globalThis.__name=function(fn,name){Object.defineProperty(fn,"name",{value:name,configurable:true});return fn;};}var __name=globalThis.__name;';

const DEV_SW_CACHE_RESET = `
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  const cleanupKey = "vm-dev-inline-sw-reset-v1";
  const cleanupAttempted = window.sessionStorage.getItem(cleanupKey) === "1";
  Promise.all([
    navigator.serviceWorker.getRegistrations().catch(() => []),
    typeof caches !== "undefined" ? caches.keys().catch(() => []) : Promise.resolve([]),
  ])
    .then(async ([registrations, cacheKeys]) => {
      const relevantCacheKeys = cacheKeys.filter((key) => key.startsWith("verifymzansi-"));
      const hadStaleState =
        registrations.length > 0 || relevantCacheKeys.length > 0 || navigator.serviceWorker.controller;

      await Promise.allSettled(registrations.map((registration) => registration.unregister()));

      if (typeof caches !== "undefined") {
        await Promise.allSettled(relevantCacheKeys.map((key) => caches.delete(key)));
      }

      if (hadStaleState && !cleanupAttempted) {
        window.sessionStorage.setItem(cleanupKey, "1");
        window.location.reload();
        return;
      }

      if (cleanupAttempted) {
        window.sessionStorage.removeItem(cleanupKey);
      }
    })
    .catch((err) => {
      console.warn("[VerifyMzansi] Dev service-worker cleanup failed", err);
    });
}
`;

/**
 * Auth pages recover from an outdated service worker or its caches, which once
 * served stale sign-in pages: unregister it, clear its caches and reload once.
 * The current worker never caches pages or scripts, so it is left alone and a
 * normal visit loads once (reloading every time replayed the page on each visit).
 */
const AUTH_SW_CACHE_RESET = `
(function () {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  var marker = "vmzAuthCacheReset";
  var currentVersion = "v=${SERVICE_WORKER_VERSION}";
  var url = new URL(window.location.href);

  if (url.searchParams.get(marker) === "1") {
    url.searchParams.delete(marker);
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    return;
  }

  navigator.serviceWorker
    .getRegistrations()
    .then(function (registrations) {
      var outdated = registrations.filter(function (registration) {
        var worker = registration.active || registration.waiting || registration.installing;
        return !worker || worker.scriptURL.indexOf(currentVersion) === -1;
      });
      if (outdated.length === 0) return;

      var clearCaches =
        typeof caches !== "undefined"
          ? caches
              .keys()
              .then(function (keys) {
                return Promise.allSettled(
                  keys
                    .filter(function (key) {
                      return key.indexOf("verifymzansi-") === 0;
                    })
                    .map(function (key) {
                      return caches.delete(key);
                    })
                );
              })
              .catch(function () {})
          : Promise.resolve();

      return Promise.allSettled(
        outdated
          .map(function (registration) {
            return registration.unregister();
          })
          .concat([clearCaches])
      ).then(function () {
        url.searchParams.set(marker, "1");
        window.location.replace(url.toString());
      });
    })
    .catch(function () {});
})();
`;

export const metadata: Metadata = {
  title: {
    default: "VerifyMzansi - Mzansi Market, Mzansi Business, Tourism & Events",
    template: "%s | VerifyMzansi",
  },
  description: VERIFY_MZANSI_SITE_DESCRIPTION,
  keywords: [
    "South Africa",
    "online marketplace",
    "classified ads",
    "business directory",
    "business profiles",
    "tourism destinations",
    "events in South Africa",
    "accommodation",
    "local services",
    "Mzansi",
    "VerifyMzansi",
  ],
  authors: [{ name: "VerifyMzansi" }],
  creator: "VerifyMzansi",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com"),
  openGraph: {
    type: "website",
    locale: "en_ZA",
    url: process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com",
    siteName: "VerifyMzansi",
    title: "VerifyMzansi - Mzansi Market, Mzansi Business, Tourism & Events",
    description: VERIFY_MZANSI_SITE_DESCRIPTION,
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "VerifyMzansi - Mzansi Market, Mzansi Business, Tourism & Events",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "VerifyMzansi - Mzansi Market, Mzansi Business, Tourism & Events",
    description: VERIFY_MZANSI_SITE_DESCRIPTION,
    images: ["/twitter-image"],
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=20260924", sizes: "32x32", type: "image/x-icon" },
      { url: "/icons/icon-16.png?v=20260924", sizes: "16x16", type: "image/png" },
      { url: "/icons/icon-192.png?v=20260924", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png?v=20260924", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-icon.png?v=20261022",
  },
  appleWebApp: {
    capable: true,
    title: "VerifyMzansi",
    statusBarStyle: "default",
    startupImage: phoneScreens.flatMap(([width, height, scale]) =>
      ["portrait", "landscape"].map((orientation) => {
        const [w, h] = orientation === "portrait" ? [width, height] : [height, width];
        return {
          url: `/icons/startup/${w * scale}x${h * scale}.png`,
          media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${scale}) and (orientation: ${orientation})`,
        };
      })
    ),
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Required on iOS Safari & standalone PWA so env(safe-area-inset-*) reports
  // real notch, Dynamic Island, and Home Indicator insets instead of 0px.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f5" },
    { media: "(prefers-color-scheme: dark)", color: "#111315" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const csrfToken = hdrs.get(CSRF_HEADER_NAME) ?? undefined;
  const currentPathname = hdrs.get("x-current-pathname") ?? "";
  const shouldResetAuthCache =
    currentPathname === "/login" ||
    currentPathname === "/register" ||
    currentPathname === "/forgot-password" ||
    currentPathname === "/reset-password" ||
    currentPathname.startsWith("/auth/");
  const isPlaywrightTestMode = process.env.PLAYWRIGHT_TEST_MODE === "1";
  const shouldPreconnectMedia =
    currentPathname === "" ||
    currentPathname === "/" ||
    currentPathname.startsWith("/mzansi-market") ||
    currentPathname.startsWith("/mzansi-business") ||
    currentPathname.startsWith("/tourism-events") ||
    currentPathname.startsWith("/listing/") ||
    currentPathname.startsWith("/video-mode") ||
    currentPathname.startsWith("/search") ||
    currentPathname.startsWith("/advertise") ||
    currentPathname.startsWith("/sponsors") ||
    currentPathname.startsWith("/organisation/") ||
    currentPathname.startsWith("/dashboard");
  // Lets the header render its signed-in shell on the first paint instead of
  // swapping to it once the browser finishes its session lookup.
  const hasSessionCookie = hasAuthSessionCookie(
    (await cookies()).getAll().map((cookie) => cookie.name)
  );
  const showPrelaunchBanner = PRELAUNCH_BANNER_ENABLED && !isPlaywrightTestMode;

  return (
    <html
      lang="en-ZA"
      suppressHydrationWarning
      data-playwright={isPlaywrightTestMode ? "1" : undefined}
      className={`${fontDisplay.variable} ${fontBody.variable}`}
    >
      <head>
        <script
          id="theme-bootstrap"
          nonce={nonce}
          data-cfasync="false"
          dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP + MOBILE_LAUNCH }}
        />
        <script
          id="install-prompt-capture"
          nonce={nonce}
          data-cfasync="false"
          dangerouslySetInnerHTML={{ __html: EARLY_INSTALL_PROMPT_CAPTURE }}
        />
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_CANVAS_CSS }} />
        {/* Prevent iOS Safari from auto-detecting phone numbers, dates, emails,
            and addresses — it wraps detected content in <a> tags which causes
            React 19 hydration mismatches ("Something went wrong" crash). */}
        <meta name="format-detection" content="telephone=no, date=no, email=no, address=no" />
        {shouldPreconnectMedia ? (
          <link rel="preconnect" href="https://media.verifymzansi.com" crossOrigin="anonymous" />
        ) : null}
        {csrfToken ? <meta name="csrf-token" content={csrfToken} /> : null}
      </head>
      <body className="min-h-screen antialiased">
        {currentPathname === "/" ? (
          <div className="app-launch" aria-hidden="true">
            <div>
              <span />
              <strong>
                Verify<span>Mzansi</span>
              </strong>
            </div>
          </div>
        ) : null}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: TURBOPACK_NAME_POLYFILL }} />
        {shouldResetAuthCache ? (
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: AUTH_SW_CACHE_RESET }} />
        ) : null}
        {process.env.NODE_ENV === "development" ? (
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: DEV_SW_CACHE_RESET }} />
        ) : null}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-2 focus:left-2 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          Skip to main content
        </a>
        <PublicRuntimeConfigBridge />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          nonce={nonce}
        >
          <SessionHintProvider hasSession={hasSessionCookie}>
            <DesktopPageShell>
              {showPrelaunchBanner ? <PrelaunchBanner /> : null}
              <VideoPlaybackProvider>{children}</VideoPlaybackProvider>
              <MobileNav />
              <AutoReveal />
              <DeferredPwaInstallPrompt />
              <ServiceWorkerRegistrar />
              <FeedSourceCapture />
              <AcquisitionCapture />
            </DesktopPageShell>
            {/* Outside the page shell: the desktop post viewer makes the shell
                inert while it is open, and the contact check and toasts must
                still take clicks above it. */}
            <Toaster />
            <ContactChallengeHost />
          </SessionHintProvider>
        </ThemeProvider>
        <noscript>
          <div className="mx-auto max-w-[600px] p-8 text-center font-sans">
            <h1>Interactive Features Need JavaScript</h1>
            <p>
              You can read public trust, legal, privacy, and safety pages without signing in.
              Posting, verification, payments, dashboards, and reports need JavaScript enabled.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              For help, contact{" "}
              <a href={`mailto:${HELLO_CONTACT_EMAIL}`} className="text-brand-green underline">
                {HELLO_CONTACT_EMAIL}
              </a>{" "}
              or open{" "}
              <a href="/trust-safety" className="text-brand-green underline">
                Trust &amp; Safety
              </a>
              ,{" "}
              <a href="/privacy" className="text-brand-green underline">
                Privacy
              </a>{" "}
              or{" "}
              <a href="/terms" className="text-brand-green underline">
                Terms
              </a>
              .
            </p>
          </div>
        </noscript>
      </body>
    </html>
  );
}
