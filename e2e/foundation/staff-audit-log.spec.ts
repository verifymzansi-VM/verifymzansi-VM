import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type PersonKey,
} from "./support/test-copy";

// The audit log joins repeated views of one case into a line that opens to
// every record, on the restored website in foundation mode against the private
// test copy, for each role that may open the page; the others are refused.
//
// The records are made for one synthetic case and removed afterwards. The copy
// has a moderator and an admin: for the governor the moderator's role is
// changed for that test only (a trusted local step on the copy).

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const CASE = randomUUID();
const TICKET = randomUUID();
/** In the reasons of this run's setting and slot limit entries only. */
const TAG = `words-${randomUUID().slice(0, 8)}`;
const LOG = `/admin/audit-log?target=${CASE}`;
const staffId = (person: "moderator" | "admin") =>
  `(select id from auth.users where email = '${person}@verifymzansi.test')`;

test.use({ serviceWorkers: "block" });

/** Newest first: 13 views by the moderator, one for another reason, then 50 by the admin. */
test.beforeAll(() => {
  const views = (person: "moderator" | "admin", reason: string, from: number, to: number) =>
    "insert into private.evidence_access_log " +
    "(staff_id, case_id, purpose, case_version, claim_generation, artifact_ids, accessed_at) " +
    `select ${staffId(person)}, '${CASE}', '${reason}', 1, 1, '{}', ` +
    `statement_timestamp() - make_interval(secs => 60 + 2 * n) from generate_series(${from}, ${to}) n;`;
  queryTestCopy(
    "insert into private.evidence_cases (id, subject_id, kind, status) select " +
      `'${CASE}', id, 'registration', 'closed' from auth.users ` +
      "where email = 'invited-member@verifymzansi.test';" +
      views("moderator", "routine_review", 0, 12) +
      views("moderator", "appeal_review", 13, 13) +
      views("admin", "routine_review", 14, 63)
  );
  // A setting change (it stays: such records are permanent, and it changes
  // nothing), an ended slot limit and a support message.
  queryTestCopy(
    "insert into private.identity_check_mode_events (from_mode, to_mode, changed_by, reason, changed_at) " +
      `values ('manual', 'staff_final', ${staffId("admin")}, 'Synthetic ${TAG}', ` +
      "statement_timestamp() - interval '300 days');" +
      "insert into private.individual_slot_limits (identity_hmac, account_id, slot_limit, ends_at, reason, " +
      "granted_by, granted_at, revoked_at, revoked_by, revoke_reason) " +
      `values ('${randomBytes(32).toString("base64url")}', ` +
      "(select id from auth.users where email = 'invited-member@verifymzansi.test'), 10, " +
      `statement_timestamp() - interval '290 days', 'Raise ${TAG}', ${staffId("admin")}, ` +
      "statement_timestamp() - interval '299 days', statement_timestamp() - interval '298 days', " +
      `${staffId("admin")}, 'End ${TAG}');` +
      "insert into private.support_tickets (id, name, email, category, message, status, revision) " +
      `values ('${TICKET}', 'Synthetic Sender', 'sender@verifymzansi.test', 'general_support', ` +
      "'A synthetic private message', 'in_progress', 2);" +
      "insert into private.support_ticket_events (ticket_id, revision, actor_id, status) " +
      `values ('${TICKET}', 2, ${staffId("admin")}, 'in_progress');`
  );
});

test.afterAll(() => {
  queryTestCopy(
    "begin; set local vm.retention = 'on'; " +
      `delete from private.evidence_access_log where case_id = '${CASE}'; ` +
      `delete from private.evidence_cases where id = '${CASE}'; ` +
      `delete from private.individual_slot_limits where reason = 'Raise ${TAG}'; ` +
      `delete from private.support_tickets where id = '${TICKET}'; commit;`
  );
});

function setModeratorRole(role: "moderator" | "governor") {
  queryTestCopy(
    `update private.staff_roles set role = '${role}' where revoked_at is null and user_id = ` +
      `${staffId("moderator")};`
  );
}

/** Signs in; only the copy's website and its gateway can be reached. */
async function signIn(context: BrowserContext, person: PersonKey) {
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return origin === APP_ORIGIN || origin === API_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  const { cookies } = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

const groups = (page: Page) => page.locator("main details");

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(0);
}

for (const { role, person } of [
  { role: "governor", person: "moderator" },
  { role: "admin", person: "admin" },
] as const) {
  test.describe(`audit log: ${role}`, () => {
    test.beforeAll(() => {
      if (person === "moderator") setModeratorRole("governor");
    });
    test.afterAll(() => {
      if (person === "moderator") setModeratorRole("moderator");
    });

    for (const size of [
      { width: 1280, height: 800 },
      { width: 375, height: 667 },
    ]) {
      test(`repeated views open to every record at ${size.width} px`, async ({ context, page }) => {
        await page.setViewportSize(size);
        await signIn(context, person);
        await page.goto(LOG);

        // Page 1: 13 views, the one with another reason, and the first 36 of 50.
        await expect(page.getByText("64 entries · Page 1 of 2")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText(/^50 entries on this page, shown in 3 lines/)).toBeVisible();
        await expect(page.getByText("13 entries", { exact: true })).toBeVisible();
        await expect(page.getByText("36 entries on this page", { exact: true })).toBeVisible();
        await expect(page.getByText(/may be more of these on another page/)).toHaveCount(1);
        await expect(groups(page)).toHaveCount(2);
        await expectNoSidewaysScroll(page);

        // With the keyboard: the group opens in place, every record inside it.
        const first = groups(page).first();
        const records = first.getByRole("listitem");
        await expect(records).toHaveCount(0);
        await first.locator("summary").focus();
        await page.keyboard.press("Enter");
        await expect(records).toHaveCount(13);
        await expect(records.last()).toBeVisible();
        await expect(records.last()).toContainText("Reason: routine_review");
        const times = await records.evaluateAll((items) =>
          items.map((item) => /\d\d:\d\d:\d\d/.exec(item.textContent ?? "")?.[0])
        );
        expect(new Set(times).size).toBe(13);
        await expectNoSidewaysScroll(page);
        const { violations } = await new AxeBuilder({ page })
          .include("main ol")
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze();
        expect(violations.map((violation) => violation.id)).toEqual([]);
        await page.keyboard.press("Enter");
        await expect(records).toHaveCount(0);

        // Page 2 holds the rest, so both pages together show all 64.
        await page.getByRole("link", { name: "Older entries" }).click();
        await expect(page.getByText("64 entries · Page 2 of 2")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText("14 entries on this page", { exact: true })).toBeVisible();

        // The reason filter still finds a single record, on a line of its own.
        await page.goto(`${LOG}&q=appeal`);
        await expect(page.getByText("1 entry", { exact: true })).toBeVisible({ timeout: 20_000 });
        await expect(groups(page)).toHaveCount(0);
      });

      test(`entries read in plain words at ${size.width} px`, async ({ context, page }) => {
        await page.setViewportSize(size);
        await signIn(context, person);
        const main = page.locator("main");
        // The "Target type" filter lists the same words as options.
        const kind = (words: string) =>
          main.getByText(words, { exact: true }).and(page.locator(":not(option)"));

        await page.goto(`/admin/audit-log?target=${TICKET}`);
        await expect(main.getByText("Support message updated")).toBeVisible({ timeout: 20_000 });
        await expect(kind("Support message")).toBeVisible();
        await expect(main.getByText("Reason: Status: in progress")).toBeVisible();
        await expect(main).not.toContainText(/Synthetic Sender|sender@|private message/);

        // Payment entries and those from admin pages are there for an admin only.
        const seen = role === "admin" ? 1 : 0;
        await page.goto(`/admin/audit-log?q=${TAG}`);
        await expect(
          main.getByText(seen ? /^3 entries/ : /^No audit entries match these filters/).first()
        ).toBeVisible({
          timeout: 20_000,
        });
        await expect(main.getByText("ID check setting changed")).toHaveCount(seen);
        await expect(kind("Setting")).toHaveCount(seen);
        await expect(main.getByText(`Reason: manual to staff final: Synthetic ${TAG}`)).toHaveCount(
          seen
        );
        await expect(main.getByText("Slot limit raised", { exact: true })).toHaveCount(seen);
        await expect(main.getByText("Raised slot limit ended", { exact: true })).toHaveCount(seen);
        await expect(main.getByText(/slot_limit|identity_check_mode/)).toHaveCount(0);
        await expectNoSidewaysScroll(page);
      });
    }
  });
}

for (const { who, person, sentTo } of [
  { who: "a moderator", person: "moderator", sentTo: "/admin" },
  { who: "a member", person: "verifiedMember", sentTo: "/dashboard" },
] as const) {
  test(`${who} cannot open the audit log`, async ({ context, page }) => {
    await signIn(context, person);
    // The reply itself holds no record, whatever the browser would show of it.
    const reply = await context.request.get(`${APP_ORIGIN}${LOG}`);
    expect(await reply.text()).not.toMatch(/ID evidence opened|routine_review/);
    await page.goto(LOG);
    await expect(page).toHaveURL(`${APP_ORIGIN}${sentTo}`, { timeout: 20_000 });
    await expect(page.getByText(/ID evidence opened/)).toHaveCount(0);
  });
}
