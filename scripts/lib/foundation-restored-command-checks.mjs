// Checks of the staff, identity-review and business-check commands the
// restored website uses, on the replayed production schema (openAreaWorld in
// scripts/lib/foundation-sql-checks.mjs). They were first checked by the
// retired scripts/test-restored-post-commands.mjs on the older prototype
// fixture; each function here runs in the suite named in its comment.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { processIdentityNumber } from "../../src/lib/domains/verification/identity-processing.ts";
import {
  buildListingPriceDraftCommand,
  restoreListingPriceDraft,
} from "../../src/lib/domains/listings/price-draft.ts";
import { attachFixtureCover, publishFixturePost } from "./foundation-trusted-posting-fixture.mjs";
import { validateSaIdChecksum } from "../../src/lib/utils/sa-id-validation.ts";

// A synthetic South African ID number with a valid check digit.
let idSequence = 4000;
const validId = () => {
  for (;;) {
    const prefix = "800101" + String(idSequence++).padStart(4, "0") + "08";
    for (let digit = 0; digit < 10; digit++)
      if (validateSaIdChecksum(prefix + digit)) return prefix + digit;
  }
};
const sha = (text) => createHash("sha256").update(text).digest("hex");
const refused = (response, status, code) => {
  assert.equal(response.status, status, JSON.stringify(response.data));
  if (code) assert.equal(response.data.code, code);
  return response;
};

/**
 * Governance decisions, display settings, restrictions and their lift, staff
 * claim hand-offs and support mail receipts (scripts/test-foundation-staff-rules.mjs).
 */
export async function testStaffControls(world) {
  const { rpc, call, sql, sqlFails, record, createUser, createStaff } = world;
  const admin = world.admin;
  const otherAdmin = await createStaff("controls-admin", "admin");
  const governor = await createStaff("controls-governor", "governor");
  const moderator = await createStaff("controls-moderator", "moderator");
  const subject = await createUser("controls-subject");
  const restrictionCase = () =>
    sql(
      `insert into private.evidence_cases(subject_id,kind) values('${subject.id}','restriction') returning id;`
    );
  const access = () =>
    sql(`select count(*) from private.current_account_access where id='${subject.id}';`);

  // ----------------------------------------------------------- governance
  const rejectedCase = restrictionCase();
  const proposal = await call(
    "propose_decision",
    { p_case_id: rejectedCase, p_expected_version: 1, p_action: "restrict_account", p_payload: {} },
    admin
  );
  const decide = (who, action, reason, version = 1) =>
    rpc(
      "decide_frontend_governance",
      {
        p_decision: proposal.decision_id,
        p_case: rejectedCase,
        p_expected_version: version,
        p_proposal_version: 1,
        p_action: action,
        p_reason: reason,
      },
      who
    );
  refused(await decide(subject, "reject", "Synthetic subject rejection"), 403, "42501");
  refused(await rpc("get_frontend_governance_page", {}, moderator), 403, "42501");
  refused(await decide(moderator, "reject", "Synthetic unauthorized rejection"), 403, "42501");
  refused(await decide(governor, "approve", "Synthetic changed version", 2), 409, "PT409");
  const rejected = await decide(governor, "reject", "Synthetic independent rejection");
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.status, "rejected");
  assert.equal(access(), "1", "a rejected proposal restricts nobody");
  assert.equal(
    (await decide(governor, "reject", "Synthetic independent rejection")).data.reused,
    true
  );
  refused(await decide(governor, "reject", "Different rejection rationale"), 409, "PT409");
  const page = await call(
    "get_frontend_governance_page",
    { p_request: { id: proposal.decision_id, status: "all" } },
    governor
  );
  assert.ok(JSON.stringify(page).includes(proposal.decision_id));
  // The author's own rejection of a new proposal stays a withdrawal.
  const withdrawnCase = restrictionCase();
  const authored = await call(
    "propose_decision",
    {
      p_case_id: withdrawnCase,
      p_expected_version: 1,
      p_action: "restrict_account",
      p_payload: {},
    },
    admin
  );
  const withdrawn = await call(
    "decide_frontend_governance",
    {
      p_decision: authored.decision_id,
      p_case: withdrawnCase,
      p_expected_version: 1,
      p_proposal_version: 1,
      p_action: "reject",
      p_reason: "Synthetic authored withdrawal",
    },
    admin
  );
  assert.equal(withdrawn.status, "withdrawn");
  const metrics = await call("get_frontend_governance_metrics", {}, governor);
  assert.ok(Number(metrics.rejected) >= 1, JSON.stringify(metrics));
  refused(await rpc("get_frontend_governance_metrics", {}, moderator), 403, "42501");
  record(
    "restored-governance-independent-reject-retry-safe-author-withdrawal-and-staff-only-reads"
  );

  // ------------------------------------------- restriction, status and lift
  const approvedCase = restrictionCase();
  const restriction = await call(
    "propose_decision",
    { p_case_id: approvedCase, p_expected_version: 1, p_action: "restrict_account", p_payload: {} },
    admin
  );
  const approved = await call(
    "decide_frontend_governance",
    {
      p_decision: restriction.decision_id,
      p_case: approvedCase,
      p_expected_version: 1,
      p_proposal_version: 1,
      p_action: "approve",
      p_reason: "Independent synthetic restriction",
    },
    governor
  );
  assert.equal(approved.status, "approved");
  assert.equal(access(), "0", "an approved restriction removes access");
  const restrictionId = sql(
    `select id from private.frontend_account_restrictions where decision_id='${restriction.decision_id}';`
  );
  assert.match(restrictionId, /^[a-f0-9-]{36}$/);
  const status = await call("get_my_frontend_restriction_status", {}, subject);
  assert.equal(status.account_id, subject.id);
  assert.notEqual(status.status, "active");
  const lift = (who, reason = "Independent lift of the synthetic restriction") =>
    rpc(
      "lift_frontend_account_restriction",
      { p_restriction: restrictionId, p_expected_version: 1, p_reason: reason },
      who
    );
  refused(await lift(governor, "Original approver cannot lift"), 403, "42501");
  refused(await lift(subject), 403, "42501");
  const lifted = await lift(otherAdmin);
  assert.equal(lifted.status, 200, JSON.stringify(lifted.data));
  assert.equal(lifted.data.status, "lifted");
  assert.equal((await lift(otherAdmin)).data.reused, true);
  assert.equal((await call("get_my_frontend_restriction_status", {}, subject)).status, "active");
  assert.equal(access(), "1");
  record("restored-restriction-approved-member-status-independent-lift-retry-safe");

  // ------------------------------------------------------ display settings
  refused(await rpc("get_frontend_feature_flags", {}, governor), 403, "42501");
  refused(await rpc("get_frontend_feature_flags", {}, subject), 403, "42501");
  const flags = await call("get_frontend_feature_flags", {}, admin);
  assert.ok(Array.isArray(flags.flags) && flags.flags.length > 0);
  const config = await call("read_frontend_feature_config", {}, null, true);
  assert.ok(config && typeof config === "object");
  refused(await rpc("read_frontend_feature_config", {}, admin), 403, "42501");
  assert.equal(
    sql(
      "select has_function_privilege('authenticated','api.read_frontend_feature_config()','execute')::text||has_table_privilege('authenticated','private.frontend_feature_flags','select')::text;"
    ),
    "falsefalse"
  );
  const flag = flags.flags[0];
  const setFlag = (who, revision, mode = "allowlist") =>
    rpc(
      "set_frontend_feature_flag",
      {
        p_key: flag.key,
        p_expected_revision: revision,
        p_mode: mode,
        p_percent: 0,
        p_roles: ["admin", "moderator"],
        p_reason: "Synthetic reviewer canary",
      },
      who
    );
  refused(await setFlag(governor, flag.revision), 403, "42501");
  const set = await setFlag(admin, flag.revision);
  assert.equal(set.status, 200);
  // An exact retry gets the same answer; a stale change is refused.
  assert.deepEqual((await setFlag(admin, flag.revision)).data, set.data);
  refused(await setFlag(admin, flag.revision, "on"), 409, "PT409");
  record("restored-display-settings-admin-read-service-config-no-table-access");

  // ------------------------------------------------- staff claim hand-off
  const member = await createUser("controls-claim-member");
  const opened = await call("open_verification_case", {}, member);
  const claimed = await call("claim_evidence_case", { p_case_id: opened.case_id }, moderator);
  const reassign = (who, to, reason) =>
    rpc(
      "reassign_frontend_staff_claim",
      { p_type: "verification_step", p_id: opened.case_id, p_to: to, p_reason: reason },
      who
    );
  refused(await reassign(member, null, "Synthetic member hand-off"), 403, "42501");
  refused(await reassign(governor, member.id, "Synthetic self review"), 403, "42501");
  assert.equal(
    (await reassign(governor, governor.id, "Synthetic independent assignment")).status,
    200
  );
  assert.equal(
    sql(`select claimed_by from private.evidence_cases where id='${opened.case_id}';`),
    governor.id
  );
  assert.equal((await reassign(governor, null, "Synthetic queue handoff")).status, 200);
  assert.ok(
    Number(
      sql(
        `select count(*) from private.frontend_evidence_claim_events where case_id='${opened.case_id}';`
      )
    ) >= 2,
    "each hand-off is audited"
  );
  assert.ok(claimed.claim_generation);
  record("restored-staff-claim-handoff-staff-only-no-self-review-audited");

  // ------------------------------------------------------ support receipts
  const ticket = await call(
    "submit_frontend_support",
    {
      p_name: "Fixture sender",
      p_email: `support-${randomUUID()}@example.invalid`,
      p_category: "general_support",
      p_message: "Fixture support message for the staff inbox",
    },
    null,
    true
  );
  const ticketId = ticket.ticket_id ?? ticket.id;
  const receipt = (accepted) =>
    rpc(
      "record_frontend_support_mail",
      { p_ticket: ticketId, p_template: "support_acknowledgement", p_accepted: accepted },
      null,
      true
    );
  assert.equal((await receipt(true)).data, true);
  assert.equal((await receipt(false)).data, false, "the first provider receipt stands");
  refused(
    await rpc(
      "record_frontend_support_mail",
      { p_ticket: ticketId, p_template: "support_acknowledgement", p_accepted: true },
      admin
    ),
    403,
    "42501"
  );
  record("restored-support-mail-receipt-service-only-first-receipt-stands");

  // Staff decision and audit reads, and the last-administrator guard.
  for (const name of ["staff_decision_page", "staff_audit_page"]) {
    assert.equal((await rpc(name, {}, governor)).status, 200, name);
    refused(await rpc(name, {}, subject), 403, "42501");
  }
  sqlFails(
    `do $$declare r record; begin
      for r in select id,user_id from private.staff_roles where role='admin' and revoked_at is null loop
        update private.staff_roles set revoked_at=clock_timestamp(),revoked_by=r.user_id where id=r.id;
      end loop; end$$;`,
    "23514"
  );
  record("restored-staff-decision-and-audit-reads-and-last-admin-kept");
}

/**
 * The member's identity state, the verification upload context, a returned
 * identity step, staff evidence metadata and releasing a claim
 * (scripts/test-foundation-identity-review-consent.mjs).
 */
export async function testIdentityReviewCommands(world) {
  const { rpc, call, sql, json, record, createUser, createStaff, fixture } = world;
  const reviewer = await createStaff("identity-commands-reviewer", "governor");
  const member = await createUser("identity-commands-member");
  const before = await call("get_my_verification_case", {}, member);
  assert.equal(before.verified, false);
  const ready = await fixture.ready(member);
  const after = await call("get_my_verification_case", {}, member);
  assert.equal(after.verified, true);
  const state = await call("get_my_frontend_identity_state", {}, member);
  assert.ok(state.identity_reviewed_at, JSON.stringify(state));
  const other = await createUser("identity-commands-other");
  assert.equal((await call("get_my_verification_case", {}, other)).verified, false);
  record("restored-identity-state-own-case-and-reviewed-time-only");

  // A second member's ID and selfie through the website's upload path; the
  // reviewer sends the pair back.
  const returned = await createUser("identity-commands-returned");
  await call(
    "save_my_legal_name",
    {
      p_expected_revision: (await call("get_my_profile", {}, returned)).revision,
      p_first_name: "Returned",
      p_last_name: "Member",
    },
    returned
  );
  const idRequest = randomUUID(),
    selfieRequest = randomUUID();
  const reserved = await call(
    "reserve_frontend_verification_upload",
    {
      p_request: idRequest,
      p_purpose: "id_front",
      p_digest: "1".repeat(64),
      p_first_name: "Returned",
      p_last_name: "Member",
      p_consent_version: "identity-review-consent-v1",
    },
    returned
  );
  const context = await call(
    "frontend_verification_upload_context",
    { p_owner: returned.id, p_request: idRequest },
    null,
    true
  );
  assert.equal(context.artifact_id ?? reserved.artifact_id, reserved.artifact_id);
  refused(
    await rpc(
      "frontend_verification_upload_context",
      { p_owner: returned.id, p_request: randomUUID() },
      null,
      true
    ),
    403,
    "42501"
  );
  refused(
    await rpc(
      "frontend_verification_upload_context",
      { p_owner: returned.id, p_request: idRequest },
      returned
    ),
    403,
    "42501"
  );
  record("restored-verification-upload-context-own-pending-request-service-only");
  const identity = processIdentityNumber(returned.id, validId(), {
    identityMatchKey: randomBytes(32).toString("hex"),
    numberEncryptionKey: randomBytes(32).toString("hex"),
    identityKeyId: "identity-match-v1",
    encryptionKeyId: "identity-number-v1",
  });
  await call(
    "complete_frontend_verification_upload",
    {
      p_owner: returned.id,
      p_request: idRequest,
      p_stored_sha256: "1".repeat(64),
      p_content_sha256: "2".repeat(64),
      p_size: 128,
      p_identity: { fingerprint: identity.fingerprint, encrypted_number: identity.encryptedNumber },
      p_risk_score: 0,
    },
    null,
    true
  );
  await call(
    "reserve_frontend_verification_upload",
    { p_request: selfieRequest, p_purpose: "selfie", p_digest: "3".repeat(64) },
    returned
  );
  const completeSelfie = () =>
    call(
      "complete_frontend_verification_upload",
      {
        p_owner: returned.id,
        p_request: selfieRequest,
        p_stored_sha256: "3".repeat(64),
        p_content_sha256: "4".repeat(64),
        p_size: 128,
        p_risk_score: 0,
      },
      null,
      true
    );
  await completeSelfie();
  const caseId = context.case_id;
  // A repeated completion registers the pair once, and the staged ID's
  // fingerprint and encrypted number are erased once the pair is registered.
  await completeSelfie();
  assert.equal(
    sql(
      `select count(*) from private.verification_identity_submissions where case_id='${caseId}';`
    ),
    "1"
  );
  assert.equal(
    sql(
      `select fingerprint is null and encrypted_number is null from private.frontend_verification_uploads where owner_id='${returned.id}' and request_id='${idRequest}';`
    ),
    "t"
  );
  // A completed upload keeps its first content receipt: a different one is
  // refused and the case version does not move.
  const caseVersion = () => sql(`select version from private.evidence_cases where id='${caseId}';`);
  const versionBefore = caseVersion();
  assert.throws(() =>
    sql(
      `select internal.complete_evidence_upload('${reserved.artifact_id}','${"1".repeat(64)}','${"9".repeat(64)}',128);`
    )
  );
  assert.equal(caseVersion(), versionBefore);
  record("restored-verification-upload-pair-once-number-erased-receipt-kept");

  // A staged ID photo that has expired no longer counts: the selfie is
  // refused and the member's upload list is empty.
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
        p_consent_version: "identity-review-consent-v1",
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
    return { who, upload, complete };
  };
  const late = await staged("identity-commands-late");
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
  // A session that ends while the ID photo is being stored stops the
  // completion, and the evidence stays unfinished.
  const ended = await staged("identity-commands-ended");
  sql(`delete from auth.sessions where id='${ended.who.session}';`);
  refused(await ended.complete(), 403, "42501");
  assert.equal(
    sql(`select state from private.evidence_artifacts where id='${ended.upload.artifact_id}';`),
    "intent"
  );
  record("restored-verification-upload-expired-stage-and-ended-session-refused");
  const submission = sql(
    `select submission_id from private.verification_current_submissions where case_id='${caseId}';`
  );
  const version = Number(
    sql(
      `select case_version from private.verification_identity_submissions where id='${submission}';`
    )
  );
  const opened = { case_id: caseId };
  const sendBack = await call("claim_evidence_case", { p_case_id: caseId }, reviewer);
  const back = (who, nonce = sendBack.claim_nonce) =>
    rpc(
      "return_frontend_identity_step",
      {
        p_case: caseId,
        p_submission: submission,
        p_artifact: reserved.artifact_id,
        p_expected_version: version,
        p_claim_generation: sendBack.claim_generation,
        p_claim_nonce: nonce,
        p_decision: "rejected",
        p_reason: "Synthetic ID rejection: retake the complete pair",
      },
      who
    );
  refused(await back(reviewer, randomUUID()), 403, "42501");
  refused(await back(returned), 403, "42501");
  assert.equal((await back(reviewer)).status, 200);
  assert.equal((await call("get_my_frontend_identity_state", {}, returned)).decision, "rejected");
  refused(
    await rpc(
      "reserve_frontend_verification_upload",
      { p_request: selfieRequest, p_purpose: "selfie", p_digest: "3".repeat(64) },
      returned
    ),
    409,
    "PT409"
  );
  record("restored-returned-identity-step-fenced-claim-and-receipts-not-reused");
  // A new pair for the staff checks below.
  const again = randomUUID(),
    againSelfie = randomUUID();
  await call(
    "reserve_frontend_verification_upload",
    {
      p_request: again,
      p_purpose: "id_front",
      p_digest: "5".repeat(64),
      p_first_name: "Returned",
      p_last_name: "Member",
      p_consent_version: "identity-review-consent-v1",
    },
    returned
  );
  await call(
    "complete_frontend_verification_upload",
    {
      p_owner: returned.id,
      p_request: again,
      p_stored_sha256: "5".repeat(64),
      p_content_sha256: "6".repeat(64),
      p_size: 128,
      p_identity: { fingerprint: identity.fingerprint, encrypted_number: identity.encryptedNumber },
      p_risk_score: 0,
    },
    null,
    true
  );
  await call(
    "reserve_frontend_verification_upload",
    { p_request: againSelfie, p_purpose: "selfie", p_digest: "7".repeat(64) },
    returned
  );
  await call(
    "complete_frontend_verification_upload",
    {
      p_owner: returned.id,
      p_request: againSelfie,
      p_stored_sha256: "7".repeat(64),
      p_content_sha256: "8".repeat(64),
      p_size: 128,
      p_risk_score: 0,
    },
    null,
    true
  );
  // Sending a step back ended the reviewer's claim.
  const lease = await call("claim_evidence_case", { p_case_id: opened.case_id }, reviewer);
  const metadata = await call(
    "staff_evidence_metadata",
    {
      p_case_id: opened.case_id,
      p_claim_generation: lease.claim_generation,
      p_claim_nonce: lease.claim_nonce,
      p_purpose: "routine_review",
    },
    reviewer
  );
  // Every file of the case: the returned pair and the new one.
  assert.equal(metadata.artifacts.length, 4);
  assert.equal(JSON.stringify(metadata).includes("object_key"), false);
  refused(
    await rpc(
      "staff_evidence_metadata",
      {
        p_case_id: opened.case_id,
        p_claim_generation: lease.claim_generation,
        p_claim_nonce: randomUUID(),
        p_purpose: "routine_review",
      },
      reviewer
    ),
    403,
    "42501"
  );
  const release = (nonce) =>
    rpc(
      "release_evidence_claim",
      { p_case: opened.case_id, p_claim_generation: lease.claim_generation, p_claim_nonce: nonce },
      reviewer
    );
  refused(await release(randomUUID()), 403, "42501");
  assert.equal((await release(lease.claim_nonce)).status, 200);
  assert.equal(
    sql(`select claimed_by is null from private.evidence_cases where id='${opened.case_id}';`),
    "t"
  );
  record("restored-staff-evidence-metadata-fenced-claim-and-release");

  // The member's own receipts, the reviewer's context and the two approvals.
  const uploads = await call("get_my_frontend_verification_uploads", {}, returned);
  assert.deepEqual(uploads.map((u) => u.purpose).sort(), ["id_front", "selfie"]);
  assert.ok(!JSON.stringify(uploads).includes(identity.fingerprint), "fingerprint shown");
  const pair = json(
    `select to_jsonb(s) from private.verification_identity_submissions s
      join private.verification_current_submissions v on v.submission_id=s.id where v.case_id='${caseId}';`
  );
  const review = await call("claim_evidence_case", { p_case_id: caseId }, reviewer);
  const shown = await call(
    "get_frontend_staff_identity_context",
    { p_owner: returned.id, p_artifact: null },
    reviewer
  );
  assert.equal(shown.submission_id, pair.id);
  const approve = (artifact, matches) =>
    rpc(
      "approve_frontend_identity_step",
      {
        p_case: caseId,
        p_submission: pair.id,
        p_artifact: artifact,
        p_expected_version: pair.case_version,
        p_claim_generation: review.claim_generation,
        p_claim_nonce: review.claim_nonce,
        p_matches: matches,
      },
      reviewer
    );
  refused(await approve(pair.id_artifact_id, false), 400, "22023");
  assert.equal((await approve(pair.id_artifact_id, true)).data.status, "step_approved");
  assert.equal((await approve(pair.selfie_artifact_id, true)).data.status, "accepted");
  record("restored-identity-uploads-context-and-two-step-approval");
  assert.ok(ready.caseId);
}

/**
 * Listing drafts outside the post itself: the core listing draft, listing
 * attributes and the price draft (scripts/test-foundation-posting-form-display-fields.mjs).
 */
export async function testListingDraftCommands(world) {
  const { rpc, call, sql, record, createUser } = world;
  const owner = await createUser("drafts-owner");
  const other = await createUser("drafts-other");
  const draft = await call(
    "create_core_draft",
    { p_kind: "listing", p_area: "market", p_category_key: "electronics", p_detail: {} },
    owner
  );
  const listing = await call("get_core_listing_draft", { p_id: draft.id }, owner);
  assert.equal(listing.id ?? listing.post_id, draft.id);
  // Another member gets nothing back.
  assert.equal(await call("get_core_listing_draft", { p_id: draft.id }, other), null);
  const attributes = await call("get_listing_attributes", { p_post_id: draft.id }, owner);
  assert.ok(attributes && typeof attributes === "object");
  const foreignAttributes = await rpc("get_listing_attributes", { p_post_id: draft.id }, other);
  assert.ok(
    foreignAttributes.status !== 200 || foreignAttributes.data === null,
    JSON.stringify(foreignAttributes)
  );
  // The member resolves only their own uploads.
  const upload = await call("begin_media_upload", { p_kind: "image", p_bytes: 128 }, owner);
  await call(
    "finalize_media",
    {
      p_object_id: upload.object_id,
      p_size: 128,
      p_sha256: sha(upload.object_id),
      p_mime: "image/jpeg",
      p_width: 800,
      p_height: 600,
    },
    null,
    true
  );
  const mine = await call(
    "resolve_my_frontend_media",
    { p_keys: null, p_ids: [upload.object_id] },
    owner
  );
  assert.equal(mine[0].object_key, upload.object_key);
  const theirs = await rpc(
    "resolve_my_frontend_media",
    { p_keys: null, p_ids: [upload.object_id] },
    other
  );
  assert.ok(theirs.status !== 200 || !JSON.stringify(theirs.data).includes(upload.object_key));
  record("restored-core-listing-draft-and-attributes-owner-only");

  assert.equal(await call("read_listing_price_draft", {}, owner), null);
  const price = (revision, form, who = owner) =>
    rpc(
      "save_listing_price_draft",
      buildListingPriceDraftCommand({ category: "electronics", expected_revision: revision, form }),
      who
    );
  const amount = await price(0, { mode: "amount", amount: "120", negotiable: true });
  assert.equal(amount.status, 200, JSON.stringify(amount.data));
  assert.deepEqual([amount.data.revision, amount.data.price_cents], [1, 12000]);
  const free = await price(1, { mode: "free", amount: "", negotiable: false });
  assert.deepEqual([free.data.price_cents, free.data.price_negotiable], [0, false]);
  const read = await call("read_listing_price_draft", {}, owner);
  assert.deepEqual([read.revision, read.price_mode, read.price_cents], [2, "free", 0]);
  assert.equal(restoreListingPriceDraft(read).form.mode, "free");
  refused(await price(1, { mode: "free", amount: "", negotiable: false }), 409);
  assert.equal(await call("read_listing_price_draft", {}, other), null);
  assert.ok([401, 403].includes((await rpc("read_listing_price_draft", {}, null)).status));
  // Two first drafts at once: one wins, the other is told it changed.
  const race = await Promise.all(
    ["free", "on_request"].map((mode) => price(0, { mode, amount: "", negotiable: false }, other))
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  record("restored-price-draft-own-revision-fenced-roundtrip");

  // Posting terms consent (internal.guard_posting_terms_submission): no
  // submission without consent to the current terms, none while no terms are
  // published, and a new version needs a new consent.
  const author = await createUser("terms-author", { postingTerms: false });
  await world.fixture.ready(author);
  const post = await eventDraft(world, author, "terms");
  const submit = () =>
    rpc("submit_post", { p_post_id: post.id, p_expected_revision: post.revision }, author);
  const status = () => sql(`select status from private.posts where id='${post.id}';`);
  const refusedWithDetail = async (code, detail) => {
    const response = await submit();
    assert.equal(response.data.code, code, JSON.stringify(response.data));
    assert.equal(response.data.details, detail);
    assert.equal(status(), "draft", "a refused submission changes nothing");
  };
  await refusedWithDetail("PT409", "posting_terms_required");
  const current = sql("select version from private.posting_terms_current;");
  sql("delete from private.posting_terms_current;");
  try {
    await refusedWithDetail("PT503", "posting_terms_unavailable");
  } finally {
    sql(`insert into private.posting_terms_current(version) values('${current}');`);
  }
  await world.acceptPostingTerms(author);
  const next = "vmtest-terms-" + randomBytes(4).toString("hex");
  sql(
    `insert into private.posting_terms_versions(version,document_hash) values('${next}','${randomBytes(32).toString("base64url").slice(0, 43)}');
     update private.posting_terms_current set version='${next}';`
  );
  try {
    await refusedWithDetail("PT409", "posting_terms_required");
    await world.acceptPostingTerms(author);
    assert.equal((await submit()).status, 200);
  } finally {
    sql(`update private.posting_terms_current set version='${current}';`);
  }
  record("restored-posting-terms-consent-required-fail-closed-and-renewed");
}

/** A verified member's event draft with a cover, ready to submit. */
async function eventDraft({ call, sql }, owner, label) {
  let post = await call(
    "create_core_draft",
    {
      p_kind: "event",
      p_area: "tourism_events",
      p_category_key: "events",
      p_activity_key: sql(
        "select key from private.category_activities where category_key='events' order by key limit 1;"
      ),
      p_detail: {
        contact_channels: ["form"],
        starts_at: new Date(Date.now() + 2 * 86400000).toISOString(),
        ends_at: new Date(Date.now() + 3 * 86400000).toISOString(),
        timezone: "Africa/Johannesburg",
      },
    },
    owner
  );
  post = await call(
    "save_post_content",
    {
      p_post_id: post.id,
      p_expected_revision: post.revision,
      p_content: {
        title: `Synthetic ${label} event`,
        description: "A synthetic community event used only for these checks.",
        province_id: "gp",
        city_id: "gp_johannesburg",
      },
    },
    owner
  );
  return attachFixtureCover(call, post, owner);
}

/**
 * The Seen and CIPC business checks: the owner's request and reply file, the
 * verifier's schedule, photos and report, the independent decision, the
 * public badge and its revocation; a CIPC document checked against the
 * official one, the owner's choice to show the registered office and the
 * work-email code receipt (scripts/test-foundation-business-check-retention.mjs).
 */
export async function testBusinessReviewCommands(world) {
  const { rpc, call, sql, record, createUser, createStaff, fixture } = world;
  const owner = await createUser("business-review-owner");
  const ready = await fixture.ready(owner);
  const verifier = await createStaff("business-review-verifier", "governor");
  const decider = await createStaff("business-review-decider", "governor");
  const admin = world.admin;
  await fixture.ready(verifier);
  await fixture.ready(decider);
  // A live business of the owner's.
  let business = await call(
    "create_core_draft",
    { p_kind: "business", p_area: "business", p_category_key: "automotive_services", p_detail: {} },
    owner
  );
  business = await call(
    "save_post_content",
    {
      p_post_id: business.id,
      p_expected_revision: business.revision,
      p_content: {
        title: "Synthetic business review workshop",
        description: "Synthetic local business for the business check commands.",
        province_id: "gp",
        city_id: "gp_johannesburg",
      },
    },
    owner
  );
  business = await attachFixtureCover(call, business, owner);
  business = await publishFixturePost({
    call: (n, b, u) => call(n, b, u ?? owner),
    sql,
    post: business,
    reviewer: decider,
  });
  const updatedAt = (id) =>
    sql(`select updated_at from private.frontend_business_checks where id='${id}';`);

  // ------------------------------------------------------------------ Seen
  const seen = await call(
    "request_frontend_business_seen",
    {
      p_business: business.id,
      p_method: "visit",
      p_slots: ["Friday morning"],
      p_consent: true,
      p_address: "Synthetic private street address",
    },
    owner
  );
  const seenCase = seen.caseId;
  const reply = await call(
    "reserve_frontend_seen_reply_file",
    {
      p_business: business.id,
      p_case: seenCase,
      p_digest: "9".repeat(64),
      p_mime: "application/pdf",
    },
    owner
  );
  await call(
    "complete_evidence_upload",
    {
      p_artifact: reply.artifact_id,
      p_stored_sha256: "d".repeat(64),
      p_content_sha256: "9".repeat(64),
      p_size: 128,
    },
    null,
    true
  );
  const message = {
    p_case: seenCase,
    p_body: "",
    p_business: business.id,
    p_artifact: reply.artifact_id,
  };
  await call("send_frontend_seen_message", message, owner);
  await call("send_frontend_seen_message", message, owner);
  assert.equal(
    sql(
      `select count(*) from private.frontend_business_check_messages where attachment_file_id='${reply.artifact_id}';`
    ),
    "1",
    "a retried reply adds one message"
  );
  const stranger = await createUser("business-review-stranger");
  assert.notEqual(
    (
      await rpc(
        "send_frontend_seen_message",
        { p_case: seenCase, p_body: "Not my business" },
        stranger
      )
    ).status,
    200
  );
  const file = await call(
    "frontend_seen_file_object",
    { p_case: seenCase, p_artifact: reply.artifact_id },
    null,
    true
  );
  assert.equal(file.mime, "application/pdf");
  refused(
    await rpc(
      "frontend_seen_file_object",
      { p_case: seenCase, p_artifact: reply.artifact_id },
      owner
    ),
    403,
    "42501"
  );
  record("restored-seen-request-reply-file-once-and-service-file-receipt");

  const lease = await call("claim_evidence_case", { p_case_id: seenCase }, verifier);
  const scheduled = await call(
    "schedule_frontend_seen_check",
    {
      p_case: seenCase,
      p_expected: updatedAt(seenCase),
      p_scheduled: new Date(Date.now() + 86400000).toISOString(),
      p_generation: lease.claim_generation,
      p_nonce: lease.claim_nonce,
    },
    verifier
  );
  assert.ok(scheduled.updatedAt);
  refused(
    await rpc(
      "schedule_frontend_seen_check",
      {
        p_case: seenCase,
        p_expected: updatedAt(seenCase),
        p_scheduled: new Date(Date.now() + 86400000).toISOString(),
        p_generation: lease.claim_generation,
        p_nonce: lease.claim_nonce,
      },
      owner
    ),
    403,
    "42501"
  );
  await call(
    "send_frontend_seen_message",
    { p_case: seenCase, p_body: "Synthetic: we will visit on Friday morning." },
    verifier
  );
  const visit = {
    outcome: "seen",
    identityConfirmed: true,
    signage: true,
    productsSeen: "Synthetic stock observed",
    premisesType: "shop",
    city: "Johannesburg",
    notes: null,
  };
  refused(
    await rpc(
      "report_frontend_seen_check",
      { p_case: seenCase, p_expected: updatedAt(seenCase), p_report: visit },
      verifier
    ),
    409,
    "PT409"
  );
  for (let n = 1; n <= 3; n++) {
    const photo = await call(
      "reserve_frontend_seen_photo",
      { p_case: seenCase, p_digest: String(n).repeat(64), p_lat: -26.15, p_lng: 28.03 },
      verifier
    );
    await call(
      "complete_evidence_upload",
      {
        p_artifact: photo.artifact_id,
        p_stored_sha256: "b".repeat(64),
        p_content_sha256: String(n).repeat(64),
        p_size: 128,
      },
      null,
      true
    );
    const receipt = await call(
      "get_frontend_seen_photo_receipt",
      { p_case: seenCase, p_artifact: photo.artifact_id },
      verifier
    );
    assert.equal(receipt.by, verifier.id);
    assert.notEqual(
      (
        await rpc(
          "get_frontend_seen_photo_receipt",
          { p_case: seenCase, p_artifact: photo.artifact_id },
          owner
        )
      ).status,
      200
    );
  }
  await call(
    "report_frontend_seen_check",
    { p_case: seenCase, p_expected: updatedAt(seenCase), p_report: visit },
    verifier
  );
  const decision = await call("claim_evidence_case", { p_case_id: seenCase }, decider);
  const decided = await call(
    "decide_frontend_seen_check",
    {
      p_case: seenCase,
      p_expected: updatedAt(seenCase),
      p_action: "approve",
      p_generation: decision.claim_generation,
      p_nonce: decision.claim_nonce,
      p_note: "Independent synthetic verification review",
      p_reason: null,
    },
    decider
  );
  assert.equal(decided.status, "approved");
  const badge = await call(
    "get_public_frontend_business_seen",
    { p_post_ids: [business.id] },
    null
  );
  assert.equal(badge.length, 1);
  assert.equal(badge[0].business_id, business.id);
  for (const hidden of ["address", "latitude", "longitude", "artifact_id", "object_key"])
    assert.equal(Object.hasOwn(badge[0], hidden), false);
  record("restored-seen-schedule-fenced-photo-receipts-report-and-independent-approval");

  const revoke = (who) =>
    rpc(
      "revoke_frontend_seen_check",
      {
        p_case: seenCase,
        p_expected: updatedAt(seenCase),
        p_note: "Synthetic separate review reversed the badge",
        p_reason: "other",
      },
      who
    );
  refused(await revoke(owner), 403, "42501");
  assert.equal((await revoke(admin)).status, 200);
  assert.deepEqual(
    await call("get_public_frontend_business_seen", { p_post_ids: [business.id] }, null),
    []
  );
  record("restored-seen-revocation-staff-only-removes-the-public-badge");

  // ------------------------------------------------------------------ CIPC
  // A registration number of its own (a suite may hold others).
  const registration = `2020/${String(100000 + Math.floor(Math.random() * 899999))}/07`;
  const fingerprint = sql(
    `select identity_hmac from private.accepted_identity_facts where id='${ready.factId}';`
  );
  const summary = {
    registrationNumber: registration,
    registeredName: "Fixture Registered Company",
    enterpriseStatus: "In Business",
    docType: "full_disclosure",
    registeredOfficeLines: [],
    registeredOffice: {
      streetLines: ["123 Private Registry Street"],
      suburb: null,
      city: "Johannesburg",
      province: "Gauteng",
      postalCode: "2000",
      cityKnown: true,
    },
  };
  const directors = [{ name: "Fixture Company Director", role: "Director", fingerprint }];
  const upload = async (artifact, digest) =>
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
  const document = await call(
    "reserve_frontend_cipc_document",
    {
      p_business: business.id,
      p_number: registration,
      p_route: "director",
      p_office: true,
      p_digest: "1".repeat(64),
    },
    owner
  );
  const cipcCase = document.case_id;
  await upload(document.artifact_id, "1".repeat(64));
  await call(
    "record_frontend_cipc_parse",
    {
      p_actor: owner.id,
      p_session: owner.session,
      p_artifact: document.artifact_id,
      p_summary: summary,
      p_directors: directors,
    },
    null,
    true
  );
  const cipcLease = await call("claim_evidence_case", { p_case_id: cipcCase }, verifier);
  const decide = (who, nonce = cipcLease.claim_nonce) =>
    rpc(
      "decide_frontend_cipc",
      {
        p_case: cipcCase,
        p_expected: updatedAt(cipcCase),
        p_action: "approve",
        p_generation: cipcLease.claim_generation,
        p_nonce: nonce,
        p_confirmed: true,
      },
      who
    );
  // The owner's own PDF alone never grants the badge.
  refused(await decide(verifier), 409, "PT409");
  const official = await call(
    "reserve_frontend_cipc_official",
    {
      p_case: cipcCase,
      p_expected: updatedAt(cipcCase),
      p_generation: cipcLease.claim_generation,
      p_nonce: cipcLease.claim_nonce,
      p_digest: "3".repeat(64),
    },
    verifier
  );
  await upload(official.artifact_id, "3".repeat(64));
  await call(
    "record_frontend_cipc_parse",
    {
      p_actor: verifier.id,
      p_session: verifier.session,
      p_artifact: official.artifact_id,
      p_summary: summary,
      p_directors: directors,
    },
    null,
    true
  );
  refused(await decide(verifier, randomUUID()), 403, "42501");
  refused(await decide(owner), 403, "42501");
  const approved = await decide(verifier);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.status, "approved");
  const publicCipc = await call(
    "get_public_frontend_business_cipc",
    { p_post_ids: [business.id] },
    null
  );
  assert.equal(publicCipc[0].registration_number, registration);
  assert.equal(JSON.stringify(publicCipc).includes("123 Private Registry Street"), false);
  const state = await call(
    "get_my_frontend_business_review_state",
    { p_business: business.id },
    owner
  );
  assert.equal(state.stickers.cipc.registeredName, "Fixture Registered Company");
  record("restored-cipc-approval-needs-the-official-document-and-a-fenced-claim");

  const show = (who, value) =>
    rpc("set_frontend_cipc_office_visibility", { p_business: business.id, p_show: value }, who);
  // Another member has no verified registration on this business.
  refused(await show(stranger, true), 409, "PT409");
  assert.equal((await show(owner, true)).status, 200);
  assert.equal(
    (await call("get_public_frontend_business_cipc", { p_post_ids: [business.id] }, null))[0].office
      .streetLines[0],
    "123 Private Registry Street"
  );
  assert.equal((await show(owner, false)).status, 200);
  assert.equal(
    JSON.stringify(
      await call("get_public_frontend_business_cipc", { p_post_ids: [business.id] }, null)
    ).includes("123 Private Registry Street"),
    false
  );
  record("restored-cipc-office-shown-only-by-the-owners-choice");

  // A representative's work-email code: the send receipt binds the challenge.
  const represented = await call(
    "reserve_frontend_cipc_document",
    {
      p_business: business.id,
      p_number: registration,
      p_route: "representative",
      p_office: false,
      p_digest: "4".repeat(64),
    },
    owner
  );
  await upload(represented.artifact_id, "4".repeat(64));
  await call(
    "record_frontend_cipc_parse",
    {
      p_actor: owner.id,
      p_session: owner.session,
      p_artifact: represented.artifact_id,
      p_summary: summary,
      p_directors: [],
    },
    null,
    true
  );
  const started = await call(
    "start_frontend_cipc_email",
    {
      p_owner: owner.id,
      p_session: owner.session,
      p_business: business.id,
      p_case: represented.case_id,
      p_email: "synthetic@example.invalid",
      p_position: "Manager",
      p_digest: "5".repeat(64),
    },
    null,
    true
  );
  const sent = (challenge) =>
    call(
      "mark_frontend_cipc_email_sent",
      {
        p_owner: owner.id,
        p_session: owner.session,
        p_case: represented.case_id,
        p_challenge: challenge,
      },
      null,
      true
    );
  const verify = () =>
    call(
      "verify_frontend_cipc_email",
      {
        p_owner: owner.id,
        p_session: owner.session,
        p_business: business.id,
        p_case: represented.case_id,
        p_digest: "5".repeat(64),
      },
      null,
      true
    );
  assert.equal((await verify()).verified, false, "a code not yet sent is not accepted");
  assert.equal(await sent(randomUUID()), false);
  assert.equal(await sent(started.challenge), true);
  assert.equal((await verify()).verified, true);
  refused(
    await rpc(
      "mark_frontend_cipc_email_sent",
      {
        p_owner: owner.id,
        p_session: owner.session,
        p_case: represented.case_id,
        p_challenge: started.challenge,
      },
      owner
    ),
    403,
    "42501"
  );
  // The verifier records the call back to the business.
  const callback = await call("claim_evidence_case", { p_case_id: represented.case_id }, verifier);
  const called = await rpc(
    "record_frontend_cipc_callback",
    {
      p_case: represented.case_id,
      p_expected: updatedAt(represented.case_id),
      p_generation: callback.claim_generation,
      p_nonce: callback.claim_nonce,
      p_domain: true,
      p_callback: {
        numberSource: "Official fixture website",
        spokeTo: "Fixture director",
        confirmedPosition: "Manager",
        confirmed: true,
        notes: null,
      },
    },
    verifier
  );
  assert.equal(called.status, 200, JSON.stringify(called.data));
  record("restored-cipc-work-email-code-counts-only-after-its-send-receipt");
}

/**
 * A proposal's author withdraws it; nobody else can, and the case can be
 * proposed again (scripts/test-foundation-staff-rules.mjs). First checked by
 * the retired scripts/test-foundation-native.mjs.
 */
export async function testDecisionWithdrawal(world) {
  const { rpc, call, sql, record, createUser, createStaff } = world;
  const author = await createStaff("withdrawal-author", "admin");
  const governor = await createStaff("withdrawal-governor", "governor");
  const moderator = await createStaff("withdrawal-moderator", "moderator");
  const subject = await createUser("withdrawal-subject");
  const caseId = sql(
    `insert into private.evidence_cases(subject_id,kind) values('${subject.id}','restriction') returning id;`
  );
  const proposal = await call(
    "propose_decision",
    { p_case_id: caseId, p_expected_version: 1, p_action: "restrict_account", p_payload: {} },
    author
  );
  const row = () =>
    sql(`select row_to_json(d)::text from private.decisions d where id='${proposal.decision_id}';`);
  const before = row();
  const withdraw = (who, reason = "Synthetic withdrawal", service = false) =>
    rpc(
      "withdraw_decision",
      { p_decision_id: proposal.decision_id, p_expected_version: 1, p_reason: reason },
      who,
      service
    );
  for (const who of [subject, moderator, governor, { ...author, token: author.aal1 }, null])
    assert.ok([401, 403].includes((await withdraw(who)).status));
  assert.ok([401, 403].includes((await withdraw(null, undefined, true)).status));
  assert.equal(row(), before, "a refused withdrawal changes nothing");
  const withdrawn = await withdraw(author);
  assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.data));
  assert.equal(
    sql(`select status from private.decisions where id='${proposal.decision_id}';`),
    "withdrawn"
  );
  const afterWithdrawal = row();
  const again = await withdraw(author);
  assert.equal(again.status, 200);
  assert.equal(row(), afterWithdrawal, "an exact retry changes nothing");
  assert.notEqual((await withdraw(author, "A different reason")).status, 200);
  const version = Number(sql(`select version from private.evidence_cases where id='${caseId}';`));
  const reproposed = await call(
    "propose_decision",
    { p_case_id: caseId, p_expected_version: version, p_action: "restrict_account", p_payload: {} },
    author
  );
  assert.notEqual(reproposed.decision_id, proposal.decision_id);
  record("restored-decision-author-only-withdrawal-retry-safe-and-reproposal");
}

/**
 * An organisation administrator's scoped actions: deciding a request,
 * sponsoring and ending a place, revoking an affiliation
 * (scripts/test-foundation-organisations.mjs).
 */
export async function testOrganisationActions(world) {
  const { rpc, call, sql, record, createUser, fixture } = world;
  const admin = world.admin;
  const orgAdmin = await createUser("org-actions-admin");
  const owner = await createUser("org-actions-owner");
  await fixture.ready(orgAdmin);
  await fixture.ready(owner);
  const reason = "Synthetic organisation action setup";
  const organisation = async (slug) => {
    const org = await call(
      "create_organisation",
      { p_slug: slug, p_name: "Synthetic " + slug, p_type: "other", p_reason: reason },
      admin
    );
    await call(
      "update_organisation",
      {
        p_id: org.id,
        p_expected_revision: org.revision,
        p_patch: {
          is_public: true,
          programme_status: "founding_trial",
          admin_limit: 2,
          sponsored_capacity: 1,
        },
        p_reason: reason,
      },
      admin
    );
    const token = randomBytes(32).toString("base64url");
    await call(
      "invite_organisation_admin",
      { p_org: org.id, p_email: orgAdmin.email, p_token_hash: sha(token), p_reason: reason },
      admin
    );
    await call("accept_organisation_invite", { p_token_hash: sha(token) }, orgAdmin);
    return org.id;
  };
  const suffix = randomBytes(3).toString("hex");
  const org = await organisation("actions-" + suffix);
  const otherOrg = await organisation("actions-other-" + suffix);
  let business = await call(
    "create_core_draft",
    { p_kind: "business", p_area: "business", p_category_key: "automotive_services", p_detail: {} },
    owner
  );
  business = await call(
    "save_post_content",
    {
      p_post_id: business.id,
      p_expected_revision: business.revision,
      p_content: {
        title: "Synthetic organisation action workshop",
        description: "Synthetic local business for organisation actions.",
        province_id: "gp",
        city_id: "gp_johannesburg",
      },
    },
    owner
  );
  business = await attachFixtureCover(call, business, owner);
  const application = await call(
    "apply_to_organisation",
    {
      p_org: org,
      p_post_id: business.id,
      p_share_representative_name: false,
      p_consent: true,
      p_reason: "Synthetic affiliation request",
    },
    owner
  );
  const act = (who, orgId, item, action, value, note) =>
    rpc(
      "execute_frontend_organisation_action",
      { p_org: orgId, p_item: item, p_action: action, p_value: value, p_note: note },
      who
    );
  refused(await act(owner, org, application.id, "decide", "approve"), 403, "42501");
  refused(await act(orgAdmin, otherOrg, application.id, "decide", "approve"), 404, "PT404");
  const decided = await act(orgAdmin, org, application.id, "decide", "approve");
  assert.equal(decided.status, 200, JSON.stringify(decided.data));
  const affiliation = decided.data.affiliation_id;
  assert.match(affiliation, /^[a-f0-9-]{36}$/);
  refused(
    await act(orgAdmin, org, affiliation, "sponsor", "organisation", "Synthetic funding request"),
    409,
    "PT409"
  );
  assert.equal(
    sql(
      `select count(*) from private.organisation_sponsorships where affiliation_id='${affiliation}';`
    ),
    "0",
    "a refused place leaves nothing behind"
  );
  const place = await act(
    orgAdmin,
    org,
    affiliation,
    "sponsor",
    "founding",
    "Synthetic founding request"
  );
  assert.equal(place.status, 200, JSON.stringify(place.data));
  const ended = await act(
    orgAdmin,
    org,
    place.data.id,
    "end_sponsorship",
    null,
    "Synthetic end request"
  );
  assert.equal(ended.data.status, "ended");
  const revoked = await act(
    orgAdmin,
    org,
    affiliation,
    "revoke",
    "Synthetic affiliation revocation"
  );
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
  assert.notEqual(
    sql(`select status from private.organisation_affiliations where id='${affiliation}';`),
    "active"
  );
  const slug = sql(`select slug from private.organisations where id='${org}';`);
  const workspace = await call("get_frontend_affiliation_workspace", { p_slug: slug }, owner);
  assert.ok(workspace.businesses.some((b) => b.id === business.id));
  const directory = await call("get_frontend_staff_organisation_directory", {}, admin);
  assert.ok(JSON.stringify(directory).includes(org));
  refused(await rpc("get_frontend_staff_organisation_directory", {}, owner), 403, "42501");
  record("restored-organisation-actions-scoped-to-the-administrators-organisation");
}

/**
 * Free events: at most five pending or live at once per member, and an
 * approved event is shown until it ends
 * (scripts/test-foundation-posting-form-display-fields.mjs). First checked by
 * the retired scripts/test-foundation-native.mjs.
 */
export async function testEventFairUse(world) {
  const { rpc, call, sql, record, createUser, createStaff, fixture } = world;
  const owner = await createUser("fair-use-owner");
  await fixture.ready(owner);
  // A reviewer of its own: earlier checks in a suite may end the shared
  // reviewer's session.
  const reviewer = await createStaff("fair-use-reviewer", "governor");
  await fixture.ready(reviewer);
  const event = (n) => eventDraft(world, owner, "fair-use " + n);
  // Each draft is submitted before the next one is made (drafts have their
  // own limit).
  const posts = [];
  const results = [];
  for (let n = 1; n <= 6; n++) {
    const post = await event(n);
    posts.push(post);
    results.push(
      (await rpc("submit_post", { p_post_id: post.id, p_expected_revision: post.revision }, owner))
        .status
    );
  }
  // LIM-SQL-events-active (docs/testing/limits-register.json): the 6th pending event is refused.
  assert.deepEqual(results, [200, 200, 200, 200, 200, 429]);
  const first = posts[0];
  const lease = await call("claim_queue_item", { p_subject: "post", p_id: first.id }, reviewer);
  await call(
    "moderate_post",
    {
      p_post_id: first.id,
      p_expected_revision: Number(
        sql(`select revision from private.posts where id='${first.id}';`)
      ),
      p_decision: "approve",
      p_reason: null,
      p_claim_generation: lease.claim_generation,
      p_claim_nonce: lease.claim_nonce,
    },
    reviewer
  );
  assert.equal(
    sql(
      `select p.status||':'||(p.visible_until = e.ends_at)::text from private.posts p join private.event_details e on e.post_id=p.id where p.id='${first.id}';`
    ),
    "live:true"
  );
  record("restored-event-fair-use-five-active-and-shown-until-it-ends");
}
