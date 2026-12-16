import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  IDENTITY_CHECK_POLL_LIMIT_MS,
  IDENTITY_CHECK_POLL_MS,
} from "@/lib/verification/identity-check-view";
import {
  IndependentCheckFrame,
  readReloadChoice,
  useCheckDocument,
  useIdentityCheckPolling,
} from "./independent-check";

const realLocation = window.location;
function at(href: string) {
  const replace = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { href, replace } });
  return replace;
}
function loadedAs(name: string | null) {
  return vi
    .spyOn(performance, "getEntriesByType")
    .mockReturnValue(name === null ? [] : [{ name } as PerformanceEntry]);
}

afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe("the one reload before the ID check opens", () => {
  it("also reloads once when the browser cannot tell how the page was loaded", () => {
    loadedAs(null);
    const replace = at("http://localhost:3000/verification");
    const { result } = renderHook(() => useCheckDocument(true));
    expect(result.current).toBe("reloading");
    expect(replace).toHaveBeenCalledWith("http://localhost:3000/verification?check-reload=1");
  });

  it("after that reload, an unknown load opens the check; a load elsewhere stays blocked", () => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    loadedAs(null);
    let replace = at("http://localhost:3000/verification?check-reload=1");
    expect(renderHook(() => useCheckDocument(true)).result.current).toBe("ready");
    expect(replace).not.toHaveBeenCalled();
    vi.mocked(performance.getEntriesByType).mockReturnValue([
      { name: "http://localhost:3000/dashboard" } as PerformanceEntry,
    ]);
    replace = at("http://localhost:3000/verification?check-reload=1");
    expect(renderHook(() => useCheckDocument(true)).result.current).toBe("blocked");
    expect(replace).not.toHaveBeenCalled();
  });

  it("takes its marker out of the address, keeping the rest of it", () => {
    const replaceState = vi
      .spyOn(window.history, "replaceState")
      .mockImplementation(() => undefined);
    loadedAs("http://localhost:3000/verification?returnUrl=%2Fdashboard&check-reload=1");
    at("http://localhost:3000/verification?returnUrl=%2Fdashboard&check-reload=1");
    renderHook(() => useCheckDocument(false));
    expect(replaceState).toHaveBeenCalledWith(
      window.history.state,
      "",
      "/verification?returnUrl=%2Fdashboard"
    );
  });

  it("keeps the member's 'Try the ID check again' for the reloaded page only", () => {
    loadedAs("http://localhost:3000/dashboard");
    at("http://localhost:3000/verification");
    renderHook(() => useCheckDocument(true, true));
    expect(window.sessionStorage.getItem("verification:check-reload-choice")).toBe("try-again");
    // Read only with the reload's own marker in the address.
    expect(readReloadChoice()).toBe(false);
    at("http://localhost:3000/verification?check-reload=1");
    expect(readReloadChoice()).toBe(true);
    // The reloaded page forgets it at once, so a later reload does not repeat it.
    vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    loadedAs("http://localhost:3000/verification?check-reload=1");
    renderHook(() => useCheckDocument(false));
    expect(window.sessionStorage.getItem("verification:check-reload-choice")).toBeNull();
  });
});

describe("asking for the result", () => {
  const checking = { kind: "checking" } as const;

  it("stops after 30 minutes and asks again only when the member chooses Check again", () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const refresh = vi.fn(async () => null);
    const { result } = renderHook(() => useIdentityCheckPolling(checking, "c", refresh));
    act(() => {
      vi.advanceTimersByTime(IDENTITY_CHECK_POLL_LIMIT_MS - IDENTITY_CHECK_POLL_MS);
    });
    expect(result.current.stopped).toBe(false);
    const asked = refresh.mock.calls.length;
    expect(asked).toBe(IDENTITY_CHECK_POLL_LIMIT_MS / IDENTITY_CHECK_POLL_MS - 1);
    act(() => {
      vi.advanceTimersByTime(IDENTITY_CHECK_POLL_MS * 10);
    });
    expect(result.current.stopped).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(asked);
    act(() => {
      result.current.checkAgain();
    });
    expect(result.current.stopped).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(asked + 1);
    act(() => {
      vi.advanceTimersByTime(IDENTITY_CHECK_POLL_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(asked + 2);
  });

  it("starts a fresh 30 minutes for another check", () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => null);
    const { result, rerender } = renderHook(
      ({ id }) => useIdentityCheckPolling(checking, id, refresh),
      { initialProps: { id: "c" } }
    );
    act(() => {
      vi.advanceTimersByTime(IDENTITY_CHECK_POLL_LIMIT_MS + IDENTITY_CHECK_POLL_MS);
    });
    expect(result.current.stopped).toBe(true);
    rerender({ id: "d" });
    expect(result.current.stopped).toBe(false);
  });
});

describe("the check on the whole screen", () => {
  function post(data: unknown, origin = "https://verify.didit.me") {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Independent ID check"]');
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { origin, data, source: frame?.contentWindow ?? null })
      );
    });
  }
  function withAssign() {
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: "http://localhost/verification", assign },
    });
    return assign;
  }

  it("always offers a way back to VerifyMzansi", () => {
    render(
      <IndependentCheckFrame
        url="https://verify.didit.me/s"
        onFinished={() => {}}
        closeHref="/dashboard"
        fill
      />
    );
    expect(
      screen.getByRole("link", { name: "Close the ID check and go back to VerifyMzansi" })
    ).toHaveAttribute("href", "/dashboard");
  });

  it("leaves the check when Didit closes, cancels or fails, and only for its own frame", () => {
    const assign = withAssign();
    const onFinished = vi.fn();
    render(
      <IndependentCheckFrame
        url="https://verify.didit.me/s"
        onFinished={onFinished}
        closeHref="/dashboard"
        fill
      />
    );
    post({ type: "didit:cancelled" }, "https://evil.example");
    post({ type: "didit:step_started" });
    expect(assign).not.toHaveBeenCalled();
    for (const type of ["didit:cancelled", "didit:close_request", "didit:error"]) {
      post({ type });
    }
    expect(assign).toHaveBeenCalledTimes(3);
    expect(assign).toHaveBeenCalledWith("/dashboard");
    expect(onFinished).not.toHaveBeenCalled();
    post({ type: "didit:completed" });
    expect(onFinished).toHaveBeenCalledTimes(1);
  });
});
