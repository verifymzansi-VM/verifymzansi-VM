import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOpenUntilNavigation } from "./use-open-until-navigation";

const pathname = vi.hoisted(() => ({ current: "/admin" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

describe("useOpenUntilNavigation", () => {
  beforeEach(() => {
    pathname.current = "/admin";
  });

  it("opens and closes when asked, and stays open on the same page", () => {
    const { result, rerender } = renderHook(() => useOpenUntilNavigation());
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));
    rerender();
    expect(result.current[0]).toBe(true);

    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
  });

  it("closes on a move to another page and stays closed on the way back", () => {
    const { result, rerender } = renderHook(() => useOpenUntilNavigation());
    act(() => result.current[1](true));

    pathname.current = "/admin/reports";
    rerender();
    expect(result.current[0]).toBe(false);

    pathname.current = "/admin";
    rerender();
    expect(result.current[0]).toBe(false);
  });
});
