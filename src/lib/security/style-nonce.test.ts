// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { getNonce, setNonce } from "get-nonce";
import { stylesheetSingleton } from "react-style-singleton";
import { shareStyleNonce } from "./style-nonce";

describe("shareStyleNonce", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    setNonce(undefined as unknown as string);
  });

  it("gives the dialogs' scroll-lock <style> tag the page's nonce", () => {
    const script = document.createElement("script");
    script.setAttribute("nonce", "page-nonce-123");
    document.head.appendChild(script);

    expect(shareStyleNonce()).toBe("page-nonce-123");
    expect(getNonce()).toBe("page-nonce-123");

    // The same path react-remove-scroll-bar uses when a dialog opens.
    const sheet = stylesheetSingleton();
    sheet.add("body[data-scroll-locked]{overflow:hidden}");
    const style = [...document.head.querySelectorAll("style")].find((tag) =>
      tag.textContent?.includes("data-scroll-locked")
    );
    expect(style?.getAttribute("nonce")).toBe("page-nonce-123");
    sheet.remove();
  });

  it("changes nothing on a page without a nonce (development)", () => {
    expect(shareStyleNonce()).toBeNull();
    expect(getNonce()).toBeUndefined();
  });
});
