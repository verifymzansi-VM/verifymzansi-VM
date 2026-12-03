#!/usr/bin/env node
// Behaviour checks for 20261130180549_identity_review_consent.sql: before staff
// compare the selfie with the ID photo, the member's separate consent is
// recorded (on the ID photo receipt, on a "Continue on your phone" link that
// takes the ID photo, and on the submission), and SQL refuses a staff-route
// submission without it. A submission whose receipt is an automatic identity
// check asks nothing more.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Members call as `authenticated` with synthetic claims and a live
// session row; the website's server calls as `service_role`. The script runs
// the update's read-only preflight, checks a drifted body is refused, applies
// the update (twice: the second changes nothing), checks the rules, and applies
// any later updates at the end.
//
//   node --import tsx scripts/test-foundation-identity-review-consent.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Token
// and grant hashes, evidence hashes and the encrypted ID number receipt are
// synthetic; no object storage is involved.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  assertReadOnlyPreflight,
  executeGrants,
  openUpdateCheck,
  sqlJsonb,
  openAreaWorld,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import { testTrustedIdentity } from "./lib/foundation-identity-checks.mjs";
import { testIdentityReviewCommands } from "./lib/foundation-restored-command-checks.mjs";
import { createTrustedPostingFixture } from "./lib/foundation-trusted-posting-fixture.mjs";
import { processIdentityNumber } from "../src/lib/domains/verification/identity-processing.ts";
import { validateSaIdChecksum } from "../src/lib/utils/sa-id-validation.ts";

// A synthetic South African ID number with a valid check digit (its own
// range, so it never matches another check's member).
let idSequence = 7000;
const validId = () => {
  for (;;) {
    const prefix = "800101" + String(idSequence++).padStart(4, "0") + "08";
    for (let digit = 0; digit < 10; digit++)
      if (validateSaIdChecksum(prefix + digit)) return prefix + digit;
  }
};

const UPDATE = "20261130180549_identity_review_consent.sql";
const PREFLIGHT = readFileSync(
  `database/foundation/preflight/${UPDATE.replace(/\.sql$/, ".check.sql")}`,
  "utf8"
);
const VERSION = "identity-review-consent-v1";
const COMPLETE =
  "internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer)";
const WITH_CONSENT =
  "api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text)";
const BASELINE_REGISTER =
  "api.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)";
const RESERVE = "api.reserve_frontend_verification_upload(uuid,text,text,text,text,text)";
const START = "api.start_capture_handoff(text,text,text,boolean,text)";

const {
  bodyMd5,
  check,
  current,
  database,
  fails,
  fingerprint,
  json,
  member,
  passed: checks,
  preflightRows: preflight,
  q,
  service,
  started,
  syntheticMember,
} = await openUpdateCheck(PREFLIGHT);
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);
  const hex = (bytes) => randomBytes(bytes).toString("hex");
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const quoted = (value) => (value === null ? "null" : `'${value}'`);
  /** A synthetic encrypted ID number receipt, in the shape the website sends. */
  const identityReceipt = () => ({
    fingerprint: `${randomBytes(32).toString("base64url").slice(0, 42)}A`,
    encrypted_number: {
      ciphertext: hex(13),
      iv: hex(12),
      tag: hex(16),
      key_id: "identity-number-v1",
    },
  });
  const applied = () => bodyMd5("internal.identity_review_consent_version()") !== "missing";
  /** The member's own reservation; `consent` undefined leaves the argument out. */
  const reserveSql = (owner, purpose, request, consent) => {
    const names = purpose === "id_front" ? ",'Thando Sipho','Dlamini'" : ",null,null";
    const tail = consent === undefined ? "" : `,${quoted(consent)}`;
    return member(
      owner,
      `select api.reserve_frontend_verification_upload('${request}','${purpose}','${hex(32)}'${names}${tail});`
    );
  };
  const reserve = (owner, purpose, consent) => {
    const request = randomUUID();
    const reserved = json(reserveSql(owner, purpose, request, consent));
    return { request, artifact: reserved.artifact_id };
  };
  /** The website's server completing an upload. */
  const completeSql = (owner, request, purpose) =>
    service(
      `select api.complete_frontend_verification_upload('${owner.id}','${request}','${hex(32)}','${hex(32)}',128,` +
        (purpose === "id_front" ? `${sqlJsonb(identityReceipt())},null);` : "null,10);")
    );
  const complete = (owner, request, purpose) => json(completeSql(owner, request, purpose));
  const upload = (owner, request) =>
    json(
      `select coalesce((select to_jsonb(u) from private.frontend_verification_uploads u where owner_id='${owner.id}' and request_id='${request}'),'null');`
    );
  const submissions = (owner) =>
    json(
      `select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at),'[]') from private.verification_identity_submissions s where owner_id='${owner.id}';`
    );
  const caseOf = (owner) =>
    q(
      `select id from private.evidence_cases where subject_id='${owner.id}' and kind='kyc' and status='open';`
    );
  /** Clean evidence and the encrypted number the service command registers. */
  const serviceSubmission = (owner) => {
    const caseId =
      caseOf(owner) || json(member(owner, "select api.open_verification_case();")).case_id;
    const artifacts = ["id_front", "selfie"].map((purpose) =>
      q(`insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key,state,sha256,content_sha256)
          values('${caseId}','${owner.id}','${purpose}','evidence/${caseId}/'||gen_random_uuid(),'clean','${hex(32)}','${hex(32)}')
          returning id;`)
    );
    const version = q(`select version from private.evidence_cases where id='${caseId}';`);
    const receipt = identityReceipt();
    return { caseId, artifacts, version, receipt };
  };
  /** The typed legal names, saved with the member's own session as the website does. */
  const nameOnProfile = (owner) => {
    const revision = q(`select revision from private.profiles where account_id='${owner.id}';`);
    json(member(owner, `select api.save_my_legal_name(${revision},'Thando Sipho','Dlamini');`));
  };
  const registerArgs = ({ caseId, artifacts, version, receipt }, receiptId) =>
    `'${caseId}',${version},'${artifacts[0]}','${artifacts[1]}','${receipt.fingerprint}','identity-match-v1',${sqlJsonb(receipt.encrypted_number)},'${receiptId}',10`;

  // ------------------------------------------------------------ before
  let early, inflight;
  await check("before the update: an ID photo and selfie register without consent", () => {
    assert.equal(applied(), false);
    early = syntheticMember("early");
    const id = reserve(early, "id_front");
    complete(early, id.request, "id_front");
    const selfie = reserve(early, "selfie");
    complete(early, selfie.request, "selfie");
    assert.equal(submissions(early).length, 1);
    // An ID photo sent just before the update, waiting for its selfie.
    inflight = syntheticMember("inflight");
    const waiting = reserve(inflight, "id_front");
    complete(inflight, waiting.request, "id_front");
    inflight.waiting = waiting;
  });
  await check("preflight: read only, summary only, before the update", () => {
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.equal(
      rows[0][1],
      "identity review consent: update not applied; ID photos waiting for a selfie: 1; open phone links with the ID photo: 0"
    );
    assertReadOnlyPreflight(database, PREFLIGHT);
  });
  await check("a drifted body is named by the preflight and refused by the update", () => {
    const before = fingerprint();
    const live = q(`select pg_get_functiondef('${COMPLETE}'::regprocedure);`);
    q(
      `do $$begin execute replace(pg_get_functiondef('${COMPLETE}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
    );
    const rows = preflight();
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.match(rows[1][1], /complete_frontend_verification_upload.* is not the reviewed body/);
    assert.match(fails(step.sql, "55000"), /identity review consent drift/);
    q(`${live};`);
    assert.equal(fingerprint(), before);
  });

  // ------------------------------------------------------------- apply
  const before = fingerprint();
  applySteps(database, [step]);
  const after = fingerprint();
  await check("applies once; applying again changes nothing", () => {
    assert.notEqual(after, before);
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(
      rows[0][1],
      /^identity review consent: already applied; ID photos waiting for a selfie: 1; open phone links with the ID photo: 0; submissions with consent: 0; ID photos with consent: 0$/
    );
    applySteps(database, [step]);
    assert.equal(fingerprint(), after);
    assert.equal(q("select internal.identity_review_consent_version();"), VERSION);
  });
  await check("who may call the commands", () => {
    assert.deepEqual(executeGrants(json, [RESERVE, START, WITH_CONSENT, BASELINE_REGISTER]), {
      [RESERVE]: { anon: false, authenticated: true, service_role: false },
      [START]: { anon: false, authenticated: true, service_role: false },
      [WITH_CONSENT]: { anon: false, authenticated: false, service_role: true },
      [BASELINE_REGISTER]: { anon: false, authenticated: false, service_role: true },
    });
    assert.equal(
      q(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='internal' and p.proname='identity_review_consent_version'
            and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')
              or has_function_privilege('service_role',p.oid,'execute'));`),
      "0"
    );
  });

  // ------------------------------------------- the ID photo on the computer
  let consented;
  await check("an ID photo needs the member's consent to the current words, and records it", () => {
    const owner = syntheticMember("computer");
    for (const consent of [
      undefined,
      null,
      "identity-review-consent-v0",
      "identity-check-consent-v1",
    ])
      fails(
        reserveSql(owner, "id_front", randomUUID(), consent),
        "PT409",
        /identity review consent required/
      );
    // A selfie takes none.
    fails(reserveSql(owner, "selfie", randomUUID(), VERSION), "22023", /unexpected consent/);
    assert.equal(
      q(`select count(*) from private.frontend_verification_uploads where owner_id='${owner.id}';`),
      "0"
    );
    const id = reserve(owner, "id_front", VERSION);
    const row = upload(owner, id.request);
    assert.equal(row.consent_version, VERSION);
    assert.ok(row.consented_at);
    // A retry of the same request returns the same receipt.
    complete(owner, id.request, "id_front");
    const selfie = reserve(owner, "selfie");
    assert.equal(upload(owner, selfie.request).consent_version, null);
    complete(owner, selfie.request, "selfie");
    const [submission] = submissions(owner);
    assert.equal(submission.consent_version, VERSION);
    assert.equal(submission.consented_at, row.consented_at);
    consented = { owner, submission };
    assert.match(preflight()[0][1], /; submissions with consent: 1; ID photos with consent: 1$/);
  });
  await check(
    "an ID photo sent before the update cannot be submitted: the selfie is refused",
    () => {
      const selfie = reserve(inflight, "selfie");
      fails(
        completeSql(inflight, selfie.request, "selfie"),
        "PT409",
        /identity review consent required/
      );
      assert.deepEqual(submissions(inflight), []);
      // The member sends the ID photo again, with the consent, and carries on.
      const id = reserve(inflight, "id_front", VERSION);
      complete(inflight, id.request, "id_front");
      const again = reserve(inflight, "selfie");
      complete(inflight, again.request, "selfie");
      assert.equal(submissions(inflight)[0].consent_version, VERSION);
    }
  );
  await check("the recorded consent cannot be changed or removed", () => {
    for (const set of [
      "consent_version=null",
      "consented_at=now()",
      "consent_version='identity-review-consent-v2'",
    ])
      fails(
        `update private.verification_identity_submissions set ${set} where id='${consented.submission.id}';`,
        "23514",
        /verification submission is immutable/
      );
    // Erasing the ID number still works and keeps the consent.
    q(`update private.verification_identity_submissions set number_ciphertext=null,number_iv=null,number_tag=null,
        number_erased_at=now() where id='${consented.submission.id}';`);
    assert.equal(submissions(consented.owner)[0].consent_version, VERSION);
  });

  // ------------------------------------------- the website's own submission
  await check("the service commands register a staff-route submission only with consent", () => {
    const owner = syntheticMember("service");
    // Its typed legal names come with the profile, as the website saves them.
    nameOnProfile(owner);
    const evidence = serviceSubmission(owner);
    // The baseline command keeps its arguments: without consent it registers
    // no staff-route submission.
    fails(
      service(`select api.register_identity_submission(${registerArgs(evidence, randomUUID())});`),
      "PT409",
      /identity review consent required/
    );
    for (const consent of [null, "identity-review-consent-v0"])
      fails(
        service(
          `select api.register_identity_submission_with_consent(${registerArgs(evidence, randomUUID())},${quoted(consent)});`
        ),
        "PT409",
        /identity review consent required/
      );
    for (const who of [member(owner, ""), "set role anon;\n"])
      fails(
        `${who}select api.register_identity_submission_with_consent(${registerArgs(evidence, randomUUID())},'${VERSION}');`,
        "42501"
      );
    assert.deepEqual(submissions(owner), []);
    const made = json(
      service(
        `select api.register_identity_submission_with_consent(${registerArgs(evidence, randomUUID())},'${VERSION}');`
      )
    );
    assert.equal(made.reused, false);
    const [submission] = submissions(owner);
    assert.equal(submission.consent_version, VERSION);
    assert.ok(submission.consented_at);
    // The internal registration takes both or neither, never a future time.
    fails(
      `select internal.register_identity_submission(${registerArgs(serviceSubmission(owner), randomUUID())},'${VERSION}',null);`,
      "22023",
      /consent and its time come together/
    );
    fails(
      `select internal.register_identity_submission(${registerArgs(serviceSubmission(owner), randomUUID())},'${VERSION}',now()+interval '1 hour');`,
      "22023",
      /consent and its time come together/
    );
  });
  await check(
    "an automatic check's submission asks nothing more: its check holds the consent",
    () => {
      const owner = syntheticMember("automatic");
      nameOnProfile(owner);
      const evidence = serviceSubmission(owner);
      const checkId =
        q(`insert into private.identity_checks(owner_id,case_id,created_at,expires_at,start_first_name,start_last_name,consent_version,consented_at)
        values('${owner.id}','${evidence.caseId}',now(),now()+interval '24 hours','Thando Sipho','Dlamini',
          internal.identity_check_consent_version(),now()) returning id;`);
      // Another account's check is not this member's consent.
      const other = syntheticMember("automatic-other");
      const otherEvidence = serviceSubmission(other);
      fails(
        `select internal.register_identity_submission(${registerArgs(otherEvidence, checkId)});`,
        "PT409",
        /identity review consent required/
      );
      const made = json(
        `select internal.register_identity_submission(${registerArgs(evidence, checkId)});`
      );
      assert.equal(made.reused, false);
      const [submission] = submissions(owner);
      assert.equal(submission.receipt_id, checkId);
      assert.equal(submission.consent_version, null);
    }
  );

  // --------------------------------------------------- the phone's ID photo
  const startSql = (owner, token, withId, consent) =>
    member(
      owner,
      withId
        ? `select api.start_capture_handoff('${sha(token)}','Thando Sipho','Dlamini',true${consent === undefined ? "" : `,${quoted(consent)}`});`
        : `select api.start_capture_handoff('${sha(token)}',null,null,false${consent === undefined ? "" : `,${quoted(consent)}`});`
    );
  const link = (owner) =>
    json(
      `select coalesce((select to_jsonb(h) from private.capture_handoffs h where owner_id='${owner.id}' order by created_at desc limit 1),'null');`
    );
  const openOnPhone = (owner, token) => {
    assert.deepEqual(
      json(
        service(
          `select api.attach_capture_handoff_identity('${owner.id}','${sha(token)}',${sqlJsonb(identityReceipt())});`
        )
      ),
      { attached: true }
    );
    const grant = `grant-${randomUUID()}`;
    json(
      service(`select api.redeem_capture_handoff('${sha(token)}','${sha(grant)}','${owner.id}');`)
    );
    return grant;
  };
  const reserveOnPhoneSql = (owner, grant, purpose) =>
    service(
      `select api.reserve_handoff_verification_upload('${sha(grant)}','${owner.id}','${randomUUID()}','${purpose}','${hex(32)}',${purpose === "selfie" ? "true" : "null"});`
    );
  await check(
    "a phone link that takes the ID photo needs the consent, and the phone's ID photo takes it",
    () => {
      const owner = syntheticMember("phone");
      for (const consent of [undefined, null, "identity-review-consent-v0"])
        fails(
          startSql(owner, `token-${randomUUID()}`, true, consent),
          "PT409",
          /identity review consent required/
        );
      fails(
        startSql(owner, `token-${randomUUID()}`, false, VERSION),
        "22023",
        /unexpected consent/
      );
      assert.equal(link(owner), null);
      const token = `token-${randomUUID()}`;
      json(startSql(owner, token, true, VERSION));
      const made = link(owner);
      assert.equal(made.consent_version, VERSION);
      assert.ok(made.consented_at);
      assert.match(preflight()[0][1], /; open phone links with the ID photo: 1;/);
      const grant = openOnPhone(owner, token);
      const reserved = json(reserveOnPhoneSql(owner, grant, "id_front"));
      const row = json(
        `select to_jsonb(u) from private.frontend_verification_uploads u where artifact_id='${reserved.artifact_id}';`
      );
      assert.equal(row.consent_version, VERSION);
      assert.equal(row.consented_at, made.consented_at);
    }
  );
  await check("a link made before the update cannot take the ID photo", () => {
    const owner = syntheticMember("old-link");
    const token = `token-${randomUUID()}`;
    json(startSql(owner, token, true, VERSION));
    // As a link made before the update: no consent on it.
    q(
      `update private.capture_handoffs set consent_version=null,consented_at=null where owner_id='${owner.id}';`
    );
    const grant = openOnPhone(owner, token);
    fails(reserveOnPhoneSql(owner, grant, "id_front"), "PT409", /identity review consent required/);
  });
  await check("a selfie-only link asks nothing more: the ID photo's consent covers it", () => {
    const owner = syntheticMember("selfie-link");
    const id = reserve(owner, "id_front", VERSION);
    complete(owner, id.request, "id_front");
    const token = `token-${randomUUID()}`;
    json(startSql(owner, token, false));
    assert.equal(link(owner).consent_version, null);
  });

  // ----------------------------------------------------- later updates
  const later = steps.slice(index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep the consent rules", () => {
      const owner = syntheticMember("later");
      fails(
        reserveSql(owner, "id_front", randomUUID()),
        "PT409",
        /identity review consent required/
      );
      reserve(owner, "id_front", VERSION);
    });
  }
  // Area checks on the fully replayed schema, through the production API as
  // PostgREST calls it (scripts/lib/foundation-sql-checks.mjs openAreaWorld).
  const area = await openAreaWorld(
    database,
    { passed: [], current },
    { createTrustedPostingFixture }
  );
  try {
    await check("moved: trusted identity review", () => testTrustedIdentity(area));
    await check("moved: identity state, uploads, returned steps, evidence metadata", () =>
      testIdentityReviewCommands(area)
    );
    await check("evidence: the upload target is the owner's pending file only", () =>
      evidenceUploadTargetChecks(area)
    );
    await check("uploads: the pair is registered once, its staged number erased", () =>
      uploadPathChecks(area)
    );
    await check("evidence: staff read a clean file of the current submission only", () =>
      evidenceReviewObjectChecks(area)
    );
  } finally {
    area.close();
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Identity review consent checks passed: ${checks.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);

/**
 * The website's ID and selfie upload commands on the replayed schema (moved
 * from an in-memory test that loaded only the November update): the pair is
 * registered once, the staged number is erased, a file keeps its first content
 * receipt, an expired staged ID no longer counts, and a session that ends
 * during the upload stops it.
 */
async function uploadPathChecks({ rpc, call, sql, sqlFails, createUser }) {
  const staged = async (label) => {
    const who = await createUser(label);
    await call(
      "save_my_legal_name",
      {
        p_expected_revision: (await call("get_my_profile", {}, who)).revision,
        p_first_name: "Staged",
        p_last_name: "Member",
      },
      who
    );
    const request = randomUUID();
    const upload = await call(
      "reserve_frontend_verification_upload",
      {
        p_request: request,
        p_purpose: "id_front",
        p_digest: "5".repeat(64),
        p_first_name: "Staged",
        p_last_name: "Member",
        p_consent_version: VERSION,
      },
      who
    );
    const number = processIdentityNumber(who.id, validId(), {
      identityMatchKey: randomBytes(32).toString("hex"),
      numberEncryptionKey: randomBytes(32).toString("hex"),
      identityKeyId: "identity-match-v1",
      encryptionKeyId: "identity-number-v1",
    });
    const complete = () =>
      rpc(
        "complete_frontend_verification_upload",
        {
          p_owner: who.id,
          p_request: request,
          p_stored_sha256: "5".repeat(64),
          p_content_sha256: "6".repeat(64),
          p_size: 128,
          p_identity: { fingerprint: number.fingerprint, encrypted_number: number.encryptedNumber },
        },
        null,
        true
      );
    return { who, request, upload, number, complete };
  };
  const refused = (response, status, code) => {
    assert.equal(response.status, status, JSON.stringify(response.data));
    assert.equal(response.data.code, code);
  };

  // The pair: ID, then the selfie, whose completion is repeated.
  const pair = await staged("uploads-pair");
  assert.equal((await pair.complete()).status, 200);
  const caseId = sql(
    `select case_id from private.frontend_verification_uploads where owner_id='${pair.who.id}' and request_id='${pair.request}';`
  );
  const selfieRequest = randomUUID();
  await call(
    "reserve_frontend_verification_upload",
    { p_request: selfieRequest, p_purpose: "selfie", p_digest: "7".repeat(64) },
    pair.who
  );
  const completeSelfie = () =>
    call(
      "complete_frontend_verification_upload",
      {
        p_owner: pair.who.id,
        p_request: selfieRequest,
        p_stored_sha256: "7".repeat(64),
        p_content_sha256: "8".repeat(64),
        p_size: 128,
        p_risk_score: 0,
      },
      null,
      true
    );
  await completeSelfie();
  await completeSelfie();
  assert.equal(
    sql(
      `select count(*) from private.verification_identity_submissions where case_id='${caseId}';`
    ),
    "1"
  );
  assert.equal(
    sql(
      `select fingerprint is null and encrypted_number is null from private.frontend_verification_uploads where owner_id='${pair.who.id}' and request_id='${pair.request}';`
    ),
    "t"
  );
  const uploads = await call("get_my_frontend_verification_uploads", {}, pair.who);
  assert.deepEqual(uploads.map((u) => u.purpose).sort(), ["id_front", "selfie"]);
  assert.ok(!JSON.stringify(uploads).includes(pair.number.fingerprint), "fingerprint shown");
  // A file keeps its first content receipt: a different one is refused at
  // the receipt check, and the file, its receipt and the case do not move.
  const kept = await staged("uploads-receipt");
  const artifact = kept.upload.artifact_id;
  const firstReceipt = "a".repeat(64);
  sql(
    `update private.evidence_artifacts set content_sha256='${firstReceipt}' where id='${artifact}';`
  );
  const keptCase = sql(`select case_id from private.evidence_artifacts where id='${artifact}';`);
  const caseVersion = () =>
    sql(`select version from private.evidence_cases where id='${keptCase}';`);
  const versionBefore = caseVersion();
  assert.match(
    sqlFails(
      `select internal.complete_evidence_upload('${artifact}','${"5".repeat(64)}','${"9".repeat(64)}',128);`,
      "PT409"
    ),
    /content receipt changed/
  );
  assert.equal(
    sql(
      `select content_sha256||'|'||state from private.evidence_artifacts where id='${artifact}';`
    ),
    `${firstReceipt}|intent`
  );
  assert.equal(caseVersion(), versionBefore);

  // An expired staged ID no longer counts: the selfie is refused and the
  // member's upload list is empty.
  const late = await staged("uploads-late");
  assert.equal((await late.complete()).status, 200);
  sql(
    `update private.frontend_verification_uploads set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where owner_id='${late.who.id}';`
  );
  refused(
    await rpc(
      "reserve_frontend_verification_upload",
      { p_request: randomUUID(), p_purpose: "selfie", p_digest: "7".repeat(64) },
      late.who
    ),
    409,
    "PT409"
  );
  assert.deepEqual(await call("get_my_frontend_verification_uploads", {}, late.who), []);

  // A session that ends while the ID photo is stored stops the completion,
  // and the evidence stays unfinished.
  const ended = await staged("uploads-ended");
  sql(`delete from auth.sessions where id='${ended.who.session}';`);
  refused(await ended.complete(), 403, "42501");
  assert.equal(
    sql(`select state from private.evidence_artifacts where id='${ended.upload.artifact_id}';`),
    "intent"
  );
}

/** api.evidence_upload_target (the website's server, before it stores an
 * owner's evidence file): only the owner's file that waits for its upload,
 * on an open case of a live account. */
async function evidenceUploadTargetChecks({ rpc, call, sql, createUser }) {
  const owner = await createUser("upload-target-owner");
  const other = await createUser("upload-target-other");
  const opened = await call("open_verification_case", {}, owner);
  const begun = await call(
    "begin_evidence_upload",
    { p_case_id: opened.case_id, p_purpose: "id_front" },
    owner
  );
  const target = (who, artifact = begun.artifact_id) =>
    rpc("evidence_upload_target", { p_owner: who.id, p_artifact: artifact }, null, true);
  const found = await target(owner);
  assert.equal(found.status, 200, JSON.stringify(found.data));
  assert.deepEqual(found.data, {
    artifact_id: begun.artifact_id,
    case_id: opened.case_id,
    object_key: sql(
      `select object_key from private.evidence_artifacts where id='${begun.artifact_id}';`
    ),
    purpose: "id_front",
  });
  // Another owner's file, an unknown file, and a call that is not the server's.
  for (const response of [await target(other), await target(owner, randomUUID())]) {
    assert.equal(response.status, 403, JSON.stringify(response.data));
    assert.equal(response.data.code, "42501");
  }
  assert.ok(
    [401, 403].includes(
      (
        await rpc(
          "evidence_upload_target",
          { p_owner: owner.id, p_artifact: begun.artifact_id },
          owner
        )
      ).status
    )
  );
  // Once uploaded it is no longer a target.
  await call(
    "advance_evidence_artifact",
    {
      p_artifact_id: begun.artifact_id,
      p_state: "uploaded",
      p_sha256: "e".repeat(64),
      p_size: 128,
    },
    null,
    true
  );
  assert.equal((await target(owner)).status, 403);
  // Nor is the file of a closed case, or of a closed account.
  const second = await call(
    "begin_evidence_upload",
    { p_case_id: opened.case_id, p_purpose: "selfie" },
    owner
  );
  assert.equal((await target(owner, second.artifact_id)).status, 200);
  sql(`update auth.users set banned_until=now()+interval '1 day' where id='${owner.id}';`);
  assert.equal((await target(owner, second.artifact_id)).status, 403);
  sql(`update auth.users set banned_until=null where id='${owner.id}';`);
  sql(`set session_replication_role=replica;
    update private.evidence_cases set status='closed' where id='${opened.case_id}';
    set session_replication_role=origin;`);
  assert.equal((await target(owner, second.artifact_id)).status, 403);
}

/** api.evidence_review_object (the website's server, when staff open a file):
 * only a clean file, kept, of the submission the case is at. */
async function evidenceReviewObjectChecks({ rpc, sql, createUser, fixture }) {
  const owner = await createUser("review-object-owner");
  const other = await createUser("review-object-other");
  const submitted = await fixture.identity(owner, { review: false });
  const elsewhere = await fixture.identity(other, { review: false });
  const [idFile, selfie] = submitted.artifacts;
  const read = (caseId, artifact, service = true) =>
    rpc("evidence_review_object", { p_case: caseId, p_artifact: artifact }, null, service);
  for (const artifact of [idFile, selfie]) {
    const object = await read(submitted.caseId, artifact);
    assert.equal(object.status, 200, JSON.stringify(object.data));
    assert.equal(object.data.artifact_id, artifact);
    assert.equal(object.data.owner_id, owner.id);
    assert.ok(object.data.encrypted_number.ciphertext);
  }
  // Another case's file, through this case.
  const crossed = await read(submitted.caseId, elsewhere.artifacts[0]);
  assert.equal(crossed.status, 409, JSON.stringify(crossed.data));
  assert.equal(crossed.data.code, "PT409");
  // Not for a browser.
  assert.ok([401, 403].includes((await read(submitted.caseId, idFile, false)).status));
  // A file past its keep date is gone for staff too.
  sql(`set session_replication_role=replica;
    update private.evidence_artifacts set retain_until=clock_timestamp()-interval '1 minute' where id='${idFile}';
    set session_replication_role=origin;`);
  assert.equal((await read(submitted.caseId, idFile)).data.code, "PT409");
  assert.equal((await read(submitted.caseId, selfie)).status, 200);
  // Once the case moves on from the submission, its files are not shown.
  sql(`set session_replication_role=replica;
    update private.evidence_cases set version=version+1 where id='${submitted.caseId}';
    set session_replication_role=origin;`);
  assert.equal((await read(submitted.caseId, selfie)).data.code, "PT409");
}
