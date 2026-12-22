// Synthetic users in the isolated foundation replay. No hosted service or photo access.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { applyStepsBefore, openUpdateCheck, sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const CONSENT = "identity-check-consent-v2";
const { database, q, json, member, staff, service, syntheticMember, fails } =
  await openUpdateCheck("");
const hex = (size) => randomBytes(size).toString("hex");
const fp = () => randomBytes(32).toString("base64url").slice(0, 42) + "A";
const encrypted = () => ({
  iv: hex(12),
  tag: hex(16),
  ciphertext: hex(13),
  key_id: "identity-number-v1",
});
const receipt = () => ({ size: 98765, stored_sha256: hex(32), content_sha256: hex(32) });
try {
  const { step, steps, index } = applyStepsBefore(
    database,
    "20261220150747_didit_automatic_routing.sql"
  );
  applySteps(database, [step]);
  const admin = syntheticMember("admin");
  q(`update auth.sessions set aal='aal2' where id='${admin.session}';
    insert into auth.mfa_factors(user_id,factor_type,status) values('${admin.id}','totp','verified');
    insert into private.staff_roles(user_id,role) values('${admin.id}','admin');`);
  const TYPED = { first_name: "Thando Sipho", last_name: "Dlamini" };
  const namedMember = (label) => {
    const who = syntheticMember(label);
    q(`begin;
      set local session_replication_role='replica';
      insert into private.profiles(account_id,legal_first_name,legal_last_name)
        values('${who.id}','${TYPED.first_name}','${TYPED.last_name}')
        on conflict(account_id) do update set legal_first_name=excluded.legal_first_name,legal_last_name=excluded.legal_last_name;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values('${who.id}',gen_random_uuid(),'+2784'||lpad(nextval('vmtest.phone_seq')::text,7,'0'));
      insert into private.verification_localities(owner_id,province_id,city_id) values('${who.id}','gp','gp_johannesburg');
      commit;`);
    return who;
  };
  function startWithSession(who) {
    const session = randomUUID();
    const { check_id: check } = json(
      member(who, `select api.start_my_identity_check('${CONSENT}');`)
    );
    json(
      service(`select api.attach_identity_check_session('${check}','${session}',
      'https://verify.didit.me/session/${session}','${hex(32)}','phone');`)
    );
    return { check, session };
  }
  const latest = (who) => json(member(who, "select api.get_identity_check_availability();")).check;

  const mode = (value) =>
    json(
      staff(
        admin,
        `select api.set_identity_check_mode('${value}','Testing the selected routing mode');`
      )
    );
  const begin = (c) =>
    json(service(`select api.begin_identity_check_evidence('${c.check}','${c.session}');`));
  const decide = (c, status, print = null, reasons = "{}", selfie = null) =>
    json(
      service(`select api.complete_identity_check('${c.check}','${c.session}','${status}','${reasons}',
      p_selfie=>${selfie ? sqlJsonb(selfie) : "null"}, p_identity=>${print ? sqlJsonb({ fingerprint: print }) : "null"});`)
    );
  const queue = () =>
    json(staff(admin, "select api.get_frontend_staff_verification_queue(100,'{}');")).total_steps;
  mode("automatic");
  const m = namedMember("moved");
  const a = startWithSession(m);
  mode("staff_final");
  assert.deepEqual(begin(a), { provider_only: true, start: TYPED });
  assert.equal(decide(a, "in_review").status, "started");
  mode("automatic");
  const print = fp();
  assert.equal(decide(a, "approved", print, "{session_moved}").status, "approved");
  assert.equal(decide(a, "declined").status, "approved");
  assert.equal(latest(m).status, "approved");
  assert.ok(json(member(m, "select api.get_my_frontend_identity_state();")).identity_reviewed_at);
  assert.equal(
    q(
      "select count(*) from private.verification_identity_submissions where recipe='didit-decision-v1' and number_ciphertext is null and id_artifact_id is null and selfie_artifact_id is null;"
    ),
    "1"
  );
  assert.equal(
    q(
      "select count(*) from private.outbox_events where kind='identity_accepted' and owner_id='" +
        m.id +
        "';"
    ),
    "1"
  );
  assert.equal(q(`select internal.current_verified_identity('${m.id}');`), print);
  const blocked = fp();
  q(`begin;
    set local session_replication_role='replica';
    insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until)
    values('${blocked}',gen_random_uuid(),'fraud',now(),now()+interval '5 years');
    commit;`);
  for (const [label, status, fingerprint, reasons, expected] of [
    ["decline", "declined", null, "{}", "photo_not_matched"],
    ["duplicate", "approved", print, "{}", "identity_blocked"],
    ["ban", "approved", blocked, "{}", "identity_blocked"],
    ["mismatch", "approved", null, "{session_moved,names_differ}", "names_differ"],
  ]) {
    const who = namedMember(label);
    const c = startWithSession(who);
    assert.equal(begin(c).provider_only, true);
    assert.equal(decide(c, status, fingerprint, reasons).status, "declined");
    assert.equal(latest(who).decline_reason, expected);
    assert.equal(latest(who).can_ask_person, false);
    fails(
      member(
        who,
        "select api.ask_person_identity_check('" + c.check + "','Please look at this ID again.');"
      ),
      "PT409"
    );
  }
  assert.equal(queue(), 0);
  assert.equal(q("select count(*) from private.evidence_artifacts;"), "0");
  const paused = namedMember("paused");
  const attempt = json(member(paused, `select api.start_my_identity_check('${CONSENT}');`));
  json(service(`select api.report_identity_check_unavailable('${attempt.check_id}','outage');`));
  assert.deepEqual(json(member(paused, "select api.get_identity_check_availability();")), {
    route: "automatic",
    reason: "paused",
    check: null,
  });
  fails(member(paused, `select api.start_my_identity_check('${CONSENT}');`), "PT409");
  mode("automatic");
  const limited = namedMember("limited");
  for (let i = 0; i < 3; i++) decide(startWithSession(limited), "declined");
  const availability = () => json(member(limited, "select api.get_identity_check_availability();"));
  assert.equal(availability().route, "automatic");
  assert.equal(availability().reason, "limit");
  mode("staff_final");
  assert.equal(availability().route, "manual");
  const assisted = startWithSession(namedMember("assisted"));
  assert.ok(begin(assisted).id_front);
  const recorded = json(
    service(`select api.complete_identity_check('${assisted.check}','${assisted.session}',
    'approved','{session_moved}',${sqlJsonb(receipt())},${sqlJsonb(receipt())},
    ${sqlJsonb({ fingerprint: fp(), encrypted_number: encrypted() })},${sqlJsonb(TYPED)},0);`)
  );
  assert.equal(recorded.status, "with_staff");
  assert.equal(queue(), 2);
  applySteps(database, [steps[index + 1]]);
  mode("automatic");
  const accountStatus = (who) =>
    json(staff(admin, `select api.find_staff_account('${who.id}');`)).account.id_check;
  const approved = namedMember("private-selfie");
  const session = startWithSession(approved);
  const idCode = fp();
  assert.equal(accountStatus(approved), "pending");
  assert.equal(begin(session).provider_only, true);
  const target = decide(session, "approved", idCode, "{session_moved}");
  assert.equal(target.status, "selfie_required");
  assert.deepEqual(decide(session, "approved", idCode), target);
  const notices = () =>
    json(staff(admin, "select api.list_my_frontend_notices(50,false,null);")).items.filter((n) =>
      n.kind.startsWith("admin_identity_")
    );
  assert.deepEqual(notices(), []);
  const selfie = { artifact_id: target.artifact_id, ...receipt() };
  assert.equal(decide(session, "approved", idCode, "{}", selfie).status, "approved");
  assert.equal(decide(session, "approved", idCode).reused, true);
  assert.equal(q(`select internal.current_verified_identity('${approved.id}');`), idCode);
  assert.equal(q(`select internal.viewing_selfie('${approved.id}');`), target.artifact_id);
  assert.equal(
    q(
      `select count(*) from private.verification_identity_submissions where owner_id='${approved.id}' and id_artifact_id is null and number_ciphertext is null and selfie_artifact_id='${target.artifact_id}' and internal.identity_record_kept(id);`
    ),
    "1"
  );
  q(`delete from private.verification_localities where owner_id='${approved.id}';`);
  assert.equal(accountStatus(approved), "accepted");
  assert.deepEqual(
    notices().map((n) => n.kind),
    ["admin_identity_approved"]
  );
  for (const code of [null, idCode, blocked]) {
    const rejected = namedMember("rejected-" + randomUUID().slice(0, 6));
    const check = startWithSession(rejected);
    assert.equal(decide(check, code ? "approved" : "declined", code).status, "declined");
    assert.equal(decide(check, "declined").reused, true);
    assert.equal(accountStatus(rejected), "none");
    assert.equal(
      q(`select count(*) from private.evidence_artifacts where owner_id='${rejected.id}';`),
      "0"
    );
  }
  assert.equal(notices().filter((n) => n.kind === "admin_identity_declined").length, 3);
  assert.ok(notices().every((n) => !("subject_id" in n) && !n.post_id));
  assert.equal(
    q(
      `select count(*) from private.notifications where kind like 'admin_identity_%' and account_id<>'${admin.id}';`
    ),
    "0"
  );
  assert.equal(queue(), 2);
  // LIM-SQL-didit-decision-risk. Supply the two boundary scores in this
  // disposable replay after testing with the real assessment function.
  mode("automatic");
  for (const score of [50, 51]) {
    q(`create or replace function internal.assess_identity_upload(p_owner uuid,p_fingerprint text,
      p_document_sha256 text,p_selfie_sha256 text) returns jsonb language sql stable
      set search_path to 'pg_catalog' as $test$ select jsonb_build_object('risk_score',${score}) $test$;`);
    const c = startWithSession(namedMember("boundary-" + score));
    assert.equal(decide(c, "approved", fp()).status, score === 50 ? "selfie_required" : "declined");
  }
  assert.equal(queue(), 2);
  console.log("PASS Didit-only decisions, eligibility, replay, limits and staff-assisted queue");
} finally {
  database.stop();
}
