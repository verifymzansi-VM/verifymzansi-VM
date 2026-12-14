#!/usr/bin/env node
// Behaviour checks for 20261126210022_business_check_retention.sql (launch
// checklist item 79): business-check details deleted 30 days after the
// decision and the check record 12 months after it ended, as the Privacy page
// says.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. Business checks
// are written as their flows leave them (as the database owner, triggers off),
// dated in the past; the retention sweep runs through the production command
// api.run_retention as `service_role`, as the website's retention job runs it.
//
// It shows that before the update a decided visit check cannot lose its
// address, checks the read-only preflight, a drifted body and a premature
// rollback, applies the update and proves apply -> rollback -> apply, then
// checks: day 29 keeps the details and day 31 clears them (a revocation counts
// from its own date); the sticker, its date and town, the CIPC sticker details,
// the outcome and the staff note survive; the record is kept 11 months after it
// ended and gone at 13; an open legal hold or fraud hold keeps everything; a
// second sweep changes nothing; a business's results go oldest first, so
// deleting a record never brings back an older sticker (a revoked CIPC link
// stays hidden) and every record still goes; who may run it is unchanged. Any later updates
// are applied at the end.
//
//   node --import tsx scripts/test-foundation-business-check-retention.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertReadOnlyPreflight, openAreaWorld } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  assertDriftRefused,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
  sha,
} from "./lib/foundation-staff-payment-world.mjs";
import { testBusinessReviewCommands } from "./lib/foundation-restored-command-checks.mjs";
import {
  createTrustedPostingFixture,
  publishFixtureBusiness,
} from "./lib/foundation-trusted-posting-fixture.mjs";

const UPDATE = "20261126210022_business_check_retention.sql";
const SIGNATURE = "internal.retention_verification(integer)";
const [REVIEWED, UPDATED] = [
  "56e4f71f0ad4ecb994e79ea9b0d695b8",
  "87ae0ad18adf7104720d88bb0dc3d922",
];
const OLD_RULE = "CHECK (seen_method <> 'visit'::text OR visit_address IS NOT NULL)";
const NEW_RULE =
  "CHECK (seen_method <> 'visit'::text OR visit_address IS NOT NULL OR decided_at IS NOT NULL)";
const ZEROS = "details due: 0; records due: 0; held: 0";
const NOT_APPLIED = new RegExp(`^business check retention: update not applied; ${ZEROS}$`);
const APPLIED = new RegExp(`^business check retention: already applied; ${ZEROS}$`);

const SETUP = { update: UPDATE, label: "bcr", title: "Business check retention" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, fails, service, preflight } = kit;
  /** Runs `sql` as the database owner with triggers off (the flows' side effects are not under test). */
  const asOwner = (sql) =>
    q(`set session_replication_role=replica;\n${sql}\nset session_replication_role=origin;`);
  const sweepSql = () => service("select api.run_retention(500);");
  const sweep = () => json(sweepSql()).verification;
  const count = (table, where) =>
    Number(q(`select count(*) from private.${table} where ${where};`));
  const ago = (interval) => `now()-interval '${interval}'`;
  const rule = () =>
    q(`select pg_get_constraintdef(oid,true) from pg_constraint
      where conrelid='private.frontend_business_checks'::regclass and conname='frontend_business_checks_check1';`);
  /** A deleted evidence file of `purpose` on case `caseId` (the clean-up already ran); its id. */
  const file = (owner, caseId, purpose) => {
    const id = randomUUID();
    asOwner(`insert into private.evidence_artifacts(id,case_id,owner_id,purpose,object_key,state,deleted_at)
      values('${id}','${caseId}','${owner.id}','${purpose}','evidence/${caseId}/${id}','deleted',now());`);
    return id;
  };
  /**
   * A business check of `kind` ('seen' visit, or 'cipc' / 'cipc_link' through
   * a representative) with every detail the Privacy page names: decided
   * `decided` ago, approved (sticker for 365 days, or until `expires`, an SQL
   * time) unless `status` says otherwise, revoked `revoked` ago when given.
   * An undecided check (`status` pending or info_requested) was created
   * `created` ago. A new member and business unless `owner` and `business`
   * are given; a CIPC check names `linked` as its root business.
   */
  const businessCheck = (
    label,
    kind,
    {
      decided = null,
      status = "approved",
      revoked = null,
      expires,
      owner,
      business,
      linked,
      created,
    }
  ) => {
    owner ??= world.user(label);
    business ??= world.post(owner, "business", "business");
    const id = randomUUID();
    const final = revoked ? "withdrawn" : status;
    const at = ago(decided ?? created);
    expires ??= final === "approved" ? `${at}+interval '365 days'` : "null";
    asOwner(`insert into private.evidence_cases(id,subject_id,kind,status)
        values('${id}','${owner.id}','business',${decided ? "'decided'" : "default"});
      insert into private.frontend_business_checks(id,business_id,owner_id,kind,status,seen_method,visit_address,available_slots,
          screenshots_consent_at,visit_report,report_by,report_at,reviewed_by,review_note,reason_code,public_city,
          decided_at,expires_at,revoked_at,created_at)
        values('${id}','${business}','${owner.id}','${kind}','${final}',
          ${kind === "seen" ? `'visit','12 Main Road, Empangeni',array['Monday morning'],${at}` : "null,null,null,null"},
          ${kind === "seen" ? `'{"outcome":"seen","identityConfirmed":true,"signage":true,"productsSeen":"Fresh bread","premisesType":"shop","notes":"Owner met us at the door.","city":"Empangeni"}'` : "null"},
          '${admin.id}',${at},'${admin.id}','Checked in person.','checked',
          ${kind === "seen" ? "'Empangeni'" : "null"},${decided ? at : "null"},${expires},
          ${revoked ? ago(revoked) : "null"},${at});
      insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
        values('${id}','${admin.id}','staff','Please send a photo of the shop front.');`);
    if (kind === "seen") {
      const photo = file(owner, id, "business_visit_photo");
      asOwner(`insert into private.frontend_business_seen_photos(artifact_id,check_id,verifier_id,content_digest,mime,latitude,longitude)
        values('${photo}','${id}','${admin.id}','${sha(photo)}','image/jpeg',-28.74521,31.89312);`);
    } else {
      const pdf = file(owner, id, "registration");
      asOwner(`insert into private.frontend_cipc_reviews(check_id,registration_number,route,submitted_at,owner_file,registered_name,
          accepted_role,position_title,registered_office,representative_email,representative_position,representative_verified_at,
          domain_confirmed,callback_confirmed,linked_business_id,callback_record)
        values('${id}','2020/123456/07','representative',${at},'${pdf}','Fixture Bakery (Pty) Ltd','representative',
          'Manager','{"suburb":"Meerensee","city":"Richards Bay","province":"KwaZulu-Natal"}','manager@fixture-bakery.example',
          'Manager',${at},true,true,${linked ? `'${linked}'` : "null"},'{"numberSource":"Company website","spokeTo":"Reception","confirmedPosition":"Manager","confirmed":true,"notes":"Confirmed by phone."}');
        insert into private.frontend_cipc_documents(artifact_id,check_id,actor_id,source,content_digest,reviewed_version,summary,recorded_at)
        values('${pdf}','${id}','${owner.id}','owner_upload','${sha(pdf)}',now(),
          '{"registrationNumber":"2020/123456/07","registeredName":"Fixture Bakery (Pty) Ltd","directors":[{"name":"Thando Dlamini"}]}',now());`);
    }
    return { id, owner, business };
  };
  /** What the Privacy page says goes after 30 days, still held by check `id`. */
  const details = (id) => ({
    visit: Number(
      q(`select (visit_address is not null)::int+(visit_report is not null)::int
      from private.frontend_business_checks where id='${id}';`)
    ),
    photoLocations: count(
      "frontend_business_seen_photos",
      `check_id='${id}' and latitude is not null`
    ),
    messages: count("frontend_business_check_messages", `check_id='${id}'`),
    cipcDocuments: count("frontend_cipc_documents", `check_id='${id}'`),
    representative: count(
      "frontend_cipc_reviews",
      `check_id='${id}' and (representative_email is not null or callback_record is not null)`
    ),
  });
  const cleared = { visit: 0, photoLocations: 0, messages: 0, cipcDocuments: 0, representative: 0 };
  const seenFull = {
    visit: 2,
    photoLocations: 1,
    messages: 1,
    cipcDocuments: 0,
    representative: 0,
  };
  const cipcFull = {
    visit: 0,
    photoLocations: 0,
    messages: 1,
    cipcDocuments: 1,
    representative: 1,
  };
  /** The sticker and outcome fields that stay until the record goes. */
  const sticker = (id) =>
    q(`select concat_ws('|',x.status,x.seen_method,x.decided_at is not null,x.expires_at is not null,x.public_city,
        x.reason_code,x.review_note,r.registration_number,r.registered_name,r.accepted_role,r.position_title,
        r.registered_office->>'city',
        (select count(*) from private.frontend_business_seen_photos p where p.check_id=x.id))
      from private.frontend_business_checks x left join private.frontend_cipc_reviews r on r.check_id=x.id
      where x.id='${id}';`);
  const exists = (id) => count("frontend_business_checks", `id='${id}'`) === 1;

  // ------------------------------------------------------------ before
  await check("before the update: a decided visit check cannot lose its address", () => {
    assert.equal(functionBodyMd5(kit, SIGNATURE), REVIEWED);
    assert.equal(rule(), OLD_RULE);
    const { id } = businessCheck("bcr-before", "seen", { decided: "40 days" });
    fails(
      `update private.frontend_business_checks set visit_address=null where id='${id}';`,
      "23514",
      /frontend_business_checks_check1/
    );
    sweep();
    assert.deepEqual(details(id), seenFull, "the earlier sweep keeps every detail");
    asOwner(`delete from private.frontend_business_checks where id='${id}';
      delete from private.evidence_artifacts where case_id='${id}';
      delete from private.evidence_cases where id='${id}';`);
  });
  await check(
    "preflight (read only, one summary row); a premature rollback and drift refused",
    () => {
      const [summary, ...problems] = preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], NOT_APPLIED);
      assertReadOnlyPreflight(database, kit.preflightSql);
      assertDriftRefused(kit, {
        label: "business check retention",
        signatures: [SIGNATURE],
        rows: 2,
      });
    }
  );

  // ------------------------------------------------------------- apply
  await applyAndProveRollback(kit, database, check, {
    label: "business check retention",
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  // ------------------------------------------------------------- after
  await check("the update's body and rule are installed", () => {
    assert.equal(functionBodyMd5(kit, SIGNATURE), UPDATED);
    assert.equal(rule(), NEW_RULE);
    // An undecided visit check still needs its address.
    const owner = world.user("bcr-open");
    const business = world.post(owner, "business", "business");
    const id = randomUUID();
    fails(
      `begin;
       insert into private.evidence_cases(id,subject_id,kind) values('${id}','${owner.id}','business');
       insert into private.frontend_business_checks(id,business_id,owner_id,kind,seen_method,available_slots,screenshots_consent_at)
         values('${id}','${business}','${owner.id}','seen','visit',array['Monday morning'],now());
       commit;`,
      "23514",
      /frontend_business_checks_check1/
    );
  });

  await check("preflight: a NOT VALID copy of the update's rule is an unexpected state", () => {
    asOwner(`alter table private.frontend_business_checks drop constraint frontend_business_checks_check1,
      add constraint frontend_business_checks_check1
        check (seen_method<>'visit' or visit_address is not null or decided_at is not null) not valid;`);
    assert.equal(rule(), `${NEW_RULE} NOT VALID`);
    const [summary, ...problems] = preflight();
    assert.match(summary[1], /^business check retention: unexpected state; /);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0][1], /^frontend_business_checks_check1 is neither/);
    assert.match(fails(kit.step.sql, "55000"), /frontend_business_checks_check1/);
    q(
      "alter table private.frontend_business_checks validate constraint frontend_business_checks_check1;"
    );
    assert.equal(rule(), NEW_RULE);
    assert.match(preflight()[0][1], APPLIED);
  });

  await check("day 29 keeps the details, day 31 clears them; the sticker stays", () => {
    const seen29 = businessCheck("bcr-seen29", "seen", { decided: "29 days" });
    const seen31 = businessCheck("bcr-seen31", "seen", { decided: "31 days" });
    const cipc29 = businessCheck("bcr-cipc29", "cipc", { decided: "29 days" });
    const cipc31 = businessCheck("bcr-cipc31", "cipc", { decided: "31 days" });
    const refused = businessCheck("bcr-refused31", "seen", {
      decided: "31 days",
      status: "rejected",
    });
    const before = [seen31, cipc31, refused].map(({ id }) => sticker(id));
    const result = sweep();
    assert.equal(result.business_check_details, 3, JSON.stringify(result));
    assert.equal(result.business_checks, 0, JSON.stringify(result));
    assert.deepEqual(details(seen29.id), seenFull);
    assert.deepEqual(details(cipc29.id), cipcFull);
    for (const { id } of [seen31, cipc31, refused]) assert.deepEqual(details(id), cleared, id);
    // The sticker (method, dates, town), the CIPC sticker details, the outcome
    // and the staff note survive; so do the photo rows (without locations).
    assert.deepEqual(
      [seen31, cipc31, refused].map(({ id }) => sticker(id)),
      before
    );
    assert.equal(sticker(seen31.id), "approved|visit|t|t|Empangeni|checked|Checked in person.|1");
    assert.equal(
      sticker(cipc31.id),
      "approved|t|t|checked|Checked in person.|2020/123456/07|Fixture Bakery (Pty) Ltd|representative|Manager|Richards Bay|0"
    );
    // The files' records are untouched; their deletion is the clean-up's job.
    assert.equal(count("evidence_artifacts", `case_id='${seen31.id}'`), 1);
  });

  await check("a revocation counts from its own date", () => {
    const recent = businessCheck("bcr-revoked10", "seen", {
      decided: "60 days",
      revoked: "10 days",
    });
    const old = businessCheck("bcr-revoked31", "seen", { decided: "90 days", revoked: "31 days" });
    const result = sweep();
    assert.equal(result.business_check_details, 1, JSON.stringify(result));
    assert.deepEqual(details(recent.id), seenFull);
    assert.deepEqual(details(old.id), cleared);
  });

  await check("the record goes 12 months after it ended, not before", () => {
    // A sticker runs 365 days from the approval.
    const ended11 = businessCheck("bcr-ended11", "cipc", { decided: "365 days 11 months" });
    const ended13 = businessCheck("bcr-ended13", "cipc", { decided: "365 days 13 months" });
    const refused11 = businessCheck("bcr-refused11", "seen", {
      decided: "11 months",
      status: "rejected",
    });
    const refused13 = businessCheck("bcr-refused13", "seen", {
      decided: "13 months",
      status: "rejected",
    });
    const revoked13 = businessCheck("bcr-revoked13", "seen", {
      decided: "14 months",
      revoked: "13 months",
    });
    const result = sweep();
    assert.equal(result.business_checks, 3, JSON.stringify(result));
    assert.equal(result.business_check_details, 2, JSON.stringify(result));
    for (const { id } of [ended11, refused11]) {
      assert.ok(exists(id), id);
      assert.deepEqual(details(id), cleared, id);
    }
    for (const { id } of [ended13, refused13, revoked13]) {
      assert.ok(!exists(id), id);
      for (const table of [
        "frontend_cipc_reviews",
        "frontend_business_seen_photos",
        "frontend_business_check_messages",
      ])
        assert.equal(count(table, `check_id='${id}'`), 0, `${table} ${id}`);
      // The case shell stays (status 'decided') for the five-year sweep of
      // closed accounts.
      assert.equal(q(`select status from private.evidence_cases where id='${id}';`), "decided");
    }
  });

  /** An owner with a full ID review (the CIPC sticker shows only then), a root business and a linked one. */
  const linkWorld = (label) => {
    const owner = world.reviewedId(label, admin);
    return {
      owner,
      root: world.post(owner, "business", "business"),
      link: world.post(owner, "business", "business"),
    };
  };
  /** Whether business `id` shows a CIPC sticker. */
  const showsCipc = (id) => count("frontend_current_cipc_stickers", `business_id='${id}'`) === 1;
  /** The expiry of check `id`, as SQL. */
  const expiryOf = (id) =>
    `(select expires_at from private.frontend_business_checks where id='${id}')`;
  /** A CIPC check (`kind` 'cipc' on the root or 'cipc_link' on the linked business) in link world `w`. */
  const cipcIn = (w, kind, decided, expires) =>
    businessCheck("", kind, {
      decided,
      owner: w.owner,
      business: kind === "cipc" ? w.root : w.link,
      linked: kind === "cipc" ? undefined : w.root,
      expires,
    });

  await check("a CIPC link sticker is kept while its root business renews", () => {
    const w = linkWorld("bcr-link-live");
    // The root's first sticker ended 14 months ago; the link was approved
    // against it, so the link's own expiry passed 14 months ago too.
    const first = cipcIn(w, "cipc", "365 days 14 months");
    const link = cipcIn(w, "cipc_link", "365 days 14 months", expiryOf(first.id));
    // The root renewed 70 days ago: its sticker runs, so the link's shows.
    cipcIn(w, "cipc", "70 days");
    assert.ok(showsCipc(w.link), "the link sticker shows before the sweep");
    assert.match(preflight()[0][1], /; records due: 1; held: 0$/);
    const result = sweep();
    assert.equal(result.business_checks, 1, JSON.stringify(result));
    assert.ok(!exists(first.id), "the root's ended sticker goes 12 months after it ended");
    assert.ok(exists(link.id), "the live link keeps its record");
    assert.ok(showsCipc(w.link), "the link sticker still shows");
    assert.ok(showsCipc(w.root));
    assert.deepEqual(details(link.id), cleared, "its details still go 30 days after the decision");
  });

  await check("once the root ends, the link's record goes 12 months later", () => {
    // Ended 11 months ago: the root and its link stay.
    const w11 = linkWorld("bcr-link-11");
    const root11 = cipcIn(w11, "cipc", "365 days 11 months");
    const link11 = cipcIn(w11, "cipc_link", "365 days 11 months", expiryOf(root11.id));
    // Root before link (the usual order): the sweep deletes the root first,
    // then finds no root for the link and falls back to the link's own expiry.
    const wA = linkWorld("bcr-link-13a");
    const rootA = cipcIn(wA, "cipc", "365 days 14 months");
    const linkA = cipcIn(wA, "cipc_link", "365 days 13 months", expiryOf(rootA.id));
    // Link before root: the link was approved against a sticker that a later
    // renewal replaced; the renewal ended 13 months ago and is swept after
    // the link, which reads the renewal's end.
    const wB = linkWorld("bcr-link-13b");
    const oldB = cipcIn(wB, "cipc", "365 days 26 months");
    const linkB = cipcIn(wB, "cipc_link", "365 days 25 months", expiryOf(oldB.id));
    const renewalB = cipcIn(wB, "cipc", "365 days 13 months");
    assert.ok(![w11, wA, wB].some((w) => showsCipc(w.link)), "no link sticker shows");
    const result = sweep();
    assert.equal(result.business_checks, 5, JSON.stringify(result));
    assert.ok(exists(root11.id) && exists(link11.id), "ended 11 months ago: kept");
    for (const { id } of [rootA, linkA, oldB, linkB, renewalB]) assert.ok(!exists(id), id);
    assert.equal(sweep().business_checks, 0);
  });

  await check("undecided checks are never swept", () => {
    const pending = businessCheck("bcr-pending", "seen", { status: "pending", created: "2 years" });
    const asked = businessCheck("bcr-asked", "cipc", {
      status: "info_requested",
      created: "2 years",
    });
    const result = sweep();
    assert.equal(result.business_check_details, 0, JSON.stringify(result));
    assert.equal(result.business_checks, 0, JSON.stringify(result));
    assert.deepEqual(details(pending.id), seenFull);
    assert.deepEqual(details(asked.id), cipcFull);
    assert.equal(
      q(`select string_agg(status,',' order by status) from private.frontend_business_checks
        where id in('${pending.id}','${asked.id}');`),
      "info_requested,pending"
    );
  });

  await check("an open legal hold or fraud hold keeps everything", () => {
    const legal = businessCheck("bcr-legal", "seen", { decided: "31 days" });
    const legalOld = businessCheck("bcr-legal-old", "cipc", { decided: "365 days 13 months" });
    const fraud = businessCheck("bcr-fraud", "cipc", { decided: "31 days" });
    const fraudOld = businessCheck("bcr-fraud-old", "seen", {
      decided: "13 months",
      status: "rejected",
    });
    asOwner(`insert into private.legal_holds(subject_id,reason,placed_by)
        values('${legal.owner.id}','Court order pending.','${admin.id}'),('${legalOld.owner.id}','Court order pending.','${admin.id}');
      insert into private.evidence_fraud_holds(case_id,reason,placed_by)
        values('${fraud.id}','Possible forged CIPC document.','${admin.id}'),('${fraudOld.id}','Possible forged CIPC document.','${admin.id}');`);
    assert.match(preflight()[0][1], /; details due: 0; records due: 0; held: 4$/);
    const result = sweep();
    assert.equal(result.business_check_details, 0, JSON.stringify(result));
    assert.equal(result.business_checks, 0, JSON.stringify(result));
    assert.deepEqual(details(legal.id), seenFull);
    assert.deepEqual(details(fraud.id), cipcFull);
    assert.ok(exists(legalOld.id) && exists(fraudOld.id));
    // A released or closed hold lets the next sweep act.
    asOwner(`update private.legal_holds set released_at=now(),released_by='${admin.id}'
        where subject_id in('${legal.owner.id}','${legalOld.owner.id}');
      update private.evidence_fraud_holds set closed_at=now(),closed_by='${admin.id}',close_reason='Checked: genuine.'
        where case_id='${fraud.id}';`);
    assert.match(preflight()[0][1], /; details due: 2; records due: 1; held: 1$/);
    const next = sweep();
    assert.equal(next.business_check_details, 2, JSON.stringify(next));
    assert.equal(next.business_checks, 1, JSON.stringify(next));
    assert.deepEqual(details(legal.id), cleared);
    assert.deepEqual(details(fraud.id), cleared);
    assert.ok(!exists(legalOld.id));
    assert.ok(exists(fraudOld.id), "its fraud hold is still open");
  });

  await check("running the sweep twice is safe", () => {
    businessCheck("bcr-twice", "seen", { decided: "31 days" });
    businessCheck("bcr-twice-old", "cipc", { decided: "365 days 13 months" });
    const first = sweep();
    assert.equal(first.business_check_details, 1, JSON.stringify(first));
    assert.equal(first.business_checks, 1, JSON.stringify(first));
    const state =
      q(`select string_agg(concat_ws(':',id,status,visit_address,visit_report::text,updated_at),',' order by id)
      from private.frontend_business_checks;`);
    const second = sweep();
    assert.equal(second.business_check_details, 0, JSON.stringify(second));
    assert.equal(second.business_checks, 0, JSON.stringify(second));
    assert.equal(
      q(`select string_agg(concat_ws(':',id,status,visit_address,visit_report::text,updated_at),',' order by id)
        from private.frontend_business_checks;`),
      state
    );
    assert.match(preflight()[0][1], /; details due: 0; records due: 0; held: 1$/);
  });

  /** The latest result of business `id` in a family, as every reader picks it: id|status. */
  const latest = (id, seen) =>
    q(`select concat_ws('|',x.id,x.status) from private.frontend_business_checks x
      where x.business_id='${id}' and x.kind ${seen ? "=" : "<>"} 'seen' and (x.status='approved' or x.revoked_at is not null)
      order by x.decided_at desc,x.id desc limit 1;`);

  await check("a revoked CIPC link never brings back an older link sticker", () => {
    const w = linkWorld("bcr-link-revoked");
    // L1 was approved against the root's first sticker, which (with L1's own
    // expiry) ended 11 months ago. L2 on the same business was approved
    // later and revoked 13 months ago. The root renewed 70 days ago.
    const rootOld = cipcIn(w, "cipc", "365 days 11 months");
    const l1 = cipcIn(w, "cipc_link", "365 days 11 months", expiryOf(rootOld.id));
    const l2 = businessCheck("", "cipc_link", {
      decided: "14 months",
      revoked: "13 months",
      owner: w.owner,
      business: w.link,
      linked: w.root,
    });
    cipcIn(w, "cipc", "70 days");
    assert.ok(showsCipc(w.root));
    assert.ok(!showsCipc(w.link), "the revoked link shows no sticker");
    assert.equal(latest(w.link, false), `${l2.id}|withdrawn`);
    assert.match(preflight()[0][1], /; records due: 0; held: 1$/);
    const first = sweep();
    assert.equal(first.business_checks, 0, JSON.stringify(first));
    assert.ok(exists(l1.id) && exists(l2.id), "L2 waits while the older L1 is left");
    assert.ok(!showsCipc(w.link), "still hidden after the sweep");
    assert.equal(latest(w.link, false), `${l2.id}|withdrawn`);
    // L1, not the latest result, ends at its own expiry: 13 months ago now.
    asOwner(
      `update private.frontend_business_checks set expires_at=${ago("13 months")} where id='${l1.id}';`
    );
    assert.match(preflight()[0][1], /; records due: 1; held: 1$/);
    const second = sweep();
    assert.equal(second.business_checks, 1, JSON.stringify(second));
    assert.ok(!exists(l1.id) && exists(l2.id), "the older L1 goes first");
    assert.ok(!showsCipc(w.link));
    const third = sweep();
    assert.equal(third.business_checks, 1, JSON.stringify(third));
    assert.ok(!exists(l2.id), "then L2");
    assert.ok(!showsCipc(w.link) && showsCipc(w.root));
    assert.equal(sweep().business_checks, 0);
  });

  await check("one record per run, oldest first; what the business shows never changes", () => {
    const owner = world.reviewedId("bcr-oldest", admin);
    const business = world.post(owner, "business", "business");
    const on = { owner, business };
    // Two approvals (expired 2 years and 18 months ago), then one revoked 11
    // months ago: the latest result, not yet due.
    const s1 = businessCheck("", "seen", { decided: "365 days 24 months", ...on });
    const s2 = businessCheck("", "seen", { decided: "365 days 18 months", ...on });
    const s3 = businessCheck("", "seen", { decided: "13 months", revoked: "11 months", ...on });
    const shown = () => [
      latest(business, true),
      q(`select internal.get_public_frontend_business_seen(array['${business}']::uuid[])::text;`),
    ];
    const before = shown();
    assert.equal(before[0], `${s3.id}|withdrawn`);
    assert.equal(before[1], "[]");
    const one = () => json(service("select api.run_retention(1);")).verification;
    const runs = [];
    for (const left of [[s2, s3], [s3], [s3]]) {
      runs.push(one());
      for (const c of [s1, s2, s3])
        assert.equal(exists(c.id), left.includes(c), `run ${runs.length} ${c.id}`);
      assert.deepEqual(shown(), before, `run ${runs.length}`);
    }
    assert.deepEqual(
      runs.map((r) => r.business_checks),
      [1, 1, 0],
      JSON.stringify(runs)
    );
    assert.deepEqual(details(s3.id), cleared, "the latest kept its record, not its details");
    // Once the revocation is 13 months old, the last record goes.
    asOwner(
      `update private.frontend_business_checks set revoked_at=${ago("13 months")} where id='${s3.id}';`
    );
    assert.equal(one().business_checks, 1);
    assert.ok(!exists(s3.id));
    assert.equal(latest(business, true), "");
    assert.equal(shown()[1], "[]");
  });

  await check("who may run the sweep is unchanged", () => {
    const member = world.user("bcr-caller");
    fails(kit.member(member, "select api.run_retention(10);"), "42501");
    for (const role of ["anon", "authenticated", "service_role"])
      assert.equal(
        q(`select has_function_privilege('${role}','${SIGNATURE}','execute');`),
        "f",
        role
      );
  });

  await check("rollback after the sweep cleared an address, then apply again", () => {
    applySteps(database, [{ label: "business check retention rollback", sql: kit.rollbackSql }]);
    assert.equal(functionBodyMd5(kit, SIGNATURE), REVIEWED);
    assert.equal(
      rule(),
      `${OLD_RULE} NOT VALID`,
      "a cleared visit check keeps the rule unvalidated"
    );
    const [summary, ...problems] = preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], /^business check retention: update not applied; /);
    applySteps(database, [kit.step]);
    assert.equal(functionBodyMd5(kit, SIGNATURE), UPDATED);
    assert.equal(rule(), NEW_RULE);
    assert.match(preflight()[0][1], /^business check retention: already applied; /);
  });

  const later = kit.steps.slice(kit.index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep the business check retention", () => {
      const { id } = businessCheck("bcr-later", "seen", { decided: "31 days" });
      assert.equal(sweep().business_check_details, 1);
      assert.deepEqual(details(id), cleared);
    });
  }
  // Area checks on the fully replayed schema, through the production API as
  // PostgREST calls it (scripts/lib/foundation-sql-checks.mjs openAreaWorld).
  const area = await openAreaWorld(
    database,
    { passed: [], current: run.current },
    { createTrustedPostingFixture }
  );
  try {
    await check("moved: Seen and CIPC business checks", () => testBusinessReviewCommands(area));
    await cipcLifecycleChecks(area, check);
  } finally {
    area.close();
  }
});

/**
 * The CIPC check after its intake (launch checklist item 97), through the
 * production commands as PostgREST calls them: switching an open director
 * request to a representative one, a reviewer's decision against the case
 * version, withdrawing an open check, a renewal or a link to another verified
 * business, and a revocation by a senior reviewer (decision:approve). Each check starts
 * its own businesses, so one failing does not hide another.
 */
async function cipcLifecycleChecks(area, check) {
  const { rpc, call, sql, createUser, createStaff, fixture } = area;
  const verifier = await createStaff("cipc-verifier", "governor");
  const senior = await createStaff("cipc-senior", "governor");
  const moderator = await createStaff("cipc-moderator", "moderator");
  await fixture.ready(verifier);
  await fixture.ready(senior);
  const refused = (response, status, code) => {
    assert.equal(response.status, status, JSON.stringify(response.data));
    if (code) assert.equal(response.data.code, code);
  };
  const updatedAt = (id) =>
    sql(`select updated_at from private.frontend_business_checks where id='${id}';`);
  const statusOf = (id) =>
    sql(`select status from private.frontend_business_checks where id='${id}';`);
  /** A verified member with a live business of their own. */
  const owner = async (label) => {
    const member = await createUser(label);
    member.ready = await fixture.ready(member);
    return member;
  };
  const business = (member, title) =>
    publishFixtureBusiness({ call, sql, owner: member, reviewer: verifier, title });
  const upload = (artifact, digest) =>
    call(
      "complete_evidence_upload",
      {
        p_artifact: artifact,
        p_stored_sha256: "a".repeat(64),
        p_content_sha256: digest,
        p_size: 128,
      },
      null,
      true
    );
  const registration = () => `2021/${String(100000 + Math.floor(Math.random() * 899999))}/07`;
  const parse = (actor, artifact, member, number) =>
    call(
      "record_frontend_cipc_parse",
      {
        p_actor: actor.id,
        p_session: actor.session,
        p_artifact: artifact,
        p_summary: {
          registrationNumber: number,
          registeredName: "Fixture Lifecycle Company",
          enterpriseStatus: "In Business",
          docType: "full_disclosure",
          registeredOfficeLines: [],
          registeredOffice: {
            streetLines: ["1 Private Registry Road"],
            suburb: null,
            city: "Johannesburg",
            province: "Gauteng",
            postalCode: "2000",
            cityKnown: true,
          },
        },
        p_directors: [
          {
            name: "Fixture Lifecycle Director",
            role: "Director",
            fingerprint: sql(
              `select identity_hmac from private.accepted_identity_facts where id='${member.ready.factId}';`
            ),
          },
        ],
      },
      null,
      true
    );
  /** The owner's director request, with their own registration document read. */
  const startCipc = async (member, post, number = registration()) => {
    const document = await call(
      "reserve_frontend_cipc_document",
      {
        p_business: post.id,
        p_number: number,
        p_route: "director",
        p_office: false,
        p_digest: "1".repeat(64),
      },
      member
    );
    const identity = await call(
      "reserve_cipc_identity",
      {
        p_case: document.case_id,
        p_kind: "applicant_id",
        p_digest: "7".repeat(64),
        p_mime: "image/jpeg",
      },
      member
    );
    await upload(identity.artifact_id, "7".repeat(64));
    await upload(document.artifact_id, "1".repeat(64));
    await parse(member, document.artifact_id, member, number);
    return { id: document.case_id, number };
  };
  const claim = (id) => call("claim_evidence_case", { p_case_id: id }, verifier);
  const decide = (id, lease, action, extra = {}) =>
    rpc(
      "decide_frontend_cipc",
      {
        p_case: id,
        p_expected: updatedAt(id),
        p_action: action,
        p_generation: lease.claim_generation,
        p_nonce: lease.claim_nonce,
        ...extra,
      },
      verifier
    );
  /** Approves a director request with the official copy (the owner's PDF alone never does). */
  const approve = async (member, cipc) => {
    const lease = await claim(cipc.id);
    const official = await call(
      "reserve_frontend_cipc_official",
      {
        p_case: cipc.id,
        p_expected: updatedAt(cipc.id),
        p_generation: lease.claim_generation,
        p_nonce: lease.claim_nonce,
        p_digest: "3".repeat(64),
      },
      verifier
    );
    await upload(official.artifact_id, "3".repeat(64));
    await parse(verifier, official.artifact_id, member, cipc.number);
    for (const file of (await call("get_frontend_cipc_case", { p_case: cipc.id }, verifier)).files)
      await call("authorize_frontend_seen_file", { p_artifact: file.id, p_record: true }, verifier);
    const approved = await decide(cipc.id, lease, "approve", { p_confirmed: true });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal(approved.data.status, "approved");
  };
  const publicCipc = async (post) =>
    call("get_public_frontend_business_cipc", { p_post_ids: [post.id] }, null);

  await check("CIPC: only the owner switches an open director request, once", async () => {
    const member = await owner("cipc-switch-owner");
    const other = await owner("cipc-switch-other");
    const post = await business(member, "Synthetic switch workshop");
    const cipc = await startCipc(member, post);
    const route = () =>
      sql(`select route from private.frontend_cipc_reviews where check_id='${cipc.id}';`);
    const body = { p_business: post.id, p_case: cipc.id };
    refused(await rpc("switch_frontend_cipc_representative", body, other), 404, "PT404");
    assert.equal(route(), "director");
    assert.deepEqual(await call("switch_frontend_cipc_representative", body, member), { ok: true });
    assert.equal(route(), "representative");
    assert.equal(statusOf(cipc.id), "pending");
    refused(await rpc("switch_frontend_cipc_representative", body, member), 409, "PT409");
  });

  await check(
    "CIPC: a decision needs the current case version; a rejection is recorded",
    async () => {
      const member = await owner("cipc-reject-owner");
      const post = await business(member, "Synthetic rejected workshop");
      const cipc = await startCipc(member, post);
      const lease = await claim(cipc.id);
      const reject = (expected) =>
        rpc(
          "decide_frontend_cipc",
          {
            p_case: cipc.id,
            p_expected: expected,
            p_action: "reject",
            p_generation: lease.claim_generation,
            p_nonce: lease.claim_nonce,
            p_note: "The registration document is not readable",
            p_reason: "unreadable_document",
          },
          verifier
        );
      refused(await reject("2020-01-01T00:00:00Z"), 409, "PT409");
      assert.equal(statusOf(cipc.id), "pending");
      const rejected = await reject(updatedAt(cipc.id));
      assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
      assert.equal(rejected.data.status, "rejected");
      assert.equal(statusOf(cipc.id), "rejected");
      assert.deepEqual(await publicCipc(post), []);
    }
  );

  await check(
    "CIPC: the owner withdraws an open check; nobody else, and not a closed one",
    async () => {
      const member = await owner("cipc-withdraw-owner");
      const other = await owner("cipc-withdraw-other");
      const post = await business(member, "Synthetic withdrawn workshop");
      const cipc = await startCipc(member, post);
      const body = { p_business: post.id, p_case: cipc.id };
      refused(await rpc("withdraw_frontend_business_check", body, other), 404, "PT404");
      assert.equal(statusOf(cipc.id), "pending");
      assert.deepEqual(await call("withdraw_frontend_business_check", body, member), { ok: true });
      assert.equal(statusOf(cipc.id), "withdrawn");
      assert.equal(
        sql(`select status from private.evidence_cases where id='${cipc.id}';`),
        "closed"
      );
      refused(await rpc("withdraw_frontend_business_check", body, member), 409, "PT409");
    }
  );

  await check(
    "CIPC: a renewal opens 60 days before expiry; a link needs another verified business",
    async () => {
      const member = await owner("cipc-renew-owner");
      const other = await owner("cipc-renew-other");
      const post = await business(member, "Synthetic renewed workshop");
      // A second live business needs a second place (a staff grant, as other checks give one).
      sql(
        `insert into private.entitlements(owner_id,source,area,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at) values('${member.id}','staff_grant','business','${senior.id}',1,10,1,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '7 days');`
      );
      const second = await business(member, "Synthetic linked workshop");
      const cipc = await startCipc(member, post);
      await approve(member, cipc);
      const recheck = (who, body) => rpc("request_frontend_cipc_recheck", body, who);
      // Not yet: the sticker runs for a year.
      refused(await recheck(member, { p_business: post.id }), 409, "PT409");
      refused(await recheck(other, { p_business: post.id }), 404, "PT404");
      // A link to the business's own sticker, or from the business itself, is refused.
      refused(await recheck(member, { p_business: post.id, p_source: post.id }), 400, "22023");
      const link = await recheck(member, { p_business: second.id, p_source: post.id });
      assert.equal(link.status, 200, JSON.stringify(link.data));
      assert.equal(link.data.status, "pending");
      assert.equal(
        sql(
          `select x.kind||' '||r.linked_business_id||' '||r.registration_number from private.frontend_business_checks x join private.frontend_cipc_reviews r on r.check_id=x.id where x.id='${link.data.caseId}';`
        ),
        `cipc_link ${post.id} ${cipc.number}`
      );
      refused(await recheck(member, { p_business: second.id, p_source: post.id }), 409, "PT409");
      // 30 days before expiry, one renewal of the approved check.
      sql(
        `update private.frontend_business_checks set expires_at=clock_timestamp()+interval '30 days' where id='${cipc.id}';`
      );
      const renewal = await recheck(member, { p_business: post.id });
      assert.equal(renewal.status, 200, JSON.stringify(renewal.data));
      assert.equal(
        sql(
          `select x.kind||' '||r.renewal||' '||r.prior_check from private.frontend_business_checks x join private.frontend_cipc_reviews r on r.check_id=x.id where x.id='${renewal.data.caseId}';`
        ),
        `cipc true ${cipc.id}`
      );
      refused(await recheck(member, { p_business: post.id }), 409, "PT409");
    }
  );

  await check(
    "CIPC: only a senior reviewer (decision:approve) revokes, with a reason, at the current version",
    async () => {
      const member = await owner("cipc-revoke-owner");
      const post = await business(member, "Synthetic revoked workshop");
      const cipc = await startCipc(member, post);
      await approve(member, cipc);
      assert.equal((await publicCipc(post))[0].registration_number, cipc.number);
      const revoke = (who, extra = {}) =>
        rpc(
          "revoke_frontend_cipc",
          {
            p_case: cipc.id,
            p_expected: updatedAt(cipc.id),
            p_note: "A separate review found the company deregistered",
            p_reason: "company_deregistered",
            ...extra,
          },
          who
        );
      refused(await revoke(member), 403, "42501");
      refused(await revoke(moderator), 403, "42501");
      refused(await revoke(senior, { p_reason: "Not A Code" }), 400, "22023");
      refused(await revoke(senior, { p_expected: "2020-01-01T00:00:00Z" }), 409, "PT409");
      assert.equal(statusOf(cipc.id), "approved");
      const revoked = await revoke(senior);
      assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
      assert.equal(revoked.data.status, "withdrawn");
      assert.equal(
        sql(
          `select status||' '||(revoked_at is not null)||' '||reason_code from private.frontend_business_checks where id='${cipc.id}';`
        ),
        "withdrawn true company_deregistered"
      );
      assert.equal(
        sql(
          `select count(*) from private.frontend_business_check_messages where check_id='${cipc.id}' and author_id='${senior.id}' and author_role='staff';`
        ),
        "1"
      );
      assert.deepEqual(await publicCipc(post), []);
      // Nothing is left to renew: the latest result is the revocation.
      refused(
        await rpc("request_frontend_cipc_recheck", { p_business: post.id }, member),
        409,
        "PT409"
      );
    }
  );
}
