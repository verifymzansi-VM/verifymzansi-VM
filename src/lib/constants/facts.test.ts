// Facts defined once (checklist item 55): prices and staff powers come from
// the database (database/foundation/current/facts.json, generated from the
// replay), and this test fails when a website copy differs from it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import termsCatalogue from "@/lib/legal/terms-documents/catalogue.json";
import { ROLE_CAPABILITIES } from "@/lib/auth/roles";
import { nativeCapabilityFor } from "@/lib/auth/native-capabilities";
import { packageTotalCents } from "@/lib/billing/slot-packages";
import { DEFAULT_COMMERCIAL_SETTINGS } from "@/lib/commercial/settings";
import { DATABASE_FACTS, factPriceCents } from "@/lib/constants/facts";
import { RETAIL_OFFERS, SPONSOR_PLACE_PRICE_CENTS_PER_30_DAYS } from "@/lib/constants/pricing";
import type { StaffRole } from "@/types/enums";

/* ── Staff powers ─────────────────────────────────────────── */

const DATABASE_ROLE: Record<StaffRole, string> = {
  moderator: "moderator",
  governance_controller: "governor",
  admin: "admin",
};

/** Website names no database capability backs: they only shape the
 * preserved back-office screens. */
const WEBSITE_ONLY = new Set([
  "posting:bypass_limits",
  "case:view",
  "case:recommend",
  "case:escalate",
  "case:add_note",
  "decision:reject",
  "decision:override",
  "decision:reopen",
  "appeal:review",
]);

/** Database powers with no website name: pages check them by their database
 * name (nav.ts `nativeCapability`, the assigned capabilities) or not at all. */
const DATABASE_ONLY = new Set([
  "account:contain",
  "case:claim",
  "content:hide",
  "content:restore",
  "cost:acknowledge",
  "cost:view",
  "decision:propose",
  "decision:withdraw",
  "event:flag_duplicate",
  "evidence:fraud_hold",
  "evidence:view",
  "legal_hold:manage",
  "payments:confirm_transfer",
  "post:moderate",
  "queue:reassign",
  "report:resolve",
  "slots:raise_limit",
  "support:update",
  "support:view",
  "verification:decide_routine",
]);

const roles = Object.keys(ROLE_CAPABILITIES) as StaffRole[];
const websiteNames = [...new Set(roles.flatMap((role) => [...ROLE_CAPABILITIES[role]]))].sort();
const databaseNames = [
  ...new Set(DATABASE_FACTS.staffCapabilities.map((row) => row.capability)),
].sort();

/** Every difference between the website's and the database's staff powers. */
function staffPowerDifferences(
  website: Record<StaffRole, ReadonlySet<string>>,
  database: readonly { role: string; capability: string }[]
): string[] {
  const known = new Set(database.map((row) => row.capability));
  const differences: string[] = [];
  const mapped = new Set<string>();
  for (const name of [...new Set(Object.values(website).flatMap((set) => [...set]))].sort()) {
    const native = nativeCapabilityFor(name);
    if (WEBSITE_ONLY.has(name)) {
      if (known.has(native))
        differences.push(`${name} is listed website-only but the database has ${native}`);
    } else if (!known.has(native)) {
      differences.push(
        `${name} (${native}) is not a database capability and not listed website-only`
      );
    } else {
      mapped.add(native);
    }
  }
  for (const capability of [...known].sort()) {
    if (mapped.has(capability) && DATABASE_ONLY.has(capability)) {
      differences.push(`${capability} is listed database-only but the website names it`);
    } else if (!mapped.has(capability) && !DATABASE_ONLY.has(capability)) {
      differences.push(`${capability} is a database capability the website neither maps nor lists`);
    }
  }
  for (const role of Object.keys(website) as StaffRole[]) {
    const dbRole = DATABASE_ROLE[role];
    const granted = new Set(
      database
        .filter((row) => row.role === dbRole && mapped.has(row.capability))
        .map((row) => row.capability)
    );
    const shown = new Map<string, string>();
    for (const name of website[role]) {
      const native = nativeCapabilityFor(name);
      if (mapped.has(native)) shown.set(native, name);
    }
    for (const [native, name] of [...shown].sort()) {
      if (!granted.has(native)) {
        differences.push(`${dbRole}: the website gives ${name} (${native}); the database does not`);
      }
    }
    for (const native of [...granted].sort()) {
      if (!shown.has(native)) {
        differences.push(`${dbRole}: the database grants ${native}; the website does not`);
      }
    }
  }
  return differences;
}

describe("staff powers come from the database", () => {
  it("facts.json lists every staff role", () => {
    const dbRoles = new Set(DATABASE_FACTS.staffCapabilities.map((row) => row.role));
    expect([...dbRoles].sort()).toEqual(Object.values(DATABASE_ROLE).sort());
    expect(websiteNames.length).toBeGreaterThan(0);
    expect(databaseNames.length).toBeGreaterThan(0);
  });

  it("the website's ROLE_CAPABILITIES equal the database's staff_capabilities", () => {
    expect(staffPowerDifferences(ROLE_CAPABILITIES, DATABASE_FACTS.staffCapabilities)).toEqual([]);
  });

  it("names a power the website gives a role that the database refuses", () => {
    const website = {
      ...ROLE_CAPABILITIES,
      moderator: new Set([...ROLE_CAPABILITIES.moderator, "payments:refund"]),
    };
    expect(staffPowerDifferences(website, DATABASE_FACTS.staffCapabilities)).toContain(
      "moderator: the website gives payments:refund (payments:refund); the database does not"
    );
  });
});

/* ── Prices ───────────────────────────────────────────────── */

const RETAIL_CODES = {
  RETAIL_30D: "individual_30d",
  RETAIL_90D: "individual_90d",
  RETAIL_180D: "individual_180d",
};

describe("prices come from the database", () => {
  it("facts.json holds one price on sale per plan code", () => {
    const codes = DATABASE_FACTS.planVersions.map((row) => row.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("the website's price constants are the database's prices", () => {
    for (const offer of RETAIL_OFFERS) {
      const code = RETAIL_CODES[offer.planCode as keyof typeof RETAIL_CODES];
      const plan = DATABASE_FACTS.planVersions.find((row) => row.code === code);
      expect({ code, priceCents: offer.priceCents, durationDays: offer.durationDays }).toEqual({
        code,
        priceCents: plan?.priceCents,
        durationDays: plan?.durationDays,
      });
    }
    expect(SPONSOR_PLACE_PRICE_CENTS_PER_30_DAYS).toBe(factPriceCents("sponsor_place"));
    for (const days of [30, 90, 180] as const) {
      expect(packageTotalCents(1, days)).toBe(factPriceCents(`slot_package_${days}d`));
    }
  });
});

/* ── Rand amounts written in page text ────────────────────── */

const commission = DEFAULT_COMMERCIAL_SETTINGS.partner.commissionBps / 10_000;
const slot30 = factPriceCents("individual_30d");
const package30 = factPriceCents("slot_package_30d");

/** Every amount page text may write, each worked out from a database price. */
function allowedAmounts(): Map<number, string> {
  const allowed = new Map<number, string>();
  const allow = (cents: number, why: string) => {
    if (!allowed.has(Math.round(cents))) allowed.set(Math.round(cents), why);
  };
  for (const plan of DATABASE_FACTS.planVersions) allow(plan.priceCents, plan.code);
  allow(slot30 * 12, "individual_30d bought every month for a year");
  allow(5 * package30, "the smallest package: 5 slots for 30 days");
  allow(25 * factPriceCents("slot_package_90d"), "25 package slots for 90 days");
  allow(slot30 * commission, "partner commission on one 30-day slot");
  allow(5 * package30 * commission, "partner commission on the smallest package");
  allow(slot30 * 12 * commission, "partner commission on a year of 30-day slots");
  // Not catalogue prices: the cancellation fee of the refund policy, and nil.
  allow(5_000, "cancellation fee (Terms)");
  allow(0, "nothing");
  return allowed;
}

/** The pages that write prices, and the current Terms (legal text: checked, never edited here). */
const ROOT = process.cwd();
const PRICE_PAGES = [
  "src/app/pricing/page.tsx",
  "src/app/pricing/multi-listing/page.tsx",
  "src/app/advertise/page.tsx",
  "src/app/partner-programme/page.tsx",
  "src/app/billing/package/package-checkout.tsx",
  "src/components/billing/billing-faq.tsx",
  "src/components/billing/pricing-offers.tsx",
  `src/lib/legal/terms-documents/${termsCatalogue.active_version}.json`,
];

/** Each "R69", "R13.80" or "R7,500" written in `text`, in cents. */
function randAmounts(text: string): { written: string; cents: number }[] {
  return [
    ...text.matchAll(/(?<![A-Za-z0-9])R\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\d])/g),
  ].map((match) => ({
    written: match[0],
    cents: Number(match[1].replaceAll(",", "")) * 100 + Number(match[2] ?? 0),
  }));
}

/** Every amount in the listed files that no database price explains. */
function unexplainedAmounts(files: Record<string, string>, allowed = allowedAmounts()) {
  return Object.entries(files).flatMap(([file, text]) =>
    randAmounts(text)
      .filter((amount) => !allowed.has(amount.cents))
      .map((amount) => `${file}: ${amount.written} is not a database price or worked out from one`)
  );
}

describe("rand amounts written in page text match the database", () => {
  it("every amount on the pricing pages and in the current Terms is a database price or worked out from one", () => {
    const files = Object.fromEntries(
      PRICE_PAGES.map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")])
    );
    expect(unexplainedAmounts(files)).toEqual([]);
    // The check reads real amounts (a regex that matched nothing would pass).
    expect(
      randAmounts(files["src/app/partner-programme/page.tsx"]).map((a) => a.written)
    ).toContain("R13.80");
  });

  it("names a written amount that differs", () => {
    expect(unexplainedAmounts({ "page.tsx": "Slots cost R79, R1,000 or R0." })).toEqual([
      "page.tsx: R79 is not a database price or worked out from one",
      "page.tsx: R1,000 is not a database price or worked out from one",
    ]);
  });
});
