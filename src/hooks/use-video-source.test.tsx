/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = "https://media.verifymzansi.com";
const plain = `${host}/media/0f8fad5b-d9cb-469f-a165-70867728950e`;
/** A video whose light copy the database recorded. */
const video = `${plain}#light`;
const light = `${plain}.light.mp4`;

function setPhone(phone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({ matches: phone, media: query })),
  });
}
function setConnection(connection: object | undefined) {
  Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
}
/** A fresh copy of the hook's page-wide choice for each test. */
async function load() {
  vi.resetModules();
  return import("./use-video-source");
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  setConnection(undefined);
  setPhone(false);
});

describe("useVideoSource", () => {
  it("plays the light copy on mobile data and HD on Wi-Fi", async () => {
    setConnection({ type: "cellular" });
    let { useVideoSource } = await load();
    expect(renderHook(() => useVideoSource(video)).result.current).toEqual({
      src: light,
      canChoose: true,
      hd: false,
    });
    setConnection({ type: "wifi" });
    ({ useVideoSource } = await load());
    expect(renderHook(() => useVideoSource(video)).result.current).toEqual({
      src: video,
      canChoose: true,
      hd: true,
    });
  });

  it("defaults to crisp HD on phone screens without NetworkInformation (iOS Safari) and uses light on low-downlink mobile", async () => {
    setPhone(true);
    let { useVideoSource } = await load();
    expect(renderHook(() => useVideoSource(video)).result.current.src).toBe(video);

    setConnection({ effectiveType: "4g", downlink: 2.5 });
    ({ useVideoSource } = await load());
    expect(renderHook(() => useVideoSource(video)).result.current.src).toBe(light);
  });

  it("switches every video with the HD choice and remembers it on this device", async () => {
    setConnection({ type: "cellular" });
    const { chooseVideoQuality, useVideoSource } = await load();
    const first = renderHook(() => useVideoSource(video));
    act(() => chooseVideoQuality("hd"));
    expect(first.result.current).toMatchObject({ src: video, hd: true });
    expect(window.localStorage.getItem("vm-video-quality")).toBe("hd");
    const again = await load();
    expect(renderHook(() => again.useVideoSource(video)).result.current.hd).toBe(true);
  });

  it("follows a change of connection until the visitor chooses", async () => {
    let onChange = () => {};
    const connection = {
      type: "cellular",
      addEventListener: (_type: string, listener: () => void) => (onChange = listener),
      removeEventListener: () => {},
    };
    setConnection(connection);
    const { chooseVideoQuality, useVideoSource } = await load();
    const hook = renderHook(() => useVideoSource(video));
    expect(hook.result.current.src).toBe(light);
    connection.type = "wifi";
    act(() => onChange());
    expect(hook.result.current.src).toBe(video);
    act(() => chooseVideoQuality("light"));
    connection.type = "ethernet";
    act(() => onChange());
    expect(hook.result.current.src).toBe(light);
  });

  it("keeps a playing video's place when its file switches", async () => {
    setConnection({ type: "cellular" });
    const { chooseVideoQuality, useVideoSource } = await load();
    renderHook(() => useVideoSource(video));
    const element = document.createElement("video");
    element.src = light;
    Object.defineProperty(element, "currentTime", {
      configurable: true,
      writable: true,
      value: 42,
    });
    Object.defineProperty(element, "paused", { configurable: true, value: false });
    const play = vi.fn(async () => {});
    element.play = play;
    document.body.append(element);
    act(() => chooseVideoQuality("hd"));
    // The player now loads the HD file from the start.
    element.src = video;
    element.currentTime = 0;
    act(() => {
      element.dispatchEvent(new Event("loadedmetadata"));
    });
    expect(element.currentTime).toBe(42);
    expect(play).toHaveBeenCalledOnce();
    element.remove();
  });

  it("plays HD when the light copy does not exist yet", async () => {
    setConnection({ type: "cellular" });
    const { useVideoSource } = await load();
    const hook = renderHook(() => useVideoSource(video));
    const element = document.createElement("video");
    element.src = light;
    document.body.append(element);
    act(() => {
      element.dispatchEvent(new Event("error"));
    });
    expect(hook.result.current).toEqual({ src: video, canChoose: false, hd: true });
    element.remove();
  });

  it("never asks for a light copy the database did not record", async () => {
    setConnection({ type: "cellular" });
    const { useVideoSource } = await load();
    expect(renderHook(() => useVideoSource(plain)).result.current).toEqual({
      src: plain,
      canChoose: false,
      hd: true,
    });
  });

  it("leaves anything that is not a posted video alone", async () => {
    setConnection({ type: "cellular" });
    const { useVideoSource } = await load();
    expect(renderHook(() => useVideoSource("blob:x")).result.current).toEqual({
      src: "blob:x",
      canChoose: false,
      hd: true,
    });
    expect(renderHook(() => useVideoSource(undefined)).result.current.src).toBeUndefined();
  });

  it("ignores MEDIA_ERR_ABORTED so transient scroll/abort cancellations never disable light copy", async () => {
    setConnection({ type: "cellular" });
    const { useVideoSource } = await load();
    const hook = renderHook(() => useVideoSource(video));
    const element = document.createElement("video");
    element.src = light;
    Object.defineProperty(element, "error", { configurable: true, value: { code: 1 } });
    document.body.append(element);
    act(() => {
      element.dispatchEvent(new Event("error"));
    });
    expect(hook.result.current).toEqual({ src: light, canChoose: true, hd: false });
    element.remove();
  });

  it("clamps resume time and mutes on NotAllowedError when switching quality while unmuted", async () => {
    setConnection({ type: "cellular" });
    const { chooseVideoQuality, useVideoSource } = await load();
    renderHook(() => useVideoSource(video));
    const element = document.createElement("video");
    element.src = light;
    element.muted = false;
    Object.defineProperty(element, "currentTime", {
      configurable: true,
      writable: true,
      value: 45,
    });
    Object.defineProperty(element, "duration", { configurable: true, value: 30 });
    Object.defineProperty(element, "paused", { configurable: true, value: false });
    const play = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("gesture required", "NotAllowedError"))
      .mockResolvedValueOnce(undefined);
    element.play = play;
    document.body.append(element);

    act(() => chooseVideoQuality("hd"));
    element.src = video;
    element.currentTime = 0;
    await act(async () => {
      element.dispatchEvent(new Event("loadedmetadata"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(element.currentTime).toBeCloseTo(29.9, 2);
    expect(element.muted).toBe(true);
    expect(play).toHaveBeenCalledTimes(2);
    element.remove();
  });
});
