import { claimFixtureLegalName } from "./foundation-account-profile-fixture.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { processIdentityNumber } from "../../src/lib/domains/verification/identity-processing.ts";
import { validateSaIdChecksum } from "../../src/lib/utils/sa-id-validation.ts";

const uuid = (value) => {
  assert.match(value, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  return value;
};

/** Explicit positive local fixture primitives. No createUser default, verified
 * flag, trial grant or physical/provider attestation. The independent reviewer
 * must already have a genuine AAL2/current staff session from its harness. */
export function createTrustedPostingFixture({ rpc, sql, reviewer }) {
  uuid(reviewer.id);
  const keys = {
    identityMatchKey: randomBytes(32).toString("hex"),
    numberEncryptionKey: randomBytes(32).toString("hex"),
    identityKeyId: "identity-match-v1",
    encryptionKeyId: "identity-number-v1",
  };
  let sequence = 3000;
  const number = () => {
    const prefix = "800101" + String(sequence++).padStart(4, "0") + "08";
    for (let digit = 0; digit < 10; digit++)
      if (validateSaIdChecksum(prefix + digit)) return prefix + digit;
    throw new Error("Synthetic identity checksum unavailable");
  };
  const call = async (name, body, token, service = false) => {
    const result = await rpc(name, body, service ? null : token, service);
    assert.equal(result.status, 200, "trusted posting fixture " + name);
    return result.data;
  };
  /** The owner's ID and selfie, submitted and (unless `review` is false)
   * accepted by the independent reviewer. */
  const identity = async (owner, { claimLegalName = true, review = true } = {}) => {
    if (typeof reviewer.refresh === "function") await reviewer.refresh();
    uuid(owner.id);
    // Registration now requires the owner's own legal-name claim.
    if (claimLegalName) await claimFixtureLegalName(rpc, owner);
    assert.notEqual(owner.id, reviewer.id, "Fixture requires independent reviewer");
    const opened = await call("open_verification_case", {}, owner.token);
    const caseId = uuid(opened.case_id);
    assert.equal(opened.read_only, false, "Use a fresh mutable verification subject");
    const artifacts = [];
    for (const purpose of ["id_front", "selfie"]) {
      const begun = await call(
        "begin_evidence_upload",
        { p_case_id: caseId, p_purpose: purpose },
        owner.token
      );
      const artifact = uuid(begun.artifact_id);
      artifacts.push(artifact);
      // Explicit synthetic scanner/object metadata; no real bytes or provider.
      for (const state of ["uploaded", "clean"])
        await call(
          "advance_evidence_artifact",
          {
            p_artifact_id: artifact,
            p_state: state,
            p_sha256: createHash("sha256")
              .update(owner.id + purpose)
              .digest("hex"),
            p_size: 128,
          },
          null,
          true
        );
    }
    const processed = processIdentityNumber(owner.id, number(), keys);
    // Harness-only metadata read: never creates acceptance or verification facts.
    const version = Number(
      sql("select version from private.evidence_cases where id='" + caseId + "';")
    );
    assert.ok(Number.isSafeInteger(version) && version > 0 && version < 2147483647);
    // On the replayed schema (every update), a staff-route submission carries
    // the member's consent for staff to compare the photos
    // (20261130180549_identity_review_consent.sql); the prototype fixture has
    // no such command.
    const withConsent =
      sql(
        "select to_regprocedure('api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text)') is not null;"
      ).trim() === "t";
    const submitted = await call(
      withConsent ? "register_identity_submission_with_consent" : "register_identity_submission",
      {
        p_case: caseId,
        p_expected_version: version,
        p_id_artifact: artifacts[0],
        p_selfie_artifact: artifacts[1],
        p_fingerprint: processed.fingerprint,
        p_identity_key: processed.identityKeyId,
        p_encrypted_number: processed.encryptedNumber,
        p_receipt: randomUUID(),
        p_risk_score: 10,
        ...(withConsent ? { p_consent_version: "identity-review-consent-v1" } : {}),
      },
      null,
      true
    );
    if (!review)
      return { caseId, submissionId: submitted.submission_id, artifacts: [...artifacts] };
    const lease = await call("claim_evidence_case", { p_case_id: caseId }, reviewer.token);
    const reviewed = await call(
      "review_identity_submission",
      {
        p_submission: uuid(submitted.submission_id),
        p_expected_version: submitted.case_version,
        p_claim_generation: lease.claim_generation,
        p_claim_nonce: lease.claim_nonce,
        p_number_matches: true,
        p_selfie_matches: true,
      },
      reviewer.token
    );
    assert.equal(reviewed.status, "accepted");
    return {
      caseId,
      submissionId: submitted.submission_id,
      factId: uuid(reviewed.identity_fact_id),
    };
  };
  const phone = async (owner) => {
    uuid(owner.id);
    const value = "+277" + String(randomBytes(4).readUInt32BE(0) % 100000000).padStart(8, "0"),
      hash = randomBytes(32).toString("hex");
    const challenge = await call(
      "create_verification_phone_challenge",
      { p_owner: owner.id, p_phone: value, p_hash: hash },
      null,
      true
    );
    const id = uuid(challenge.challenge_id);
    await call(
      "claim_verification_phone_attempt",
      { p_owner: owner.id, p_challenge: id },
      null,
      true
    );
    const verified = await call(
      "finalize_verification_phone",
      { p_owner: owner.id, p_challenge: id, p_expected_hash: hash },
      null,
      true
    );
    assert.equal(verified.verified, true);
    return { proofId: uuid(verified.proof_id), phone: value };
  };
  const locality = async (owner) => {
    uuid(owner.id);
    const result = await call(
      "confirm_verification_locality",
      { p_province: "gp", p_city: "gp_johannesburg" },
      owner.token
    );
    assert.equal(result.assurance, "self_declared");
    return result;
  };
  const ready = async (owner) => {
    const accepted = await identity(owner),
      confirmed = await phone(owner);
    await locality(owner);
    assert.equal(
      sql("select internal.current_verified_identity('" + uuid(owner.id) + "') is not null;"),
      "t"
    );
    return { ...accepted, ...confirmed };
  };
  return { identity, phone, locality, ready };
}

/** Submits an owned draft and approves it as the independent reviewer through
 * the real submit, queue claim and moderation commands; the post is then live. */
export async function publishFixturePost({ call, sql, post, reviewer }) {
  post = await call("submit_post", { p_post_id: post.id, p_expected_revision: post.revision });
  await reviewer.refresh();
  const lease = await call("claim_queue_item", { p_subject: "post", p_id: post.id }, reviewer);
  await call(
    "moderate_post",
    {
      p_post_id: post.id,
      p_expected_revision: post.revision,
      p_decision: "approve",
      p_reason: null,
      p_claim_generation: lease.claim_generation,
      p_claim_nonce: lease.claim_nonce,
    },
    reviewer
  );
  assert.equal(sql("select status from private.posts where id='" + post.id + "';"), "live");
  return post;
}

/** Attaches a synthetic, server-finalized cover image to an owned draft. Uses
 * the real owner upload and service finalize commands; no bytes or scanner. */
export async function attachFixtureCover(call, post, owner) {
  const image = await call("begin_media_upload", { p_kind: "image", p_bytes: 128 }, owner);
  await call(
    "finalize_media",
    {
      p_object_id: image.object_id,
      p_size: 128,
      p_sha256: createHash("sha256").update(image.object_id).digest("hex"),
      p_mime: "image/jpeg",
      p_width: 800,
      p_height: 600,
    },
    null,
    true
  );
  return call(
    "set_post_media",
    {
      p_post_id: post.id,
      p_expected_revision: post.revision,
      p_items: [{ object_id: image.object_id, purpose: "cover", position: 0 }],
    },
    owner
  );
}

/** A live business post of `owner` (a verified member), titled `title`: the
 * real draft, content, cover, submit and moderation commands. */
export async function publishFixtureBusiness({ call, sql, owner, reviewer, title }) {
  let post = await call(
    "create_core_draft",
    { p_kind: "business", p_area: "business", p_category_key: "automotive_services", p_detail: {} },
    owner
  );
  post = await call(
    "save_post_content",
    {
      p_post_id: post.id,
      p_expected_revision: post.revision,
      p_content: {
        title,
        description: "Synthetic local business for the database behaviour checks.",
        province_id: "gp",
        city_id: "gp_johannesburg",
      },
    },
    owner
  );
  post = await attachFixtureCover(call, post, owner);
  return publishFixturePost({
    call: (name, body, who) => call(name, body, who ?? owner),
    sql,
    post,
    reviewer,
  });
}
