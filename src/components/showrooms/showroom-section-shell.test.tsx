import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactDom from "react-dom";

const preloadMock = vi.hoisted(() => vi.fn());
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactDom>()),
  preload: preloadMock,
}));

import { preloadShowroomBackground, ShowroomSectionShell } from "./showroom-section-shell";
import { mzansiMarketShowroomBackground } from "./showroom-backgrounds";

describe("preloadShowroomBackground", () => {
  beforeEach(() => preloadMock.mockClear());

  it("preloads each artwork only for the screens its <picture> source serves", () => {
    preloadShowroomBackground(mzansiMarketShowroomBackground);

    expect(preloadMock).toHaveBeenCalledWith(mzansiMarketShowroomBackground.src, {
      as: "image",
      fetchPriority: "high",
      // The <picture> source query, written without a comma for the Link header.
      media: "not all and (max-width: 767.98px) and (orientation: portrait)",
    });
    expect(preloadMock).toHaveBeenCalledWith(mzansiMarketShowroomBackground.mobileSrc, {
      as: "image",
      fetchPriority: "high",
      media: "(max-width: 767.98px) and (orientation: portrait)",
    });
  });

  it("skips desktop preload when an opaque desktop welcome covers the room", () => {
    preloadShowroomBackground(mzansiMarketShowroomBackground, { hideOnDesktop: true });

    expect(preloadMock).toHaveBeenCalledWith(mzansiMarketShowroomBackground.src, {
      as: "image",
      fetchPriority: "high",
      media: "(min-width: 768px) and (max-width: 1023.98px)",
    });
    expect(preloadMock).toHaveBeenCalledWith(mzansiMarketShowroomBackground.mobileSrc, {
      as: "image",
      fetchPriority: "high",
      media: "(max-width: 767.98px) and (orientation: portrait)",
    });
  });

  it("leaves a single shared artwork to next/image", () => {
    preloadShowroomBackground({ src: "/images/showrooms/shared.avif" });

    expect(preloadMock).not.toHaveBeenCalled();
  });
});

describe("ShowroomSectionShell artwork", () => {
  it("hides and redirects showroom artwork on desktop when aside covers the room", () => {
    const { container } = render(
      <ShowroomSectionShell
        sectionClassName="showroom-viewport"
        background={mzansiMarketShowroomBackground}
        aside={<div data-testid="desktop-welcome" />}
      >
        <div />
      </ShowroomSectionShell>
    );

    const sources = Array.from(container.querySelectorAll("picture source"));
    expect(sources[0]).toHaveAttribute("media", "(min-width: 1024px)");
    expect(sources[0]?.getAttribute("srcset")).not.toContain(mzansiMarketShowroomBackground.src);
    expect(sources[1]).toHaveAttribute("srcset", mzansiMarketShowroomBackground.src);
    const wrapper = container
      .querySelector('[data-showroom-background="responsive"]')
      ?.closest("div");
    expect(wrapper?.className).toContain("lg:hidden");
  });

  it("keeps the same artwork size while loading and once listings arrive", () => {
    const loading = render(
      <ShowroomSectionShell
        sectionClassName="showroom-viewport"
        background={mzansiMarketShowroomBackground}
      >
        <div />
      </ShowroomSectionShell>
    );
    const populated = render(
      <ShowroomSectionShell
        sectionClassName="showroom-viewport"
        background={mzansiMarketShowroomBackground}
        hasListings
      >
        <div />
      </ShowroomSectionShell>
    );

    const className = (container: HTMLElement) =>
      container.querySelector('[data-showroom-background="responsive"]')?.className;
    expect(className(loading.container)).toBe(className(populated.container));
  });
});
