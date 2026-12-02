import assert from "node:assert/strict";
import { captureOwnerRestrictions } from "./foundation-native-owner-restrictions.mjs";
import { randomUUID } from "node:crypto";
import { createFoundationPostDraft } from "../../src/lib/foundation/post-draft.ts";
import { readFoundationBusinessEventEditor } from "../../src/lib/foundation/owner-business-event-editor.ts";
import {
  buildFoundationBusinessEventContext,
  saveFoundationBusinessEventContext,
} from "../../src/lib/foundation/business-event-context.ts";
import { testEventContextApprovals } from "./foundation-event-edit-checks.mjs";
import reference from "../../src/lib/domains/taxonomy/reference.json" with { type: "json" };

// Event drafts must end in the future and start within 12 months: a fixed
// day about 60 days ahead (and one about four months later), in UTC.
const EVENT_DAY = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
const EVENT_LATER = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);

export async function testBusinessEventContext(world) {
  const {
    createUser,
    verificationFixture,
    reviewer,
    rpc,
    sql,
    record,
    stage,
    controlledSql,
    awaitQueuedRpc,
  } = world;
  stage("context fresh actual owner");
  const owner = await createUser("context-owner"),
    http = [];
  const api = world.api(owner, (seen) => {
    if (seen.name === "save_business_event_context")
      http.push({ status: seen.status, code: seen.code });
  });
  const call = async (name, args, token = owner.token, service = false) => {
    const result = await rpc(name, args, token, service);
    assert.equal(result.status, 200, `context ${name}`);
    return result.data;
  };
  const read = (id) => readFoundationBusinessEventEditor(api, { id });
  const raw = (args, token = owner.token, service = false) =>
    rpc("save_business_event_context", args, token, service);
  const save = (id, expected_revision, patch) =>
    saveFoundationBusinessEventContext(api, { id, expected_revision, patch });
  const snapshot = (id) =>
    sql(
      `select jsonb_build_object('post',to_jsonb(p),'event',(select to_jsonb(e) from private.event_details e where e.post_id=p.id)) from private.posts p where p.id='${id}';`
    );
  const create = (context) => createFoundationPostDraft(api, { context, detail: {} });
  const choices = (category) =>
    reference.activities.filter((row) => row.category === category).map((row) => row.key);
  const businessKeys = choices("automotive_services"),
    eventKeys = choices("events"),
    tourismKeys = choices("tourism_hospitality");
  assert.ok(businessKeys.length > 1 && eventKeys.length > 1);
  const business = await create({
    kind: "business",
    area: "business",
    category_key: "automotive_services",
  });
  const tourism = await create({
    kind: "business",
    area: "tourism_events",
    category_key: "tourism_hospitality",
    activity_key: tourismKeys[0],
  });
  const listing = await create({ kind: "listing", area: "market", category_key: "electronics" });
  const initial = {
    starts_at: `${EVENT_DAY}T00:00:00.000Z`,
    ends_at: `${EVENT_DAY}T01:00:00.000Z`,
    timezone: "US/Eastern",
  };
  const event = await call("create_core_draft", {
    p_kind: "event",
    p_area: "tourism_events",
    p_category_key: "events",
    p_activity_key: eventKeys[0],
    p_detail: initial,
  });
  let b = await read(business.id),
    e = await read(event.id);
  let ack = await save(b.id, b.revision, { activity_key: businessKeys[0] });
  b = await read(b.id);
  assert.equal(b.activity_key, businessKeys[0]);
  assert.equal(b.revision, ack.revision);
  ack = await save(b.id, b.revision, { activity_key: null });
  b = await read(b.id);
  assert.equal(b.activity_key, null);
  assert.equal(b.revision, ack.revision);
  const both = {
    activity_key: eventKeys[1],
    event_window: {
      starts_at: `${EVENT_DAY}T02:00:00+02:00`,
      ends_at: `${EVENT_DAY}T04:00:00.1+02:00`,
      timezone: "US/Eastern",
    },
  };
  ack = await save(e.id, e.revision, both);
  e = await read(e.id);
  assert.equal(e.revision, 2);
  assert.equal(e.revision, ack.revision);
  assert.equal(e.activity_key, eventKeys[1]);
  assert.deepEqual(
    e.event_window,
    buildFoundationBusinessEventContext({ id: e.id, expected_revision: 1, patch: both }).p_patch
      .event_window
  );
  ack = await save(e.id, e.revision, { event_window: initial });
  e = await read(e.id);
  assert.equal(e.activity_key, eventKeys[1]);
  assert.deepEqual(e.event_window, initial);
  assert.equal(e.revision, ack.revision);
  for (const status of ["rejected", "paused"]) {
    sql(
      `update private.posts set status='${status}' where id='${b.id}' and owner_id='${owner.id}';`
    );
    ack = await save(b.id, b.revision, { activity_key: null });
    b = await read(b.id);
    assert.equal(b.revision, ack.revision);
    assert.equal(b.status, status);
  }
  sql(`update private.posts set status='draft' where id='${b.id}' and owner_id='${owner.id}';`);
  b = await read(b.id);
  record("context-sparse-activity-clear-window-alias-and-stored-editable-states");

  stage("context malformed foreign kind and stale no partial mutation");
  const invalid = [
    [b.id, b.revision, {}],
    [b.id, b.revision, null],
    [b.id, b.revision, { owner_id: owner.id }],
    [b.id, b.revision, { category_key: "events" }],
    [b.id, b.revision, { activity_key: [] }],
    [b.id, b.revision, { activity_key: "unknown_activity" }],
    [b.id, b.revision, { activity_key: eventKeys[0] }],
    [tourism.id, 1, { activity_key: null }],
    [listing.id, 1, { activity_key: null }],
    [b.id, b.revision, { activity_key: businessKeys[0], event_window: initial }],
    [
      e.id,
      e.revision,
      { activity_key: null, event_window: { ...initial, ends_at: `${EVENT_DAY}T02:00:00.000Z` } },
    ],
    [e.id, e.revision, { event_window: null }],
    [e.id, e.revision, { event_window: { starts_at: initial.starts_at } }],
    [e.id, e.revision, { event_window: { ...initial, role: "service_role" } }],
    [e.id, e.revision, { event_window: { ...initial, timezone: "Invalid/Zone" } }],
    [
      e.id,
      e.revision,
      { event_window: { ...initial, starts_at: `${EVENT_DAY}T00:00:00.000001Z` } },
    ],
    [e.id, e.revision, { event_window: { ...initial, ends_at: `${EVENT_LATER}T00:00:00.000Z` } }],
    [
      e.id,
      e.revision,
      {
        event_window: {
          starts_at: "0001-01-01T00:00:00+14:00",
          ends_at: "0001-01-01T01:00:00+14:00",
          timezone: "UTC",
        },
      },
    ],
    [
      e.id,
      e.revision,
      {
        event_window: {
          starts_at: "9999-12-31T23:00:00-14:00",
          ends_at: "9999-12-31T23:30:00-14:00",
          timezone: "UTC",
        },
      },
    ],
  ];
  for (const [id, revision, patch] of invalid) {
    const before = snapshot(id),
      denied = await raw({ p_post_id: id, p_expected_revision: revision, p_patch: patch });
    assert.equal(denied.status, 400);
    assert.equal(denied.data.code, "22023");
    assert.equal(snapshot(id), before);
  }
  for (const id of [b.id, randomUUID()]) {
    const before = id === b.id ? snapshot(id) : null;
    const denied = await raw(
      { p_post_id: id, p_expected_revision: 1, p_patch: { activity_key: null } },
      reviewer.token
    );
    assert.equal(denied.status, 400);
    assert.equal(denied.data.code, "22023");
    if (before) assert.equal(snapshot(id), before);
  }
  const staleBefore = snapshot(b.id),
    stale = await raw({
      p_post_id: b.id,
      p_expected_revision: b.revision - 1,
      p_patch: { activity_key: businessKeys[1] },
    });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, "PT409");
  assert.equal(snapshot(b.id), staleBefore);
  for (const revision of [0, 2147483647]) {
    const denied = await raw({
      p_post_id: b.id,
      p_expected_revision: revision,
      p_patch: { activity_key: null },
    });
    assert.equal(denied.status, 400);
    assert.equal(denied.data.code, "22023");
    assert.equal(snapshot(b.id), staleBefore);
  }
  record("context-invalid-fields-kind-category-utc-and-revision-atomicity");

  stage("context current caller restrictions");
  const command = () => ({
    p_post_id: b.id,
    p_expected_revision: b.revision,
    p_patch: { activity_key: null },
  });
  for (const service of [false, true])
    assert.ok([401, 403].includes((await raw(command(), null, service)).status));
  const restrictions = captureOwnerRestrictions(sql, owner);
  try {
    restrictions.expireSession();
    for (const id of [b.id, randomUUID()]) {
      const before = http.length;
      await assert.rejects(
        () => save(id, b.revision, { activity_key: null }),
        /^Error: Foundation business\/event context unavailable$/
      );
      assert.equal(http.length, before + 1);
      assert.deepEqual(http[before], { status: 403, code: "42501" });
    }
  } finally {
    restrictions.restoreSession();
  }
  try {
    restrictions.banAccount();
    const before = http.length;
    await assert.rejects(
      () => save(b.id, b.revision, { activity_key: null }),
      /^Error: Foundation business\/event context unavailable$/
    );
    assert.equal(http.length, before + 1);
    assert.deepEqual(http[before], { status: 403, code: "42501" });
  } finally {
    restrictions.restoreAccount();
  }
  assert.equal(snapshot(b.id), staleBefore);
  assert.equal((await read(b.id)).revision, b.revision);
  record("context-real-session-account-and-role-denials");

  if (controlledSql && awaitQueuedRpc) {
    stage("context owner expiry while post row locked");
    assert.equal((await read(b.id)).revision, b.revision);
    const before = http.length,
      state = snapshot(b.id);
    const lock = controlledSql(
      `begin; select id from private.posts where id='${b.id}' for update; select 'EVIDENCE_LOCK_HELD'; select pg_sleep(3); commit;`
    );
    let saving;
    try {
      await lock.barrier;
      saving = save(b.id, b.revision, { activity_key: businessKeys[1] }).then(
        (value) => ({ value }),
        (error) => ({ error: error.message })
      );
      await awaitQueuedRpc("save_business_event_context");
      restrictions.expireSession();
      assert.equal(await lock.done, 0);
      assert.deepEqual(await saving, { error: "Foundation business/event context unavailable" });
      assert.equal(http.length, before + 1);
      assert.deepEqual(http[before], { status: 403, code: "42501" });
      assert.equal(snapshot(b.id), state);
    } finally {
      lock.close();
      await lock.done;
      if (saving) await saving;
      restrictions.restoreSession();
    }
    record("context-expired-owner-during-post-wait-rolls-back");
  }
  await verificationFixture.ready(owner);
  await testEventContextApprovals({
    ...world,
    owner,
    reviewer,
    rpc,
    sql,
    record,
    stage,
    controlledSql,
    awaitQueuedRpc,
    api,
    read,
    save,
    call,
    eventKeys,
  });
}
