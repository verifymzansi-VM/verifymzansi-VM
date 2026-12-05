import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createFoundationServiceApi } from "./service-api";
import {
  key,
  readStoredEvidence,
  protectBusinessEvidenceRoute,
  sha,
  storeBusinessEvidence,
} from "./business-evidence-route";
import { FoundationStaffCommandError, settleStaffCommand } from "./staff-command";
import { readBoundedRequestFormData } from "../utils/request-body";
import { detectMimeFromMagicBytes } from "../utils/file-validation";
import { ImageReencodeError, isReencodableImageType, reencodeImage } from "../utils/image-reencode";
import { scanForMalware } from "../utils/malware-scan";
import { recordImagesTransformations } from "../media/images-allowance";
import { evidenceViewResponse } from "../services/evidence-serving";
import { MAX_FILE_SIZE_BYTES } from "../validations/verification";

// An institution registers itself (checklist item 88): name, type, website,
// official email and one letter on letterhead naming the representative and
// giving written permission to show the logo. The letter is private evidence,
// stored encrypted as a CIPC document is; staff open it from the
// Registrations waiting tab.
const LETTER_MIME = ["application/pdf", "image/jpeg", "image/png"] as const;
// The verification upload limit (5 MB).
const MAX_LETTER_BYTES = MAX_FILE_SIZE_BYTES;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const fields = z.strictObject({
  name: z.string().trim().min(2).max(160),
  type: z.enum([
    "chamber_of_commerce",
    "professional_body",
    "business_association",
    "tourism_association",
  ]),
  website: z
    .string()
    .trim()
    .max(300)
    .transform((v) => {
      if (v === "") return v;
      try {
        const parsed = new URL(v);
        if (parsed.protocol !== "https:") return v;
        return `https://${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname === "/" && !v.endsWith("/") ? "" : parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch {
        return v;
      }
    })
    .refine((v) => v === "" || /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(v)),
  officialEmail: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
const reserved = z.strictObject({
  registration_id: z.uuid(),
  case_id: z.uuid(),
  artifact_id: z.uuid(),
  owner_id: z.uuid(),
  completed: z.boolean(),
});

/** POST /api/organisations/register: the form and its letter (multipart). */
export function registerInstitution(request: NextRequest) {
  return protectBusinessEvidenceRoute(request, "organisation:apply", true, async ({ api }) => {
    const form = await readBoundedRequestFormData(request, MAX_LETTER_BYTES + 64 * 1024);
    const allowed = ["name", "type", "website", "officialEmail", "letter"];
    if ([...form.keys()].some((name) => !allowed.includes(name) || form.getAll(name).length !== 1))
      return NextResponse.json({ error: "Check the registration details." }, { status: 400 });
    const v = fields.parse({
      name: form.get("name"),
      type: form.get("type"),
      website: form.get("website") ?? "",
      officialEmail: form.get("officialEmail"),
    });
    const letter = form.get("letter");
    if (!(letter instanceof File) || letter.size === 0 || letter.size > MAX_LETTER_BYTES)
      return NextResponse.json(
        { error: "Add the letter on letterhead (PDF, JPEG or PNG, up to 5 MB)." },
        { status: 400 }
      );
    let bytes = Buffer.from(await letter.arrayBuffer());
    const mime = detectMimeFromMagicBytes(bytes);
    if (!mime || !(LETTER_MIME as readonly string[]).includes(mime))
      return NextResponse.json(
        { error: "The letter must be a PDF, JPEG or PNG file." },
        { status: 415 }
      );
    const scan = scanForMalware(bytes, mime);
    if (!scan.safe) {
      if (mime === "application/pdf") {
        return NextResponse.json(
          {
            error: "This PDF contains active content and cannot be uploaded.",
            code: "active_pdf",
          },
          { status: 422 }
        );
      }
      return NextResponse.json(
        { error: "The letter file could not be accepted." },
        { status: 400 }
      );
    }
    if (isReencodableImageType(mime)) {
      try {
        const reencoded = await reencodeImage(bytes, mime);
        await recordImagesTransformations(1);
        bytes = Buffer.from(reencoded);
      } catch (error) {
        return error instanceof ImageReencodeError && error.code === "undecodable"
          ? NextResponse.json({ error: "This photo could not be read." }, { status: 400 })
          : NextResponse.json(
              { error: "Photo processing is busy. Please try again shortly." },
              { status: 503 }
            );
      }
    }
    const receipt = await settleStaffCommand(
      api.rpc(
        "register_institution",
        {
          p_name: v.name,
          p_type: v.type,
          p_website: v.website,
          p_official_email: v.officialEmail,
          p_letter_digest: sha(bytes),
          p_letter_mime: mime,
        },
        { get: false }
      ),
      reserved
    );
    await storeBusinessEvidence(
      {
        artifact_id: receipt.artifact_id,
        owner_id: receipt.owner_id,
        completed: receipt.completed,
      },
      receipt.case_id,
      bytes,
      "registration"
    );
    return NextResponse.json({ success: true, data: { registrationId: receipt.registration_id } });
  });
}

/** GET /api/admin/organisations/registrations/[id]/letter: staff open the letter. */
export function readRegistrationLetter(request: NextRequest, id: string) {
  return protectBusinessEvidenceRoute(request, "admin:evidence:view", false, async ({ api }) => {
    const registration = z.uuid().parse(id);
    const scope = await settleStaffCommand(
      api.rpc("authorize_registration_letter", { p_registration: registration }, { get: false }),
      z.strictObject({
        registration_id: z.literal(registration),
        case_id: z.uuid(),
        artifact_id: z.uuid(),
        mime: z.enum(LETTER_MIME),
      })
    );
    const object = await settleStaffCommand(
      createFoundationServiceApi().rpc(
        "registration_letter_object",
        { p_registration: registration },
        { get: false }
      ),
      z
        .strictObject({
          object_key: key,
          sha256: digest,
          content_sha256: digest,
          size_bytes: z.number().int().positive().max(20000000),
          mime: z.enum(LETTER_MIME),
        })
        .nullable()
    );
    if (!object) throw new FoundationStaffCommandError(404, "This letter is no longer available.");
    const bytes = await readStoredEvidence(object, scope.case_id);
    return evidenceViewResponse(bytes);
  });
}
