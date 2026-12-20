#!/usr/bin/env node
import assert from "node:assert/strict";
import { applyStepsBefore, openUpdateCheck, sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import { contactFixture } from "./lib/foundation-contact-fixture.mjs";
const harness = await openUpdateCheck("");
const { database, json, q, fails } = harness;
try {
  const { step } = applyStepsBefore(database, "20261220222500_listing_buttons_and_contacts.sql");
  applySteps(database, [step]);
  const { post, reveal, revealSql, OWNER_PHONE } = contactFixture(harness);
  const details = {
    category_details: {
      customer_access: { publishAddress: false },
      action_order: ["booking", "call"],
      follow_network: "instagram",
    },
    location_address: "Private address",
    map_directions: "https://maps.example.org/",
  };
  const display = (data) =>
    json(`select internal.public_post_presentation_data('business',${sqlJsonb(data)})`);
  assert.equal(display(details).map_directions, undefined);
  const shown = display({ ...details, public_pin: true });
  assert.equal(shown.location_address, undefined);
  assert.equal(shown.map_directions, details.map_directions);
  assert.deepEqual(shown.category_details.action_order, ["booking", "call"]);
  assert.equal(shown.category_details.follow_network, "instagram");
  const contacts = { phone: "0111234567", whatsapp: "0821234567" };
  for (const kind of ["listing", "business", "event"]) {
    const both = { channels: ["call", "whatsapp"], methods: ["call", "whatsapp"] };
    const legacy = post(kind, contacts, both);
    assert.equal(reveal(legacy, "call"), OWNER_PHONE);
    const posted = post(kind, { ...contacts, custom: ["whatsapp"] }, both);
    assert.equal(reveal(posted, "call"), OWNER_PHONE);
    assert.equal(reveal(posted, "whatsapp"), "+27821234567");
    assert.doesNotMatch(
      q(`select internal.frontend_post_presentation('${posted}')`),
      /821234567|111234567/
    );
    fails("set role anon;" + revealSql(posted, "whatsapp"), "42501");
    const calls = post(
      kind,
      { ...contacts, custom: ["call", "whatsapp"] },
      { channels: ["call"], methods: ["call"] }
    );
    assert.equal(reveal(calls, "call"), "+27111234567");
    assert.equal(reveal(calls, "whatsapp"), "");
    assert.equal(
      reveal(post(kind, { ...contacts, custom: ["call"] }, { ...both, live: false }), "call"),
      ""
    );
  }
  console.log("PASS listing buttons, pins and contact choices");
} finally {
  database.stop();
}
