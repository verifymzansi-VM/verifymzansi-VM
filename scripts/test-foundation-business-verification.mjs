import assert from "node:assert/strict";
import { nextBookableHour } from "./lib/foundation-next-bookable-hour.mjs";
import { replaySteps } from "./lib/foundation-replay.mjs";
import { startLintDatabase, applySteps } from "./lib/foundation-sql-lint.mjs";
import { createChecks, openAreaWorld } from "./lib/foundation-sql-checks.mjs";
import {
  createTrustedPostingFixture,
  publishFixtureBusiness,
} from "./lib/foundation-trusted-posting-fixture.mjs";

const database = await startLintDatabase();
const checks = createChecks();
let area;
try {
  applySteps(database, replaySteps().steps);
  area = await openAreaWorld(database, checks, { createTrustedPostingFixture });
  const { call, rpc, sql, fixture, admin, reviewer } = area;
  sql(
    `insert into private.viewing_lines(verifier,phone) select user_id,'+2781000'||lpad(row_number() over(order by user_id)::text,4,'0') from (select distinct user_id from private.staff_roles where revoked_at is null) staff on conflict do nothing`
  );
  const owner = await area.createUser("fresh-applicant"),
    other = await area.createUser("another-applicant");
  const ready = await fixture.ready(owner);
  await fixture.ready(other);
  const post = await publishFixtureBusiness({
    call,
    sql,
    owner,
    reviewer,
    title: "Synthetic company checks",
  });
  const business = { p_business: post.id };
  const version = (id) =>
    sql(`select updated_at from private.frontend_business_checks where id='${id}'`);
  const state = () => call("get_my_frontend_business_review_state", business, owner);
  const hour = nextBookableHour();
  const next = hour.replace("T08:", "T14:");
  const booking = { ...business, p_consent: true, p_method: "visit", p_slots: [hour] };
  await checks.check("saved address, coverage and one-time owner notice", async () => {
    sql(`insert into private.post_presentations(post_id,data) values('${post.id}','{"location_address":"1 Synthetic Street"}')
    on conflict(post_id) do update set data=private.post_presentations.data||excluded.data`);
    // LIM-F-request_frontend_business_seen-2
    assert.equal((await state()).visits.address, "1 Synthetic Street");
    assert.equal((await state()).visits.available, false);
    assert.equal((await rpc("request_frontend_business_seen", booking, owner)).status, 409);
    await call("set_visit_alert", { ...business, p_enabled: true }, owner);
    const city = { p_city: "gp_johannesburg", p_enabled: true };
    assert.equal((await rpc("set_visit_coverage", city, other)).status, 403);
    await call("set_visit_coverage", city, admin);
    await call("set_visit_coverage", city, admin);
    const notices = await call(
      "list_my_frontend_notices",
      { p_limit: 50, p_unread: false, p_before: null },
      owner
    );
    assert.equal(notices.items.filter((x) => x.visit_available).length, 1);
    assert.equal((await state()).visits.alert, false);
  });
  await checks.check(
    "one future hour, different proposal requires current applicant acceptance",
    async () => {
      // LIM-F-validate_seen_hour
      for (const p_slots of [
        [hour.replace("T08", "T07")],
        [hour.replace("T08", "T15")],
        [new Date(Date.parse(hour) + 30 * 86400000).toISOString()],
        ["morning"],
        [hour, next],
        ["2001-01-01T08:00:00.000Z"],
      ])
        assert.notEqual(
          (await rpc("request_frontend_business_seen", { ...booking, p_slots }, owner)).status,
          200
        );
      const { caseId: id } = await call("request_frontend_business_seen", booking, owner);
      const lease = await call("claim_evidence_case", { p_case_id: id }, reviewer);
      const schedule = () =>
        call(
          "schedule_frontend_seen_check",
          {
            p_case: id,
            p_expected: version(id),
            p_scheduled: next,
            p_generation: lease.claim_generation,
            p_nonce: lease.claim_nonce,
          },
          reviewer
        );
      const before = version(id);
      await schedule();
      let item = (await state()).cases.find((x) => x.id === id);
      assert.equal(item.seenScheduledFor, null);
      assert.equal(new Date(item.proposedFor).toISOString(), next);
      const body = { ...business, p_case: id, p_expected: item.updatedAt, p_accept: true };
      assert.notEqual((await rpc("answer_seen_proposal", body, other)).status, 200);
      assert.equal(
        (await rpc("answer_seen_proposal", { ...body, p_expected: before }, owner)).status,
        409
      );
      await call("answer_seen_proposal", { ...body, p_accept: false }, owner);
      assert.equal((await state()).cases.find((x) => x.id === id).proposedFor, null);
      await schedule();
      await call("answer_seen_proposal", { ...body, p_expected: version(id) }, owner);
      item = (await state()).cases.find((x) => x.id === id);
      assert.equal(new Date(item.seenScheduledFor).toISOString(), next);
    }
  );

  await checks.check(
    "pending bookings reserve capacity and cancellation frees the hour",
    async () => {
      const applicants = [
        owner,
        other,
        await area.createUser("third"),
        await area.createUser("fourth"),
      ];
      const requests = [];
      for (const [i, applicant] of applicants.entries()) {
        if (i > 1) await fixture.ready(applicant);
        const draft = await call(
          "create_core_draft",
          {
            p_kind: "business",
            p_area: "business",
            p_category_key: "automotive_services",
            p_detail: {},
          },
          applicant
        );
        const request = { ...booking, p_business: draft.id, p_method: "video" };
        const data = await call(
          "get_my_frontend_business_review_state",
          { p_business: draft.id },
          applicant
        );
        const unavailable = data.visits.videoUnavailable.map((t) => new Date(t).toISOString());
        assert.equal(unavailable.includes(hour), i === 3);
        if (i === 3) {
          assert.equal(
            (await rpc("request_frontend_business_seen", request, applicant)).status,
            409
          );
          const first = requests.shift();
          await call("withdraw_frontend_business_check", first.args, first.applicant);
        }
        const { caseId } = await call("request_frontend_business_seen", request, applicant);
        requests.push({ applicant, args: { p_case: caseId, p_business: draft.id } });
      }
      // Two independent staff can share a time only with separate phones.
      const bookLine = async (index, staff) => {
        const id = requests[index].args.p_case;
        const lease = await call("claim_evidence_case", { p_case_id: id }, staff);
        return {
          p_case: id,
          p_expected: version(id),
          p_scheduled: hour,
          p_phone: "+27810000001",
          p_generation: lease.claim_generation,
          p_nonce: lease.claim_nonce,
        };
      };
      await call("schedule_viewing_call", await bookLine(0, admin), admin);
      const second = await bookLine(1, reviewer);
      assert.equal((await rpc("schedule_viewing_call", second, reviewer)).status, 409);
      await call("schedule_viewing_call", { ...second, p_phone: "+27810000002" }, reviewer);
      for (const r of requests) await call("withdraw_frontend_business_check", r.args, r.applicant);
    }
  );
  await checks.check("one item, one video report and an independent decision", async () => {
    const item = await call(
      "create_core_draft",
      { p_kind: "listing", p_area: "market", p_category_key: "electronics", p_detail: {} },
      other
    );
    // Isolate the viewing workflow from payment and publication.
    sql(
      `set session_replication_role=replica;update private.posts set title='Synthetic camera',status='live',published_at=now(),visible_until=now()+interval '30 days' where id='${item.id}';set session_replication_role=origin;`
    );
    const request = { ...booking, p_business: item.id, p_method: "video" };
    const read = () =>
      call("get_my_frontend_business_review_state", { p_business: item.id }, other);
    const { caseId: id } = await call("request_frontend_business_seen", request, other);
    assert.equal((await read()).business.kind, "listing");
    assert.equal((await read()).stickers.seen, null);
    await call("claim_frontend_staff_items", { p_queue: "business_kyc", p_limit: 1 }, admin);
    assert.equal(
      sql(
        "select count(*) from private.evidence_cases where claimed_by is not null and id='" +
          id +
          "'"
      ),
      "0"
    );
    const l = await call("claim_evidence_case", { p_case_id: id }, reviewer);
    await call(
      "schedule_frontend_seen_check",
      {
        p_case: id,
        p_scheduled: hour,
        p_generation: l.claim_generation,
        p_nonce: l.claim_nonce,
        p_expected: version(id),
      },
      reviewer
    );
    const line = sql(
      "select caller_phone from private.frontend_business_checks where id='" + id + "'"
    );
    assert.match(line, /^[+]27[0-9]{9}$/);
    assert.equal((await read()).cases.find((c) => c.id === id).callerPhone, line);
    const alerts = await call(
      "list_my_frontend_notices",
      { p_limit: 50, p_unread: false, p_before: null },
      other
    );
    assert.ok(JSON.stringify(alerts).includes('"check_caller_phone":"' + line + '"'));
    const alternate = "+27819999991";
    const add = { p_phone: alternate, p_enabled: true };
    assert.equal((await rpc("manage_viewing_line", add, other)).status, 403);
    const change = { p_case: id, p_expected: version(id), p_scheduled: hour, p_phone: alternate };
    assert.equal((await rpc("schedule_viewing_call", change, reviewer)).status, 409);
    await call("manage_viewing_line", add, admin);
    await call("schedule_viewing_call", change, reviewer);
    assert.equal((await read()).cases.find((c) => c.id === id).callerPhone, alternate);
    const changed = await call(
      "list_my_frontend_notices",
      { p_limit: 50, p_unread: false, p_before: null },
      other
    );
    assert.ok(JSON.stringify(changed).includes('"check_caller_phone":"' + alternate + '"'));
    assert.equal(
      (await rpc("manage_viewing_line", { ...add, p_enabled: false }, admin)).status,
      409
    );
    const selfie = { p_case: id, p_record: true };
    assert.notEqual((await rpc("authorize_viewing_selfie", selfie, reviewer)).status, 200);
    sql(
      `update private.frontend_business_checks set scheduled_for=clock_timestamp()-interval '1 minute' where id='${id}'`
    );
    const staffRead = async (who) =>
      (await call("get_frontend_seen_case", { p_case: id }, who)).seen;
    assert.equal((await staffRead(admin)).callPhone, null);
    assert.match((await staffRead(reviewer)).callPhone, /^\+27/);
    const report = {
      p_case: id,
      p_expected: version(id),
      p_report: {
        outcome: "seen",
        identityConfirmed: true,
        signage: false,
        productsSeen: "Camera with case",
        premisesType: null,
        notes: null,
      },
    };
    assert.equal((await rpc("report_frontend_seen_check", report, reviewer)).status, 409);
    await call("authorize_viewing_selfie", selfie, reviewer);
    await call("report_frontend_seen_check", report, reviewer);
    assert.equal((await read()).cases[0].reported, true);
    assert.notEqual((await rpc("authorize_viewing_selfie", selfie, reviewer)).status, 200);
    const lease = await call("claim_evidence_case", { p_case_id: id }, admin);
    await call(
      "decide_frontend_seen_check",
      {
        p_case: id,
        p_expected: version(id),
        p_action: "approve",
        p_nonce: lease.claim_nonce,
        p_generation: lease.claim_generation,
      },
      admin
    );
    assert.ok((await read()).stickers.seen);
    sql(`update private.posts set title='Different camera' where id='${item.id}'`);
    assert.equal((await read()).stickers.seen, null);
  });

  await checks.check(
    "an unchanged repost keeps its original expiry, never a revoked badge",
    async () => {
      const publish = () =>
        publishFixtureBusiness({
          call,
          sql,
          owner: other,
          reviewer,
          title: "Synthetic repair studio",
        });
      const read = async (id) =>
        (await call("get_my_frontend_business_review_state", { p_business: id }, other)).stickers
          .seen;
      const original = await publish();
      const { caseId: id } = await call(
        "request_frontend_business_seen",
        { ...booking, p_business: original.id, p_method: "video" },
        other
      );
      // Start with a successful decision. Exercise real deletion and republication.
      sql(
        `update private.frontend_business_checks set status='approved',decided_at=now(),expires_at=now()+interval '25 days' where id='${id}';update private.evidence_cases set status='decided' where id='${id}'`
      );
      const sticker = await read(original.id);
      assert.ok(sticker);
      sql(`delete from private.posts where id='${original.id}'`);
      const replacement = await publish();
      assert.deepEqual(await read(replacement.id), sticker);
      const publicResult = await call(
        "get_public_frontend_business_seen",
        { p_post_ids: [replacement.id] },
        null
      );
      assert.equal(publicResult.length, 1);
      await call(
        "revoke_frontend_seen_check",
        {
          p_case: id,
          p_expected: version(id),
          p_note: "Synthetic withdrawn viewing",
          p_reason: "other",
        },
        admin
      );
      sql(`delete from private.posts where id='${replacement.id}'`);
      const after = await publish();
      assert.equal(await read(after.id), null);
    }
  );
  const number = "2020/123456/07";
  const upload = async (file, digit) =>
    call(
      "complete_evidence_upload",
      {
        p_artifact: file.artifact_id,
        p_stored_sha256: "e".repeat(64),
        p_content_sha256: digit.repeat(64),
        p_size: 128,
      },
      null,
      true
    );
  const parse = (file, actor) =>
    call(
      "record_frontend_cipc_parse",
      {
        p_actor: actor.id,
        p_session: actor.session,
        p_artifact: file.artifact_id,
        p_summary: {
          registrationNumber: number,
          registeredName: "Synthetic Company",
          docType: "full_disclosure",
          enterpriseStatus: "In Business",
          registeredOfficeLines: [],
          registeredOffice: null,
        },
        p_directors: [
          {
            name: "Synthetic Person",
            role: "Director",
            fingerprint: sql(
              `select identity_hmac from private.accepted_identity_facts where id='${ready.factId}'`
            ),
          },
        ],
      },
      null,
      true
    );
  const start = async (route) => {
    const file = await call(
      "reserve_frontend_cipc_document",
      { ...business, p_number: number, p_route: route, p_office: false, p_digest: "1".repeat(64) },
      owner
    );
    const id = file.case_id;
    const args = {
      p_case: id,
      p_kind: "applicant_id",
      p_digest: "2".repeat(64),
      p_mime: "image/jpeg",
    };
    assert.notEqual((await rpc("reserve_cipc_identity", args, other)).status, 200);
    const identity = await call("reserve_cipc_identity", args, owner);
    await upload(identity, "2");
    await upload(file, "1");
    await parse(file, owner);
    return { id, identity };
  };
  await checks.check(
    "representative missing director ID stays blocked and expired files enter the deletion queue",
    async () => {
      const { id, identity } = await start("representative");
      assert.equal((await state()).cases.find((x) => x.id === id).needsDocuments, true);
      assert.equal(
        sql(
          `select bool_and(retain_until=created_at+interval '30 days') from private.evidence_artifacts where case_id='${id}'`
        ),
        "t"
      );
      sql(
        `update private.evidence_artifacts set retain_until=now()-interval '1 day' where case_id='${id}'`
      );
      const claimed = await call("claim_evidence_cleanup", { p_limit: 100 }, null, true);
      assert.ok(claimed.some((x) => x.artifact_id === identity.artifact_id));
      assert.equal(
        sql(`select count(*) from private.frontend_cipc_documents where check_id='${id}'`),
        "0"
      );
      await call("withdraw_frontend_business_check", { ...business, p_case: id }, owner);
    }
  );
  await checks.check(
    "a rejection note reaches the applicant without an extra message",
    async () => {
      const { id } = await start("director");
      const lease = await call("claim_evidence_case", { p_case_id: id }, reviewer);
      const p_note = "The enterprise name does not match BizPortal.";
      await call(
        "decide_frontend_cipc",
        {
          p_case: id,
          p_expected: version(id),
          p_action: "reject",
          p_note,
          p_reason: "other",
          p_generation: lease.claim_generation,
          p_nonce: lease.claim_nonce,
        },
        reviewer
      );
      const item = (await state()).cases.find((x) => x.id === id);
      assert.equal(item.status, "rejected");
      assert.equal(item.note, p_note);
      assert.deepEqual(item.messages, []);
    }
  );
  await checks.check(
    "only claimed staff see ID, and deleting the original check leaves a reusable company",
    async () => {
      const { id, identity } = await start("director");
      const detail = () => call("get_frontend_cipc_case", { p_case: id }, reviewer);
      assert.deepEqual((await detail()).files, []);
      const lease = await call("claim_evidence_case", { p_case_id: id }, reviewer);
      assert.deepEqual((await detail()).files.map((f) => f.kind).sort(), [
        "applicant_id",
        "owner_upload",
      ]);
      const view = { p_artifact: identity.artifact_id, p_record: true };
      assert.notEqual((await rpc("authorize_frontend_seen_file", view, admin)).status, 200);
      await call("authorize_frontend_seen_file", view, reviewer);
      const scope = {
        p_case: id,
        p_generation: lease.claim_generation,
        p_nonce: lease.claim_nonce,
      };
      const decide = (p_action, extra = {}) =>
        rpc(
          "decide_frontend_cipc",
          { ...scope, p_expected: version(id), p_action, ...extra },
          reviewer
        );
      for (const action of [
        "request_info",
        "propose_exception",
        "confirm_exception",
        "withdraw_exception",
      ])
        assert.notEqual((await decide(action)).status, 200);
      for (const p_note of [null, "  ", "\n\t"])
        assert.notEqual((await decide("reject", { p_note })).status, 200);
      assert.equal(
        (
          await rpc(
            "decide_frontend_cipc",
            { ...scope, p_action: "approve", p_confirmed: true, p_expected: version(id) },
            reviewer
          )
        ).status,
        409
      );
      for (const file of (await call("get_frontend_cipc_case", { p_case: id }, reviewer)).files)
        await call(
          "authorize_frontend_seen_file",
          { p_artifact: file.id, p_record: true },
          reviewer
        );
      assert.equal((await detail()).evidence.ready, true);
      assert.notEqual((await decide("approve")).status, 200);
      assert.notEqual((await decide("approve", { p_confirmed: false })).status, 200);
      await call(
        "decide_frontend_cipc",
        { ...scope, p_action: "approve", p_confirmed: true, p_expected: version(id) },
        reviewer
      );
      assert.equal((await state()).stickers.cipc.registrationNumber, number);
      assert.equal(
        sql(
          `select bool_and(retain_until<=created_at+interval '30 days') from private.evidence_artifacts where case_id='${id}'`
        ),
        "t"
      );
      sql(`delete from private.frontend_business_checks where id='${id}'`);
      const company = (await state()).linkable[0];
      assert.equal(company.registrationNumber, number);
      const link = await call(
        "request_frontend_cipc_recheck",
        { ...business, p_source: company.businessId },
        owner
      );
      const l = await call("claim_evidence_case", { p_case_id: link.caseId }, reviewer);
      await call(
        "decide_frontend_cipc",
        {
          p_case: link.caseId,
          p_expected: version(link.caseId),
          p_generation: l.claim_generation,
          p_nonce: l.claim_nonce,
          p_action: "approve",
        },
        reviewer
      );
      assert.equal((await state()).stickers.cipc.registrationNumber, number);
      sql(
        `insert into private.account_closures(user_id,closed_at,evidence_delete_after) values('${owner.id}',now(),now()+interval '90 days')`
      );
      assert.equal(
        sql(`select count(*) from private.account_companies where owner_id='${owner.id}'`),
        "0"
      );
    }
  );
} finally {
  area?.close();
  await database.stop();
}
