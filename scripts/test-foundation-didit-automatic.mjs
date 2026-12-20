// Synthetic users in the isolated foundation replay. No hosted service or photo access.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  applyStepsBefore,
  openUpdateCheck,
  sqlJsonb,
  sqlLiteral,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const CONSENT = "identity-check-consent-v2";
const { database, q, json, member, staff, service, syntheticMember, fails } =
  await openUpdateCheck("");
/** Random hex of `size` bytes (synthetic ciphertext, IVs, tags and hashes). */
const hex = (size) => randomBytes(size).toString("hex");
/** A synthetic keyed ID-number fingerprint, unique to this run. */
function fp() {
  const digest = createHash("sha256").update(`reused-${randomUUID()}`).digest("base64url");
  return `${digest.slice(0, 42)}Q`;
}
/** A synthetic encrypted ID number and a stored file receipt. */
const encrypted = () => ({
  key_id: "identity-number-v1",
  ciphertext: hex(13),
  iv: hex(12),
  tag: hex(16),
});
const receipt = () => ({ size: 98765, stored_sha256: hex(32), content_sha256: hex(32) });
try {
  const { step } = applyStepsBefore(database, "20261220150747_didit_automatic_routing.sql");
  applySteps(database, [step]);
  syntheticMember("setup");
  q(`create or replace function vmtest.staff_member(p_label text,p_role text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      update auth.sessions set aal='aal2' where id=(m->>'session')::uuid;
      insert into auth.mfa_factors(user_id,factor_type,status) values((m->>'id')::uuid,'totp','verified');
      insert into private.staff_roles(user_id,role) values((m->>'id')::uuid,p_role);
      return m;
    end$$;
    create or replace function vmtest.named_member(p_label text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      perform set_config('session_replication_role','replica',true);
      insert into private.profiles(account_id) values((m->>'id')::uuid) on conflict(account_id) do nothing;
      update private.profiles set legal_first_name='Thando Sipho',legal_last_name='Dlamini' where account_id=(m->>'id')::uuid;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values((m->>'id')::uuid,gen_random_uuid(),'+2784'||lpad(nextval('vmtest.phone_seq')::text,7,'0'));
      perform set_config('session_replication_role','origin',true);
      return m;
    end$$;
    -- A ban of fingerprint p_fp, still running or already over.
    create or replace function vmtest.banned(p_fp text,p_over boolean) returns void language plpgsql as $$
    declare at timestamptz:=case when p_over then now()-interval '6 years' else now() end;
    begin
      perform set_config('session_replication_role','replica',true);
      insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until)
        values(p_fp,gen_random_uuid(),'fraud',at,at+interval '5 years');
      perform set_config('session_replication_role','origin',true);
    end$$;`);
  const staffMember = (label, role) =>
    json(`select vmtest.staff_member(${sqlLiteral(label)},${sqlLiteral(role)});`);
  const namedMember = (label) => json(`select vmtest.named_member(${sqlLiteral(label)});`);
  const admin = staffMember("admin", "admin");
  json(
    staff(
      admin,
      `select api.set_identity_check_mode('automatic',${sqlLiteral("Owner decision for automatic ID checks.")});`
    )
  );
  const NET = createHash("sha256").update("synthetic network").digest("hex");
  const TYPED = { first_name: "Thando Sipho", last_name: "Dlamini" };
  const startWithSession = (who) => {
    const begun = json(member(who, `select api.start_my_identity_check(${sqlLiteral(CONSENT)});`));
    const session = randomUUID();
    json(
      service(
        `select api.attach_identity_check_session('${begun.check_id}','${session}','https://verify.didit.me/session/${session}','${NET}','phone');`
      )
    );
    return { check: begun.check_id, session };
  };
  /** Records an approved partner result with `print`, as the server would. */
  const finish = (c, print, risk = 10) => {
    json(service(`select api.begin_identity_check_evidence('${c.check}','${c.session}');`));
    return json(
      service(`select api.complete_identity_check('${c.check}','${c.session}','approved',array['session_moved']::text[],
        ${sqlJsonb(receipt())},${sqlJsonb(receipt())},${sqlJsonb({ fingerprint: print, encrypted_number: encrypted() })},${sqlJsonb(TYPED)},${risk});`)
    );
  };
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
  const decide = (c, status, print = null, reasons = "{}") =>
    json(
      service(`select api.complete_identity_check('${c.check}','${c.session}','${status}','${reasons}',
      p_identity=>${print ? sqlJsonb({ fingerprint: print }) : "null"});`)
    );
  const queue = () =>
    json(staff(admin, "select api.get_frontend_staff_verification_queue(100,'{}');")).total_steps;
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
  const blocked = fp();
  q("select vmtest.banned('" + blocked + "',false);");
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
  assert.equal(finish(assisted, fp()).status, "with_staff");
  assert.equal(queue(), 2);
  console.log("PASS Didit-only decisions, eligibility, replay, limits and staff-assisted queue");
} finally {
  database.stop();
}
