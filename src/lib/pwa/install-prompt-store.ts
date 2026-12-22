/**
 * One page-wide holder for Chrome's install prompt. The banner and /install both
 * read it, so whichever is on screen can use the prompt, and an event fired
 * before React hydrated is kept by the inline capture script in the root layout.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export type InstallOutcome = "accepted" | "dismissed" | "unavailable" | "failed";

/** Global the inline layout script stores an early event on. */
export const EARLY_PROMPT_GLOBAL = "__vmInstallPrompt";

/** Inline <head> script: hold the event until the app's JS is ready. */
export const EARLY_INSTALL_PROMPT_CAPTURE = `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.${EARLY_PROMPT_GLOBAL}=e;});window.addEventListener("appinstalled",function(){window.${EARLY_PROMPT_GLOBAL}=null;});`;

/** Remembers an install, so a later visit in the browser is not asked again. */
export const INSTALLED_STORAGE_KEY = "pwa-installed";

function readInstalled(): boolean {
  try {
    return window.localStorage.getItem(INSTALLED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeInstalled(installed: boolean) {
  try {
    if (installed) window.localStorage.setItem(INSTALLED_STORAGE_KEY, "1");
    else window.localStorage.removeItem(INSTALLED_STORAGE_KEY);
  } catch {
    // Private browsing or full storage: the browser's own checks still apply.
  }
}

/** Android Chrome can say whether this site's own app is installed (manifest related_applications). */
async function checkInstalledApp() {
  const nav = navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ platform: string }>>;
  };
  try {
    const apps = await nav.getInstalledRelatedApps?.();
    if (apps?.some((app) => app.platform === "webapp")) setState({ installed: true });
  } catch {
    // Not supported here.
  }
}

type State = { prompt: BeforeInstallPromptEvent | null; installed: boolean };

let state: State = { prompt: null, installed: false };
let started = false;
const listeners = new Set<() => void>();

function setState(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;

  const early = (window as unknown as Record<string, unknown>)[EARLY_PROMPT_GLOBAL];
  if (early instanceof Event) {
    // Browsers only offer the prompt while the app is not installed, so this
    // also clears a remembered install that has since been removed.
    writeInstalled(false);
    state = { ...state, prompt: early as BeforeInstallPromptEvent };
  } else if (readInstalled()) {
    state = { ...state, installed: true };
  }
  void checkInstalledApp();

  window.addEventListener("beforeinstallprompt", (event) => {
    // Keep Chrome's own mini-infobar away; our banner and /install offer the button.
    event.preventDefault();
    writeInstalled(false);
    setState({ prompt: event as BeforeInstallPromptEvent, installed: false });
  });
  window.addEventListener("appinstalled", () => {
    writeInstalled(true);
    setState({ prompt: null, installed: true });
  });
}

export function subscribeInstallPrompt(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getInstallPromptState(): State {
  return state;
}

const SERVER_STATE: State = { prompt: null, installed: false };

export function getServerInstallPromptState(): State {
  return SERVER_STATE;
}

export async function promptInstall(): Promise<InstallOutcome> {
  const { prompt } = state;
  if (!prompt) return "unavailable";
  try {
    await prompt.prompt();
    // Some browsers reject userChoice; keep the event so the button stays usable.
    const choice = await prompt.userChoice.catch(() => null);
    if (!choice) return "failed";
    // A prompt can only be shown once; Chrome fires a fresh event if it allows another.
    setState({ prompt: null });
    return choice.outcome;
  } catch {
    return "failed";
  }
}

/** Test-only: forget captured events between tests. */
export function resetInstallPromptStore() {
  state = { prompt: null, installed: false };
  if (typeof window !== "undefined") {
    (window as unknown as Record<string, unknown>)[EARLY_PROMPT_GLOBAL] = undefined;
  }
}
