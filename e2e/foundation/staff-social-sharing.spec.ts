import { expect, test, type BrowserContext, type Locator } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import { SOCIAL_SHARE_WORDING_VERSION } from "../../src/lib/social-share";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type Person,
} from "./support/test-copy";

// Staff social sharing tool (ledger group 1000), on the restored website in
// foundation mode against the private test copy:
// - an admin sees a shared post's card: the caption with its tagged link, a
//   copy button per account, and photo downloads named after the post
//   (admin attachment);
// - marking it as posted on Facebook records the admin's mark and shows
//   "Posted on Facebook, ..., by you";
// - once the poster changes their answer to no, the Take down list names
//   Facebook, and "Removed from Facebook" asks to confirm before it records
//   the removal.
// The poster's answers are trusted local steps (rows as the member's own
// command writes them); the marks go through the page and its route.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const PAGE = "/admin/social-sharing";
const TITLE = "Fixture Mzansi Motor Workshop";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

let post: { id: string; title: string };

/** Only the copy's website and its gateway; anything else is aborted. */
async function guard(context: BrowserContext) {
  const outside: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP_ORIGIN || url.origin === API_ORIGIN) return route.continue();
    outside.push(url.origin);
    return route.abort("blockedbyclient");
  });
  return outside;
}

/** Waits until React has hydrated the element (as staff-member-invitations.spec.ts). */
async function hydrated(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect
    .poll(() =>
      locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__react")))
    )
    .toBe(true);
}

async function signInBrowser(context: BrowserContext, person: Person) {
  const session = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

/** Trusted local step: the poster's sharing answer, as their own command records it. */
function answer(granted: boolean) {
  const id = queryTestCopy(
    "insert into private.post_social_share_events(post_id, account_id, granted, wording_version, terms_version, source) " +
      `select p.id, p.owner_id, ${granted}, '${SOCIAL_SHARE_WORDING_VERSION}', c.version, 'dashboard' ` +
      "from private.posts p cross join private.posting_terms_current c " +
      `where p.id = '${post.id}' and c.singleton returning id;`
  );
  expect(id).toMatch(UUID);
}

/** The latest mark for the post on an account: posted, removed or none. */
function latestMark(platform: string) {
  return queryTestCopy(
    "select coalesce((select action from private.social_share_posting_events " +
      `where post_id = '${post.id}' and platform = '${platform}' ` +
      "order by recorded_at desc, id desc limit 1), 'none');"
  );
}

test.describe("staff social sharing", () => {
  test.beforeAll(() => {
    const seeded = readTestCopy().posts.find((entry) => entry.title === TITLE);
    expect(seeded?.id).toMatch(UUID);
    post = { id: seeded!.id, title: TITLE };
    answer(true);
  });

  test.afterAll(() => {
    // Leave the post unshared; the answers and marks stay (append-only).
    if (post) answer(false);
  });

  test("an admin posts a shared post on Facebook, then records its removal", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const outside = await guard(context);
    await signInBrowser(context, "admin");
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { level: 1, name: "Social sharing" })).toBeVisible();

    const share = page.getByRole("region", { name: "May be shared" });
    const card = share.getByRole("listitem").filter({
      has: page.getByRole("heading", { level: 3, name: post.title }),
    });
    await expect(card).toHaveCount(1);

    // The caption carries the Facebook link; each account has a copy button.
    const caption = card.getByRole("textbox", { name: `Caption for ${post.title}` });
    await expect(caption).toHaveValue(
      new RegExp(
        `^${post.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · .*Listed on VerifyMzansi: .*\\?utm_source=facebook&utm_medium=social&utm_campaign=customer-post$`
      )
    );
    for (const platform of ["Facebook", "Instagram", "TikTok", "YouTube"])
      await expect(
        card.getByRole("button", { name: `Copy ${platform} link for ${post.title}` })
      ).toBeVisible();

    // The cover photo downloads as an attachment named after the post.
    const download = card.getByRole("link", { name: `Download photo 1 of ${post.title}` });
    const href = await download.getAttribute("href");
    expect(href).toMatch(
      /^\/api\/admin\/social-sharing\/download\?post=[0-9a-f-]{36}&file=media\/[0-9a-f-]{36}$/
    );
    const file = await page.request.get(href!);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-disposition"]).toMatch(
      /^attachment; filename="[a-z0-9-]+-photo-1\.(jpg|png|webp|avif|gif)"$/
    );

    // A retry after a failed attempt finds the earlier Facebook mark: clear it
    // first (on a share card the clear needs no confirm step).
    if (latestMark("facebook") === "posted") {
      const clear = card.getByRole("button", { name: `Removed from Facebook: ${post.title}` });
      await hydrated(clear);
      await clear.click();
      await expect.poll(() => latestMark("facebook")).toBe("removed");
    }

    // Mark as posted on Facebook.
    const markButton = card.getByRole("button", {
      name: `Mark as posted on Facebook: ${post.title}`,
    });
    await hydrated(markButton);
    await markButton.click();
    await expect(card.getByText("Marked as posted on Facebook.")).toBeVisible();
    await expect(card.getByText(/^Posted on Facebook, .+, by you$/).first()).toBeVisible();
    expect(latestMark("facebook")).toBe("posted");

    // The poster changes their answer to no: the share comes down.
    answer(false);
    expect((await page.request.get(href!)).status()).toBe(403);
    await page.reload();
    const takeDown = page.getByRole("region", { name: "Take down" });
    const row = takeDown.getByRole("row").filter({ hasText: post.title });
    await expect(row.getByText(/^Posted on Facebook, .+, by you$/)).toBeVisible();
    const removed = row.getByRole("button", { name: `Removed from Facebook: ${post.title}` });
    await hydrated(removed);
    await removed.click();
    expect(latestMark("facebook")).toBe("posted");
    await row.getByRole("button", { name: `Confirm removed from Facebook: ${post.title}` }).click();
    await expect.poll(() => latestMark("facebook")).toBe("removed");
    await expect(row.getByText("Not posted on our accounts")).toBeVisible();
    expect(outside).toEqual([]);
  });
});
