"use client";

import { privateRequest } from "@/lib/verification/private-request";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  IdCard,
  Loader2,
  MailCheck,
  MapPin,
  MessageSquareText,
  Navigation,
  ScanFace,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Header } from "@/components/layout/header";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import {
  VerificationProgress,
  type VerificationReviewState,
} from "@/components/trust/verification-progress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  validateSaIdChecksum,
  extractDobFromSaId,
  extractGenderFromSaId,
  isUnder18FromSaId,
} from "@/lib/utils/sa-id-validation";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { sanitizeReturnUrl } from "@/lib/utils/navigation";
import { formatPhone } from "@/lib/utils/format";
import type {
  VerificationStepType,
  VerificationStatus,
  AccountVerificationStatus,
} from "@/types/enums";
import {
  VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_CODE,
  VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_MESSAGE,
  isVerificationEmailConfirmationRequired,
} from "@/lib/constants/verification-email-confirmation";
import { LocationSelector } from "@/components/ui/location-selector";
import { CameraCapture } from "@/components/ui/camera-capture";
import { isValidSaPhone, sanitizeSaPhoneInput } from "@/lib/utils/phone";
import { identityCheckView } from "@/lib/verification/identity-check-view";
import { IDENTITY_REVIEW_CONSENT_VERSION } from "@/lib/verification/identity-check-consent";
import {
  AutomaticCheckFallbackNote,
  IndependentCheckApproved,
  IndependentCheckChecking,
  IndependentCheckDeclined,
  IndependentCheckFrame,
  IndependentCheckLoading,
  IndependentCheckReadFailed,
  IndependentCheckStart,
  IndependentCheckWithStaff,
  StaffReviewConsent,
  readReloadChoice,
  useCheckDocument,
  useIdentityCheck,
  useIdentityCheckPolling,
} from "./independent-check";
import {
  FieldGroupHeading,
  HelpLinkCard,
  OverallStatusPill,
  PrivacyPanel,
  StatusCallout,
  StepActions,
  StepCard,
  WhatHappensNextPanel,
  type CalloutTone,
  type OverallVerificationState,
} from "./verification-ui";
import { VerificationHub, type HubIdState } from "./verification-hub";
import {
  ContinueOnPhonePanel,
  type HandoffCodeCache,
  type HandoffDetails,
} from "./continue-on-phone";

type WizardStep = "phone" | "id_doc" | "selfie" | "location" | "complete";
type UploadReceipt = { name: string; uploadedAtIso: string | null };
type StepStatusEntry = {
  step_type: VerificationStepType;
  status: VerificationStatus;
  reviewed_at?: string | null;
  reason_code?: string | null;
  reason_note?: string | null;
  risk_level?: string | null;
  submitted_at?: string | null;
  location_method?: string | null;
  location_province?: string | null;
  location_city?: string | null;
  location_town?: string | null;
};

const REVIEWABLE_STEP_ORDER: VerificationStepType[] = ["phone", "id_doc", "selfie", "location"];
const STEP_STATUS_PRIORITY: Record<VerificationStatus, number> = {
  rejected: 4,
  needs_resubmission: 3,
  approved: 2,
  pending: 1,
};

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const ALLOWED_DOC_TYPES = [...ALLOWED_IMAGE_TYPES, "application/pdf"];
const OTP_RESEND_COOLDOWN_SECONDS = 30;
const OTP_EXPIRY_SECONDS = 300; // 5 minutes
const EMAIL_CONFIRMATION_BLOCKER_DESCRIPTION =
  "Check your inbox for the confirmation link, then return here to continue. You can still verify your phone while waiting.";
const VERIFICATION_TEMPORARILY_UNAVAILABLE_DESCRIPTION =
  "Verification is temporarily unavailable right now. Please try again later.";

type VerificationApiResponse = {
  success?: boolean;
  preview?: boolean;
  persisted?: boolean;
  warning?: string;
  verified?: boolean;
  stepStatus?: VerificationStatus;
  confidence?: string;
  resolvedProvince?: string | null;
  resolvedCity?: string | null;
  mismatch?: {
    province: boolean;
    city: boolean;
  } | null;
  error?: string;
  code?: string;
  detail?: string;
  retryAfter?: number;
  requestId?: string;
};

type OtpSendResponse = VerificationApiResponse;

/** One short reassurance line per step. */
const STEP_WHY: Record<Exclude<WizardStep, "complete">, string> = {
  phone: "We'll SMS you a 6-digit code to confirm it's you.",
  id_doc: "Encrypted, and never shown publicly.",
  selfie: "Matched to your ID photo. Only our review team sees it.",
  location: "Province and city only, never your street address.",
};

/** Human labels for step rows (never show raw enum keys like "id_doc"). */
const STEP_DISPLAY_LABELS: Record<VerificationStepType, string> = {
  phone: "Phone",
  id_doc: "ID document",
  selfie: "Selfie",
  location: "Your area",
};

const SA_MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

class SubmissionError extends Error {
  code?: string;
  requestId?: string;
  retryable: boolean;

  constructor(message: string, code?: string, requestId?: string, retryable = false) {
    super(message);
    this.name = "SubmissionError";
    this.code = code;
    this.requestId = requestId;
    this.retryable = retryable;
  }
}

function appendRequestId(message: string, requestId?: string): string {
  if (!requestId) return message;
  return `${message} Ref: ${requestId}`;
}

function mapUploadFailureMessage(label: string, error: unknown, code?: string): string {
  const normalizedLabel = label.charAt(0).toUpperCase() + label.slice(1);

  switch (code) {
    case "kyc_v2_disabled":
      return "Verification is temporarily unavailable. Please try again later.";
    case "storage_unavailable":
    case "storage_failed":
      return `${normalizedLabel} can't be sent right now. Please try again in a moment.`;
    case "config_missing":
      return `${normalizedLabel} can't be sent because secure verification storage is not configured.`;
    case "encryption_failed":
      return `${normalizedLabel} could not be encrypted securely. Please contact support.`;
    case "artifact_record_failed":
      return `${normalizedLabel} reached us but could not be recorded. Please retry.`;
    case VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_CODE:
      return VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_MESSAGE;
    default: {
      const message = error instanceof Error ? error.message : String(error ?? "").trim();
      if (!message) {
        return `Your ${label} wasn't sent.`;
      }
      if (/^not found$/i.test(message)) {
        return "Verification is temporarily unavailable. Please try again later.";
      }
      if (/failed to upload document/i.test(message)) {
        return `Your ${label} wasn't sent. Please try again.`;
      }
      return message;
    }
  }
}

/** Map rejection reason codes to human-readable guidance. */
const REJECTION_GUIDANCE: Record<string, string> = {
  blurry_image: "Image too blurry. Retake in good lighting with a steady hand.",
  mismatch: "Details don't match your document. Check your name and ID number.",
  expired_document: "Document expired. Use a valid, unexpired document.",
  incomplete_info: "Document cut off. Retake showing all edges clearly.",
  fraudulent: "Submission could not be verified. Contact support if this is an error.",
  wrong_document_type: "Wrong document type. Photograph an SA ID card or ID book.",
  not_sa_document: "Only SA documents accepted. Photograph an SA ID card or ID book.",
  location_mismatch: "Confirm your province and city manually, then save your location.",
  high_risk_override: "Flagged for admin review. No action needed from you.",
  other: "Needs attention. See the admin note above for instructions.",
  insufficient_face_visibility:
    "Face not visible. Retake without sunglasses or hats, facing camera.",
};

function formatReasonCode(reasonCode: string | null | undefined): string | null {
  if (!reasonCode) return null;
  return (
    REJECTION_GUIDANCE[reasonCode] ??
    reasonCode
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

function formatStatusLabel(status: VerificationStatus): string {
  switch (status) {
    case "approved":
      return "Approved";
    case "pending":
      return "Pending review";
    case "rejected":
      return "Not accepted";
    case "needs_resubmission":
      return "Needs resubmission";
    default:
      return status;
  }
}

function getStepLabel(stepType: VerificationStepType): string {
  switch (stepType) {
    case "id_doc":
      return "ID document";
    case "selfie":
      return "selfie";
    case "location":
      return "your area";
    case "phone":
      return "phone";
    default:
      return stepType;
  }
}

function getFallbackRejectionReason(stepType: VerificationStepType): string {
  switch (stepType) {
    case "id_doc":
      return "Your ID document was not accepted. Take a clear photo showing the full document and all details.";
    case "selfie":
      return "Your selfie was not accepted. Retake a clear selfie with your face fully visible.";
    case "location":
      return "Your area needs another look. Confirm your province and city, then save again.";
    case "phone":
      return "Your phone verification was not accepted. Please verify your number again.";
    default:
      return "This verification step was not accepted. Please submit it again.";
  }
}

function getStepStatusDetail(entry: StepStatusEntry | null | undefined): string | null {
  if (!entry) return null;
  if (entry.reason_note) return entry.reason_note;
  if (entry.reason_code) return `Reason: ${formatReasonCode(entry.reason_code)}`;
  if (entry.status === "rejected" || entry.status === "needs_resubmission") {
    return getFallbackRejectionReason(entry.step_type);
  }
  return null;
}

function getStatusTone(status: VerificationStatus): CalloutTone {
  switch (status) {
    case "approved":
      return "success";
    case "pending":
      return "pending";
    case "rejected":
    case "needs_resubmission":
      return "attention";
    default:
      return "neutral";
  }
}

const STATUS_CHIP_CLASSES: Record<VerificationStatus, string> = {
  approved: "bg-meaning-ok/10 text-meaning-ok ring-meaning-ok/30",
  pending:
    "bg-brand-gold-50 text-meaning-star ring-brand-gold-400/40 dark:bg-brand-gold-400/10 dark:ring-brand-gold-400/25",
  rejected:
    "bg-brand-red-50 text-destructive ring-brand-red-600/20 dark:bg-brand-red-500/10 dark:ring-brand-red-400/25",
  needs_resubmission:
    "bg-brand-red-50 text-destructive ring-brand-red-600/20 dark:bg-brand-red-500/10 dark:ring-brand-red-400/25",
};

function shouldReplaceStepStatus(
  current: VerificationStatus | undefined,
  next: VerificationStatus
) {
  return !current || STEP_STATUS_PRIORITY[next] > STEP_STATUS_PRIORITY[current];
}

function buildStepStatusMap(statusSteps: StepStatusEntry[]) {
  const stepStatusMap = new Map<VerificationStepType, VerificationStatus>();

  for (const entry of statusSteps) {
    if (shouldReplaceStepStatus(stepStatusMap.get(entry.step_type), entry.status)) {
      stepStatusMap.set(entry.step_type, entry.status);
    }
  }

  return stepStatusMap;
}

function buildServerStepMap(statusSteps: StepStatusEntry[]) {
  const stepStatusMap = new Map<VerificationStepType, StepStatusEntry>();

  for (const entry of statusSteps) {
    if (shouldReplaceStepStatus(stepStatusMap.get(entry.step_type)?.status, entry.status)) {
      stepStatusMap.set(entry.step_type, entry);
    }
  }

  return stepStatusMap;
}

function areAllReviewStepsSubmitted(statusSteps: StepStatusEntry[]) {
  const stepStatusMap = buildStepStatusMap(statusSteps);

  return REVIEWABLE_STEP_ORDER.every((stepType) => {
    const status = stepStatusMap.get(stepType);
    return status === "approved" || (stepType !== "location" && status === "pending");
  });
}

function getInitialWizardStep({
  statusSteps,
  phoneDone,
  allSubmitted,
  accountVerificationStatus,
}: {
  statusSteps: StepStatusEntry[];
  phoneDone: boolean;
  allSubmitted: boolean;
  accountVerificationStatus: AccountVerificationStatus | null;
}): WizardStep {
  const stepStatusMap = buildStepStatusMap(statusSteps);
  const needsAttention = REVIEWABLE_STEP_ORDER.find((stepType) => {
    const status = stepStatusMap.get(stepType);
    return status === "rejected" || status === "needs_resubmission";
  });

  if (needsAttention) {
    return needsAttention;
  }

  if (accountVerificationStatus === "verified") {
    return "complete";
  }

  if (
    phoneDone &&
    stepStatusMap.get("location") === "pending" &&
    (["id_doc", "selfie"] as const).every((stepType) =>
      ["approved", "pending"].includes(stepStatusMap.get(stepType) ?? "")
    )
  ) {
    return "location";
  }

  if (phoneDone && allSubmitted) {
    return "complete";
  }

  const nonPhoneSubmitted = REVIEWABLE_STEP_ORDER.filter((stepType) => stepType !== "phone").every(
    (stepType) => {
      const status = stepStatusMap.get(stepType);
      return status === "approved" || status === "pending";
    }
  );

  if (
    phoneDone &&
    nonPhoneSubmitted &&
    (allSubmitted || accountVerificationStatus === "pending_review")
  ) {
    return "complete";
  }

  if (!phoneDone) {
    return "phone";
  }

  const nextMissing = REVIEWABLE_STEP_ORDER.find((stepType) => {
    if (stepType === "phone") return false;
    return !stepStatusMap.has(stepType);
  });

  return nextMissing ?? "complete";
}

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** HH:mm in South African time, identical on every device (no Intl/locale APIs). */
function formatUploadedTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  const sast = new Date(date.getTime() + SAST_OFFSET_MS);
  const hours = String(sast.getUTCHours()).padStart(2, "0");
  const minutes = String(sast.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}
function uploadTimestampLabel(value: string | null): string {
  const time = value ? formatUploadedTime(value) : "";
  return time ? `Sent at ${time}` : "Time not recorded";
}

/** Date of birth from the ID digits (a UTC-midnight Date), read in UTC so it never shifts a day. */
function formatDateOfBirth(date: Date): string {
  return `${date.getUTCDate()} ${SA_MONTHS_LONG[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function formatLocationSummary(
  town?: string | null,
  city?: string | null,
  province?: string | null
): string {
  return [town, city, province].filter(Boolean).join(", ");
}

function validateFile(file: File | null, allowPdf = false): string | null {
  if (!file) return "Please select a file";
  if (file.size === 0) return "Selected file is empty";
  if (file.size > MAX_FILE_SIZE_BYTES) return "File must be under 5MB";
  const allowedTypes = allowPdf ? ALLOWED_DOC_TYPES : ALLOWED_IMAGE_TYPES;
  if (!allowedTypes.includes(file.type)) {
    return allowPdf ? "Use JPG, PNG, WebP, or PDF" : "Use JPG, PNG, or WebP";
  }
  return null;
}

function getCompletionCtaLabel(completionHref: string): string {
  if (completionHref === "/dashboard") {
    return "Go to dashboard";
  }

  if (completionHref.startsWith("/post/")) {
    return "Return to posting";
  }

  return "Continue where you left off";
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes === 0) {
    return `${seconds}s`;
  }

  if (seconds === 0) {
    return `${minutes}m`;
  }

  return `${minutes}m ${seconds}s`;
}

/** A capture token for a camera that starts now (sent with its photo). */
async function requestCaptureToken(kind: "id_front" | "selfie"): Promise<string | null> {
  const response = await fetch("/api/verification/capture-token", {
    ...privateRequest,
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ kind }),
  });
  const payload = (await response.json().catch(() => ({}))) as { token?: string };
  return response.ok && typeof payload.token === "string" ? payload.token : null;
}

/** The hint shown under a code that was sent. */
function otpDeliveryHint(formattedPhone: string): string {
  return `SMS delivery can take up to 60 seconds. If nothing arrives, confirm ${formattedPhone} and resend once the timer ends.`;
}

/** Tries to read the steps again after an automatic check's result. */
const STEP_READ_TRIES = 3;

export default function VerificationPage() {
  const [step, setStep] = useState<WizardStep>("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [otpRetryAfterSeconds, setOtpRetryAfterSeconds] = useState(0);
  const [otpExpirySeconds, setOtpExpirySeconds] = useState(0);
  const [otpSupportMessage, setOtpSupportMessage] = useState<string | null>(null);
  // Errors show under the field they are about, never as an easily missed
  // corner toast. A wait for a rate limit stays until it is over.
  const [phoneError, setPhoneError] = useState<{ message: string; rateLimited: boolean } | null>(
    null
  );
  const [otpError, setOtpError] = useState<string | null>(null);
  // A "too many attempts" message stops showing once its wait is over.
  const shownPhoneError = phoneError?.rateLimited && otpRetryAfterSeconds === 0 ? null : phoneError;
  const [emailConfirmationRequired, setEmailConfirmationRequired] = useState(false);
  const [verificationUnavailable, setVerificationUnavailable] = useState(false);

  const [idNumber, setIdNumber] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  // Name errors wait until the member has left the field, so a fresh form is not shouting.
  const [nameFieldsTouched, setNameFieldsTouched] = useState({ first: false, last: false });
  const [idFile, setIdFile] = useState<File | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  // Photos are taken with the camera on this page only (no file or gallery upload).
  const [takingId, setTakingId] = useState(false);
  const [idReviewing, setIdReviewing] = useState(false);
  // "Continue on your phone" for the ID step (with the typed details) or the selfie.
  const [handoff, setHandoff] = useState<{
    step: "id_doc" | "selfie";
    details: HandoffDetails;
  } | null>(null);
  // The last phone code made on this page (reused after Back; gone with the page).
  const handoffCodesRef: HandoffCodeCache = useRef<HandoffCodeCache["current"]>(null);
  const [selfieLivenessPassed, setSelfieLivenessPassed] = useState(false);
  // Capture tokens issued when each camera started (sent with the photo).
  const [idCaptureToken, setIdCaptureToken] = useState<string | null>(null);
  const [selfieCaptureToken, setSelfieCaptureToken] = useState<string | null>(null);
  // The member's consent for staff to compare the selfie with the ID photo,
  // sent with the ID photo or the phone link (owner decision Q22).
  const [reviewConsent, setReviewConsent] = useState(false);
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");

  // Status-driven state
  const [_sessionLoading, setSessionLoading] = useState(true);
  const [serverSteps, setServerSteps] = useState<StepStatusEntry[]>([]);
  const [accountVerificationStatus, setAccountVerificationStatus] =
    useState<AccountVerificationStatus | null>(null);

  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationDetectionMessage, setLocationDetectionMessage] = useState("");

  // Manual location state
  const [manualSubmitted, setManualSubmitted] = useState(false);
  const [manualSubmitting, setManualSubmitting] = useState(false);

  // SA ID validation feedback
  const [idDob, setIdDob] = useState<string | null>(null);
  const [idGender, setIdGender] = useState<string | null>(null);
  const [idChecksumValid, setIdChecksumValid] = useState<boolean | null>(null);
  const [idAgeError, setIdAgeError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isUploadingId, setIsUploadingId] = useState(false);
  const [isUploadingSelfie, setIsUploadingSelfie] = useState(false);
  const [completedSteps, setCompletedSteps] = useState<VerificationStepType[]>([]);
  const [uploadReceipts, setUploadReceipts] = useState<{
    id_doc?: UploadReceipt;
    selfie?: UploadReceipt;
  }>({});

  const { toast } = useToast();
  const searchParams = useSearchParams();
  const formattedPhone = useMemo(() => formatPhone(phone), [phone]);
  const rawReturnUrl = searchParams.get("returnUrl");
  const completionHref = useMemo(
    () => (rawReturnUrl ? sanitizeReturnUrl(rawReturnUrl) : "/dashboard"),
    [rawReturnUrl]
  );

  const idFileError = validateFile(idFile, false);
  const selfieFileError = validateFile(selfieFile);
  const normalizedFirstName = firstName.trim();
  const normalizedLastName = lastName.trim();
  const firstNameError =
    normalizedFirstName.length === 0
      ? "First name as shown on your ID is required"
      : normalizedFirstName.length > 100
        ? "First name cannot exceed 100 characters"
        : null;
  const lastNameError =
    normalizedLastName.length === 0
      ? "Surname as shown on your ID is required"
      : normalizedLastName.length > 100
        ? "Surname cannot exceed 100 characters"
        : null;
  const showFirstNameError = Boolean(
    firstNameError && (nameFieldsTouched.first || normalizedFirstName.length > 0)
  );
  const showLastNameError = Boolean(
    lastNameError && (nameFieldsTouched.last || normalizedLastName.length > 0)
  );
  const isPhoneValid = isValidSaPhone(phone);
  const isOtpValid = otp.length === 6;
  const detailsReady =
    /^\d{13}$/.test(idNumber) &&
    !idAgeError &&
    idChecksumValid !== false &&
    !firstNameError &&
    !lastNameError;
  const isSelfieFormReady = !selfieFileError;
  const serverStepMap = useMemo(() => buildServerStepMap(serverSteps), [serverSteps]);
  // The independent ID check (automatic ID checks plan, section 3): read when the ID step
  // opens. On the Manual setting the view stays "manual", today's camera route.
  const identityCheck = useIdentityCheck(step === "id_doc");
  const [checkFinished, setCheckFinished] = useState(false);
  // Kept across the one reload of useCheckDocument.
  const [checkTryAgain, setCheckTryAgain] = useState(readReloadChoice);
  const [verifiedNames, setVerifiedNames] = useState<{
    full: string;
    public: string | null;
  } | null>(null);
  // A result of the latest check (its id and status), and the result the
  // steps were last read again for (see the effect below).
  const latestCheck = identityCheck.availability?.check;
  const checkResult =
    latestCheck && ["approved", "with_staff", "declined"].includes(latestCheck.status)
      ? `${latestCheck.id}:${latestCheck.status}`
      : null;
  const [stepsReadFor, setStepsReadFor] = useState<string | null>(null);
  const idStepStatus = serverStepMap.get("id_doc")?.status;
  const checkView = identityCheckView(identityCheck.availability ?? null, {
    finished: checkFinished,
    tryAgain: checkTryAgain,
    // Only steps read after this result count: an older "sent back" must not
    // reopen Start while the new submission waits for staff.
    idStepSettled:
      checkResult !== null &&
      stepsReadFor === checkResult &&
      (idStepStatus === undefined ||
        idStepStatus === "rejected" ||
        idStepStatus === "needs_resubmission"),
    idStepApproved: idStepStatus === "approved",
  });
  const checkPolling = useIdentityCheckPolling(
    step === "id_doc" ? checkView : null,
    latestCheck?.id ?? null,
    identityCheck.refresh
  );
  // The check's frame needs this page loaded as a document (useCheckDocument).
  const checkDocument = useCheckDocument(
    step === "id_doc" && (checkView.kind === "start" || checkView.kind === "frame"),
    checkTryAgain
  );
  // What the ID step shows: a short loading line until the route is known (or
  // while the page loads itself again for the frame), Try again when the first
  // read failed, then the view.
  const idView =
    identityCheck.availability === undefined && identityCheck.failed
      ? { kind: "failed" as const }
      : identityCheck.availability === undefined || checkDocument !== "ready"
        ? { kind: "loading" as const, blocked: checkDocument === "blocked" }
        : checkView;
  const persistedPhoneVerified = ["approved", "pending"].includes(
    serverStepMap.get("phone")?.status ?? ""
  );
  const persistedIdUploaded = ["approved", "pending"].includes(
    serverStepMap.get("id_doc")?.status ?? ""
  );
  const persistedSelfieUploaded = ["approved", "pending"].includes(
    serverStepMap.get("selfie")?.status ?? ""
  );
  const isPhoneReady = phoneVerified || persistedPhoneVerified || completedSteps.includes("phone");
  const idSent = persistedIdUploaded || Boolean(uploadReceipts.id_doc);
  const selfieSent = persistedSelfieUploaded || Boolean(uploadReceipts.selfie);
  const isIdReady = idSent || (detailsReady && !idFileError);
  // Asked once, before the ID photo is sent; an ID photo already sent carries
  // its own recorded consent.
  const reviewConsentNeeded = !persistedIdUploaded && !uploadReceipts.id_doc;
  const isSelfieReady = selfieSent || isSelfieFormReady;
  const persistedLocationSubmitted = ["approved"].includes(
    serverStepMap.get("location")?.status ?? ""
  );
  const persistedLocationStep = serverStepMap.get("location");
  const locationSaved = persistedLocationSubmitted || manualSubmitted;
  const locationVerified = persistedLocationStep?.status === "approved" || manualSubmitted;
  const hasSelectedLocation = Boolean(province && city);
  const locationSummary = formatLocationSummary("", city, province);
  const allStepsResolved = useMemo(
    () =>
      REVIEWABLE_STEP_ORDER.every((stepType) => {
        const status = serverStepMap.get(stepType)?.status;
        return status === "approved" || status === "pending";
      }),
    [serverStepMap]
  );
  const reviewAttentionStep = useMemo(
    () =>
      REVIEWABLE_STEP_ORDER.find((stepType) => {
        const status = serverStepMap.get(stepType)?.status;
        return status === "rejected" || status === "needs_resubmission";
      }) ?? null,
    [serverStepMap]
  );
  const locationSubmissionLocked = locationSaved && !reviewAttentionStep;
  const verificationInAdminReview =
    !reviewAttentionStep &&
    accountVerificationStatus === "pending_review" &&
    allStepsResolved &&
    serverStepMap.get("location")?.status !== "pending";
  const verificationSubmissionBlocked =
    emailConfirmationRequired || verificationUnavailable || verificationInAdminReview;
  const showIdCamera =
    takingId && !idSent && !verificationSubmissionBlocked && idView.kind === "manual";
  const focusedCheck = (step === "id_doc" && idView.kind === "manual") || step === "selfie";
  const stepAnchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusedCheck) stepAnchor.current?.scrollIntoView?.({ block: "start" });
  }, [focusedCheck, step, showIdCamera, handoff]);
  const blockedSubmissionTitle = verificationInAdminReview
    ? "Verification already submitted"
    : "Confirm your email first";
  const blockedSubmissionDescription = verificationInAdminReview
    ? "Your verification is pending admin review. You can edit only if admin asks you to resubmit."
    : EMAIL_CONFIRMATION_BLOCKER_DESCRIPTION;

  const applyEmailConfirmationBlocker = useCallback((payload?: VerificationApiResponse | null) => {
    if (!isVerificationEmailConfirmationRequired(payload)) {
      return false;
    }

    setEmailConfirmationRequired(true);
    return true;
  }, []);

  // A read given a signal writes nothing once that signal is aborted.
  const syncVerificationStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/verification/status", { cache: "no-store", signal });
      if (signal?.aborted) return null;
      if (!res.ok) {
        if (res.status === 404) {
          // No verification service answers here: say so and keep the steps
          // closed (the notice the former session-start 404 showed).
          setServerSteps([]);
          setAccountVerificationStatus("incomplete");
          setVerificationUnavailable(true);
          return null;
        }
        throw new Error("Failed to load verification status");
      }

      const payload = await res.json();
      if (signal?.aborted) return null;
      const nextSteps = Array.isArray(payload.steps)
        ? (payload.steps as StepStatusEntry[]).filter((stepEntry) =>
            REVIEWABLE_STEP_ORDER.includes(stepEntry.step_type)
          )
        : [];

      setServerSteps(nextSteps);
      setAccountVerificationStatus(
        (payload.accountVerificationStatus ??
          payload.overallStatus ??
          null) as AccountVerificationStatus | null
      );

      const nextLocationStep = nextSteps.find((entry) => entry.step_type === "location");
      if (nextLocationStep) {
        setProvince(nextLocationStep.location_province ?? "");
        setCity(nextLocationStep.location_city ?? "");
        setManualSubmitted(nextLocationStep.status === "approved");
      }

      const approvedSteps = nextSteps
        .filter((entry) => entry.status === "approved" || entry.status === "pending")
        .map((entry) => entry.step_type);
      const attentionStepTypes = new Set(
        nextSteps
          .filter((entry) => entry.status === "rejected" || entry.status === "needs_resubmission")
          .map((entry) => entry.step_type)
      );
      setCompletedSteps((previousSteps) =>
        Array.from(
          new Set([
            ...previousSteps.filter((stepType) => !attentionStepTypes.has(stepType)),
            ...approvedSteps,
          ])
        )
      );
      setPhoneVerified(
        (previouslyVerified) =>
          previouslyVerified ||
          nextSteps.some(
            (entry) =>
              entry.step_type === "phone" &&
              (entry.status === "approved" || entry.status === "pending")
          )
      );

      // Hydrate upload receipts from server so they survive page refresh
      setUploadReceipts((prev) => {
        const next = { ...prev };
        for (const entry of buildServerStepMap(nextSteps).values()) {
          if (
            (entry.step_type === "id_doc" || entry.step_type === "selfie") &&
            (entry.status === "rejected" || entry.status === "needs_resubmission")
          ) {
            delete next[entry.step_type];
            continue;
          }
          if (
            (entry.step_type === "id_doc" || entry.step_type === "selfie") &&
            (entry.status === "approved" || entry.status === "pending") &&
            !next[entry.step_type]
          ) {
            next[entry.step_type] = {
              name: entry.step_type === "id_doc" ? "ID document" : "Selfie",
              uploadedAtIso: entry.submitted_at ?? null,
            };
          }
        }
        return next;
      });

      return {
        steps: nextSteps,
        accountStatus: (payload.accountVerificationStatus ??
          payload.overallStatus ??
          null) as AccountVerificationStatus | null,
      };
    } catch {
      return null;
    }
  }, []);

  // Load the saved verification status on mount. Viewing the page only reads:
  // nothing is opened or started until the member acts (sending a code,
  // uploading a document or saving a location starts what that step needs).
  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      const statusSnapshot = await syncVerificationStatus();
      if (cancelled) return;
      const phoneDone = Boolean(
        statusSnapshot?.steps.some(
          (entry) =>
            entry.step_type === "phone" &&
            (entry.status === "approved" || entry.status === "pending")
        )
      );
      setStep(
        getInitialWizardStep({
          statusSteps: statusSnapshot?.steps ?? [],
          phoneDone,
          allSubmitted: statusSnapshot?.accountStatus === "verified",
          accountVerificationStatus: statusSnapshot?.accountStatus ?? null,
        })
      );
      setSessionLoading(false);
    }
    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, [syncVerificationStatus]);

  // A result arrived (the latest check's own status, whatever the view): read
  // the steps again (up to 3 tries, 1 and 2 seconds apart), and show the
  // verified name.
  useEffect(() => {
    if (!checkResult) return;
    // Aborted when the result changes or the page closes: no read writes
    // after that, and the wait between tries is cleared.
    const controller = new AbortController();
    const { signal } = controller;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    async function showResult() {
      for (let attempt = 0; attempt < STEP_READ_TRIES && !signal.aborted; attempt += 1) {
        if (attempt > 0)
          await new Promise((resolve) => {
            retryTimer = setTimeout(resolve, attempt * 1_000);
          });
        if (signal.aborted) return;
        if (await syncVerificationStatus(signal)) {
          if (!signal.aborted) setStepsReadFor(checkResult);
          break;
        }
      }
      if (signal.aborted || !checkResult?.endsWith(":approved")) return;
      await readVerifiedNames();
    }
    async function readVerifiedNames() {
      await fetch("/api/foundation/profile", { cache: "no-store", signal })
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            profile: {
              legal_first_name?: string | null;
              legal_last_name?: string | null;
              public_name?: string | null;
            } | null
          ) => {
            if (signal.aborted || !profile?.legal_first_name || !profile.legal_last_name) return;
            setVerifiedNames({
              full: `${profile.legal_first_name} ${profile.legal_last_name}`,
              public: profile.public_name ?? null,
            });
          }
        )
        .catch(() => undefined);
    }
    void showResult();
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
    };
  }, [checkResult, syncVerificationStatus]);

  const refreshIdentityCheck = identityCheck.refresh;
  const handleCheckStarted = useCallback(async () => {
    setCheckFinished(false);
    setCheckTryAgain(false);
    await refreshIdentityCheck();
  }, [refreshIdentityCheck]);
  const handleCheckFinished = useCallback(() => {
    setCheckFinished(true);
    void refreshIdentityCheck();
  }, [refreshIdentityCheck]);

  // SA ID number validation effect
  useEffect(() => {
    if (idNumber.length === 13 && /^\d{13}$/.test(idNumber)) {
      const valid = validateSaIdChecksum(idNumber);
      queueMicrotask(() => {
        setIdChecksumValid(valid);
        if (valid) {
          const dob = extractDobFromSaId(idNumber);
          const gender = extractGenderFromSaId(idNumber);
          setIdDob(dob ? formatDateOfBirth(dob) : null);
          setIdGender(gender);
          // Age gate: must be 18+
          const under18 = isUnder18FromSaId(idNumber);
          if (under18 === true) {
            setIdAgeError("You must be at least 18 years old to register.");
          } else {
            setIdAgeError(null);
          }
        } else {
          setIdDob(null);
          setIdGender(null);
          setIdAgeError(null);
        }
      });
    } else {
      queueMicrotask(() => {
        setIdChecksumValid(null);
        setIdDob(null);
        setIdGender(null);
        setIdAgeError(null);
      });
    }
  }, [idNumber]);

  async function handleDetectLocation() {
    if (detectingLocation) return;
    setDetectingLocation(true);
    setLocationDetectionMessage("");
    try {
      const response = await fetch("/api/verification/location/detect", {
        ...privateRequest,
        method: "POST",
        headers: withCsrfHeaders(),
        signal: AbortSignal.timeout(8000),
      });
      const data = await response.json();
      if (applyEmailConfirmationBlocker(data)) return;
      if (response.ok && data.province && data.city) {
        setProvince(data.province);
        setCity(data.city);
        setLocationDetectionMessage(
          "Location suggested. Check your province and city before submitting."
        );
      } else {
        setLocationDetectionMessage(
          "We could not detect your province and city. Select them below to continue."
        );
      }
    } catch {
      setLocationDetectionMessage(
        "Location detection is unavailable. Select your province and city below."
      );
    } finally {
      setDetectingLocation(false);
    }
  }

  useEffect(() => {
    if (otpRetryAfterSeconds <= 0) return;

    const timer = window.setInterval(() => {
      setOtpRetryAfterSeconds((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [otpRetryAfterSeconds]);

  useEffect(() => {
    if (otpExpirySeconds <= 0) return;

    const timer = window.setInterval(() => {
      setOtpExpirySeconds((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [otpExpirySeconds]);

  function markStepComplete(stepType: VerificationStepType) {
    setCompletedSteps((prev) => (prev.includes(stepType) ? prev : [...prev, stepType]));
  }

  function clearStepCompletion(stepType: VerificationStepType) {
    setCompletedSteps((prev) => prev.filter((entry) => entry !== stepType));
  }

  function handlePhoneChange(value: string) {
    setPhone(sanitizeSaPhoneInput(value));
    setOtp("");
    setOtpSent(false);
    setOtpExpirySeconds(0);
    setOtpSupportMessage(null);
    setOtpError(null);
    // A rate-limit wait still applies to a different number.
    if (!shownPhoneError?.rateLimited) {
      setOtpRetryAfterSeconds(0);
      setPhoneError(null);
    }
  }

  async function handleSendOtp() {
    if (!isPhoneValid) {
      setPhoneError({
        message: "Enter a valid SA mobile number, such as 071 234 5678.",
        rateLimited: false,
      });
      return;
    }

    setIsLoading(true);
    setPhoneError(null);
    setOtpError(null);

    try {
      const res = await fetch("/api/otp/send", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ phone }),
      });
      const payload = (await res.json().catch(() => ({}))) as OtpSendResponse;
      const retryAfterSeconds = Number(res.headers.get("Retry-After") ?? payload.retryAfter ?? 0);

      if (!res.ok) {
        if (retryAfterSeconds > 0) {
          setOtpRetryAfterSeconds(retryAfterSeconds);
        }
        setOtpSupportMessage(null);
        setPhoneError({
          message: payload.error || "Could not send the code. Please try again.",
          rateLimited: res.status === 429 && retryAfterSeconds > 0,
        });
        return;
      }

      setOtpSent(true);
      setOtp("");
      setOtpRetryAfterSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      setOtpExpirySeconds(OTP_EXPIRY_SECONDS);
      setOtpSupportMessage(otpDeliveryHint(formattedPhone));
      toast({
        title: otpSent ? "Code resent" : "Code sent",
        description: `Check ${formattedPhone} for the 6-digit code. Delivery can take up to 60 seconds.`,
        variant: "success",
      });
    } catch {
      setPhoneError({
        message: "Could not send the code. Check your connection and try again.",
        rateLimited: false,
      });
    } finally {
      setIsLoading(false);
    }
  }

  async function handleVerifyOtp() {
    if (!isOtpValid) {
      setOtpError("Enter the 6-digit code sent to your phone.");
      return;
    }

    setIsLoading(true);
    setOtpError(null);
    try {
      const res = await fetch("/api/otp/verify", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ phone, otp }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setOtpError(payload.error || "Invalid or expired code. Please try again.");
        return;
      }

      setPhoneVerified(true);
      setOtpSupportMessage(null);
      setOtpRetryAfterSeconds(0);
      setOtpExpirySeconds(0);
      markStepComplete("phone");
      await syncVerificationStatus();
      setStep("id_doc");
      toast({
        title: "Phone number verified",
        description: `${formattedPhone} is now linked to your verification profile.`,
        variant: "success",
      });
    } catch {
      setOtpError("Could not check the code. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  }

  async function goToSelfieStep() {
    if (verificationSubmissionBlocked) {
      toast({
        title: blockedSubmissionTitle,
        description: blockedSubmissionDescription,
        variant: "destructive",
      });
      return;
    }

    if (idSent) {
      setStep("selfie");
      return;
    }
    if (!/^\d{13}$/.test(idNumber)) {
      toast({ title: "Enter a valid 13-digit SA ID number", variant: "destructive" });
      return;
    }
    if (firstNameError || lastNameError) {
      toast({
        title: firstNameError ?? lastNameError ?? "Enter legal names",
        variant: "destructive",
      });
      return;
    }
    if (idFileError) {
      toast({ title: idFileError, variant: "destructive" });
      return;
    }
    setIsUploadingId(true);
    try {
      await uploadIdIfNeeded();
      clearIdDraft();
      const snapshot = await syncVerificationStatus();
      const status = buildStepStatusMap(snapshot?.steps ?? []);
      setStep(
        areAllReviewStepsSubmitted(snapshot?.steps ?? [])
          ? "complete"
          : selfieSent || ["pending", "approved"].includes(status.get("selfie") ?? "")
            ? "location"
            : "selfie"
      );
    } catch (err) {
      const isEmailBlocker =
        err instanceof SubmissionError &&
        err.code === VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_CODE;
      toast({
        title: isEmailBlocker ? "Confirm your email first" : "Your ID photo wasn't sent",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsUploadingId(false);
    }
  }

  async function goToLocationStep() {
    if (verificationSubmissionBlocked) {
      toast({
        title: blockedSubmissionTitle,
        description: blockedSubmissionDescription,
        variant: "destructive",
      });
      return;
    }

    if (selfieSent) {
      setStep("location");
      return;
    }
    if (selfieFileError) {
      toast({ title: selfieFileError, variant: "destructive" });
      return;
    }
    setIsUploadingSelfie(true);
    try {
      await uploadSelfieIfNeeded();
      setSelfieFile(null);
      setSelfieCaptureToken(null);
      setSelfieLivenessPassed(false);
      const statusSnapshot = await syncVerificationStatus();
      if (statusSnapshot?.steps && areAllReviewStepsSubmitted(statusSnapshot.steps)) {
        setStep("complete");
        toast({
          title: "Verification submitted",
          description: "Your selfie has been submitted. Your verification is pending admin review.",
          variant: "success",
        });
        return;
      }

      setStep("location");
    } catch (err) {
      const isEmailBlocker =
        err instanceof SubmissionError &&
        err.code === VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_CODE;
      toast({
        title: isEmailBlocker ? "Confirm your email first" : "Your selfie wasn't sent",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsUploadingSelfie(false);
    }
  }

  /** Upload helper with 1 automatic retry after a 2-second delay. */
  async function uploadWithRetry(
    buildFormData: () => FormData,
    label: string
  ): Promise<Record<string, unknown>> {
    // The same transport receipt spans the existing automatic retry.
    const uploadRequestId = crypto.randomUUID();
    const attempt = async () => {
      const form = buildFormData();
      form.append("uploadRequestId", uploadRequestId);
      const res = await fetch("/api/verification/upload", {
        ...privateRequest,
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      const payload = (await res.json().catch(() => ({}))) as VerificationApiResponse;
      if (!res.ok) {
        if (applyEmailConfirmationBlocker(payload)) {
          throw new SubmissionError(
            VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_MESSAGE,
            VERIFICATION_EMAIL_CONFIRMATION_REQUIRED_CODE,
            payload.requestId
          );
        }
        // 409 = step already approved by admin between our pre-check and write.
        // Treat as success — the step is done, just not by us.
        if (res.status === 409 && payload.code === "step_already_approved") {
          toast({
            title: "Already approved",
            description: `Your ${label} was already approved while you were sending it. No action needed.`,
            variant: "success",
          });
          return payload;
        }
        if (res.status === 409 && payload.code === "duplicate_pending_artifact") {
          toast({
            title: "Already submitted",
            description: `Your ${label} is already pending review. You can continue without sending it again.`,
            variant: "success",
          });
          return payload;
        }
        throw new SubmissionError(
          appendRequestId(
            mapUploadFailureMessage(
              label,
              payload.error || `Your ${label} wasn't sent`,
              payload.code
            ),
            payload.requestId
          ),
          payload.code,
          payload.requestId,
          res.status >= 500
        );
      }
      if (payload?.success !== true)
        throw new SubmissionError(
          "We couldn't confirm the upload. Check your progress and try again.",
          "unconfirmed"
        );
      return payload;
    };

    try {
      return await attempt();
    } catch (error) {
      if (error instanceof SubmissionError && !error.retryable) {
        throw error;
      }

      // One automatic retry after 2 s for transient failures
      await new Promise((r) => setTimeout(r, 2000));
      return await attempt();
    }
  }

  async function uploadIdIfNeeded() {
    if (uploadReceipts.id_doc || persistedIdUploaded) return;
    if (!idFile) throw new Error("Please add your ID document.");

    await uploadWithRetry(() => {
      const fd = new FormData();
      fd.append("file", idFile);
      fd.append("docType", "id_document");
      fd.append("idNumber", idNumber);
      fd.append("firstName", normalizedFirstName);
      fd.append("lastName", normalizedLastName);
      fd.append("idDocumentType", "sa_id");
      fd.append("captureMethod", "camera");
      if (idCaptureToken) fd.append("captureToken", idCaptureToken);
      if (reviewConsent) fd.append("consentVersion", IDENTITY_REVIEW_CONSENT_VERSION);
      return fd;
    }, "ID document");

    setUploadReceipts((prev) => ({
      ...prev,
      id_doc: {
        name: idFile.name,
        uploadedAtIso: new Date().toISOString(),
      },
    }));
    markStepComplete("id_doc");
  }

  async function uploadSelfieIfNeeded() {
    if (uploadReceipts.selfie || persistedSelfieUploaded) return;
    if (!selfieFile) throw new Error("Please add your selfie.");

    await uploadWithRetry(() => {
      const fd = new FormData();
      fd.append("file", selfieFile);
      fd.append("docType", "selfie");
      fd.append("captureMethod", "camera");
      if (selfieLivenessPassed) {
        fd.append("livenessPassed", "true");
      }
      if (selfieCaptureToken) fd.append("captureToken", selfieCaptureToken);
      return fd;
    }, "selfie");

    setUploadReceipts((prev) => ({
      ...prev,
      selfie: {
        name: selfieFile.name,
        uploadedAtIso: new Date().toISOString(),
      },
    }));
    markStepComplete("selfie");
  }

  // The last status read while waiting for the phone (to choose the next step).
  const handoffStepsRef = useRef<StepStatusEntry[]>([]);
  const handoffDone = useCallback(async () => {
    const snapshot = await syncVerificationStatus();
    handoffStepsRef.current = snapshot?.steps ?? [];
    const map = buildStepStatusMap(handoffStepsRef.current);
    const sent = (type: VerificationStepType) =>
      ["approved", "pending"].includes(map.get(type) ?? "");
    return sent("id_doc") && sent("selfie");
  }, [syncVerificationStatus]);

  const clearIdDraft = useCallback(() => {
    setIdFile(null);
    setIdCaptureToken(null);
    setIdNumber("");
    setFirstName("");
    setLastName("");
    setTakingId(false);
    setIdReviewing(false);
    setReviewConsent(false);
    handoffCodesRef.current = null;
  }, []);
  const finishHandoff = useCallback(() => {
    clearIdDraft();
    setHandoff(null);
    setStep(areAllReviewStepsSubmitted(handoffStepsRef.current) ? "complete" : "location");
    toast({
      title: "Photos received",
      description: "Your phone sent your photos. Carry on here.",
      variant: "success",
    });
  }, [toast, clearIdDraft]);

  function startHandoff(stepType: "id_doc" | "selfie") {
    if (stepType === "selfie") {
      setHandoff({ step: "selfie", details: null });
      return;
    }
    if (
      !/^\d{13}$/.test(idNumber) ||
      idChecksumValid === false ||
      idAgeError ||
      firstNameError ||
      lastNameError
    ) {
      setNameFieldsTouched({ first: true, last: true });
      toast({
        title: "Enter your names and ID number first",
        description: "Then continue on your phone.",
        variant: "destructive",
      });
      return;
    }
    if (!reviewConsent) {
      toast({
        title: "Tick the box to agree first",
        description: "Then continue on your phone.",
        variant: "destructive",
      });
      return;
    }
    setHandoff({
      step: "id_doc",
      details: {
        idNumber,
        firstName: normalizedFirstName,
        lastName: normalizedLastName,
        consentVersion: IDENTITY_REVIEW_CONSENT_VERSION,
      },
    });
  }

  async function handleManualLocationSubmit() {
    if (locationSubmissionLocked) {
      toast({
        title: "Area already saved",
        description: "Your province and city are already saved.",
        variant: "default",
      });
      return;
    }

    if (verificationSubmissionBlocked) {
      toast({
        title: blockedSubmissionTitle,
        description: blockedSubmissionDescription,
        variant: "destructive",
      });
      return;
    }

    if (!province || !city) {
      toast({ title: "Please select both province and city", variant: "destructive" });
      return;
    }
    setManualSubmitting(true);
    try {
      const res = await fetch("/api/verification/location/manual", {
        ...privateRequest,
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ province, city }),
      });
      const data = (await res.json().catch(() => ({}))) as VerificationApiResponse;

      if (res.ok) {
        await syncVerificationStatus();
        setManualSubmitted(true);
        toast({
          title: "Area saved",
          description: "Your province and city are saved. We don't check them.",
          variant: "success",
        });
        setStep("complete");
      } else {
        if (applyEmailConfirmationBlocker(data)) {
          toast({
            title: "Confirm your email first",
            description: EMAIL_CONFIRMATION_BLOCKER_DESCRIPTION,
            variant: "destructive",
          });
          return;
        }
        toast({
          title: "Failed to save location",
          description: data.detail || data.error || "Please try again.",
          variant: "destructive",
        });
      }
    } catch (err) {
      toast({
        title: "Location submission failed",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setManualSubmitting(false);
    }
  }

  const accountVerified = accountVerificationStatus === "verified" && !reviewAttentionStep;

  const progressSteps = useMemo(() => {
    if (accountVerified) {
      return REVIEWABLE_STEP_ORDER.map((stepType) => ({
        type: stepType,
        status: "approved" as const,
      }));
    }

    const entries = REVIEWABLE_STEP_ORDER.flatMap((stepType) => {
      const persisted = serverStepMap.get(stepType);

      if (persisted) {
        return [{ type: stepType, status: persisted.status }];
      }
      if (completedSteps.includes(stepType)) {
        return [{ type: stepType, status: "approved" as const }];
      }
      if (step !== "complete" && step === stepType) {
        return [{ type: stepType, status: "pending" as const }];
      }
      return [];
    });

    if (!entries.length && step !== "complete") {
      return [{ type: step as VerificationStepType, status: "pending" as const }];
    }

    return entries;
  }, [accountVerified, completedSteps, serverStepMap, step]);

  const currentStepStatus = step === "complete" ? null : serverStepMap.get(step);
  const idDocumentStatus = serverStepMap.get("id_doc")?.status;
  const selfieStatus = serverStepMap.get("selfie")?.status;
  const currentStepStatusDetail = getStepStatusDetail(currentStepStatus);

  const doneStepCount = accountVerified
    ? REVIEWABLE_STEP_ORDER.length
    : REVIEWABLE_STEP_ORDER.filter((stepType) => {
        const status = serverStepMap.get(stepType)?.status;
        return status === "approved" || status === "pending" || completedSteps.includes(stepType);
      }).length;
  const overallState: OverallVerificationState = accountVerified
    ? "verified"
    : reviewAttentionStep
      ? "attention"
      : verificationInAdminReview || step === "complete"
        ? "pending"
        : step !== "phone" || otpSent || completedSteps.length > 0 || serverSteps.length > 0
          ? "in_progress"
          : "not_started";
  const reviewState: VerificationReviewState =
    overallState === "verified"
      ? "approved"
      : overallState === "attention"
        ? "attention"
        : overallState === "pending"
          ? "pending"
          : "not_started";
  // A verified account has nothing left to submit, so an unavailable
  // verification service is not worth alarming them about.
  const showBlockedNotice =
    verificationSubmissionBlocked && !verificationInAdminReview && !accountVerified;
  const heroTitle = accountVerified
    ? "You're verified"
    : step === "complete" || verificationInAdminReview
      ? "Your details are with our review team"
      : "Get verified";
  const heroDescription = accountVerified
    ? "Keep your details current if anything changes."
    : step === "complete" || verificationInAdminReview
      ? "We'll let you know if anything needs fixing."
      : reviewAttentionStep
        ? "One check needs another look."
        : "3 checks, plus your area (needed to post). Your details stay private.";
  const breadcrumbs = [{ label: "Dashboard", href: "/dashboard" }, { label: "Verification" }];
  const hubIdState: HubIdState =
    overallState === "verified"
      ? "done"
      : overallState === "attention"
        ? "needs_you"
        : overallState === "pending"
          ? "in_review"
          : "not_started";
  const inAdminReviewMessage =
    "Your ID details are with our review team. Your area is already saved.";

  const renderStepStatusNotice = (showHelp: boolean) =>
    step === "location" && currentStepStatus?.status === "pending" ? (
      <StatusCallout tone="neutral" title="Confirm your area">
        Select your province and city, then save. It is saved right away.
      </StatusCallout>
    ) : currentStepStatus ? (
      <StatusCallout
        tone={getStatusTone(currentStepStatus.status)}
        title={formatStatusLabel(currentStepStatus.status)}
      >
        {currentStepStatusDetail && <p>{currentStepStatusDetail}</p>}
        {showHelp &&
          (currentStepStatus.status === "rejected" ||
            currentStepStatus.status === "needs_resubmission") && (
            <Link
              href="/help/verification"
              prefetch={false}
              className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            >
              Need help?
            </Link>
          )}
      </StatusCallout>
    ) : null;

  if (_sessionLoading) {
    return (
      <div className="flex min-h-screen flex-col">
        <Header isAuthenticated />
        <main id="main-content" className="flex-1">
          <div className="container-page py-5 sm:py-8">
            <div className="mx-auto w-full max-w-5xl space-y-5" aria-busy="true">
              <section className="hero-panel p-5 sm:p-7">
                <Breadcrumbs items={breadcrumbs} />
                <h1 className="mt-4 font-display text-[1.75rem] font-bold leading-[1.1] tracking-tight sm:text-[2.25rem]">
                  Checking verification status
                </h1>
                <p
                  role="status"
                  className="mt-2 flex items-center gap-2 text-sm leading-6 text-muted-foreground sm:text-base"
                >
                  <Loader2
                    className="h-4 w-4 shrink-0 animate-spin text-link motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  Loading your latest verification status...
                </p>
                <div className="mt-6 grid grid-cols-5 gap-2" aria-hidden="true">
                  {Array.from({ length: 5 }, (_, index) => (
                    <div key={index} className="flex flex-col items-center gap-2">
                      <Skeleton className="h-9 w-9 rounded-full" />
                      <Skeleton className="h-3 w-12" />
                    </div>
                  ))}
                </div>
              </section>
              <div
                className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6"
                aria-hidden="true"
              >
                <div className="surface-card space-y-4 p-5 sm:p-6">
                  <div className="flex items-center gap-4">
                    <Skeleton className="h-12 w-12 rounded-2xl" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-6 w-48" />
                    </div>
                  </div>
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-12 w-full rounded-xl" />
                  <Skeleton className="h-12 w-40 rounded-xl" />
                </div>
                <div className="surface-card hidden space-y-3 p-5 lg:block">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />
      <main id="main-content" className="flex-1">
        <div className="container-page py-5 sm:py-8">
          <div className="mx-auto w-full max-w-5xl space-y-5 sm:space-y-6">
            {focusedCheck ? (
              <div
                ref={stepAnchor}
                className="mx-auto max-w-xl scroll-mt-40 space-y-3 md:scroll-mt-28"
              >
                <div className="flex items-center justify-between gap-3">
                  <h1 id="verification-title" className="font-display text-lg font-bold">
                    Verify your identity
                  </h1>
                  <span className="text-sm text-muted-foreground">
                    {locationSaved ? (
                      <span aria-label="Your area: saved">Area saved</span>
                    ) : step === "selfie" ? (
                      "Selfie"
                    ) : (
                      "South African ID"
                    )}
                  </span>
                </div>
                <div className="flex gap-1.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((n) => (
                    <span
                      key={n}
                      className={cn(
                        "h-1 flex-1 rounded-full",
                        n <= (step === "selfie" ? 3 : 2) ? "bg-brand-green-600" : "bg-muted"
                      )}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <section aria-labelledby="verification-title" className="hero-panel">
                <div
                  aria-hidden="true"
                  className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.035] [mask-image:linear-gradient(to_left,black,transparent_65%)] dark:opacity-[0.05] dark:invert"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-brand-green-400/15 blur-3xl dark:bg-muted"
                />
                <div className="relative p-5 sm:p-7">
                  <Breadcrumbs items={breadcrumbs} />
                  <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <h1
                        id="verification-title"
                        className="font-display text-[1.75rem] font-bold leading-[1.1] tracking-tight text-foreground sm:text-[2.25rem]"
                      >
                        {heroTitle}
                      </h1>
                      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
                        {heroDescription}
                      </p>
                    </div>
                    <OverallStatusPill state={overallState} className="shrink-0 self-start" />
                  </div>

                  <div className="mt-5 rounded-2xl border border-border/60 bg-card/70 p-3 pb-4 sm:mt-6 sm:p-5">
                    <div className="mb-4 flex items-baseline justify-between gap-3 px-1">
                      <p className="text-sm font-semibold text-foreground">Your progress</p>
                      <p className="text-xs text-muted-foreground">
                        {doneStepCount} of 4 steps{" "}
                        {step === "complete" || allStepsResolved ? "submitted" : "done"}
                      </p>
                    </div>
                    <VerificationProgress
                      steps={progressSteps}
                      currentStep={step === "complete" ? null : step}
                      reviewState={reviewState}
                    />
                  </div>
                </div>
              </section>
            )}

            {!focusedCheck && (
              <VerificationHub idState={hubIdState} collapsed={step !== "complete"} />
            )}

            <div
              className={
                focusedCheck
                  ? "mx-auto grid max-w-xl gap-5"
                  : "grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6"
              }
            >
              <div className="min-w-0 space-y-5">
                {reviewAttentionStep && (
                  <StatusCallout
                    tone="attention"
                    title={`Action needed on ${getStepLabel(reviewAttentionStep)}.`}
                  >
                    {/* The open step repeats the reviewer's note, so only show it here
                        when the member is looking at a different step. */}
                    {step !== reviewAttentionStep &&
                      getStepStatusDetail(serverStepMap.get(reviewAttentionStep)) && (
                        <p>{getStepStatusDetail(serverStepMap.get(reviewAttentionStep))}</p>
                      )}
                    <p>
                      Review the notes on that step, replace the document if needed, and submit
                      again.
                    </p>
                  </StatusCallout>
                )}

                {!reviewAttentionStep &&
                  accountVerificationStatus === "verified" &&
                  step !== "complete" && (
                    <StatusCallout tone="success">
                      <p>
                        Your verification is approved. You can still review the submitted details
                        below.
                      </p>
                    </StatusCallout>
                  )}

                {/* On the complete screen the submitted card carries this message,
                    so it is only shown here while a step is still open. */}
                {verificationInAdminReview && step !== "complete" && (
                  <StatusCallout tone="pending">
                    <p>{inAdminReviewMessage}</p>
                  </StatusCallout>
                )}

                {showBlockedNotice && (
                  <StatusCallout
                    tone="pending"
                    icon={verificationUnavailable ? AlertTriangle : MailCheck}
                    title={
                      verificationUnavailable
                        ? "Verification temporarily unavailable."
                        : "Confirm your email before sending documents and your area."
                    }
                  >
                    <p>
                      {verificationUnavailable
                        ? VERIFICATION_TEMPORARILY_UNAVAILABLE_DESCRIPTION
                        : EMAIL_CONFIRMATION_BLOCKER_DESCRIPTION}
                    </p>
                  </StatusCallout>
                )}

                {step === "phone" && (
                  <StepCard
                    id="verification-step-phone"
                    stepNumber={1}
                    title="Phone + OTP"
                    icon={Smartphone}
                    why={STEP_WHY.phone}
                  >
                    {renderStepStatusNotice(false)}

                    <div className="space-y-2">
                      <Label htmlFor="phone">SA mobile number</Label>
                      <Input
                        id="phone"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="071 234 5678"
                        value={phone}
                        onChange={(e) => handlePhoneChange(e.target.value)}
                        title="Enter a valid SA mobile number (e.g. 071 234 5678)"
                        disabled={phoneVerified || verificationUnavailable}
                        aria-invalid={shownPhoneError ? "true" : undefined}
                        aria-describedby={shownPhoneError ? "phone-error" : undefined}
                        className={cn(
                          "h-12 text-base sm:h-12 sm:text-base",
                          shownPhoneError && "border-destructive"
                        )}
                      />
                      {shownPhoneError && (
                        <p id="phone-error" role="alert" className="inline-form-error flex gap-1.5">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{shownPhoneError.message}</span>
                        </p>
                      )}
                    </div>

                    {!phoneVerified && (
                      <div className="space-y-2">
                        <Button
                          onClick={handleSendOtp}
                          disabled={
                            isLoading ||
                            !isPhoneValid ||
                            otpRetryAfterSeconds > 0 ||
                            verificationUnavailable
                          }
                          variant={otpSent ? "outline" : "trust-verified"}
                          size="lg"
                          className="w-full sm:w-auto"
                        >
                          {isLoading ? (
                            <Loader2
                              className="h-4 w-4 animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                          ) : (
                            <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                          )}
                          {isLoading ? "Sending code..." : otpSent ? "Resend code" : "Send code"}
                        </Button>
                        {otpRetryAfterSeconds > 0 && (
                          <p className="text-xs text-muted-foreground" aria-live="polite">
                            You can resend a new code in {formatCountdown(otpRetryAfterSeconds)}.
                          </p>
                        )}
                        {otpSupportMessage && !otpSent && (
                          <p className="rounded-xl bg-muted/70 px-3.5 py-3 text-xs leading-5 text-muted-foreground">
                            {otpSupportMessage}
                          </p>
                        )}
                      </div>
                    )}

                    {otpSent && !phoneVerified && (
                      <div className="space-y-4 rounded-2xl border border-border bg-muted/40 p-4 sm:p-5">
                        {otpExpirySeconds > 0 ? (
                          <p className="text-sm leading-6 text-muted-foreground">
                            Enter the 6-digit code sent to {formattedPhone}. Code expires in{" "}
                            <span className="font-semibold tabular-nums text-foreground">
                              {formatCountdown(otpExpirySeconds)}
                            </span>
                            .
                          </p>
                        ) : (
                          <p className="text-sm font-semibold text-destructive" role="alert">
                            Your code has expired. Please request a new one.
                          </p>
                        )}
                        {otpSupportMessage && (
                          <p className="rounded-xl bg-card px-3.5 py-3 text-xs leading-5 text-muted-foreground">
                            {otpSupportMessage}
                          </p>
                        )}
                        <div className="space-y-2">
                          <Label htmlFor="otp">6-digit code</Label>
                          <Input
                            id="otp"
                            maxLength={6}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            value={otp}
                            onChange={(e) => {
                              setOtp(e.target.value.replace(/\D/g, ""));
                              setOtpError(null);
                            }}
                            aria-invalid={otpError ? "true" : undefined}
                            aria-describedby={otpError ? "otp-error" : undefined}
                            className={cn(
                              "h-14 max-w-xs text-center font-display text-2xl font-semibold tracking-[0.4em] sm:h-14 sm:text-2xl",
                              otpError && "border-destructive"
                            )}
                          />
                          {otpError && (
                            <p
                              id="otp-error"
                              role="alert"
                              className="inline-form-error flex gap-1.5"
                            >
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>{otpError}</span>
                            </p>
                          )}
                        </div>
                        <Button
                          onClick={handleVerifyOtp}
                          disabled={isLoading || !isOtpValid || otpExpirySeconds === 0}
                          variant="trust-verified"
                          size="lg"
                          className="w-full sm:w-auto"
                        >
                          {isLoading && (
                            <Loader2
                              className="h-4 w-4 animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                          )}
                          {isLoading ? "Verifying code..." : "Verify code"}
                        </Button>
                      </div>
                    )}

                    {phoneVerified && (
                      <>
                        <StatusCallout tone="success">
                          <p className="font-semibold">Phone number verified: {formattedPhone}</p>
                        </StatusCallout>
                        <StepActions>
                          <Button
                            variant="ghost"
                            className="h-11"
                            disabled={isLoading}
                            onClick={() => {
                              setPhoneVerified(false);
                              setOtpSent(false);
                              setOtp("");
                              setOtpExpirySeconds(0);
                              setOtpRetryAfterSeconds(0);
                              setOtpSupportMessage(null);
                              clearStepCompletion("phone");
                            }}
                          >
                            Change phone number
                          </Button>
                          <Button
                            variant="trust-verified"
                            size="lg"
                            className="w-full sm:w-auto"
                            onClick={() => setStep("id_doc")}
                          >
                            Next: ID details
                          </Button>
                        </StepActions>
                      </>
                    )}
                  </StepCard>
                )}

                {step === "id_doc" && handoff?.step === "id_doc" && (
                  <StepCard
                    id="verification-step-id"
                    stepNumber={2}
                    title="Continue on your phone"
                    icon={Smartphone}
                    why="Your photos go straight from your phone to us."
                  >
                    <ContinueOnPhonePanel
                      codeCacheRef={handoffCodesRef}
                      details={handoff.details}
                      onBack={() => setHandoff(null)}
                      isDone={handoffDone}
                      onDone={finishHandoff}
                    />
                  </StepCard>
                )}

                {step === "id_doc" && handoff?.step !== "id_doc" && (
                  <StepCard
                    id="verification-step-id"
                    stepNumber={2}
                    title={showIdCamera ? "Photograph your ID" : "ID details"}
                    icon={IdCard}
                    why={STEP_WHY.id_doc}
                  >
                    {(idView.kind === "manual" ||
                      idView.kind === "start" ||
                      idView.kind === "loading" ||
                      idView.kind === "failed") &&
                      renderStepStatusNotice(true)}
                    {idView.kind === "loading" && (
                      <IndependentCheckLoading blocked={idView.blocked} />
                    )}
                    {idView.kind === "failed" && (
                      <IndependentCheckReadFailed onRetry={identityCheck.retry} />
                    )}
                    {idView.kind === "manual" && idView.fallback && <AutomaticCheckFallbackNote />}

                    {((idView.kind === "manual" && !showIdCamera && !idSent) ||
                      idView.kind === "start") && (
                      <>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label htmlFor="firstName">All first names (as on your ID)</Label>
                            <Input
                              id="firstName"
                              maxLength={100}
                              autoComplete="given-name"
                              value={firstName}
                              disabled={verificationSubmissionBlocked}
                              aria-invalid={showFirstNameError || undefined}
                              aria-describedby={
                                showFirstNameError ? "firstName-error names-hint" : "names-hint"
                              }
                              onBlur={() =>
                                setNameFieldsTouched((prev) => ({ ...prev, first: true }))
                              }
                              onChange={(e) => {
                                setFirstName(e.target.value);
                                setUploadReceipts((prev) => ({ ...prev, id_doc: undefined }));
                                clearStepCompletion("id_doc");
                              }}
                              className="h-12 sm:h-12"
                            />
                            {showFirstNameError && (
                              <p id="firstName-error" className="inline-form-error">
                                {firstNameError}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="lastName">Surname (as on your ID)</Label>
                            <Input
                              id="lastName"
                              maxLength={100}
                              autoComplete="family-name"
                              value={lastName}
                              disabled={verificationSubmissionBlocked}
                              aria-invalid={showLastNameError || undefined}
                              aria-describedby={
                                showLastNameError ? "lastName-error names-hint" : "names-hint"
                              }
                              onBlur={() =>
                                setNameFieldsTouched((prev) => ({ ...prev, last: true }))
                              }
                              onChange={(e) => {
                                setLastName(e.target.value);
                                setUploadReceipts((prev) => ({ ...prev, id_doc: undefined }));
                                clearStepCompletion("id_doc");
                              }}
                              className="h-12 sm:h-12"
                            />
                            {showLastNameError && (
                              <p id="lastName-error" className="inline-form-error">
                                {lastNameError}
                              </p>
                            )}
                          </div>
                        </div>
                        <p
                          id="names-hint"
                          className="-mt-2 text-xs leading-5 text-muted-foreground"
                        >
                          Type every first name in the same order as your ID. Your verified name
                          can&apos;t be changed later.
                        </p>
                      </>
                    )}

                    {idView.kind === "start" && (
                      <IndependentCheckStart
                        namesReady={!firstNameError && !lastNameError}
                        firstName={normalizedFirstName}
                        lastName={normalizedLastName}
                        disabled={verificationSubmissionBlocked}
                        onStarted={handleCheckStarted}
                        onBack={() => setStep("phone")}
                      />
                    )}
                    {idView.kind === "frame" && (
                      <IndependentCheckFrame url={idView.url} onFinished={handleCheckFinished} />
                    )}
                    {idView.kind === "checking" && (
                      <IndependentCheckChecking
                        stopped={checkPolling.stopped}
                        onCheckAgain={checkPolling.checkAgain}
                      />
                    )}
                    {idView.kind === "approved" && (
                      <IndependentCheckApproved
                        fullName={verifiedNames?.full ?? null}
                        publicName={verifiedNames?.public ?? null}
                        onContinue={() => setStep("location")}
                      />
                    )}
                    {idView.kind === "with_staff" && (
                      <IndependentCheckWithStaff onContinue={() => setStep("location")} />
                    )}
                    {idView.kind === "declined" && (
                      <IndependentCheckDeclined
                        view={idView}
                        onTryAgain={() => setCheckTryAgain(true)}
                        onAsked={async () => {
                          await refreshIdentityCheck();
                          await syncVerificationStatus();
                        }}
                      />
                    )}

                    {idView.kind === "manual" && (
                      <>
                        {idSent ? (
                          <StatusCallout tone="success">
                            We’ve received your ID photo.
                          </StatusCallout>
                        ) : !showIdCamera ? (
                          <>
                            <div className="space-y-2">
                              <Label htmlFor="idNumber">13-digit SA ID number</Label>
                              <Input
                                id="idNumber"
                                inputMode="numeric"
                                autoComplete="off"
                                value={idNumber}
                                disabled={verificationSubmissionBlocked}
                                aria-invalid={
                                  idChecksumValid === false || Boolean(idAgeError) || undefined
                                }
                                aria-describedby={
                                  idNumber.length === 13 && idChecksumValid !== null
                                    ? "idNumber-feedback"
                                    : undefined
                                }
                                onChange={(e) => {
                                  setIdNumber(e.target.value.replace(/\D/g, "").slice(0, 13));
                                  setUploadReceipts((prev) => ({ ...prev, id_doc: undefined }));
                                  clearStepCompletion("id_doc");
                                }}
                                className="h-12 font-medium tabular-nums tracking-wide sm:h-12"
                              />
                              {idNumber.length === 13 && idChecksumValid !== null && (
                                <div
                                  id="idNumber-feedback"
                                  className={cn(
                                    "rounded-xl border px-3.5 py-3 text-sm",
                                    idChecksumValid && !idAgeError
                                      ? "border-brand-green-600/20 bg-brand-green-50 text-foreground dark:border-border dark:bg-muted"
                                      : "border-brand-red-600/20 bg-brand-red-50 text-destructive dark:border-brand-red-400/25 dark:bg-brand-red-500/10"
                                  )}
                                >
                                  {idChecksumValid ? (
                                    <div className="space-y-1">
                                      {!idAgeError && (
                                        <div className="flex items-center gap-1.5 font-semibold">
                                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                          ID number valid
                                        </div>
                                      )}
                                      {(idDob || idGender) && (
                                        <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
                                          {idDob && (
                                            <div className="flex gap-1">
                                              <dt>Date of birth:</dt>
                                              <dd className="font-medium">{idDob}</dd>
                                            </div>
                                          )}
                                          {idGender && (
                                            <div className="flex gap-1">
                                              <dt>Gender:</dt>
                                              <dd className="font-medium">{idGender}</dd>
                                            </div>
                                          )}
                                        </dl>
                                      )}
                                      {idAgeError && (
                                        <div className="flex items-center gap-1.5 pt-1 font-semibold text-destructive">
                                          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                                          {idAgeError}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1.5 font-medium">
                                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                                      Invalid ID number — please check and re-enter
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {reviewConsentNeeded && (
                              <StaffReviewConsent
                                checked={reviewConsent}
                                disabled={verificationSubmissionBlocked || isUploadingId}
                                onChange={setReviewConsent}
                              />
                            )}

                            <p className="text-sm text-muted-foreground">
                              Have your original Smart ID card or green ID book ready. You’ll
                              photograph it and take a selfie for staff review. Photos from your
                              gallery or files can&apos;t be used.
                            </p>
                          </>
                        ) : (
                          <div className="space-y-3">
                            <FieldGroupHeading
                              title={idReviewing ? "Check your photo" : "Photo of your ID"}
                            />
                            <CameraCapture
                              facingMode="environment"
                              telemetryContext="id_doc"
                              documentGuide
                              onReviewChange={setIdReviewing}
                              onContinueOnPhone={() => startHandoff("id_doc")}
                              onReset={() => {
                                setIdFile(null);
                                setIdCaptureToken(null);
                                setUploadReceipts((prev) => ({ ...prev, id_doc: undefined }));
                                clearStepCompletion("id_doc");
                              }}
                              disabled={verificationSubmissionBlocked || isUploadingId}
                              getCaptureToken={() => requestCaptureToken("id_front")}
                              onCapture={(file, meta) => {
                                setIdFile(file);
                                setIdCaptureToken(meta?.captureToken ?? null);
                                setUploadReceipts((prev) => ({ ...prev, id_doc: undefined }));
                                clearStepCompletion("id_doc");
                              }}
                            />
                            {idFileError && idFile && (
                              <p className="inline-form-error" role="alert">
                                {idFileError}
                              </p>
                            )}
                          </div>
                        )}

                        <StepActions>
                          <Button
                            variant="outline"
                            size="lg"
                            disabled={isUploadingId}
                            onClick={() => {
                              if (!showIdCamera) {
                                setStep("phone");
                                return;
                              }
                              setIdFile(null);
                              setIdCaptureToken(null);
                              setIdReviewing(false);
                              setTakingId(false);
                            }}
                            className="w-full sm:w-auto"
                          >
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                            Back
                          </Button>
                          <Button
                            onClick={
                              showIdCamera || idSent ? goToSelfieStep : () => setTakingId(true)
                            }
                            disabled={
                              (showIdCamera || idSent ? !isIdReady : !detailsReady) ||
                              (reviewConsentNeeded && !reviewConsent) ||
                              isUploadingId ||
                              verificationSubmissionBlocked
                            }
                            variant="trust-verified"
                            size="lg"
                            className="w-full sm:w-auto sm:min-w-40"
                          >
                            {isUploadingId ? (
                              <>
                                <Loader2
                                  className="h-4 w-4 animate-spin motion-reduce:animate-none"
                                  aria-hidden="true"
                                />
                                Sending…
                              </>
                            ) : showIdCamera || idSent ? (
                              "Continue"
                            ) : (
                              "Choose your ID"
                            )}
                          </Button>
                        </StepActions>
                      </>
                    )}
                  </StepCard>
                )}

                {step === "selfie" && handoff?.step === "selfie" && (
                  <StepCard
                    id="verification-step-selfie"
                    stepNumber={3}
                    title="Continue on your phone"
                    icon={Smartphone}
                    why="Your photos go straight from your phone to us."
                  >
                    <ContinueOnPhonePanel
                      codeCacheRef={handoffCodesRef}
                      details={null}
                      onBack={() => setHandoff(null)}
                      isDone={handoffDone}
                      onDone={finishHandoff}
                    />
                  </StepCard>
                )}

                {step === "selfie" && handoff?.step !== "selfie" && (
                  <StepCard
                    id="verification-step-selfie"
                    stepNumber={3}
                    title="Selfie check"
                    icon={ScanFace}
                    why={STEP_WHY.selfie}
                  >
                    {renderStepStatusNotice(true)}

                    {selfieSent ? (
                      <StatusCallout tone="success">We’ve received your selfie.</StatusCallout>
                    ) : (
                      <div className="space-y-3">
                        <FieldGroupHeading
                          title={selfieFile ? "Check your selfie" : "Live selfie"}
                          hint={
                            selfieFile
                              ? "Make sure your whole face is clear. Continue to send it for review."
                              : undefined
                          }
                        />
                        <CameraCapture
                          facingMode="user"
                          telemetryContext="selfie"
                          disabled={verificationSubmissionBlocked || isUploadingSelfie}
                          requireLiveness
                          onContinueOnPhone={() => startHandoff("selfie")}
                          onReset={() => {
                            setSelfieFile(null);
                            setSelfieCaptureToken(null);
                            setSelfieLivenessPassed(false);
                            setUploadReceipts((prev) => ({ ...prev, selfie: undefined }));
                            clearStepCompletion("selfie");
                          }}
                          getCaptureToken={() => requestCaptureToken("selfie")}
                          onCapture={(file, meta) => {
                            setSelfieFile(file);
                            setSelfieLivenessPassed(meta?.livenessPassed ?? false);
                            setSelfieCaptureToken(meta?.captureToken ?? null);
                            setUploadReceipts((prev) => ({ ...prev, selfie: undefined }));
                            clearStepCompletion("selfie");
                          }}
                        />
                        {selfieFileError && selfieFile && (
                          <p className="inline-form-error" role="alert">
                            {selfieFileError}
                          </p>
                        )}
                      </div>
                    )}

                    <StepActions>
                      <Button
                        variant="outline"
                        size="lg"
                        disabled={isUploadingSelfie}
                        onClick={() => {
                          setSelfieFile(null);
                          setSelfieCaptureToken(null);
                          setSelfieLivenessPassed(false);
                          setStep("id_doc");
                        }}
                        className="w-full sm:w-auto"
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        Back
                      </Button>
                      <Button
                        onClick={goToLocationStep}
                        disabled={
                          !isSelfieReady || isUploadingSelfie || verificationSubmissionBlocked
                        }
                        variant="trust-verified"
                        size="lg"
                        className="w-full sm:w-auto sm:min-w-40"
                      >
                        {isUploadingSelfie ? (
                          <>
                            <Loader2
                              className="h-4 w-4 animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                            Sending…
                          </>
                        ) : (
                          "Continue"
                        )}
                      </Button>
                    </StepActions>
                  </StepCard>
                )}

                {step === "location" && (
                  <StepCard
                    id="verification-step-location"
                    stepNumber={4}
                    title="Confirm your province and city"
                    icon={MapPin}
                    why={STEP_WHY.location}
                  >
                    {renderStepStatusNotice(true)}

                    <div className="space-y-4">
                      <p className="text-sm text-muted-foreground">
                        Confirm your province and city. Your area is saved right away and we don't
                        check it; you need it to post. No street address or proof of residence is
                        required. If your city is not listed, select the nearest listed city in your
                        province.
                      </p>
                      {!locationSubmissionLocked && (
                        <>
                          <Button
                            onClick={handleDetectLocation}
                            variant="outline"
                            disabled={
                              detectingLocation || manualSubmitting || verificationSubmissionBlocked
                            }
                          >
                            {detectingLocation ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Navigation className="h-4 w-4" aria-hidden="true" />
                            )}
                            {detectingLocation
                              ? "Detecting location..."
                              : "Detect province and city"}
                          </Button>
                          <p className="text-sm text-muted-foreground" role="status">
                            {locationDetectionMessage ||
                              "Detection is approximate. You can also select your location manually."}
                          </p>
                          <LocationSelector
                            value={{ province, city }}
                            onChange={(value) => {
                              setProvince(value.province);
                              setCity(value.city);
                            }}
                            cityLabel="City"
                            showTown={false}
                            showAddress={false}
                            disabled={
                              detectingLocation || manualSubmitting || verificationSubmissionBlocked
                            }
                          />
                        </>
                      )}
                      {locationSaved && locationSummary && (
                        <StatusCallout tone="success" title="Area saved">
                          {locationSummary}
                        </StatusCallout>
                      )}
                    </div>

                    <StepActions>
                      <Button
                        variant="outline"
                        size="lg"
                        onClick={() => setStep(idView.kind === "manual" ? "selfie" : "id_doc")}
                        disabled={manualSubmitting}
                        className="w-full sm:w-auto"
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        Back
                      </Button>
                      {!locationSubmissionLocked && (
                        <Button
                          onClick={handleManualLocationSubmit}
                          disabled={
                            !province ||
                            !city ||
                            detectingLocation ||
                            manualSubmitting ||
                            verificationSubmissionBlocked
                          }
                          variant="trust-verified"
                          size="lg"
                          className="w-full sm:w-auto"
                        >
                          {manualSubmitting ? (
                            <Loader2
                              className="h-4 w-4 animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                          ) : (
                            <MapPin className="h-4 w-4" aria-hidden="true" />
                          )}
                          Save location &amp; finish
                        </Button>
                      )}
                    </StepActions>
                  </StepCard>
                )}

                {step === "complete" && (
                  <section
                    aria-labelledby="verification-complete-title"
                    className="surface-card overflow-hidden"
                  >
                    <div
                      className={cn(
                        "bg-gradient-to-b to-transparent px-5 pb-6 pt-8 text-center sm:px-8",
                        accountVerified
                          ? "from-brand-green-50 dark:from-brand-green-500/10"
                          : "from-brand-gold-50 dark:from-brand-gold-400/10"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mx-auto flex h-14 w-14 items-center justify-center rounded-2xl",
                          accountVerified
                            ? "bg-brand-green-600 text-white"
                            : "bg-brand-gold-400 text-brand-gold-950"
                        )}
                      >
                        {accountVerified ? (
                          <ShieldCheck className="h-7 w-7" />
                        ) : (
                          <Clock3 className="h-7 w-7" />
                        )}
                      </span>
                      <h2
                        id="verification-complete-title"
                        className="mt-4 font-display text-2xl font-bold tracking-tight text-foreground"
                      >
                        {accountVerificationStatus === "verified"
                          ? "Verification approved"
                          : "Verification submitted"}
                      </h2>
                      <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted-foreground sm:text-base">
                        {accountVerificationStatus === "verified"
                          ? "Your account is verified."
                          : "Your area is saved. Your ID details are with our review team."}
                      </p>
                      {verificationInAdminReview && (
                        <StatusCallout tone="pending" className="mx-auto mt-5 max-w-lg text-left">
                          <p>{inAdminReviewMessage}</p>
                        </StatusCallout>
                      )}
                    </div>

                    <ul className="divide-y divide-border/70 border-t border-border/70">
                      {REVIEWABLE_STEP_ORDER.map((stepType) => {
                        const statusEntry = serverStepMap.get(stepType);
                        const displayStatus: VerificationStatus = accountVerified
                          ? "approved"
                          : (stepType === "phone" && isPhoneReady) ||
                              (stepType === "location" && manualSubmitted)
                            ? "approved"
                            : (statusEntry?.status ?? "pending");
                        const detail = getStepStatusDetail(statusEntry);
                        return (
                          <li key={stepType} className="px-5 py-3.5 sm:px-8">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-sm font-semibold text-foreground">
                                {STEP_DISPLAY_LABELS[stepType]}
                              </span>
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset",
                                  STATUS_CHIP_CLASSES[displayStatus]
                                )}
                              >
                                {stepType === "location" && displayStatus === "approved"
                                  ? "Saved"
                                  : formatStatusLabel(displayStatus)}
                              </span>
                            </div>
                            {detail && (
                              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                {detail}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>

                    <div className="border-t border-border/70 px-5 py-5 sm:px-8">
                      <Button
                        variant="trust-verified"
                        size="lg"
                        asChild
                        className="w-full sm:w-auto"
                      >
                        <Link href={completionHref}>{getCompletionCtaLabel(completionHref)}</Link>
                      </Button>
                    </div>
                  </section>
                )}
              </div>

              <aside aria-label="About verification" className="space-y-4 lg:sticky lg:top-32">
                {step === "location" ? (
                  <section
                    aria-labelledby="verification-review-title"
                    className="surface-card p-4 sm:p-5"
                  >
                    <h2
                      id="verification-review-title"
                      className="font-body text-base font-bold text-foreground"
                    >
                      Review before saving
                    </h2>
                    <ul className="mt-3 divide-y divide-border/70 text-sm">
                      <ReviewRow
                        label="Phone"
                        done={phoneVerified}
                        value={phoneVerified ? "Verified" : "Pending"}
                      />
                      <ReviewRow
                        label="ID document"
                        done={idSent}
                        value={
                          uploadReceipts.id_doc
                            ? `${idDocumentStatus ? `${formatStatusLabel(idDocumentStatus)} - ` : ""}${uploadTimestampLabel(uploadReceipts.id_doc.uploadedAtIso)}`
                            : idSent
                              ? "Received"
                              : "Not taken yet: go back to the ID step to take the photo"
                        }
                        detail={
                          idChecksumValid && idDob
                            ? `Date of birth: ${idDob}${idGender ? `, ${idGender}` : ""}`
                            : null
                        }
                      />
                      <ReviewRow
                        label="Selfie"
                        done={selfieSent}
                        value={
                          uploadReceipts.selfie
                            ? `${selfieStatus ? `${formatStatusLabel(selfieStatus)} - ` : ""}${uploadTimestampLabel(uploadReceipts.selfie.uploadedAtIso)}`
                            : selfieSent
                              ? "Received"
                              : "Not taken yet: go back to the selfie step to take your photo"
                        }
                      />
                      <ReviewRow
                        label="Your area"
                        done={Boolean((locationSaved && locationSummary) || hasSelectedLocation)}
                        value={locationSummary || "Not set"}
                        detail={
                          locationSaved
                            ? "Saved"
                            : hasSelectedLocation
                              ? "Selected - not saved yet"
                              : null
                        }
                        detailTone={
                          locationVerified || (locationSaved && locationSummary) ? "good" : "muted"
                        }
                      />
                    </ul>
                  </section>
                ) : (
                  step !== "complete" && (
                    <WhatHappensNextPanel
                      independent={
                        checkView.kind === "manual"
                          ? null
                          : checkView.kind === "declined"
                            ? "declined"
                            : "unclear"
                      }
                    />
                  )
                )}
                {step === "complete" && accountVerified && <WhatHappensNextPanel verified />}
                <PrivacyPanel independent={checkView.kind !== "manual"} />
                <HelpLinkCard />
              </aside>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function ReviewRow({
  label,
  done,
  value,
  detail,
  detailTone = "muted",
}: {
  label: string;
  done: boolean;
  value: string;
  detail?: string | null;
  detailTone?: "good" | "muted";
}) {
  return (
    <li className="flex items-start gap-3 py-3 first:pt-1 last:pb-0">
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
          done ? "bg-brand-green-600 text-white" : "bg-muted text-muted-foreground"
        )}
      >
        {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock3 className="h-3.5 w-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{label}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{value}</p>
        {detail && (
          <p
            className={cn(
              "mt-0.5 text-xs leading-5",
              detailTone === "good" ? "font-medium text-link" : "text-muted-foreground"
            )}
          >
            {detail}
          </p>
        )}
      </div>
    </li>
  );
}
