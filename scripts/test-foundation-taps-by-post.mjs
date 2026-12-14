#!/usr/bin/env node
// Behaviour checks for 20261214140622_taps_by_post.sql: the Performance page
// read (api.get_my_post_performance) returns each listed post's taps by type
// (top_posts[].taps: whatsapp, phone, website, directions, booking, tickets)
// from the daily counters, only for the member's own posts, and nothing else
// it returns changes.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// then compares the read before and after.
//
//   node --import tsx scripts/test-foundation-taps-by-post.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261214140622_taps_by_post.sql";
const SIGNATURE = "internal.get_my_post_performance()";
const REVIEWED = "878af98d80deaf44d148e4f10bcf580a";
const UPDATED = "51583684b5062015fb7106e550f3c3a7";
const LABEL = "taps by post";
const NOT_APPLIED = /^taps by post: update not applied; posts with taps in the last 30 days: \d+$/;
const APPLIED = /^taps by post: already applied; posts with taps in the last 30 days: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "tbp", title: "Taps by post" },
  async ({ database, check, kit, world }) => {
    const { q, json, member, steps, index } = kit;

    // Two members with one post each; taps recorded straight into the daily
    // counters (as api.record_post_activity adds them).
    const owner = world.user("tbp-owner");
    const other = world.user("tbp-other");
    const mine = q(`select vmtest.post('${owner.id}','listing','market');`);
    const theirs = q(`select vmtest.post('${other.id}','listing','market');`);
    const today = "(now() at time zone 'Africa/Johannesburg')::date";
    q(`insert into private.post_activity_days(post_id,day,whatsapp_taps,phone_taps,website_taps,
        directions_taps,booking_taps,ticket_taps,views_direct)
      values('${mine}',${today},40,3,7,0,1,0,20),('${mine}',${today}-1,2,0,2,1,0,0,5),
        ('${mine}',${today}-40,99,99,99,99,99,99,99),('${theirs}',${today},5,5,5,5,5,5,5);`);
    const performance = (user) => json(member(user, "select api.get_my_post_performance();"));

    let before;
    await check("before the update: the reviewed body, no taps by type per post", () => {
      assert.equal(functionBodyMd5(kit, SIGNATURE), REVIEWED);
      before = performance(owner);
      assert.equal(before.top_posts.length, 1);
      assert.equal(before.top_posts[0].contacts, 56);
      assert.equal(before.top_posts[0].taps, undefined);
    });

    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: [SIGNATURE],
      notApplied: NOT_APPLIED,
      rows: 2,
    });

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("the update's body; owner and grants unchanged", () => {
      assert.equal(functionBodyMd5(kit, SIGNATURE), UPDATED);
      const fn = json(
        `select jsonb_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'acl',coalesce(proacl::text,'')) from pg_proc where oid='${SIGNATURE}'::regprocedure;`
      );
      assert.equal(fn.owner, "postgres");
      assert.equal(fn.definer, true);
      assert.match(fn.acl, /authenticated=X\/postgres/);
    });

    await check("each post's taps by type over the last 30 days; nothing else changes", () => {
      const after = performance(owner);
      assert.deepEqual(after.top_posts[0].taps, {
        whatsapp: 42,
        phone: 3,
        website: 9,
        directions: 1,
        booking: 1,
        tickets: 0,
      });
      const { taps, ...rest } = after.top_posts[0];
      assert.ok(taps);
      assert.deepEqual(rest, before.top_posts[0]);
      assert.deepEqual({ ...after, top_posts: [] }, { ...before, top_posts: [] });
    });

    await check("a member sees only their own posts", () => {
      const seen = performance(other);
      assert.deepEqual(
        seen.top_posts.map((row) => row.post_id),
        [theirs]
      );
      assert.equal(seen.top_posts[0].taps.whatsapp, 5);
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
