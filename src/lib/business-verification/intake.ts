import crypto from "crypto";

import { parseRegisteredOffice, type RegisteredOffice } from "@/lib/cipc/address";
import { parseCipcText, type ParsedCipcDocument } from "@/lib/cipc/parse";
import type { PdfStructure } from "@/lib/cipc/pdf";
import { OffloadUnavailableError, readPdf } from "@/lib/offload/client";
import { getIdNumberHmacSecret, hmacIdNumber } from "@/lib/services/id-number-hmac";
import { validateBufferIntegrity } from "@/lib/utils/file-validation";
import {
  ImageReencodeError,
  isReencodableImageType,
  reencodeImage,
} from "@/lib/utils/image-reencode";
import { recordImagesTransformations } from "@/lib/media/images-allowance";
import { createLogger } from "@/lib/utils/logger";
import { scanForMalware } from "@/lib/utils/malware-scan";

const log = createLogger("CipcIntake");

const CIPC_ACCEPTED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const CIPC_MAX_FILE_BYTES = 5 * 1024 * 1024;

/** SA ID numbers (13 digits, optionally spaced 6-4-3) are never stored as text. */
export function maskIdNumbers(text: string): string {
  return text.replace(/(?<!\d)\d{6}\s?\d{4}\s?\d{3}(?!\d)/g, "[ID number]");
}

/** A director as stored: never the raw ID number, only its HMAC. */
export type StoredDirector = {
  name: string;
  role: string | null;
  appointedOn: string | null;
  hasSaId: boolean;
  idHmac: string | null;
};

/** Parsed document safe to persist (no raw ID numbers). */
export type StoredParse = Omit<ParsedCipcDocument, "directors"> & { directors: StoredDirector[] };

export type CipcFile = {
  bytes: Uint8Array;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  isPdf: boolean;
  activeContent: string | null;
  structure: PdfStructure | null;
  parsed: ParsedCipcDocument | null;
  stored: StoredParse | null;
  directorIdHmacs: string[];
  directorsWithoutSaId: number;
  office: RegisteredOffice | null;
  /** Plain text for staff when the file is quarantined. */
  extractedText: string | null;
};

export type IntakeError = { error: string; code: string; status: number };

export function isIntakeError(value: CipcFile | IntakeError): value is IntakeError {
  return "error" in value;
}

/** Photos are stored re-encoded: only pixels, no metadata or hidden bytes. */
async function reencodePhoto(bytes: Uint8Array, mime: string): Promise<Uint8Array | IntakeError> {
  try {
    if (!isReencodableImageType(mime)) {
      throw new ImageReencodeError("undecodable", `Unsupported image type ${mime}`);
    }
    const reencoded = await reencodeImage(bytes, mime);
    await recordImagesTransformations(1);
    return reencoded;
  } catch (error) {
    log.warn("Photo re-encode refused upload", {
      error: error instanceof Error ? error.message : String(error),
    });
    return error instanceof ImageReencodeError && error.code === "undecodable"
      ? { error: "This photo could not be read.", code: "unreadable_image", status: 400 }
      : {
          error: "Photo processing is busy. Please try again shortly.",
          code: "image_processing_unavailable",
          status: 503,
        };
  }
}

function storedParse(parsed: ParsedCipcDocument, secret: string | null): StoredParse {
  return {
    ...parsed,
    directors: parsed.directors.map((d) => ({
      name: d.name,
      role: d.role,
      appointedOn: d.appointedOn,
      hasSaId: d.idNumber !== null,
      idHmac: d.idNumber && secret ? hmacIdNumber(d.idNumber, secret) : null,
    })),
  };
}

/**
 * Reads an uploaded CIPC document. Size and file-type limits are upload
 * errors; everything else about the content becomes evidence for staff.
 * Owners must send the PDF itself (`pdfOnly`): photos and scans can't be
 * checked for edits. Staff visit photos and message attachments may be images.
 */
export async function readCipcFile(
  file: File,
  { pdfOnly = false, identityOnly = false }: { pdfOnly?: boolean; identityOnly?: boolean } = {}
): Promise<CipcFile | IntakeError> {
  if (file.size <= 0) return { error: "The file is empty.", code: "empty_file", status: 400 };
  if (file.size > CIPC_MAX_FILE_BYTES) {
    return { error: "Files can be up to 5 MB.", code: "file_too_large", status: 413 };
  }

  const raw = new Uint8Array(await file.arrayBuffer());
  const integrity = validateBufferIntegrity(raw, file.type);
  const mime = integrity.detectedMime;
  if (!mime || !CIPC_ACCEPTED_TYPES.includes(mime)) {
    return {
      error: "Upload a PDF or a photo (JPEG, PNG or WebP).",
      code: "unsupported_file",
      status: 400,
    };
  }

  const isPdf = mime === "application/pdf";
  if (pdfOnly && !isPdf) {
    return {
      error: "Upload the PDF you got from CIPC. Photos and scans can't be checked.",
      code: "pdf_required",
      status: 400,
    };
  }
  const scan = scanForMalware(raw, mime);
  const activeContent = scan.safe ? null : (scan.threat ?? "unknown");
  // Standalone identity files are scanned, but never sent to the text reader.
  const bytes = isPdf ? raw : await reencodePhoto(raw, mime);
  if (!(bytes instanceof Uint8Array)) return bytes;

  let extracted: Awaited<ReturnType<typeof readPdf>> = null;
  if (isPdf && !identityOnly) {
    try {
      extracted = await readPdf(raw);
    } catch (error) {
      if (!(error instanceof OffloadUnavailableError)) throw error;
      // Never screen a PDF without its checks: ask for the upload again later.
      log.warn("PDF reader unavailable", { error: error.message });
      return {
        error: "Document checking is busy. Please try again shortly.",
        code: "document_processing_unavailable",
        status: 503,
      };
    }
  }
  const parsed = extracted?.structure.hasTextLayer ? parseCipcText(extracted.items) : null;

  const secret = identityOnly ? null : getIdNumberHmacSecret();
  if (!secret && parsed?.directors.length) {
    log.error("HMAC_SECRET unavailable — director ID matching disabled for this upload");
  }
  const stored = parsed ? storedParse(parsed, secret) : null;

  return {
    bytes,
    contentType: mime,
    sizeBytes: bytes.length,
    sha256: crypto.createHash("sha256").update(raw).digest("hex"),
    isPdf,
    activeContent,
    structure: extracted?.structure ?? null,
    parsed,
    stored,
    directorIdHmacs: stored?.directors.flatMap((d) => (d.idHmac ? [d.idHmac] : [])) ?? [],
    directorsWithoutSaId: stored?.directors.filter((d) => !d.hasSaId).length ?? 0,
    office: parsed?.registeredOfficeLines.length
      ? parseRegisteredOffice(parsed.registeredOfficeLines)
      : null,
    extractedText:
      activeContent && extracted
        ? maskIdNumbers(extracted.items.map((i) => i.text).join("\n")).slice(0, 20000)
        : null,
  };
}
