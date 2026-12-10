#!/usr/bin/env node
// Behaviour checks for 20261210033357_text_attribute_filters.sql: a market
// `attributes` filter on a text or combobox field (make, model, colour, ...)
// matches a case-insensitive part of the listing's own value instead of being
// refused as "unknown attribute filter"; every other filter is unchanged.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// keeps the visitor grants, and compares search answers before and after.
//
//   node --import tsx scripts/test-foundation-text-attribute-filters.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { executeGrants, sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261210033357_text_attribute_filters.sql";
const SIGNATURE = "internal.search_posts(jsonb)";
const REVIEWED = "779c539f9db447f6828fa270fe286442";
const UPDATED = "186de04f6683692caf6c95014414383a";
const LABEL = "text attribute filters";
const NOT_APPLIED = /^text attribute filters: update not applied; text fields: \d+$/;
const APPLIED = /^text attribute filters: already applied; text fields: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "taf", title: "Text attribute filters" },
  async ({ database, check, kit, world }) => {
    const { q, json, fails, asRole, steps, index } = kit;
    const anon = (sql) => asRole("anon", sql);

    await check("before the update: the reviewed search body", () => {
      assert.equal(functionBodyMd5(kit, SIGNATURE), REVIEWED);
    });

    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: [SIGNATURE],
      notApplied: NOT_APPLIED,
      rows: 2,
    });

    // Three live vehicle listings, created before the update.
    const owner = world.user("taf-owner");
    q(`create or replace function vmtest.taf_slot(p_owner uuid) returns uuid language sql as $$
      insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values(p_owner,'staff_grant',p_owner,100,10,1,now()-interval '1 day',now()+interval '60 days') returning id $$;`);
    const slot = q(`select vmtest.taf_slot('${owner.id}');`);
    q(`create or replace function vmtest.taf_listing(p_owner uuid, p_slot uuid, p_title text, p_attrs jsonb) returns uuid language plpgsql as $$
      declare lst uuid := gen_random_uuid(); cover uuid := gen_random_uuid();
      begin
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(cover,p_owner,'image','media/'||cover,4096,4096,encode(sha256(convert_to(cover::text,'UTF8')),'hex'),'image/jpeg',720,1280,'ready');
        insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id)
          values(lst,p_owner,'listing','market','vehicles',p_title,
            'A synthetic vehicle listing description long enough for every rule.','gp','gp_johannesburg');
        insert into private.listing_details(post_id,price_mode,price_cents,attributes) values(lst,'amount',15000000,p_attrs);
        insert into private.post_contacts(post_id,post_kind,channels) values(lst,'listing',array['form']);
        insert into private.post_media(post_id,object_id,purpose,position) values(lst,cover,'cover',0);
        insert into private.post_activations(post_id,entitlement_id,owner_id) values(lst,p_slot,p_owner);
        update private.posts set status='live',published_at=now()-interval '2 hours',
          visible_until=now()+interval '30 days' where id=lst;
        perform internal.write_post_projection(lst);
        return lst;
      end$$;`);
    const listing = (title, attributes) =>
      q(`select vmtest.taf_listing('${owner.id}','${slot}','${title}',${sqlJsonb(attributes)});`);
    const ids = {
      corolla: listing("Toyota Corolla 2018", {
        make: "Toyota",
        model: "Corolla",
        colour: "Silver",
        year: 2018,
        extras: ["sunroof"],
      }),
      polo: listing("VW Polo 2020", {
        make: "Volkswagen",
        model: "Polo",
        colour: "White",
        year: 2020,
        extras: ["towbar"],
      }),
      hilux: listing("Hilux bakkie", { make: "TOYOTA", model: "Hilux", year: 2015 }),
    };
    const names = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    const search = (request) =>
      json(anon(`select api.search_posts(${sqlJsonb({ limit: 10, ...request })});`));
    const found = (attributes) =>
      search({ category: "vehicles", attributes })
        .items.map((item) => names.get(item.id))
        .sort();

    const unchanged = [
      { category: "vehicles" },
      { category: "vehicles", attributes: { year: { min: 2016 } } },
      { category: "vehicles", attributes: { condition: "good" } },
      { category: "vehicles", attributes: { extras: "sunroof" } },
      { q: "Toyota" },
    ];
    // A relevance score includes how long ago the post was published, so it
    // moves between two calls; compare everything else, order included.
    const withoutScores = (answers) =>
      JSON.parse(JSON.stringify(answers), (key, value) => (key === "score" ? undefined : value));
    const answersBefore = withoutScores(unchanged.map(search));
    await check("before the update: a text field filter is refused", () => {
      fails(
        anon(
          `select api.search_posts(${sqlJsonb({ category: "vehicles", attributes: { make: "Toyota" } })});`
        ),
        "22023",
        /unknown attribute filter/
      );
    });

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("the update's body, and visitor grants unchanged", () => {
      assert.equal(functionBodyMd5(kit, SIGNATURE), UPDATED);
      assert.deepEqual(executeGrants(json, [SIGNATURE])[SIGNATURE], {
        anon: true,
        authenticated: true,
        service_role: false,
      });
    });

    await check("text fields match part of the value, ignoring case, with other filters", () => {
      assert.deepEqual(found({ make: "Toyota" }), ["corolla", "hilux"]);
      assert.deepEqual(found({ make: "toy" }), ["corolla", "hilux"]);
      assert.deepEqual(found({ make: "Toyota", model: "hilux" }), ["hilux"]);
      assert.deepEqual(found({ make: "Toyota", year: { min: 2016 } }), ["corolla"]);
      assert.deepEqual(found({ colour: "white" }), ["polo"]);
      // LIKE wildcards are plain characters.
      assert.deepEqual(found({ make: "%" }), []);
      assert.deepEqual(found({ make: "Toy_ta" }), []);
      assert.equal(search({ category: "vehicles", attributes: { make: "toy" } }).total, 2);
    });

    await check("a checklist facet takes several options and matches any of them", () => {
      assert.deepEqual(found({ extras: ["sunroof", "towbar"] }), ["corolla", "polo"]);
      assert.deepEqual(found({ extras: ["sunroof"] }), ["corolla"]);
      assert.deepEqual(found({ extras: "towbar" }), ["polo"]);
      assert.deepEqual(found({ extras: ["towbar"], make: "toy" }), []);
    });

    await check("refusals: blank or non-text values, unknown fields, no category", () => {
      const refused = (request, pattern) =>
        fails(anon(`select api.search_posts(${sqlJsonb(request)});`), "22023", pattern);
      refused({ category: "vehicles", attributes: { make: "   " } }, /text filter expected/);
      refused({ category: "vehicles", attributes: { make: true } }, /text filter expected/);
      refused(
        { category: "vehicles", attributes: { make: "x".repeat(201) } },
        /text filter expected/
      );
      refused({ category: "vehicles", attributes: { nonsense: "x" } }, /unknown attribute filter/);
      refused({ attributes: { make: "Toyota" } }, /attribute filters require a category/);
      refused({ category: "vehicles", attributes: { extras: [] } }, /unknown attribute choice/);
      refused(
        { category: "vehicles", attributes: { extras: ["towbar", "nope"] } },
        /unknown attribute choice/
      );
      refused({ category: "vehicles", attributes: { extras: [true] } }, /unknown attribute choice/);
      refused(
        { category: "vehicles", attributes: { transmission: ["manual"] } },
        /unknown attribute choice/
      );
    });

    await check("LIM-SQL-search-text-filter-length and LIM-SQL-search-checklist-options", () => {
      const request = (attributes) =>
        `select api.search_posts(${sqlJsonb({ category: "vehicles", attributes })});`;
      assert.deepEqual(found({ make: "x".repeat(200) }), []);
      fails(anon(request({ make: "x".repeat(201) })), "22023", /text filter expected/);
      assert.deepEqual(found({ extras: Array(20).fill("towbar") }), ["polo"]);
      fails(
        anon(request({ extras: Array(21).fill("towbar") })),
        "22023",
        /unknown attribute choice/
      );
    });

    await check("every other search answers as before", () => {
      assert.deepEqual(withoutScores(unchanged.map(search)), answersBefore);
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
