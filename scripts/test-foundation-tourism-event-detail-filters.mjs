#!/usr/bin/env node
// Behaviour checks for 20261222060000_tourism_event_detail_filters.sql: public
// search accepts `details`, what a tourism business or an event says about
// itself in the posting form (price, rooms, amenities, free entry, date, ...).
// Every other search is unchanged.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// keeps the visitor grants, and compares search answers before and after.
//
//   node --import tsx scripts/test-foundation-tourism-event-detail-filters.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { TOURISM_SUBCATEGORIES } from "../src/lib/constants/categories.ts";
import { detailFilterFields } from "../src/lib/forms/tourism-event-filters.ts";
import { detailSearchRequest } from "../src/lib/foundation/detail-search.ts";
import { runSearchUpdateCheck } from "./lib/foundation-search-update-checks.mjs";
import { sqlJsonb } from "./lib/foundation-sql-checks.mjs";

await runSearchUpdateCheck(
  {
    update: "20261222060000_tourism_event_detail_filters.sql",
    label: "tedf",
    title: "Tourism and event detail filters",
    reviewed: "186de04f6683692caf6c95014414383a",
    updated: "189e27da5609c606b7b6c0eb9d968cbe",
    preflight: {
      label: "tourism and event detail filters",
      notApplied:
        /^tourism and event detail filters: update not applied; live tourism and event posts: \d+$/,
      applied:
        /^tourism and event detail filters: already applied; live tourism and event posts: \d+$/,
    },
  },
  async ({ check, kit, world, anon, search, refused, applyUpdate }) => {
    const { q, json, fails } = kit;

    // Live tourism businesses and events, created before the update: the
    // answers are already stored, so nothing needs filling in afterwards.
    const owner = world.user("tedf-owner");
    q(`create or replace function vmtest.tedf_slot(p_owner uuid) returns uuid language sql as $$
      insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values(p_owner,'staff_grant',p_owner,100,10,1,now()-interval '1 day',now()+interval '90 days') returning id $$;
      create or replace function vmtest.tedf_post(p_owner uuid, p_slot uuid, p_title text, p_activity text,
        p_data jsonb, p_starts timestamptz, p_ends timestamptz) returns uuid language plpgsql as $$
      declare pid uuid := gen_random_uuid(); v_event boolean := p_starts is not null;
      begin
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,case when v_event then 'event' else 'business' end,'tourism_events',
            case when v_event then 'events' else 'tourism_hospitality' end,p_activity,p_title,
            'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        if v_event then
          insert into private.event_details(post_id,starts_at,ends_at,timezone)
            values(pid,p_starts,p_ends,'Africa/Johannesburg');
          insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
        else
          insert into private.business_details(post_id) values(pid);
        end if;
        if p_data is not null then
          insert into private.post_presentations(post_id,data) values(pid,p_data);
        end if;
        insert into private.post_activations(post_id,entitlement_id,owner_id) values(pid,p_slot,p_owner);
        update private.posts set status='live',published_at=now()-interval '2 hours',
          visible_until=now()+interval '60 days' where id=pid;
        perform internal.write_post_projection(pid);
        return pid;
      end$$;`);
    const slot = q(`select vmtest.tedf_slot('${owner.id}');`);
    const names = new Map();
    const post = (name, activity, data, starts, ends) => {
      const day = (at) => (at ? `'${at}'::timestamptz` : "null");
      const id = q(
        `select vmtest.tedf_post('${owner.id}','${slot}','Fixture ${name}','${activity}',${
          data ? sqlJsonb(data) : "null"
        },${day(starts)},${day(ends)});`
      );
      names.set(id, name);
    };
    const stay = (name, category_details, activity = "guest_house_bnb") =>
      post(name, activity, category_details && { category_details });
    stay("pool", {
      price_from_cents: 45000,
      price_unit: "night",
      sleeps: 2,
      bedrooms: 1,
      accommodation_types: ["Double room", "Suite"],
      meal_options: ["Breakfast included"],
      amenities: ["Swimming pool", "Free Wi-Fi", "Parking"],
      tgcsa_grading: "4_star",
      pets_allowed: true,
    });
    stay("family", {
      price_from_cents: 120000,
      price_unit: "unit",
      sleeps: 8,
      bedrooms: 4,
      accommodation_types: ["Family room"],
      amenities: ["Free Wi-Fi"],
    });
    stay("blank", {});
    stay("none", null);
    // Text where a number belongs never matches a number filter, nor fails it.
    stay("odd", { price_from_cents: "45000", sleeps: "8", amenities: "Swimming pool" });
    stay(
      "hike",
      {
        price_from_cents: 30000,
        price_unit: "person",
        activity_types: ["Hiking / Trail Running"],
        difficulty_level: "easy",
        tour_duration: "half_day",
      },
      "adventure_activities"
    );
    // The clock is relative, so the days are counted from today in South Africa.
    const day = (offset) =>
      q(
        `select to_char((now() at time zone 'Africa/Johannesburg')::date + ${offset},'YYYY-MM-DD');`
      );
    const at = (offset, time) => `${day(offset)} ${time}+02`;
    post(
      "fair",
      "market_expo",
      {
        ticket_price_cents: 0,
        event_details: { age_restriction: "all_ages", parking_available: true },
      },
      at(10, "08:00"),
      at(12, "17:00")
    );
    post(
      "gig",
      "market_expo",
      {
        ticket_price_cents: 15000,
        event_details: {
          age_restriction: "18_plus",
          accessibility: ["Wheelchair accessible", "Hearing loop"],
          food_drinks_available: true,
        },
      },
      at(12, "20:00"),
      at(13, "00:00")
    );
    post("unpriced", "market_expo", {}, at(20, "08:00"), at(20, "09:00"));
    // Its page says "From R100": the cheapest ticket, not the entry price.
    post(
      "tiers",
      "market_expo",
      {
        ticket_price_cents: 15000,
        event_details: {
          age_restriction: "16_plus",
          ticket_tiers: [
            { name: "Early", price_cents: 10000 },
            { name: "Guest", price_cents: null },
            { name: "Child", price_cents: 0 },
          ],
        },
      },
      at(30, "08:00"),
      at(30, "09:00")
    );
    post("bare", "market_expo", null, at(40, "08:00"), at(40, "09:00"));
    stay("typed", { amenities: ["swimming POOL"] }, "hotel_resort");

    const found = (request) =>
      search(request)
        .items.map((item) => names.get(item.id))
        .sort();
    const STAY = {
      area: "tourism_events",
      category: "tourism_hospitality",
      activity: "guest_house_bnb",
    };
    const stays = (details) => found({ ...STAY, details });
    const events = (details) => found({ area: "tourism_events", category: "events", details });

    const unchanged = [
      { area: "tourism_events" },
      STAY,
      { area: "tourism_events", category: "events", event_state: "active", offset: 0 },
      { q: "Fixture" },
    ];
    await applyUpdate({
      unchanged,
      refused: [{ ...STAY, details: { sleeps: 2 } }, /unknown search filter/],
    });

    await check("tourism: price, size, lists, single choices and yes answers", () => {
      assert.deepEqual(stays({}), ["blank", "family", "none", "odd", "pool"]);
      assert.deepEqual(stays({ max_price_cents: 45000 }), ["pool"]);
      assert.deepEqual(stays({ max_price_cents: 44999 }), []);
      assert.deepEqual(stays({ max_price_cents: 200000 }), ["family", "pool"]);
      assert.deepEqual(stays({ max_price_cents: 200000, price_unit: "unit" }), ["family"]);
      assert.deepEqual(stays({ sleeps: 2 }), ["family", "pool"]);
      assert.deepEqual(stays({ sleeps: 3 }), ["family"]);
      assert.deepEqual(stays({ bedrooms: 4 }), ["family"]);
      assert.deepEqual(stays({ bedrooms: 5 }), []);
      assert.deepEqual(stays({ accommodation_types: ["Suite"] }), ["pool"]);
      assert.deepEqual(stays({ amenities: ["Free Wi-Fi"] }), ["family", "pool"]);
      // Every amenity asked for, not any of them.
      assert.deepEqual(stays({ amenities: ["Free Wi-Fi", "Swimming pool"] }), ["pool"]);
      assert.deepEqual(
        found({ ...STAY, activity: "hotel_resort", details: { amenities: ["Swimming pool"] } }),
        ["typed"]
      );
      assert.deepEqual(stays({ tgcsa_grading: "4_star" }), ["pool"]);
      assert.deepEqual(stays({ pets_allowed: true }), ["pool"]);
      assert.deepEqual(stays({ pets_allowed: true, sleeps: 3 }), []);
      assert.deepEqual(
        found({
          ...STAY,
          activity: "adventure_activities",
          details: { difficulty_level: "easy", activity_types: ["Hiking / Trail Running"] },
        }),
        ["hike"]
      );
    });

    await check("events: free or paid entry, highest price, day and answers", () => {
      assert.deepEqual(events({ entry: "free" }), ["fair"]);
      assert.deepEqual(events({ entry: "paid" }), ["gig", "tiers"]);
      assert.deepEqual(events({ entry: "paid", max_price_cents: 14999 }), ["tiers"]);
      assert.deepEqual(events({ entry: "paid", max_price_cents: 9999 }), []);
      assert.deepEqual(events({ max_price_cents: 15000 }), ["fair", "gig", "tiers"]);
      assert.deepEqual(events({ event_date: day(9) }), []);
      assert.deepEqual(events({ event_date: day(10) }), ["fair"]);
      assert.deepEqual(events({ event_date: day(11) }), ["fair"]);
      assert.deepEqual(events({ event_date: day(12) }), ["fair", "gig"]);
      // It ended as that day began.
      assert.deepEqual(events({ event_date: day(13) }), []);
      assert.deepEqual(events({ event_date: day(20) }), ["unpriced"]);
      assert.deepEqual(events({ age_restriction: "18_plus" }), ["gig"]);
      // A blank age answer reads "No restriction" in the form.
      assert.deepEqual(events({ age_restriction: "all_ages" }), ["bare", "fair", "unpriced"]);
      assert.deepEqual(events({ event_date: day(40) }), ["bare"]);
      assert.deepEqual(events({ accessibility: ["Hearing loop"] }), ["gig"]);
      assert.deepEqual(events({ accessibility: ["Hearing loop", "Accessible parking"] }), []);
      assert.deepEqual(events({ parking_available: true }), ["fair"]);
      assert.deepEqual(events({ food_drinks_available: true, event_date: day(12) }), ["gig"]);
    });

    await check("the total, the pages and the cards follow the filter", () => {
      const details = { amenities: ["Free Wi-Fi"] };
      const first = search({ ...STAY, details, limit: 1 });
      assert.equal(first.total, 2);
      const second = search({ ...STAY, details, limit: 1, cursor: first.next_cursor });
      assert.notEqual(second.items[0].id, first.items[0].id);
      fails(
        anon(
          `select api.search_posts(${sqlJsonb({
            ...STAY,
            details: { amenities: ["Parking"] },
            limit: 1,
            cursor: first.next_cursor,
          })});`
        ),
        "22023",
        /cursor does not match/
      );
      const cards = json(
        anon(`select api.search_post_cards(${sqlJsonb({ ...STAY, details, limit: 5 })});`)
      );
      assert.equal(cards.total, 2);
    });

    const EVENTS = { category: "events" };
    await check("refusals: wrong section, unknown names and malformed values", () => {
      const needs = /detail filters require events or a tourism activity/;
      refused({ details: { sleeps: 2 } }, needs);
      refused({ category: "tourism_hospitality", details: { sleeps: 2 } }, needs);
      refused({ category: "vehicles", details: { sleeps: 2 } }, needs);
      refused({ ...EVENTS, details: [] }, /details must be an object/);
      refused({ ...EVENTS, details: "x" }, /details must be an object/);
      refused({ ...EVENTS, details: { sleeps: 2 } }, /unknown detail filter/);
      refused({ ...STAY, details: { entry: "free" } }, /unknown detail filter/);
      refused({ ...STAY, details: { booking_url: "x" } }, /unknown detail filter/);
      refused({ ...STAY, details: { price_unit: 1 } }, /detail choice expected/);
      refused({ ...STAY, details: { amenities: "Parking" } }, /detail list expected/);
      refused({ ...STAY, details: { amenities: [1] } }, /detail list expected/);
      refused({ ...STAY, details: { pets_allowed: false } }, /detail filter must be true/);
      refused({ ...STAY, details: { pets_allowed: null } }, /detail filter must be true/);
      refused({ ...STAY, details: { sleeps: "2" } }, /detail minimum must be 1 to 999/);
      refused({ ...STAY, details: { max_price_cents: 1.5 } }, /whole cents/);
      refused({ ...EVENTS, details: { entry: "maybe" } }, /entry must be free or paid/);
      for (const event_date of ["2027-02-30", "2027-13-01", "tomorrow", 20270101])
        refused({ ...EVENTS, details: { event_date } }, /invalid event date/);
    });

    await check(
      "LIM-SQL-search-detail-choice-length, LIM-SQL-search-detail-options and LIM-SQL-search-detail-minimum",
      () => {
        assert.deepEqual(stays({ price_unit: "x".repeat(80) }), []);
        refused({ ...STAY, details: { price_unit: "x".repeat(81) } }, /detail choice expected/);
        refused({ ...STAY, details: { price_unit: "" } }, /detail choice expected/);
        assert.deepEqual(stays({ amenities: ["x".repeat(80)] }), []);
        refused({ ...STAY, details: { amenities: ["x".repeat(81)] } }, /detail list expected/);
        assert.deepEqual(stays({ amenities: Array(20).fill("Parking") }), ["pool"]);
        refused({ ...STAY, details: { amenities: Array(21).fill("Parking") } }, /list expected/);
        refused({ ...STAY, details: { amenities: [] } }, /detail list expected/);
        assert.deepEqual(stays({ sleeps: 1 }), ["family", "pool"]);
        assert.deepEqual(stays({ sleeps: 999 }), []);
        refused({ ...STAY, details: { sleeps: 0 } }, /detail minimum must be 1 to 999/);
        refused({ ...STAY, details: { sleeps: 1000 } }, /detail minimum must be 1 to 999/);
      }
    );

    await check("every filter the page offers is one the database knows", () => {
      const page = (section, category) => {
        const params = new URLSearchParams();
        for (const field of detailFilterFields(section, category, "paid"))
          params.set(
            `attr_${field.key}`,
            { yes: "true", rand: "500", date: day(1) }[field.control] ?? field.options.at(-1).value
          );
        return detailSearchRequest(params);
      };
      assert.equal(search({ category: "events", details: page("events") }).total, 0);
      for (const { value: activity } of TOURISM_SUBCATEGORIES)
        search({ ...STAY, activity, details: page("tourism", activity) });
    });
  }
);
