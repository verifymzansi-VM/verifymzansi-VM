#!/usr/bin/env node
// Behaviour checks for 20261211213000_main_button_and_surname_names.sql: the
// public card read returns the poster's main button in every area (Business
// and Tourism: category_details primary_action, app_store_url, play_store_url,
// order_url; Events: event_details primary_action; Market: primary_action at
// the top) while unknown keys stay hidden, and a member's public name is first initial and
// surname ("T. Dlamini") instead of "Thando D.".
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// then compares names and presentations before and after.
//
//   node --import tsx scripts/test-foundation-main-button-and-surname-names.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261211213000_main_button_and_surname_names.sql";
const PRESENTATION = "internal.public_post_presentation_data(text,jsonb)";
const NAME = "internal.profile_public_name(text)";
const REVIEWED = {
  [PRESENTATION]: "a07fefcadbed5f09ec48986f583008df",
  [NAME]: "4e5bc26d138b3abc6b7f33811e380c25",
};
const UPDATED = {
  [PRESENTATION]: "c690f4489033058eda4c18999e184b38",
  [NAME]: "106fba74c82baf04184271147da7e781",
};
const LABEL = "main button and names";
const NOT_APPLIED =
  /^main button and names: update not applied; posts with a main button or app link: \d+; members with a name of two or more words: \d+$/;
const APPLIED =
  /^main button and names: already applied; posts with a main button or app link: \d+; members with a name of two or more words: \d+$/;

// The same cases as src/lib/account/public-name.test.ts: the website and the
// database must agree.
const NAMES = [
  ["Thando Dlamini", "T. Dlamini"],
  ["  Thando   Sipho   Dlamini ", "T. Dlamini"],
  ["thando dlamini", "T. dlamini"],
  ["René du Plessis", "R. du Plessis"],
  ["Pieter van der Merwe", "P. van der Merwe"],
  ["Anna De Klerk", "A. De Klerk"],
  ["Van Wyk", "V. Wyk"],
  ["Élise Botha", "É. Botha"],
  ["Thando", "Thando"],
  ["Thando D.", "Thando D."],
  ["T. Dlamini", "T. Dlamini"],
];

const DETAILS = {
  category_details: {
    contact_methods: ["call", "whatsapp"],
    booking_url: "https://book.example.co.za",
    primary_action: "booking",
    app_store_url: "https://apps.apple.com/za/app/demo/id1",
    play_store_url: "https://play.google.com/store/apps/details?id=za.demo",
    order_url: "https://order.example.co.za",
    not_a_public_key: "hidden",
  },
};
const EVENT = {
  event_details: {
    tickets_url: "https://tickets.example.co.za",
    primary_action: "tickets",
    not_a_public_key: "hidden",
  },
};
const LISTING = {
  website: "https://shop.example.co.za",
  primary_action: "website",
  hidden_key: "x",
};

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "mbn", title: "Main button and names" },
  async ({ database, check, kit }) => {
    const { q, json, steps, index } = kit;
    const name = (value) =>
      q(
        `select coalesce(internal.profile_public_name(${value === null ? "null" : `'${value.replace(/'/g, "''")}'`}),'<null>');`
      );
    const shown = () =>
      json(`select internal.public_post_presentation_data('business',${sqlJsonb(DETAILS)});`)
        .category_details;
    const event = () =>
      json(`select internal.public_post_presentation_data('event',${sqlJsonb(EVENT)});`)
        .event_details;
    const listing = () =>
      json(`select internal.public_post_presentation_data('listing',${sqlJsonb(LISTING)});`);

    await check("before the update: the reviewed bodies and the older name form", () => {
      for (const signature of [PRESENTATION, NAME])
        assert.equal(functionBodyMd5(kit, signature), REVIEWED[signature], signature);
      assert.equal(name("Thando Dlamini"), "Thando D.");
      const before = shown();
      assert.equal(before.booking_url, "https://book.example.co.za");
      for (const key of [
        "primary_action",
        "app_store_url",
        "play_store_url",
        "order_url",
        "not_a_public_key",
      ])
        assert.equal(before[key], undefined, key);
      assert.equal(event().tickets_url, "https://tickets.example.co.za");
      assert.equal(event().primary_action, undefined);
      assert.equal(listing().website, "https://shop.example.co.za");
      assert.equal(listing().primary_action, undefined);
    });

    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: [PRESENTATION, NAME],
      notApplied: NOT_APPLIED,
      rows: 2,
    });

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("the update's bodies; the name function keeps its volatility and grants", () => {
      for (const signature of [PRESENTATION, NAME])
        assert.equal(functionBodyMd5(kit, signature), UPDATED[signature], signature);
      const fn = json(
        `select jsonb_build_object('volatile',provolatile,'parallel',proparallel,'owner',pg_get_userbyid(proowner),'acl',coalesce(proacl::text,'')) from pg_proc where oid='${NAME}'::regprocedure;`
      );
      assert.equal(fn.volatile, "i");
      assert.equal(fn.parallel, "s");
      assert.equal(fn.owner, "postgres");
      // Only its owner may run it, as before.
      assert.equal(fn.acl, "{postgres=X/postgres}");
    });

    await check("public names: first initial and surname, prefixes kept", () => {
      for (const [input, expected] of NAMES) assert.equal(name(input), expected, input);
      assert.equal(name(null), "<null>");
      assert.equal(name(""), "");
    });

    await check(
      "the public card read returns the main button in every area, nothing unknown",
      () => {
        const after = shown();
        assert.equal(after.primary_action, "booking");
        assert.equal(after.app_store_url, "https://apps.apple.com/za/app/demo/id1");
        assert.equal(after.play_store_url, "https://play.google.com/store/apps/details?id=za.demo");
        assert.equal(after.order_url, "https://order.example.co.za");
        assert.equal(after.booking_url, "https://book.example.co.za");
        assert.deepEqual(after.contact_methods, ["call", "whatsapp"]);
        assert.equal(after.not_a_public_key, undefined);
        assert.equal(event().primary_action, "tickets");
        assert.equal(event().not_a_public_key, undefined);
        assert.equal(listing().primary_action, "website");
        assert.equal(listing().hidden_key, undefined);
      }
    );

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
