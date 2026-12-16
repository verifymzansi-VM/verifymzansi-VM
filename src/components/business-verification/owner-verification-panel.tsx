"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  FileUp,
  Link2,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

import { CipcDocumentGuide } from "@/components/business-verification/cipc-document-guide";
import type { VisitArea } from "@/lib/business-verification/seen";
import {
  SeenRequest,
  VisitAlert,
  BookingStatus,
} from "@/components/business-verification/seen-request";
import { BusinessStickers } from "@/components/trust/business-stickers";
import { TrustPatch } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  checkChip,
  deriveCheckStatus,
  formatCheckDate,
  type CheckStatus,
  type CheckTone,
} from "@/lib/business-verification/check-status";
import { cn } from "@/lib/utils";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

type Message = { id: string; from: string; mine: boolean; body: string; createdAt: string };
type Case = {
  id: string;
  kind: "cipc" | "cipc_link" | "seen";
  status:
    "pending" | "info_requested" | "approved" | "rejected" | "revoked" | "expired" | "withdrawn";
  route: string | null;
  registrationNumber: string | null;
  reasonCode: string | null;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string | null;
  messages: Message[];
  reported?: boolean;
  requestedFor?: string | null;
  proposedFor?: string | null;
  updatedAt?: string;
  needsDocuments?: boolean;
  seenMethod?: string | null;
  seenScheduledFor?: string | null;
  representative: {
    email: string | null;
    position: string | null;
    emailVerified: boolean;
    codeSent: boolean;
  } | null;
};
type State = {
  visits?: VisitArea;
  business: { id: string; name: string; kind?: "business" | "listing" };
  stickers: {
    idReviewed: boolean;
    cipc: {
      verifiedAt: string;
      expiresAt: string | null;
      registrationNumber: string | null;
      registeredName: string | null;
      role: string | null;
      position: string | null;
      showFullRegisteredOffice: boolean;
    } | null;
    seen: {
      verifiedAt: string;
      expiresAt: string | null;
      method: string | null;
      city: string | null;
    } | null;
  };
  cases: Case[];
  linkable: Array<{
    businessId: string;
    businessName: string;
    registrationNumber: string;
    registeredName: string | null;
  }>;
};
type Preview = {
  readable: boolean;
  docType: string | null;
  registrationNumber: string | null;
  registeredName: string | null;
  status: string | null;
  directors: Array<{ name: string; role: string | null }>;
  registeredOffice: string | null;
  ownerListedAs: string | null;
  /** Null when we couldn't read the file at all. */
  looksOriginal: boolean | null;
  officeUsable: boolean;
  profileHasAddress: boolean;
};

/** Shown when the automatic read failed; the owner types the number. */
const UNREAD_PREVIEW: Preview = {
  readable: false,
  docType: null,
  registrationNumber: null,
  registeredName: null,
  status: null,
  directors: [],
  registeredOffice: null,
  ownerListedAs: null,
  looksOriginal: null,
  officeUsable: false,
  profileHasAddress: true,
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Checked before upload so the owner hears at once, not after a round trip. */
function uploadProblem(file: File): string | null {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!pdf) return "Upload the PDF you got from CIPC. Photos and scans can't be checked.";
  if (file.size > MAX_UPLOAD_BYTES) return "Files can be up to 5 MB.";
  return null;
}

const DOC_NAMES: Record<string, string> = {
  official_disclosure: "Disclosure Certificate",
  registration_certificate: "Registration Certificate (CoR14.3)",
  free_disclosure: "Free disclosure",
};

/** Dates in South African time, whatever the browser's time zone, so a
 * "renew by" date matches the reminder email. */
const formatDate = (iso: string | null) => formatCheckDate(iso);

/** Renewal opens 60 days before expiry. */
function renewDue(expiresAt: string | null) {
  return Boolean(expiresAt) && Date.parse(expiresAt as string) - Date.now() < 60 * 86_400_000;
}

async function fetchVerificationState(
  businessId: string
): Promise<{ state: State } | { error: string }> {
  try {
    const res = await fetch(`/api/businesses/${businessId}/verification`, { cache: "no-store" });
    if (!res.ok) return { error: await readError(res) };
    return { state: (await res.json()) as State };
  } catch {
    return { error: "Could not load verification status. Check your connection and try again." };
  }
}

async function readError(res: Response) {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? "Something went wrong. Please try again.";
}

const CHIP_TONE: Record<CheckTone, string> = {
  ok: "bg-meaning-ok/15 text-foreground",
  warn: "bg-meaning-warn/15 text-meaning-warn",
  bad: "bg-meaning-bad/15 text-meaning-bad",
  muted: "bg-muted text-muted-foreground",
};

function StepShell({
  kind,
  title,
  earned,
  chip,
  booking,
  children,
}: {
  kind: TrustPatchKind;
  title: string;
  /** The badge shows now: artwork in colour, otherwise greyed. */
  earned: boolean;
  chip: { label: string; tone: CheckTone };
  booking?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {/* Tapping the badge opens what it means. */}
            <span className={cn("shrink-0", !earned && "opacity-50 grayscale")}>
              <TrustPatch kind={kind} size="md" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold">{title}</h2>
              <p className="text-[13px] leading-snug text-muted-foreground">
                {booking ??
                  (kind === "seen"
                    ? earned
                      ? "Approved for this post."
                      : "We look at your business or item on a video call or a visit. You don't need CIPC registration."
                    : TRUST_PATCH_COPY[kind].meaning)}
              </p>
            </div>
          </div>
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-medium",
              CHIP_TONE[chip.tone]
            )}
          >
            {chip.label}
          </span>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

/** The last decision on a check, when it was not approved, removed or cancelled. */
function ClosedNote({ status }: { status: CheckStatus }) {
  if (status.state !== "not_approved" && status.state !== "removed" && status.state !== "cancelled")
    return null;
  const title =
    status.state === "removed"
      ? "Badge removed"
      : status.state === "cancelled"
        ? "Request cancelled"
        : "Last check not approved";
  const main =
    status.reason ??
    status.note ??
    (status.state === "cancelled"
      ? "Start again when you're ready."
      : "Ask our team if you're not sure why.");
  return (
    <div
      className={cn(
        "rounded-xl border p-3 text-sm text-foreground",
        status.state === "cancelled"
          ? "border-border bg-muted/40"
          : "border-meaning-bad/40 bg-meaning-bad/10"
      )}
    >
      <p className="font-semibold">{title}</p>
      <p>{main}</p>
      {status.reason && status.note ? (
        <p className="mt-1 text-muted-foreground">{status.note}</p>
      ) : null}
    </div>
  );
}

/** Approved and not ended, but held back until the owner's ID is reviewed again. */
function PausedNote() {
  return (
    <div className="space-y-2 rounded-xl border border-meaning-warn/40 bg-meaning-warn/10 p-3 text-sm">
      <p className="font-semibold">Paused: your ID needs to be reviewed again</p>
      <p>The badge comes back once your ID is reviewed.</p>
      <Link href="/verification" className="font-semibold underline underline-offset-2">
        Go to verification
      </Link>
    </div>
  );
}

function Thread({
  caseItem,
  businessId,
  onSent,
}: {
  caseItem: Case;
  businessId: string;
  onSent: () => void;
}) {
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = caseItem.status === "pending" || caseItem.status === "info_requested";

  async function send() {
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("caseId", caseItem.id);
    if (body.trim()) form.set("body", body.trim());
    if (file) form.set("file", file);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/messages`, {
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      if (!res.ok) return setError(await readError(res));
      setBody("");
      setFile(null);
      setFileInputKey((k) => k + 1);
      onSent();
    } catch {
      setError("Could not send your message. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {caseItem.messages.length > 0 && (
        <ol className="space-y-2" aria-label="Messages">
          {caseItem.messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                m.mine ? "ml-auto bg-brand-green-700 text-white" : "bg-muted text-foreground"
              )}
            >
              <p className="text-xs font-medium opacity-80">
                {m.from} · {formatDate(m.createdAt)}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <div className="space-y-2">
          <Label htmlFor={`reply-${caseItem.id}`}>Reply to our team</Label>
          <Textarea
            id={`reply-${caseItem.id}`}
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Optional message"
          />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Label htmlFor={`reply-file-${caseItem.id}`} className="sr-only">
              Attach a new document
            </Label>
            <Input
              key={fileInputKey}
              id={`reply-file-${caseItem.id}`}
              type="file"
              accept={
                caseItem.kind === "cipc"
                  ? "application/pdf,.pdf"
                  : "application/pdf,image/jpeg,image/png,image/webp"
              }
              onChange={(e) => {
                const selected = e.target.files?.[0] ?? null;
                const problem =
                  selected && caseItem.kind === "cipc" ? uploadProblem(selected) : null;
                setError(problem);
                setFile(problem ? null : selected);
                if (problem) e.currentTarget.value = "";
              }}
            />
            <Button
              onClick={send}
              disabled={busy || (!body.trim() && !file)}
              className="h-11 gap-1.5"
            >
              {busy ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Send aria-hidden="true" className="h-4 w-4" />
              )}
              Send
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function RepresentativeSteps({
  caseItem,
  businessId,
  onDone,
}: {
  caseItem: Case;
  businessId: string;
  onDone: () => void;
}) {
  const rep = caseItem.representative;
  const [email, setEmail] = useState(rep?.email ?? "");
  const [position, setPosition] = useState(rep?.position ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function call(body: Record<string, unknown>) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/work-email`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ caseId: caseItem.id, ...body }),
      });
      if (!res.ok) return setMessage({ text: await readError(res), error: true });
      if (body.action === "send")
        setMessage({ text: "Code sent. Check your work inbox.", error: false });
      onDone();
    } catch {
      setMessage({ text: "Network error. Check your connection and try again.", error: true });
    } finally {
      setBusy(false);
    }
  }

  if (rep?.emailVerified) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-meaning-ok/10 p-2 text-sm text-foreground">
        <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        Work email {rep.email} confirmed. Our team will phone your company on a number we find
        ourselves to confirm you can represent it.
      </p>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <p className="font-medium">Confirm your work email</p>
      <p className="text-muted-foreground">
        Use an address on your company&apos;s own website domain (not Gmail or Outlook).
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="rep-email">Work email</Label>
          <Input
            id="rep-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rep-position">Your position</Label>
          <Input
            id="rep-position"
            value={position}
            maxLength={40}
            placeholder="e.g. Marketing Manager"
            onChange={(e) => setPosition(e.target.value)}
          />
        </div>
      </div>
      <Button
        variant="outline"
        className="h-11"
        disabled={busy || !email.trim() || position.trim().length < 2}
        onClick={() => call({ action: "send", email: email.trim(), position: position.trim() })}
      >
        {rep?.codeSent ? "Send a new code" : "Send code"}
      </Button>
      {rep?.codeSent && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="rep-code">6-digit code</Label>
            <Input
              id="rep-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <Button
            className="h-11"
            disabled={busy || code.length !== 6}
            onClick={() => call({ action: "verify", code })}
          >
            Confirm
          </Button>
        </div>
      )}
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={cn("text-sm", message.error && "text-destructive")}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

function CipcUpload({ businessId, onSubmitted }: { businessId: string; onSubmitted: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [number, setNumber] = useState("");
  const [representative, setRepresentative] = useState<boolean | null>(null);
  const [applicant, setApplicant] = useState<File | null>(null);
  const [director, setDirector] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  function chooseId(file: File | undefined, update: (file: File | null) => void) {
    setConsent(false);
    const invalid =
      file &&
      (file.size === 0 ||
        file.size > MAX_UPLOAD_BYTES ||
        !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type));
    update(invalid ? null : (file ?? null));
    setError(invalid ? "Choose an ID photo or PDF up to 5 MB." : null);
  }
  const [useOffice, setUseOffice] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function read(selected: File) {
    setPreview(null);
    setRepresentative(null);
    setDirector(null);
    setApplicant(null);
    setConsent(false);
    setNumber("");
    setUseOffice(false);
    setError(null);
    const problem = uploadProblem(selected);
    if (problem) {
      setFile(null);
      return setError(problem);
    }
    setFile(selected);
    setBusy("reading");
    const form = new FormData();
    form.set("file", selected);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/cipc/preview`, {
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      if (!res.ok) {
        setError(await readError(res));
        // If reading failed on our side (busy or down), the owner can still send
        // the document; our team reads every file anyway. Upload errors (size,
        // type) stay errors.
        if (res.status === 429 || res.status >= 500) setPreview(UNREAD_PREVIEW);
        return;
      }
      const data = (await res.json()) as { preview: Preview };
      setPreview(data.preview);
      setNumber(data.preview.registrationNumber ?? "");
    } catch {
      setError("Could not preview the PDF right now. You can still submit it for review.");
      setPreview(UNREAD_PREVIEW);
    } finally {
      setBusy(null);
    }
  }

  // Drag a PDF onto the upload area; tapping it opens the file picker.
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const dropped = e.dataTransfer.files?.[0];
      if (dropped && busy === null) void read(dropped);
    },
  };

  async function submit() {
    if (!file || !consent || representative === null || !applicant || (representative && !director))
      return;
    setBusy("sending");
    setError(null);
    const form = new FormData();
    form.set("file", file);
    form.set("consent", "1");
    form.set("applicantId", applicant);
    if (representative && director) form.set("directorId", director);
    if (number.trim()) form.set("registrationNumber", number.trim());
    form.set("route", representative ? "representative" : "director");
    if (preview?.officeUsable && useOffice) form.set("useOfficeAsAddress", "1");
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/cipc`, {
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      if (!res.ok) return setError(await readError(res));
      onSubmitted();
    } catch {
      setError("Could not upload your document. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Which document do we need?</h3>
        <CipcDocumentGuide />
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>
            Download your Registration Certificate (CoR14.3) or a disclosure from BizPortal or CIPC
            eServices.{" "}
            <Link
              href="/help/business-verification#documents"
              className="font-medium text-foreground underline underline-offset-2"
            >
              How
            </Link>
          </li>
          <li>
            Upload that PDF as it is. Don&apos;t open and save it in another app, print it, scan it
            or photograph it.
          </li>
        </ol>
      </div>

      <div {...dropHandlers}>
        <label
          htmlFor="cipc-file"
          className={cn(
            "flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-4 text-center text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
            dragging ? "border-link bg-muted" : "border-border hover:bg-muted/40"
          )}
        >
          <FileUp aria-hidden="true" className="h-6 w-6 text-muted-foreground" />
          <span className="max-w-full truncate font-medium">
            {file ? file.name : "Upload your CIPC PDF"}
          </span>
          <span className="text-xs text-muted-foreground">
            {file
              ? "Tap to choose a different file"
              : "Drop it here or tap to choose · PDF up to 5 MB"}
          </span>
          <input
            id="cipc-file"
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={busy !== null}
            onChange={(e) => {
              const selected = e.target.files?.[0];
              // Clear so choosing the same file again (to retry) fires again.
              e.currentTarget.value = "";
              if (selected) void read(selected);
            }}
          />
        </label>
      </div>

      {busy === "reading" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Reading your document…
        </p>
      )}

      {preview && (
        <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          {preview.readable ? (
            <>
              <p className="font-semibold">What we read</p>
              <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1">
                {preview.docType && (
                  <>
                    <dt className="text-muted-foreground">Document</dt>
                    <dd>{DOC_NAMES[preview.docType] ?? preview.docType}</dd>
                  </>
                )}
                {preview.registeredName && (
                  <>
                    <dt className="text-muted-foreground">Company</dt>
                    <dd>{preview.registeredName}</dd>
                  </>
                )}
                {preview.status && (
                  <>
                    <dt className="text-muted-foreground">Status</dt>
                    <dd>{preview.status}</dd>
                  </>
                )}
                {preview.registeredOffice && (
                  <>
                    <dt className="text-muted-foreground">Registered office</dt>
                    <dd>{preview.registeredOffice}</dd>
                  </>
                )}
                {preview.directors.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">Directors</dt>
                    <dd>{preview.directors.map((d) => d.name).join("; ")}</dd>
                  </>
                )}
              </dl>
              {preview.looksOriginal !== null && (
                <p
                  className={cn(
                    "flex items-start gap-2 rounded-lg p-2",
                    preview.looksOriginal
                      ? "bg-meaning-ok/10 text-foreground"
                      : "bg-meaning-warn/10 text-foreground"
                  )}
                >
                  {preview.looksOriginal ? (
                    <>
                      <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> Looks
                      like an original CIPC download.
                    </>
                  ) : (
                    <>
                      <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> This
                      file seems to have been changed after CIPC issued it. For a faster review,
                      upload a fresh copy from CIPC. You can still send this one.
                    </>
                  )}
                </p>
              )}
              <p
                className={cn(
                  "flex items-start gap-2 rounded-lg p-2",
                  preview.ownerListedAs
                    ? "bg-meaning-ok/10 text-foreground"
                    : "bg-meaning-warn/10 text-foreground"
                )}
              >
                {preview.ownerListedAs ? (
                  <>
                    <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> You appear as{" "}
                    {preview.ownerListedAs}.
                  </>
                ) : (
                  <>
                    <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> We
                    couldn&apos;t find you on the director list. You can still send it, and our team
                    will check.
                  </>
                )}
              </p>
            </>
          ) : (
            <p>
              We couldn&apos;t read this file automatically. You can still send it — our team checks
              every document.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cipc-number">Registration number</Label>
            <Input
              id="cipc-number"
              value={number}
              inputMode="text"
              autoCapitalize="characters"
              maxLength={24}
              placeholder="e.g. 2020/123456/07"
              onChange={(e) => setNumber(e.target.value)}
            />
          </div>

          {preview.officeUsable && (
            <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={useOffice}
                onChange={(e) => setUseOffice(e.target.checked)}
                className="mt-1 h-4 w-4 accent-brand-green-700"
              />
              <span>
                Use the registered office as my business address on my public profile.{" "}
                <span className="text-muted-foreground">
                  We fill it in once we approve. Leave this off if it&apos;s your accountant&apos;s
                  address.
                </span>
              </span>
            </label>
          )}

          <fieldset className="space-y-2">
            <legend className="font-semibold">Who is applying?</legend>
            {[false, true].map((rep) => (
              <label
                key={String(rep)}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-background p-3"
              >
                <input
                  type="radio"
                  name="cipc-role"
                  checked={representative === rep}
                  onChange={() => {
                    setRepresentative(rep);
                    setDirector(null);
                    setConsent(false);
                  }}
                />
                {rep
                  ? "I represent the company, for example as a manager"
                  : "I’m a director or member on the CIPC document"}
              </label>
            ))}
          </fieldset>
          {representative !== null && (
            <div className="space-y-3">
              <p>
                Send a fresh copy for this check. Use a clear photo or PDF up to 5 MB per person.
              </p>
              <Label htmlFor="applicant-id">Your ID</Label>
              <Input
                id="applicant-id"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => chooseId(e.target.files?.[0], setApplicant)}
              />
              {representative && (
                <>
                  <Label htmlFor="director-id">
                    ID of the director or member listed on the CIPC document
                  </Label>
                  <Input
                    id="director-id"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => chooseId(e.target.files?.[0], setDirector)}
                  />
                  <p>We’ll also check your work email and call the company to confirm your role.</p>
                </>
              )}
              <p className="text-muted-foreground">
                Reviewers compare these encrypted files with CIPC. Files expire within 30 days of
                upload, even if we haven’t decided. A legal or fraud hold can delay deletion. The
                verified company name and number stay on your account for reuse.
              </p>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1 h-4 w-4"
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                {representative
                  ? "I have the director’s permission to share their ID and I agree to this check."
                  : "I agree to the use of my ID for this check."}
              </label>
            </div>
          )}

          <Button
            onClick={submit}
            disabled={
              busy !== null ||
              !number.trim() ||
              !applicant ||
              !consent ||
              representative === null ||
              (representative && !director)
            }
            className="h-11 w-full gap-1.5 sm:w-auto"
          >
            {busy === "sending" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Send aria-hidden="true" className="h-4 w-4" />
            )}
            Send for review
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function OwnerVerificationPanel({
  businessId,
  initialCheck,
}: {
  businessId: string;
  initialCheck?: "seen" | "cipc";
}) {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Errors from actions on a loaded page (renew, link, cancel, visibility).
  const [actionError, setActionError] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);

  const [savingOffice, setSavingOffice] = useState(false);

  const load = useCallback(async () => {
    const result = await fetchVerificationState(businessId);
    if ("error" in result) setLoadError(result.error);
    else setState(result.state);
  }, [businessId]);

  useEffect(() => {
    let cancelled = false;
    void fetchVerificationState(businessId).then((result) => {
      if (cancelled) return;
      if ("error" in result) setLoadError(result.error);
      else setState(result.state);
    });
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  async function withdraw(caseId: string, what: string) {
    if (!window.confirm(`Cancel this ${what}? You can start again later.`)) return;
    setActionError(null);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/withdraw`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ caseId }),
      });
      if (!res.ok) return setActionError(await readError(res));
      void load();
    } catch {
      setActionError("Network error. Check your connection and try again.");
    }
  }

  async function setOfficeVisibility(showFull: boolean) {
    setActionError(null);
    setSavingOffice(true);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/office-visibility`, {
        method: "PATCH",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ showFull }),
      });
      if (!res.ok) return setActionError(await readError(res));
      void load();
    } catch {
      setActionError("Network error. Check your connection and try again.");
    } finally {
      setSavingOffice(false);
    }
  }

  async function link(sourceBusinessId: string) {
    setActionError(null);
    setLinking(sourceBusinessId);
    try {
      const res = await fetch(`/api/businesses/${businessId}/verification/link`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ sourceBusinessId }),
      });
      if (!res.ok) return setActionError(await readError(res));
      void load();
    } catch {
      setActionError("Network error. Check your connection and try again.");
    } finally {
      setLinking(null);
    }
  }

  if (loadError && !state) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {loadError}
      </p>
    );
  }
  if (!state) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Loading…
      </p>
    );
  }

  const { stickers } = state;
  const listing = state.business.kind === "listing";
  const selected = listing ? "seen" : initialCheck;
  const cipcCases = state.cases.filter((c) => c.kind !== "seen");
  const openCipc = cipcCases.find((c) => c.status === "pending" || c.status === "info_requested");
  const seenCases = state.cases.filter((c) => c.kind === "seen");
  const openSeen = seenCases.find((c) => c.status === "pending" || c.status === "info_requested");
  const cipc = deriveCheckStatus(stickers, state.cases, "cipc");
  const seen = deriveCheckStatus(stickers, state.cases, "seen");
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div>
            <p className="text-sm text-muted-foreground">{listing ? "Market item" : "Business"}</p>
            <p className="text-lg font-semibold">{state.business.name}</p>
          </div>
          <BusinessStickers
            size="md"
            state={{
              idReviewed: stickers.idReviewed,
              cipcCheckedAt: stickers.cipc?.verifiedAt,
              seenAt: stickers.seen?.verifiedAt,
              seenMethod: stickers.seen?.method,
              seenCity: stickers.seen?.city,
            }}
          />
        </CardContent>
      </Card>

      {actionError && (
        <p
          role="alert"
          className="rounded-xl border border-meaning-bad/40 bg-meaning-bad/10 p-3 text-sm text-foreground"
        >
          {actionError}
        </p>
      )}

      {!stickers.idReviewed && (
        <StepShell
          kind="id"
          title="ID reviewed"
          earned={false}
          chip={{ label: "Not yet", tone: "muted" }}
        >
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Verify your ID first. The other badges build on it.
            </p>
            <Button asChild className="h-11">
              <Link href="/verification">Verify my ID</Link>
            </Button>
          </div>
        </StepShell>
      )}
      {!listing && (
        <nav
          aria-label="Choose a check"
          className="flex rounded-xl bg-muted p-1 text-sm font-medium"
        >
          {(["seen", "cipc"] as const).map((kind) => (
            <Link
              key={kind}
              className={cn(
                "flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-center",
                selected === kind && "bg-background shadow-sm"
              )}
              aria-current={selected === kind ? "page" : undefined}
              href={`/dashboard/businesses/${businessId}/verification?check=${kind}`}
            >
              {kind === "seen" ? "Video call or visit" : "CIPC registration"}
            </Link>
          ))}
        </nav>
      )}
      {selected !== "seen" && (
        <StepShell kind="cipc" title="CIPC registered" earned={cipc.earned} chip={checkChip(cipc)}>
          <div className="space-y-4">
            {stickers.cipc && (
              <div className="space-y-3 text-sm">
                <p>
                  Registered as <span className="font-medium">{stickers.cipc.registeredName}</span>{" "}
                  · {stickers.cipc.registrationNumber}
                  {stickers.cipc.position ? ` · you: ${stickers.cipc.position}` : ""}
                </p>
                <p className="text-muted-foreground">
                  Checked {formatDate(stickers.cipc.verifiedAt)}
                  {stickers.cipc.expiresAt
                    ? ` · renew by ${formatDate(stickers.cipc.expiresAt)}`
                    : ""}
                </p>
                <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={stickers.cipc.showFullRegisteredOffice}
                    disabled={savingOffice}
                    onChange={(e) => setOfficeVisibility(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-brand-green-700"
                  />
                  <span>
                    Show the full street address of my registered office.{" "}
                    <span className="text-muted-foreground">
                      {savingOffice ? "Saving…" : "Off: only suburb, city and province show."}
                    </span>
                  </span>
                </label>
              </div>
            )}
            {!openCipc && stickers.idReviewed && state.linkable.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-medium">Verified companies on your account</h3>
                <p className="text-sm text-muted-foreground">
                  Choose the company this profile represents. We’ll confirm the link before
                  displaying its badge.
                </p>
                {state.linkable.map((l) => (
                  <Button
                    className="h-auto min-h-11 w-full justify-start gap-2 whitespace-normal text-left"
                    key={l.businessId}
                    variant="outline"
                    disabled={!!linking}
                    onClick={() => link(l.businessId)}
                  >
                    <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {l.registeredName ?? l.businessName} · {l.registrationNumber}
                  </Button>
                ))}
              </div>
            )}
            {openCipc ? (
              <div className="space-y-3">
                <p className="text-sm">
                  {openCipc.needsDocuments
                    ? "We need fresh documents. Cancel this request and apply again with the required IDs."
                    : openCipc.status === "info_requested"
                      ? "Our team needs something from you — see the message below."
                      : openCipc.kind === "cipc_link"
                        ? "We're confirming this profile belongs to your verified company."
                        : "We're checking your document against CIPC's records. This usually takes one business day."}
                </p>
                {!openCipc.needsDocuments && openCipc.route === "representative" && (
                  <RepresentativeSteps caseItem={openCipc} businessId={businessId} onDone={load} />
                )}
                <Thread caseItem={openCipc} businessId={businessId} onSent={load} />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    className="h-11"
                    onClick={() => withdraw(openCipc.id, "request")}
                  >
                    Cancel this request
                  </Button>
                </div>
              </div>
            ) : stickers.cipc ? (
              <details open={renewDue(stickers.cipc.expiresAt)}>
                <summary className="cursor-pointer font-medium">
                  {renewDue(stickers.cipc.expiresAt)
                    ? "Renew with fresh documents"
                    : "Verify another company"}
                </summary>
                <p className="my-3 text-sm">
                  Approval changes the badge on this profile. Your other verified companies stay on
                  your account until expiry.
                </p>
                <CipcUpload businessId={businessId} onSubmitted={load} />
              </details>
            ) : cipc.state === "paused" ? (
              <PausedNote />
            ) : !stickers.idReviewed ? (
              <p className="text-sm text-muted-foreground">Available once your ID is reviewed.</p>
            ) : (
              <div className="space-y-4">
                {cipc.state === "expired" && <p>Renew with a fresh CIPC document and ID.</p>}
                <ClosedNote status={cipc} />
                <CipcUpload businessId={businessId} onSubmitted={load} />
              </div>
            )}
          </div>
        </StepShell>
      )}

      {selected !== "cipc" && (
        <StepShell
          kind="seen"
          title="Viewed by VerifyMzansi"
          earned={seen.earned}
          chip={checkChip(seen)}
          booking={
            openSeen
              ? openSeen.reported
                ? "Awaiting a final decision."
                : openSeen.seenScheduledFor
                  ? "Appointment confirmed"
                  : "Awaiting confirmation"
              : undefined
          }
        >
          {openSeen ? (
            <div className="space-y-3">
              <BookingStatus businessId={businessId} item={openSeen} onDone={load} />
              <details open={!!openSeen.messages.length}>
                <summary className="cursor-pointer text-sm font-medium">
                  Messages ({openSeen.messages.length})
                </summary>
                <Thread caseItem={openSeen} businessId={businessId} onSent={load} />
              </details>
              <Button
                variant="ghost"
                className="h-11"
                onClick={() => withdraw(openSeen.id, "check")}
              >
                Cancel this check
              </Button>
            </div>
          ) : stickers.seen ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {stickers.seen.method === "visit" ? "Visited" : "Seen on live video"} ·{" "}
                {formatDate(stickers.seen.verifiedAt)}
                {renewDue(stickers.seen.expiresAt)
                  ? ` · renew by ${formatDate(stickers.seen.expiresAt as string)}`
                  : ""}
              </p>
              {/* Renewal opens 60 days before expiry, as for CIPC: book the next check now. */}
              {renewDue(stickers.seen.expiresAt) && stickers.idReviewed && (
                <SeenRequest
                  listing={listing}
                  area={state.visits}
                  businessId={businessId}
                  onBooked={load}
                />
              )}
            </div>
          ) : seen.state === "paused" ? (
            <PausedNote />
          ) : !stickers.idReviewed ? (
            <p className="text-sm text-muted-foreground">Available once your ID is reviewed.</p>
          ) : (
            <div className="space-y-4">
              {seen.state === "expired" && (
                <p className="text-sm">
                  Your badge ended{seen.expiresAt ? ` on ${formatDate(seen.expiresAt)}` : ""}. Book
                  a new check to renew it.
                </p>
              )}
              <ClosedNote status={seen} />
              <SeenRequest
                listing={listing}
                area={state.visits}
                businessId={businessId}
                onBooked={load}
              />
            </div>
          )}
          {!listing && !openSeen && !stickers.seen && stickers.idReviewed && (
            <VisitAlert businessId={businessId} area={state.visits} onDone={load} />
          )}
        </StepShell>
      )}

      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <FileUp aria-hidden="true" className="h-4 w-4" />
        <Link href="/help/business-verification" className="underline underline-offset-2">
          How business verification works
        </Link>
      </p>
    </div>
  );
}
