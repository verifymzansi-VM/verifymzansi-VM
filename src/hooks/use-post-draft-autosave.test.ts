import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

// Debounced calls run at once, or wait in `debounce.waiting` while `hold` is set.
const debounce = vi.hoisted(() => ({ hold: false, waiting: [] as Array<() => void> }));
vi.mock("@/hooks/use-debounce", () => ({
  useDebouncedCallback: (fn: Function, _delay: number) => {
    const wrapper = (...args: unknown[]) => {
      if (debounce.hold) debounce.waiting.push(() => fn(...args));
      else fn(...args);
    };
    wrapper.cancel = vi.fn();
    return wrapper;
  },
}));

vi.mock("@/hooks/use-hydrated", () => ({
  useHydrated: () => true,
}));

const mockSaveDraft = vi.fn();
const mockLoadDraft = vi.fn();
const mockClearDraft = vi.fn();

vi.mock("@/lib/post-drafts/storage", () => ({
  saveDraft: (...args: unknown[]) => mockSaveDraft(...args),
  loadDraft: (...args: unknown[]) => mockLoadDraft(...args),
  clearDraft: (...args: unknown[]) => mockClearDraft(...args),
}));

vi.mock("@/lib/utils/csrf", () => ({
  withCsrfHeaders: (h?: HeadersInit) => new Headers(h),
}));

// Mock fetch globally
const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
vi.stubGlobal("fetch", mockFetch);

import { DRAFT_SAVE_TIMEOUT_MS, usePostDraftAutosave } from "./use-post-draft-autosave";

describe("usePostDraftAutosave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadDraft.mockReturnValue(null);
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
  });

  it("saves draft to localStorage when save is called", async () => {
    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));

    await act(async () => {
      await result.current.restore();
    });
    act(() => {
      result.current.save(1, { title: "Test" });
    });

    expect(mockSaveDraft).toHaveBeenCalledWith("listing", "user-1", 1, { title: "Test" });
  });

  it("shows Saved only once the debounced write has happened, and clears it on discard", async () => {
    const { result } = renderHook(() => usePostDraftAutosave("tourism", "user-1", true));
    await act(async () => {
      await result.current.restore();
    });
    debounce.hold = true;
    try {
      act(() => {
        result.current.save(1, { title: "T" });
        result.current.save(1, { title: "Te" });
      });
      expect(result.current.lastSavedAt).toBeNull();
      expect(mockSaveDraft).not.toHaveBeenCalled();
      act(() => debounce.waiting.splice(0).forEach((run) => run()));
    } finally {
      debounce.hold = false;
    }
    expect(mockSaveDraft).toHaveBeenLastCalledWith("tourism", "user-1", 1, { title: "Te" });
    expect(result.current.lastSavedAt).toEqual(expect.any(Number));
    act(() => result.current.discard());
    expect(result.current.lastSavedAt).toBeNull();
  });

  describe("typing before the check for an earlier draft has finished", () => {
    const blank = { title: "", province: "" };
    /** The hook with its draft check still running; `answer` ends the check. */
    async function openForm(local: unknown = null) {
      mockLoadDraft.mockReturnValue(local);
      let answer: (draft: unknown) => Promise<void> = async () => {};
      mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
        init?.method
          ? Promise.resolve({ ok: true, json: async () => ({}) })
          : new Promise((resolve) => {
              answer = async (draft) => {
                await act(async () => resolve({ ok: true, json: async () => ({ draft }) }));
              };
            })
      );
      const { result } = renderHook(() =>
        usePostDraftAutosave<typeof blank>("listing", "user-1", true)
      );
      const restored = result.current.restore();
      const edit = (data: typeof blank) =>
        act(() => {
          result.current.noteForm(data, { province: ["Gauteng"] });
          result.current.save(0, data);
        });
      edit(blank);
      return { result, restored, edit, answer: (draft: unknown) => answer(draft) };
    }

    it("saves the typed text once the check finds no draft", async () => {
      const { edit, answer } = await openForm();
      edit({ title: "Bak", province: "" });
      edit({ title: "Bakkie", province: "" });
      expect(mockSaveDraft).not.toHaveBeenCalled();
      await answer(null);
      expect(mockSaveDraft.mock.calls).toEqual([
        ["listing", "user-1", 0, { title: "Bakkie", province: "" }],
      ]);
      expect(mockFetch).toHaveBeenLastCalledWith(
        "/api/drafts",
        expect.objectContaining({ method: "PUT" })
      );
    });

    it("saves nothing for an empty form, one the profile filled in, or one cleared again", async () => {
      const { edit, answer } = await openForm();
      edit({ title: "", province: "Gauteng" });
      edit({ title: "B", province: "Gauteng" });
      edit({ title: "", province: "Gauteng" });
      await answer(null);
      edit({ title: "", province: "Gauteng" });
      expect(mockSaveDraft).not.toHaveBeenCalled();
    });

    it("never writes over an earlier draft, and keeps the typed text on Continue", async () => {
      const saved = { title: "Saved", province: "Limpopo" };
      const { result, restored, edit, answer } = await openForm({
        v: 2,
        savedAt: Date.now(),
        step: 1,
        data: saved,
      });
      edit({ title: "Typed", province: "Gauteng" });
      await answer(null);
      await expect(restored).resolves.toMatchObject({ data: saved });
      expect(mockSaveDraft).not.toHaveBeenCalled();
      expect(result.current.mergeDraft(saved)).toEqual({ title: "Typed", province: "Limpopo" });
      // The page replaces a draft of another listing type instead of asking.
      act(() => result.current.saveWaiting());
      expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    });

    it("saves again after the earlier draft is discarded, but not the empty form", async () => {
      const { result, edit, answer } = await openForm();
      await answer(null);
      await act(async () => result.current.discard());
      edit(blank);
      expect(mockSaveDraft).not.toHaveBeenCalled();
      edit({ title: "Fresh", province: "" });
      expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    });
  });

  it("does not save when userId is null", () => {
    const { result } = renderHook(() => usePostDraftAutosave("listing", null, true));

    act(() => {
      result.current.save(1, { title: "Test" });
    });

    expect(mockSaveDraft).not.toHaveBeenCalled();
  });

  it("does not save when disabled", () => {
    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", false));

    act(() => {
      result.current.save(1, { title: "Test" });
    });

    expect(mockSaveDraft).not.toHaveBeenCalled();
  });

  it("restores draft from localStorage", async () => {
    const draft = { v: 1, savedAt: Date.now(), step: 2, data: { title: "Saved" } };
    mockLoadDraft.mockReturnValue(draft);

    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));

    const restored = await result.current.restore();
    expect(restored).toEqual(draft);
    expect(mockLoadDraft).toHaveBeenCalledWith("listing", "user-1");
  });

  it("restores only once per mount", async () => {
    mockLoadDraft.mockReturnValue({ v: 1, savedAt: Date.now(), step: 1, data: {} });

    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));

    const first = result.current.restore();
    const second = result.current.restore();
    expect(second).toBe(first);
    await first;
  });

  it("discard clears localStorage and calls server delete", async () => {
    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));

    await act(async () => {
      result.current.discard();
    });

    expect(mockClearDraft).toHaveBeenCalledWith("listing", "user-1");
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/drafts"),
      expect.objectContaining({ method: "DELETE", keepalive: true })
    );
  });

  it("deletes the server draft only after a save already on its way has finished", async () => {
    let finishSave: () => void = () => {};
    mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Promise((resolve) => {
            finishSave = () => resolve({ ok: true, json: async () => ({}) });
          })
        : Promise.resolve({ ok: true, json: async () => ({ draft: null }) })
    );
    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));
    await act(async () => {
      await result.current.restore();
    });
    await act(async () => {
      result.current.save(1, { title: "Earlier post" });
      result.current.discard();
    });
    const methods = () => mockFetch.mock.calls.map(([, init]) => init?.method ?? "GET");
    expect(methods()).not.toContain("DELETE");
    await act(async () => {
      finishSave();
    });
    expect(methods().slice(-2)).toEqual(["PUT", "DELETE"]);
  });

  it("leaving the page sends a delete still waiting behind a save at once, and only once (finding 235)", async () => {
    let finishSave: () => void = () => {};
    mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Promise((resolve) => {
            finishSave = () => resolve({ ok: true, json: async () => ({}) });
          })
        : Promise.resolve({ ok: true, json: async () => ({ draft: null }) })
    );
    const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));
    await act(async () => {
      await result.current.restore();
    });
    await act(async () => {
      result.current.save(1, { title: "Closing tab" });
      result.current.discard();
    });
    const deletes = () => mockFetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes()).toHaveLength(0);
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0][1]).toMatchObject({ keepalive: true });
    await act(async () => {
      finishSave();
    });
    expect(deletes()).toHaveLength(1);
  });

  it("a stalled save gives up after the time limit, so the delete still goes out", async () => {
    vi.useFakeTimers();
    try {
      mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
        init?.method === "PUT"
          ? new Promise((_resolve, reject) =>
              init.signal?.addEventListener("abort", () => reject(new Error("aborted")))
            )
          : Promise.resolve({ ok: true, json: async () => ({ draft: null }) })
      );
      const { result } = renderHook(() => usePostDraftAutosave("listing", "user-1", true));
      await act(async () => {
        await result.current.restore();
      });
      await act(async () => {
        result.current.save(1, { title: "Stalled" });
        result.current.discard();
      });
      const methods = () => mockFetch.mock.calls.map(([, init]) => init?.method ?? "GET");
      expect(methods()).not.toContain("DELETE");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DRAFT_SAVE_TIMEOUT_MS);
      });
      expect(methods().slice(-2)).toEqual(["PUT", "DELETE"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
