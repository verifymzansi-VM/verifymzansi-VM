import "server-only";
import { createDecipheriv, createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationServiceApi } from "./service-api";
import { encryptData, decryptData } from "../utils/encryption";
import { uploadToR2, getR2ObjectBytes } from "../services/storage";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { scanForMalware } from "../utils/malware-scan";
import { ImageReencodeError, isReencodableImageType, reencodeImage } from "../utils/image-reencode";
import { createLogger } from "../utils/logger";
import {
  validateSaIdChecksum,
  extractDobFromSaId,
  calculateAgeFromDob,
} from "../utils/sa-id-validation";
import { readStaffIdentityContext } from "./staff-identity";
import { foundationEvidenceMetadataSchema } from "./evidence-metadata";
import { processIdentityNumber } from "../domains/verification/identity-processing";
import { openImagesAllowance, recordImagesTransformations } from "../media/images-allowance";
import {
  IDENTITY_REVIEW_CONSENT_MESSAGE,
  IDENTITY_REVIEW_CONSENT_VERSION,
} from "../verification/identity-check-consent";

const log = createLogger("VerificationEvidence");
/** What a member is told when photo processing has run out for the month. */
export const VERIFICATION_PHOTOS_PAUSED_MESSAGE =
  "We can't accept new photos right now. Nothing is wrong with your photo, and taking it again won't help. Please try again later: photos open again on the 1st of next month at the latest.";
const encryptedNumber = z.strictObject({
  ciphertext: z.string().regex(/^[a-f0-9]{26}$/),
  iv: z.string().regex(/^[a-f0-9]{24}$/),
  tag: z.string().regex(/^[a-f0-9]{32}$/),
  key_id: z.literal("identity-number-v1"),
});
export class FoundationVerificationError extends Error {
  override name = "FoundationVerificationError";
  constructor(
    readonly status: 400 | 403 | 409 | 413 | 429 | 503,
    message = "Verification could not be completed",
    /** A stable reason the page can read, when there is one. */
    readonly code?: "images_allowance_exhausted" | "unfinished_uploads"
  ) {
    super(message);
  }
}
export function verificationSecret(name: "HMAC_SECRET" | "ID_ENCRYPTION_KEY") {
  const value = process.env[name];
  if (!value || !/^[a-f0-9]{64}$/i.test(value) || new Set(value.toLowerCase()).size < 8)
    throw new FoundationVerificationError(503);
  return Buffer.from(value, "hex");
}
const secret = verificationSecret;
export async function cleanEvidence(file: File, selfie: boolean) {
  if (!file.size || file.size > 5242880)
    throw new FoundationVerificationError(413, "Choose a file smaller than 5 MB");
  let bytes = Buffer.from(await file.arrayBuffer());
  const mime = detectMimeFromMagicBytes(bytes);
  if (
    !mime ||
    mime !== file.type ||
    !(isReencodableImageType(mime) || (!selfie && mime === "application/pdf")) ||
    !scanForMalware(bytes, mime).safe
  )
    throw new FoundationVerificationError(
      400,
      "Choose a clear JPEG, PNG or WebP image. ID documents may also be PDF."
    );
  if (isReencodableImageType(mime)) {
    try {
      bytes = Buffer.from(await reencodeImage(bytes, mime));
    } catch (error) {
      if (!(error instanceof ImageReencodeError && error.code === "exhausted")) throw error;
      log.error("ALERT Cloudflare Images monthly allowance used up: verification photos refused", {
        alert: "images_allowance_exhausted",
      });
      await (await openImagesAllowance()).markUsedUp();
      // 429, not 503: the pages send a photo again after a 503, which cannot
      // work before the allowance is back.
      throw new FoundationVerificationError(
        429,
        VERIFICATION_PHOTOS_PAUSED_MESSAGE,
        "images_allowance_exhausted"
      );
    }
    await recordImagesTransformations(1);
  }
  return bytes;
}
async function persistEvidence(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  owner: string,
  caseId: string,
  purpose: "id_front" | "selfie",
  bytes: Buffer
) {
  const reserved = await api.rpc("begin_evidence_upload", {
    p_case_id: caseId,
    p_purpose: purpose,
  });
  if (reserved.error)
    throw new FoundationVerificationError(reserved.error.code === "42501" ? 403 : 409);
  const artifact = z.object({ artifact_id: z.uuid() }).parse(reserved.data);
  const lookup = await service.rpc("evidence_upload_target", {
    p_owner: owner,
    p_artifact: artifact.artifact_id,
  });
  if (lookup.error) throw new FoundationVerificationError(409);
  const target = z
    .object({
      artifact_id: z.uuid(),
      case_id: z.uuid(),
      object_key: z.string().regex(/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/),
      purpose: z.string(),
    })
    .parse(lookup.data);
  if (
    target.artifact_id !== artifact.artifact_id ||
    target.case_id !== caseId ||
    // SQL owns the opaque object identifier; it need not equal the artifact id.
    // The service lookup binds this key to the caller, case, artifact and purpose.
    !target.object_key.startsWith(`evidence/${caseId}/`) ||
    target.purpose !== purpose
  )
    throw new FoundationVerificationError(503);
  const encrypted = await encryptData(bytes);
  const stored = await uploadToR2({
    bucket: process.env.R2_PRIVATE_BUCKET || "verifymzansi-private",
    key: target.object_key,
    file: new Blob([new Uint8Array(encrypted).buffer]),
    contentType: "application/octet-stream",
  });
  if (stored.key !== target.object_key) throw new FoundationVerificationError(503);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const completed = await service.rpc("complete_evidence_upload", {
    p_artifact: artifact.artifact_id,
    p_stored_sha256: createHash("sha256").update(encrypted).digest("hex"),
    p_content_sha256: hash,
    p_size: encrypted.length,
  });
  const completion = z
    .object({
      artifact_id: z.uuid(),
      state: z.literal("clean"),
      case_version: z.number().int().positive(),
    })
    .safeParse(completed.data);
  if (
    completed.error ||
    !completion.success ||
    completion.data.artifact_id !== artifact.artifact_id
  )
    throw new FoundationVerificationError(503);
  return { id: artifact.artifact_id, hash, caseVersion: completion.data.case_version };
}
/** Only the GoTrue-verified caller supplies the owner. Typed numbers, risk,
 * receipts, encryption metadata and object paths are never accepted from JSON. */
export async function submitFoundationIdentity(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  owner: string,
  idNumber: string,
  document: File,
  selfie: File,
  consentVersion: string
) {
  if (consentVersion !== IDENTITY_REVIEW_CONSENT_VERSION)
    throw new FoundationVerificationError(400, IDENTITY_REVIEW_CONSENT_MESSAGE);
  if (!/^\d{13}$/.test(idNumber) || !validateSaIdChecksum(idNumber))
    throw new FoundationVerificationError(400, "Check the 13-digit South African ID number");
  const dob = extractDobFromSaId(idNumber);
  if (!dob || calculateAgeFromDob(dob) < 18)
    throw new FoundationVerificationError(400, "You must be at least 18 years old to register");
  const identity = processIdentityNumber(owner, idNumber, {
    identityMatchKey: secret("HMAC_SECRET").toString("hex"),
    numberEncryptionKey: secret("ID_ENCRYPTION_KEY").toString("hex"),
    identityKeyId: "identity-match-v1",
    encryptionKeyId: "identity-number-v1",
  });
  const fingerprint = identity.fingerprint;
  const [idBytes, faceBytes] = await Promise.all([
    cleanEvidence(document, false),
    cleanEvidence(selfie, true),
  ]);
  const assessment = await service.rpc("assess_identity_upload", {
    p_owner: owner,
    p_fingerprint: fingerprint,
    p_document_sha256: createHash("sha256").update(idBytes).digest("hex"),
    p_selfie_sha256: createHash("sha256").update(faceBytes).digest("hex"),
  });
  if (assessment.error) throw new FoundationVerificationError(503);
  const risk = z
    .object({ blocked: z.boolean(), risk_score: z.number().int().min(0).max(100) })
    .parse(assessment.data);
  if (risk.blocked)
    throw new FoundationVerificationError(
      403,
      "These identity details cannot be used for this submission. Contact support."
    );
  const opened = await api.rpc("open_verification_case", {});
  if (opened.error)
    throw new FoundationVerificationError(
      403,
      "Complete your legal names in your profile before submitting identity documents"
    );
  const current = z
    .object({ case_id: z.uuid(), version: z.number().int().positive(), read_only: z.boolean() })
    .parse(opened.data);
  if (current.read_only)
    throw new FoundationVerificationError(
      409,
      "This identity case is already accepted or under independent review"
    );
  const id = await persistEvidence(api, service, owner, current.case_id, "id_front", idBytes);
  const face = await persistEvidence(api, service, owner, current.case_id, "selfie", faceBytes);
  const receipt = randomUUID();
  const submitted = await service.rpc("register_identity_submission_with_consent", {
    p_case: current.case_id,
    // Completion returns the version under the same database lock as the last
    // upload transition. Later changes must still conflict at registration.
    p_expected_version: face.caseVersion,
    p_id_artifact: id.id,
    p_selfie_artifact: face.id,
    p_fingerprint: fingerprint,
    p_identity_key: "identity-match-v1",
    p_encrypted_number: identity.encryptedNumber,
    p_receipt: receipt,
    p_risk_score: risk.risk_score,
    // The member's consent for staff to compare the photos, checked by the
    // route; the database records it with the submission.
    p_consent_version: consentVersion,
  });
  if (submitted.error)
    throw new FoundationVerificationError(
      submitted.error.code === "PT409" ? 409 : 503,
      "The submission could not be confirmed. Refresh your verification status before trying again."
    );
  const accepted = z
    .strictObject({
      submission_id: z.uuid(),
      case_version: z.number().int().positive(),
      reused: z.boolean(),
    })
    .parse(submitted.data);
  if (accepted.case_version !== face.caseVersion + 1)
    throw new FoundationVerificationError(
      409,
      "The submission changed. Refresh your verification status before trying again."
    );
  return { submitted: true };
}
const reviewRequest = z.strictObject({
  case_id: z.uuid(),
  claim_generation: z.string().regex(/^[1-9]\d{0,18}$/),
  claim_nonce: z.uuid(),
  expected_case_version: z.number().int().positive().optional(),
  expected_submission_id: z.uuid().optional(),
});
function readRepresentedIdentityContext(
  api: FoundationAuthenticatedApi,
  input: z.infer<typeof reviewRequest>
) {
  return readStaffIdentityContext(api, {
    case_id: input.case_id,
    claim_generation: input.claim_generation,
    claim_nonce: input.claim_nonce,
  }).then((context) => {
    if (
      (input.expected_case_version !== undefined &&
        input.expected_case_version !== context.case_version) ||
      (input.expected_submission_id !== undefined &&
        input.expected_submission_id !== context.submission_id)
    )
      throw new FoundationVerificationError(409, "The reviewed submission changed");
    return context;
  });
}
const objectInfo = z.object({
  owner_id: z.uuid(),
  artifact_id: z.uuid(),
  object_key: z.string().regex(/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size_bytes: z.number().int().positive().max(20000000),
  encrypted_number: encryptedNumber,
  claimed_names: z.object({
    first_name: z.string().min(1).max(400),
    last_name: z.string().min(1).max(400),
  }),
});
async function authorisedMetadata(
  api: FoundationAuthenticatedApi,
  input: z.infer<typeof reviewRequest>,
  artifactId: string,
  expectedVersion: number
) {
  const { data, error } = await api.rpc("staff_evidence_metadata", {
    p_case_id: input.case_id,
    p_claim_generation: input.claim_generation,
    p_claim_nonce: input.claim_nonce,
    p_purpose: "routine_review",
  });
  if (error)
    throw new FoundationVerificationError(
      error.code === "42501" ? 403 : error.code === "PT409" ? 409 : 503,
      "Your evidence claim is unavailable or changed"
    );
  const metadata = foundationEvidenceMetadataSchema.parse(data);
  if (metadata.case_id !== input.case_id || metadata.version !== expectedVersion)
    throw new FoundationVerificationError(409);
  if (!metadata.artifacts.some((item) => item.artifact_id === artifactId))
    throw new FoundationVerificationError(403);
}
/** The ID number of an encrypted receipt (identity-number-v1, bound to its
 * owner); throws FoundationVerificationError(503) when it cannot be read. */
export function decryptIdentityNumber(ownerId: string, number: z.infer<typeof encryptedNumber>) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    secret("ID_ENCRYPTION_KEY"),
    Buffer.from(number.iv, "hex"),
    { authTagLength: 16 }
  );
  decipher.setAAD(Buffer.from(`${ownerId}:id_doc`, "utf8"));
  decipher.setAuthTag(Buffer.from(number.tag, "hex"));
  const value = Buffer.concat([
    decipher.update(Buffer.from(number.ciphertext, "hex")),
    decipher.final(),
  ]).toString("utf8");
  if (!/^\d{13}$/.test(value)) throw new FoundationVerificationError(503);
  return value;
}
export async function readFoundationReviewContext(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  value: unknown
) {
  const input = reviewRequest.parse(value);
  const context = await readRepresentedIdentityContext(api, input);
  await authorisedMetadata(api, input, context.id_artifact_id, context.case_version);
  const lookup = await service.rpc("evidence_review_object", {
    p_case: input.case_id,
    p_artifact: context.id_artifact_id,
  });
  if (lookup.error) throw new FoundationVerificationError(409);
  const artifact = objectInfo.parse(lookup.data),
    number = artifact.encrypted_number;
  if (
    artifact.artifact_id !== context.id_artifact_id ||
    !artifact.object_key.startsWith(`evidence/${input.case_id}/`)
  )
    throw new FoundationVerificationError(503);
  const claimedNumber = decryptIdentityNumber(artifact.owner_id, number);
  const fresh = await readRepresentedIdentityContext(api, input);
  if (fresh.case_version !== context.case_version || fresh.submission_id !== context.submission_id)
    throw new FoundationVerificationError(409);
  await authorisedMetadata(api, input, context.id_artifact_id, context.case_version);
  return { ...context, claimed_number: claimedNumber, claimed_names: artifact.claimed_names };
}
export async function readFoundationEvidenceBytes(
  api: FoundationAuthenticatedApi,
  service: FoundationServiceApi,
  value: unknown,
  artifactId: string
) {
  const input = reviewRequest.parse(value);
  z.uuid().parse(artifactId);
  const context = await readRepresentedIdentityContext(api, input);
  if (![context.id_artifact_id, context.selfie_artifact_id].includes(artifactId))
    throw new FoundationVerificationError(403);
  const lookup = await service.rpc("evidence_review_object", {
    p_case: input.case_id,
    p_artifact: artifactId,
  });
  if (lookup.error) throw new FoundationVerificationError(409);
  const artifact = objectInfo.parse(lookup.data);
  if (
    artifact.artifact_id !== artifactId ||
    !artifact.object_key.startsWith(`evidence/${input.case_id}/`)
  )
    throw new FoundationVerificationError(503);
  const stored = await getR2ObjectBytes(
    process.env.R2_PRIVATE_BUCKET || "verifymzansi-private",
    artifact.object_key
  );
  if (
    !stored ||
    stored.bytes.length !== artifact.size_bytes ||
    createHash("sha256").update(stored.bytes).digest("hex") !== artifact.sha256
  )
    throw new FoundationVerificationError(503);
  const bytes = await decryptData(Buffer.from(stored.bytes));
  const mime = detectMimeFromMagicBytes(bytes);
  if (!mime || !(isReencodableImageType(mime) || mime === "application/pdf"))
    throw new FoundationVerificationError(503);
  if (artifactId === context.selfie_artifact_id && mime === "application/pdf")
    throw new FoundationVerificationError(503);
  await authorisedMetadata(api, input, artifactId, context.case_version);
  const fresh = await readRepresentedIdentityContext(api, input);
  if (fresh.case_version !== context.case_version || fresh.submission_id !== context.submission_id)
    throw new FoundationVerificationError(409);
  return { bytes: new Uint8Array(bytes).buffer, mime };
}
