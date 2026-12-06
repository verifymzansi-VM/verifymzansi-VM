import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type Person,
} from "./support/test-copy";
import { registerVerifiedMember, type VerifiedMember } from "./support/verified-member";

// Organisation invitation page (/organisation-invite), on the restored
// website in foundation mode against the private test copy (checklist items
// 36 and 46):
// - an administrator invitation: a visitor is asked to sign in, another
//   signed-in member is told to sign in with the invited email address (the
//   server compares the email; the page sees only its masked form), and the
//   invited, ID-reviewed member accepts it and reaches the console;
// - a business invitation: an ID-reviewed member sees "{Organisation}
//   invites your business", ticks the consent line and joins; the link is
//   then used.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

const suffix = randomUUID().slice(0, 8);
const slug = `e2e-invite-org-${suffix}`;
const name = `E2E Invite Chamber ${suffix}`;
const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`;

let invitee: VerifiedMember;
let other: VerifiedMember;
let business: VerifiedMember;
let orgId: string;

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

async function signInBrowser(context: BrowserContext, person: Person) {
  const session = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

/** An open invitation written as the database owner (the commands that make
 * them have their own database checks). */
function invitation(purpose: "admin" | "business", email: string | null) {
  const plain = token();
  queryTestCopy(
    `insert into private.organisation_invites(organisation_id,purpose,email,token_hash,invited_by,expires_at)
     values('${orgId}','${purpose}',${email ? sqlText(email.toLowerCase()) : "null"},'${hash(plain)}',
       '${invitee.id}',now()+interval '7 days');`
  );
  return plain;
}

test.describe("organisation invitations", () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    invitee = await registerVerifiedMember("orginvitee");
    other = await registerVerifiedMember("orgother");
    business = await registerVerifiedMember("orgbusiness");
    orgId = queryTestCopy(
      `insert into private.organisations(slug,name,organisation_type,programme_status,is_public,admin_limit,
         agreement_version,agreement_accepted_at,agreement_accepted_by)
       values(${sqlText(slug)},${sqlText(name)},'chamber_of_commerce','affiliation_only',true,3,
         'institution-agreement-v1',now(),'${invitee.id}') returning id;`
    );
  });

  test.afterAll(() => {
    if (orgId) queryTestCopy(`delete from private.organisations where id='${orgId}';`);
  });

  test("an administrator invitation shows Accept only to the invited, ID-reviewed member", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const plain = invitation("admin", invitee.email);
    const path = `/organisation-invite?token=${plain}`;

    // A visitor is asked to sign in.
    const visitor = await browser.newContext({ serviceWorkers: "block" });
    const visitorOutside = await guard(visitor);
    const visitorPage = await visitor.newPage();
    await visitorPage.goto(path);
    await expect(
      visitorPage.getByRole("heading", { level: 1, name: `Manage ${name}` })
    ).toBeVisible();
    await expect(visitorPage.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
    await expect(visitorPage.getByRole("button", { name: /Become an administrator/ })).toHaveCount(
      0
    );
    expect(visitorOutside).toEqual([]);
    await visitor.close();

    // Another member: sign in with the invited address; the address is masked.
    const wrong = await browser.newContext({ serviceWorkers: "block" });
    await guard(wrong);
    await signInBrowser(wrong, { email: other.email, password: other.password });
    const wrongPage = await wrong.newPage();
    await wrongPage.goto(path);
    await expect(wrongPage.getByText("Sign in with the invited email address.")).toBeVisible();
    await expect(wrongPage.getByRole("button", { name: /Become an administrator/ })).toHaveCount(0);
    await expect(wrongPage.getByText(invitee.email.toLowerCase(), { exact: false })).toHaveCount(0);
    await wrong.close();

    // The invited member accepts it.
    const right = await browser.newContext({ serviceWorkers: "block" });
    await guard(right);
    await signInBrowser(right, { email: invitee.email, password: invitee.password });
    const page = await right.newPage();
    await page.goto(path);
    const accept = page.getByRole("button", { name: `Become an administrator of ${name}` });
    await expect(accept).toBeVisible();
    await accept.click();
    // An organisation administrator must set up an authenticator app first
    // (checklist item 53), then lands on the organisation console.
    await page.waitForURL(
      (url) =>
        url.pathname === "/account/two-step" &&
        url.searchParams.get("setup") === "1" &&
        url.searchParams.get("next") === `/dashboard/organisation/${slug}`
    );
    expect(
      queryTestCopy(
        `select role from private.organisation_admins where organisation_id='${orgId}' and account_id='${invitee.id}';`
      )
    ).toBe("owner");
    await right.close();
  });

  test("a business invitation: consent, Join, and the link is used once", async ({ browser }) => {
    test.setTimeout(120_000);
    const plain = invitation("business", null);
    const context = await browser.newContext({ serviceWorkers: "block" });
    const outside = await guard(context);
    await signInBrowser(context, { email: business.email, password: business.password });
    const page = await context.newPage();
    await page.goto(`/organisation-invite?token=${plain}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `${name} invites your business` })
    ).toBeVisible();
    const join = page.getByRole("button", { name: "Join" });
    await expect(join).toBeDisabled();
    await page.getByLabel("Member or registration number (optional)").fill("CH-0042");
    await page.getByLabel(`${name} sees your business name, posts and their status.`).check();
    await join.click();
    await expect(page).toHaveURL(/\/dashboard\/affiliations$/);
    expect(
      queryTestCopy(
        `select affiliation_type||':'||status from private.organisation_affiliations
         where organisation_id='${orgId}' and account_id='${business.id}';`
      )
    ).toBe("member:active");
    await page.goto(`/organisation-invite?token=${plain}`);
    await expect(page.getByText("This invitation has already been accepted.")).toBeVisible();
    expect(outside).toEqual([]);
    await context.close();
  });
});
