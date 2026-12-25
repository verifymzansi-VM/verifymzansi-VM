import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { buildFixtureSlides } from "../../src/app/dev/immersive/fixtures";

// Video mode on its fixed browser test page /dev/video-mode (test mode only),
// moved from the stub suite's e2e/video-mode.spec.ts (PORTING.md); only the
// filter-tab click now waits for hydration.
// The page builds its posts from src/app/dev/immersive/fixtures; feed, image
// and like requests are answered in the browser, so it reads nothing from the
// test copy. The last checks open the real area pages' filter tabs.

const slides = buildFixtureSlides();
const market = slides.filter((slide) => slide.vertical === "market");
const business = slides.filter((slide) => slide.vertical === "business");
const events = slides.filter((slide) => slide.kind === "event");
const stays = slides.filter((slide) => slide.kind === "tourism");

const sizes = [
  [360, 640],
  [390, 844],
  [640, 360],
];

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** A touch swipe on the stage, as a phone would send it. */
async function swipe(page: Page, from: [number, number], to: [number, number]) {
  await page.locator(".vm-stage").evaluate(
    async (stage, [start, end]) => {
      const fire = (type: string, x: number, y: number) =>
        stage.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 11,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY: y,
            bubbles: true,
          })
        );
      fire("pointerdown", start[0], start[1]);
      for (let step = 1; step <= 6; step++) {
        fire(
          "pointermove",
          start[0] + ((end[0] - start[0]) * step) / 6,
          start[1] + ((end[1] - start[1]) * step) / 6
        );
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
      fire("pointerup", end[0], end[1]);
    },
    [from, to] as const
  );
}

// The site registers its service worker in the browser tests too. Playwright's
// page.route can miss requests from a page that worker controls (WebKit routes
// them past the page), so specs that answer requests in the browser block it,
// as Playwright recommends for request interception.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, "Video mode is for phones and tablets");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://images.unsplash.com/**", (route) =>
    route.fulfill({
      path: path.resolve("public/images/showrooms/tourism-v2-desktop.avif"),
      contentType: "image/avif",
    })
  );
  await page.route("**/api/engagement/like", (route) =>
    route.fulfill({ json: { liked: true, likeCount: 248 } })
  );
});

for (const [width, height] of sizes) {
  test(`rails, post info and media fit without overlap at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/dev/video-mode");
    await expect(heading(page)).toHaveText(market[0].title);
    const boxes = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      };
      return {
        sections: box(".vm-sections"),
        info: box(".vm-info"),
        actions: box(".vm-actions"),
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    expect(boxes.pageWidth).toBeLessThanOrEqual(width);
    expect(boxes.info.right).toBeLessThanOrEqual(boxes.actions.left);
    // The post info never sits under the section rail.
    const besideRail = boxes.info.left >= boxes.sections.right;
    const belowRail = boxes.info.top >= boxes.sections.bottom;
    expect(besideRail || belowRail).toBe(true);
    for (const rail of [boxes.actions, boxes.sections]) {
      expect(rail.top).toBeGreaterThanOrEqual(0);
      expect(rail.bottom).toBeLessThanOrEqual(height);
    }
    // Every control is at least 44px for a thumb.
    const small = await page
      .locator(".vm-actions button, .vm-actions a, nav[aria-label='Sections'] button")
      .evaluateAll(
        (elements) =>
          elements
            .map((element) => element.getBoundingClientRect())
            .filter((rect) => rect.width < 44 || rect.height < 44).length
      );
    expect(small).toBe(0);
  });
}

test("swipes move between posts and media; the edge is left to the system", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);

  await swipe(page, [195, 600], [195, 200]);
  await expect(heading(page)).toHaveText(market[1].title);
  await expect(page).toHaveURL(new RegExp(`post=${market[1].id}`));

  await swipe(page, [300, 400], [80, 400]);
  await expect(page).toHaveURL(/m=1/);

  // Sideways from the very edge belongs to the phone's back gesture.
  await swipe(page, [4, 400], [250, 400]);
  await expect(page).toHaveURL(/m=1/);

  await swipe(page, [195, 200], [195, 600]);
  await expect(heading(page)).toHaveText(market[0].title);
});

test("sections, Tourism and Events apart, and the roll-over into the next area", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await page.getByRole("button", { name: "Business", exact: true }).click();
  await expect(heading(page)).toHaveText(business[0].title);
  await expect(page).toHaveURL(/v=business/);

  await page.getByRole("button", { name: "Tourism", exact: true }).click();
  await expect(page).toHaveURL(/kind=stays/);
  await expect(heading(page)).toHaveText(stays[0].title);
  await page.getByRole("button", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/kind=events/);
  await expect(heading(page)).toHaveText(events[0].title);

  // Past the last event the feed carries on into Business, with the area's filters reset.
  for (let index = events.length - 1; index > 0; index--) {
    await swipe(page, [195, 600], [195, 200]);
  }
  await swipe(page, [195, 600], [195, 200]);
  await expect(page.getByText("Now showing Business")).toBeAttached();
  await expect(heading(page)).toHaveText(business[0].title);
  await expect(page).toHaveURL(/v=business/);
  await expect(page).not.toHaveURL(/kind=events/);
  await expect(page.getByRole("button", { name: "Business", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  // Back past Business's first post returns to the events, filters and all.
  await swipe(page, [195, 200], [195, 600]);
  await expect(page).toHaveURL(/kind=events/);
});

test("after 4 s of playback the left column and top bar fade; the action bar and the rest stay", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const root = page.locator("[data-chrome]");
  await page.clock.fastForward(3000);
  await expect(root).toHaveAttribute("data-chrome", "shown");
  await page.clock.fastForward(1500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");

  // Hidden controls cannot be reached by touch, keyboard or screen readers.
  await expect(page.locator("[data-vm-chrome][inert]")).toHaveCount(2);
  for (const kept of [
    page.getByRole("group", { name: "Post actions" }),
    page.getByRole("link", { name: /^Details/ }),
    heading(page),
    page.getByRole("slider", { name: "Seek playback" }),
    page.getByRole("button", { name: "Turn sound on" }),
  ]) {
    await expect(kept).toBeVisible();
    expect(await kept.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(false);
  }

  // Swiping still works and shows the next post's controls again.
  await swipe(page, [195, 600], [195, 200]);
  await expect(page).toHaveURL(new RegExp(`post=${market[1].id}`));
  await expect(root).toHaveAttribute("data-chrome", "shown");
});

test("a tap on hidden controls shows them and keeps playing; the next tap pauses", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const root = page.locator("[data-chrome]");
  const paused = () => page.locator("video").evaluate((video: HTMLVideoElement) => video.paused);
  await page.clock.fastForward(4500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");

  await page.getByRole("button", { name: "Show controls" }).click();
  await expect(root).toHaveAttribute("data-chrome", "shown");
  expect(await paused()).toBe(false);

  await page.getByRole("button", { name: "Pause video" }).click();
  await expect.poll(paused).toBe(true);
  await expect(root).toHaveAttribute("data-chrome", "shown");

  // Playing again, the controls fade 4 s later, as before.
  await page.getByRole("button", { name: "Play video" }).click();
  await page.clock.fastForward(4500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");
});

test("controls stay while the progress line is being dragged", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const root = page.locator("[data-chrome]");
  const box = await page.getByRole("slider", { name: "Seek playback" }).boundingBox();
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  const x = (box?.x ?? 0) + (box?.width ?? 0) * 0.2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Moving along the line counts as activity, so 4 s without a click never hides it mid-drag.
  for (const step of [1, 2, 3]) {
    await page.clock.fastForward(1500);
    await page.mouse.move(x + step * 20, y);
  }
  await expect(root).toHaveAttribute("data-chrome", "shown");
  await page.mouse.up();
  await page.mouse.move(x + 60, y - 300);
  await page.clock.fastForward(4500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");
});

test("Back closes a sheet before it leaves Video mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode?v=business");
  await expect(heading(page)).toHaveText(business[0].title);
  await page.getByRole("button", { name: "More options" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // Only what has no button of its own: no contacts, tickets or Report.
  await expect(page.getByRole("dialog").getByRole("link")).toHaveText(["Directions", "Website"]);
  await expect(page.getByRole("dialog").getByRole("button", { name: /report/i })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/dev\/video-mode/);
  await expect(heading(page)).toHaveText(business[0].title);
});

for (const [width, height] of [[320, 568], ...sizes]) {
  test(`a post can be reported from its own button at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/dev/video-mode?v=business");
    await expect(heading(page)).toHaveText(business[0].title);
    const report = page.getByRole("button", { name: "Report this post" });
    await expect(report).toBeInViewport({ ratio: 1 });
    // The column stays clear of the buttons at the top.
    const [column, close] = await Promise.all([
      page.locator(".vm-actions").boundingBox(),
      page.getByRole("button", { name: "Close Video mode" }).boundingBox(),
    ]);
    expect(column!.y).toBeGreaterThanOrEqual(close!.y + close!.height);
    await report.click();
    const dialog = page.getByRole("dialog", { name: `Report ${business[0].title}` });
    await expect(dialog.getByRole("button", { name: "Scam or fraud" })).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("video")
          .evaluateAll((videos) => videos.every((video) => (video as HTMLVideoElement).paused))
      )
      .toBe(true);
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(heading(page)).toHaveText(business[0].title);
  });
}

for (const [width, height] of [[320, 568], ...sizes]) {
  test(`the longest column leaves Close alone at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/dev/video-mode?v=business");
    await expect(heading(page)).toHaveText(business[0].title);
    // Three more buttons: a post with every contact beside a full action bar.
    await page.locator(".vm-actions-list").evaluate((list) => {
      const share = list.lastElementChild!;
      for (let extra = 0; extra < 3; extra++) list.insertBefore(share.cloneNode(true), share);
    });
    for (const name of ["Close Video mode", "More options", "Report this post"]) {
      const button = page.getByRole("button", { name });
      await expect(button).toBeInViewport({ ratio: 1 });
      // The button itself is what a thumb hits.
      const hit = await button.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [0.15, 0.5, 0.85].every((part) =>
          element.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height * part)
          )
        );
      });
      expect(hit, name).toBe(true);
    }
    // What does not fit is reached by scrolling the column.
    const share = page.getByRole("button", { name: /^Share this post/ }).last();
    await share.scrollIntoViewIfNeeded();
    await expect(share).toBeInViewport({ ratio: 1 });
  });
}

test("enquiry opens as a bottom sheet from the action bar and holds the video", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  // The third ranked action belongs to the bar only, never the rail.
  const enquiry = page
    .locator("[data-vm-control]")
    .getByRole("button", { name: "Send an enquiry", exact: true });
  await expect(enquiry).toBeVisible();
  const actions = page.getByRole("group", { name: "Post actions" });
  await expect(actions.getByRole("button", { name: /send .*enquiry/i })).toHaveCount(0);
  // This post has no website or map, so there is no More button either.
  await expect(page.getByRole("button", { name: "More options" })).toHaveCount(0);
  await enquiry.click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeGreaterThanOrEqual(843);
  await expect
    .poll(() => page.locator("video").evaluate((video: HTMLVideoElement) => video.paused))
    .toBe(true);
});

test("has no detectable accessibility violations", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const results = await new AxeBuilder({ page })
    .include("[aria-roledescription='video mode']")
    .analyze();
  expect(results.violations).toEqual([]);
});

test("the video's progress line is easy to grab and states the time and length", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const seek = page.getByRole("slider", { name: "Seek playback" });
  await expect(seek).toBeAttached();
  const box = await seek.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  // A length is read from the video, so screen readers never hear "of 0:00".
  await expect(seek).not.toHaveAttribute("aria-valuetext", /of 0:00$/);
  // A tap near the end of the bar seeks there and keeps the same post.
  await page.evaluate(() => document.querySelector<HTMLVideoElement>("video")?.pause());
  await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) * 0.8, (box?.y ?? 0) + 12);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const video = document.querySelector<HTMLVideoElement>("video");
        return video ? video.currentTime / video.duration : 0;
      })
    )
    .toBeGreaterThan(0.6);
  await expect(heading(page)).toHaveText(market[0].title);
});

test("tickets stay in view and are not repeated under More", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode?v=tourism&kind=events");
  const tickets = page.getByRole("link", { name: /tickets/i }).first();
  await expect(tickets).toBeVisible();
  // The event has no map or website, so there is nothing to put under More.
  await expect(page.getByRole("button", { name: "More options" })).toHaveCount(0);
});

test("controls brought back with a tap fade again 4 s later", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/video-mode");
  await expect(heading(page)).toHaveText(market[0].title);
  const root = page.locator("[data-chrome]");
  await page.clock.fastForward(4500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");
  await page.getByRole("button", { name: "Show controls" }).click();
  await expect(root).toHaveAttribute("data-chrome", "shown");
  await page.clock.fastForward(4500);
  await expect(root).toHaveAttribute("data-chrome", "hidden");
});

for (const [path, label] of [
  ["/mzansi-market", "Open listing filters"],
  ["/mzansi-business", "Open business filters"],
  ["/tourism-events", "Open tourism and events filters"],
] as const) {
  test(`filters sit on the right wall and open from there on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const tab = page.getByRole("button", { name: new RegExp(`^${label}`) });
    await expect(tab).toBeVisible();
    const box = await tab.boundingBox();
    expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBe(390);
    // A click before the page hydrated does nothing: click again while closed.
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      if (!(await dialog.isVisible())) await tab.click({ timeout: 2_000 });
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  });
}
