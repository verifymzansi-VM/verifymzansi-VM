import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * Keyboard, contrast and moving-content checks (roadmap M10.1), shared by the
 * stub suite's e2e/a11y.spec.ts and the foundation suite's a11y spec. They use
 * only test-mode pages (/dev/*) and public pages, and answer the listing feeds
 * themselves where the result must not depend on the data in the copy.
 */

type Rgb = [number, number, number];

function parseRgb(value: string): Rgb {
  const match = value.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (!match) throw new Error(`Not an rgb colour: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** WCAG contrast of an element's text colour on its own (solid) background. */
export async function ownContrastRatio(element: Locator): Promise<number> {
  const { color, background } = await element.evaluate((el) => {
    const style = getComputedStyle(el);
    return { color: style.color, background: style.backgroundColor };
  });
  const [lighter, darker] = [luminance(parseRgb(color)), luminance(parseRgb(background))].sort(
    (a, b) => b - a
  );
  return (lighter + 0.05) / (darker + 0.05);
}

/** Opens a dialog from the keyboard, closes it with Escape, and expects focus back on the opener. */
async function expectFocusReturnsAfterEscape(page: Page, opener: Locator) {
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Let the 200 ms opening animation finish first, so Escape always closes a
  // fully open dialog.
  await dialog.evaluate((element) =>
    Promise.all(
      element
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {}))
    )
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  // The ring shows: focus came back as keyboard focus, not a silent programmatic one.
  expect(await opener.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
}

/**
 * Turns off the blur behind dialogs. The test browsers paint without a graphics
 * card, and Linux WebKit then freezes for seconds on each full-screen blurred
 * frame: the 200 ms closing animation started and ended normally, but so late
 * that the dialog was still there after the 5 s limit. Only the look changes;
 * the closing animation, its events and the focus return stay as they are.
 */
async function withoutBackdropBlur(page: Page) {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      "* { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }"
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** Empty answers from both Tourism & Events feeds, whatever the copy holds. */
async function answerEmptyTourismFeeds(page: Page) {
  await page.route(/\/api\/businesses(\?|$)/, (route) =>
    route.fulfill({ json: { businesses: [], total: 0, page: 1, limit: 24 } })
  );
  await page.route(/\/api\/promotions(\?|$)/, (route) =>
    route.fulfill({
      json: { promotions: [], accountProfiles: [], businesses: [], total: 0, page: 1, limit: 24 },
    })
  );
}

async function expectNoSeriousAxeFindings(page: Page, include?: string) {
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  const serious = violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) }))).toEqual([]);
}

export function registerKeyboardA11yChecks() {
  test.describe("keyboard, contrast and moving content (M10.1)", () => {
    test.describe("in a desktop window", () => {
      // The phone projects draw up to 3 pixels per point. At this window size that is
      // a 4098 x 2304 picture, which no phone has and which WebKit paints too slowly.
      test.use({ deviceScaleFactor: 1 });

      test("contact dialogs give keyboard focus back to the button that opened them", async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.goto("/dev/immersive");
        await withoutBackdropBlur(page);
        const enquiry = page.getByRole("button", { name: "Send an enquiry", exact: true });
        await expect(enquiry).toBeVisible();
        await expectFocusReturnsAfterEscape(page, enquiry);
        await expectFocusReturnsAfterEscape(
          page,
          page.getByRole("button", { name: "Report", exact: true })
        );
        await expectFocusReturnsAfterEscape(
          page,
          page.getByRole("group", { name: "Post actions" }).getByRole("button", {
            name: "Send a private enquiry",
          })
        );
      });
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`the selected Events tab has text contrast of at least 4.5:1 (${scheme})`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await answerEmptyTourismFeeds(page);
        await page.goto("/tourism-events?tab=events&type=event");
        const eventsTab = page.locator("#tab-events");
        await expect(eventsTab).toHaveAttribute("aria-selected", "true");
        // Let the tab's colour transition finish before reading the colours.
        await expect
          .poll(() => ownContrastRatio(eventsTab), { timeout: 5_000 })
          .toBeGreaterThanOrEqual(4.5);
        await expectNoSeriousAxeFindings(page, "[role=tablist]");
      });
    }

    test("Tourism & Events says it has nothing yet when no filter is set", async ({ page }) => {
      await answerEmptyTourismFeeds(page);
      await page.goto("/tourism-events");
      const empty = page.getByTestId("promotions-grid-empty");
      await expect(empty).toContainText("No stays or events yet");
      await expect(empty).not.toContainText("match your filters");
      await expect(empty.getByRole("button", { name: /clear all filters/i })).toHaveCount(0);
      await expect(empty.getByRole("link", { name: /list a stay or place/i })).toBeVisible();
      await expectNoSeriousAxeFindings(page);

      await page.goto("/tourism-events?province=Gauteng");
      await expect(empty).toContainText("Nothing matches your filters");
      await expect(empty.getByRole("button", { name: /clear all filters/i })).toBeVisible();
    });

    test("the desktop showroom is silent while it rotates and announces once the visitor takes over", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/dev/showroom-drag");
      const slides = page.getByLabel("Carousel slides");
      const live = page.locator("[aria-live]").filter({ hasText: /^Slide \d+ of \d+$/ });

      await expect(page.getByRole("button", { name: /^(Pause|Play) slides$/ })).toHaveCount(0);
      await expect(live).toHaveAttribute("aria-live", "off");

      // Focus on the slides holds them, so the visitor's own moves are announced.
      await slides.focus();
      await expect(live).toHaveAttribute("aria-live", "polite");
      await page.keyboard.press("ArrowRight");
      await slides.blur();
      // After any interaction the showroom no longer moves by itself.
      await expect(live).toHaveAttribute("aria-live", "polite");
    });

    test("the showroom stays announced when it never moves by itself", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/dev/showroom-drag");
      const live = page.locator("[aria-live]").filter({ hasText: /^Slide \d+ of \d+$/ });
      await expect(live).toHaveAttribute("aria-live", "polite");
      await expect(page.getByRole("button", { name: /^(Pause|Play) slides$/ })).toHaveCount(0);
    });

    test("the error page sends a signed-out visitor to the homepage", async ({ page }) => {
      await page.goto("/error");
      const actions = page.getByRole("main").getByRole("link", { name: /^Go to / });
      await expect(actions).toHaveText(["Go to homepage"]);
      await expect(actions.first()).toHaveAttribute("href", "/");
      await expectNoSeriousAxeFindings(page);
    });
  });
}
