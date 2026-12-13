"use client";
import { DocumentViewer } from "./document-viewer";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Loader2, Send } from "lucide-react";

import { CallbackForm } from "@/components/admin/business-verification/callback-form";
import { SeenPanel } from "@/components/admin/business-verification/seen-panel";
import { seenApprovalGaps, type SeenState } from "@/lib/business-verification/seen";
import { ClaimBadge, useQueueClaim } from "@/components/admin/queue-claims";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CaseDetail } from "@/lib/business-verification/admin-queries";
import { cn } from "@/lib/utils";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

type Detail = NonNullable<CaseDetail>;

const REASONS: Array<{ code: string; label: string; note: string }> = [
  {
    code: "not_in_business",
    label: "Not In Business",
    note: "CIPC shows the company is not In Business. Bring your annual returns up to date with CIPC, then send a new disclosure.",
  },
  {
    code: "owner_not_director",
    label: "Owner not a director",
    note: "Your verified ID isn't on CIPC's director list. If you're a manager or other staff member, use the company representative option.",
  },
  {
    code: "document_not_cipc",
    label: "Not a CIPC document",
    note: "The file isn't a CIPC document. Upload the disclosure or registration certificate you downloaded from CIPC.",
  },
  {
    code: "document_altered",
    label: "Document altered",
    note: "The document appears to have been edited. Download a fresh copy from CIPC and upload it unchanged.",
  },
  {
    code: "details_mismatch",
    label: "Details don't match CIPC",
    note: "The details on your document don't match CIPC's records.",
  },
  {
    code: "conflict_other_owner",
    label: "Held by another owner",
    note: "Another account already holds this company's badge. Contact support so we can look into it.",
  },
  {
    code: "unreadable",
    label: "Unreadable",
    note: "We couldn't read your file. Upload the PDF you downloaded from CIPC.",
  },
  { code: "other", label: "Other", note: "" },
];

const SEEN_REASONS: typeof REASONS = [
  {
    code: "visit_not_confirmed",
    label: "Couldn't confirm the viewing",
    note: "We couldn’t confirm what was shown during the viewing. You can book a new check when you're ready.",
  },
  { code: "other", label: "Other", note: "" },
];

async function postJson(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, {
    method,
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    verifyUrl?: string;
  };
  if (!res.ok) {
    throw Object.assign(new Error(data.error ?? "That did not work. Try again."), {
      code: data.code,
      verifyUrl: data.verifyUrl,
    });
  }
  return data;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4 sm:p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function CopyField({ label, value }: { label: string; value: string | null }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timeout = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timeout);
  }, [status]);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <span className="select-all break-words text-sm font-semibold [overflow-wrap:anywhere]">
          {value || "Unavailable"}
        </span>
        {value && (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 px-2 text-link"
            aria-label={"Copy " + label.toLowerCase()}
            onClick={copy}
          >
            {status === "copied" ? <Check size={15} /> : <Copy size={15} />}
            <span aria-live="polite">{status === "copied" ? "Copied" : "Copy"}</span>
          </Button>
        )}
      </div>
      {status === "failed" && (
        <p role="status" className="text-xs">
          Select the {label.toLowerCase()} and copy it manually.
        </p>
      )}
    </div>
  );
}

function Lookup({ detail }: { detail: Detail }) {
  return (
    <div className="grid items-center gap-3 sm:grid-cols-2 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-8">
      <CopyField label="Enterprise number" value={detail.registrationNumber} />
      <CopyField label="Enterprise name" value={detail.parsed.registeredName} />
      <Button variant="outline" asChild>
        <a href="https://bizportal.gov.za/" target="_blank" rel="noopener noreferrer">
          Open CIPC BizPortal <ExternalLink aria-hidden size={16} />
        </a>
      </Button>
    </div>
  );
}

function OfficeForm({
  detail,
  onDone,
  blocked,
}: {
  detail: Detail;
  onDone: () => void;
  blocked: boolean;
}) {
  const office = (detail.registeredOffice ?? {}) as {
    streetLines?: string[];
    suburb?: string | null;
    city?: string | null;
    province?: string | null;
    postalCode?: string | null;
    cityKnown?: boolean;
  };
  const [values, setValues] = useState({
    street: (office.streetLines ?? []).join(", "),
    suburb: office.suburb ?? "",
    city: office.city ?? "",
    province: office.province ?? "",
    postalCode: office.postalCode ?? "",
  });
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setMsg(null);
    try {
      await postJson(
        `/api/admin/business-verification/${detail.id}/office`,
        {
          expectedUpdatedAt: detail.updatedAt,
          streetLines: values.street
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 3),
          suburb: values.suburb.trim() || null,
          city: values.city.trim(),
          province: values.province.trim(),
          postalCode: values.postalCode.trim() || null,
        },
        "PATCH"
      );
      onDone();
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Could not save.");
    }
  }

  const field = (key: keyof typeof values, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`office-${key}`}>{label}</Label>
      <Input
        id={`office-${key}`}
        value={values[key]}
        onChange={(e) => setValues({ ...values, [key]: e.target.value })}
      />
    </div>
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Shown on the profile as suburb, city and province. The street shows only if the owner
        chooses.
        {office.cityKnown === false ? " The city isn't in our list — check the spelling." : ""}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("street", "Street (comma-separated lines)")}
        {field("suburb", "Suburb")}
        {field("city", "City")}
        {field("province", "Province")}
        {field("postalCode", "Postal code")}
      </div>
      <Button variant="outline" onClick={save} disabled={blocked} className="h-11">
        Save registered office
      </Button>
      {msg && (
        <p role="alert" className="text-sm text-destructive">
          {msg}
        </p>
      )}
    </div>
  );
}

function Messages({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setError(null);
    try {
      await postJson(`/api/admin/business-verification/${detail.id}/message`, { body });
      setBody("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send.");
    }
  }
  return (
    <div className="space-y-3">
      {detail.messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">No messages yet.</p>
      ) : (
        <ol className="space-y-2">
          {detail.messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                m.author_role === "staff" ? "ml-auto bg-brand-green-700 text-white" : "bg-muted"
              )}
            >
              <p className="text-xs opacity-80">
                {m.author_role === "staff" ? "Staff" : "Owner"} ·{" "}
                {new Date(m.created_at).toLocaleString("en-ZA")}
                {m.attachment_file_id ? " · sent a file" : ""}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
      )}
      {detail.kind === "seen" && (
        <div className="space-y-2">
          <Label htmlFor="staff-message">Message the owner (doesn&apos;t change the status)</Label>
          <Textarea
            id="staff-message"
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button variant="outline" className="h-11 gap-1.5" disabled={!body.trim()} onClick={send}>
            <Send aria-hidden="true" className="h-4 w-4" /> Send
          </Button>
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

function Decide({
  detail,
  viewerId,
  canDecideSenior,
  blocked,
  unread,
  onDone,
}: {
  detail: Detail;
  viewerId: string;
  canDecideSenior: boolean;
  blocked: boolean;
  unread: number;
  onDone: () => void;
}) {
  const [inBusiness, setInBusiness] = useState(false);
  const [ownerConfirmed, setOwnerConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [companyMatched, setCompanyMatched] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const open = detail.status === "pending" || detail.status === "info_requested";
  const waitingOnStaff = detail.status === "pending";

  async function run(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setError(null);
    try {
      await postJson(`/api/admin/business-verification/${detail.id}/decide`, {
        action,
        expectedUpdatedAt: detail.updatedAt,
        ...extra,
      });
      onDone();
    } catch (err) {
      const { code, verifyUrl } = err as { code?: string; verifyUrl?: string };
      if ((code === "step_up_required" || code === "mfa_required") && verifyUrl) {
        router.push(staffVerifyHref(verifyUrl, `/admin/business-verification/${detail.id}`));
        return;
      }
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  if (detail.status === "approved") {
    return canDecideSenior ? (
      <div className="space-y-3">
        <p className="text-sm">
          Approved {detail.decidedAt ? new Date(detail.decidedAt).toLocaleDateString("en-ZA") : ""}
          {detail.expiresAt
            ? ` · renews by ${new Date(detail.expiresAt).toLocaleDateString("en-ZA")}`
            : ""}
          .
        </p>
        <ReasonPicker
          reasons={detail.kind === "seen" ? SEEN_REASONS : REASONS}
          reason={reason}
          setReason={setReason}
          note={note}
          setNote={setNote}
        />
        <Button
          variant="destructive"
          className="h-11"
          disabled={!reason || !note.trim() || busy !== null}
          onClick={() => run("revoke", { reasonCode: reason, note })}
        >
          Remove patch
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    ) : (
      <p className="text-sm">Approved. Only a governance controller or admin can remove a patch.</p>
    );
  }
  if (!open) {
    return (
      <p className="text-sm">
        {detail.status} {detail.reviewNote ? `— ${detail.reviewNote}` : ""}
      </p>
    );
  }

  const isSeen = detail.kind === "seen";
  const missing = isSeen
    ? seenApprovalGaps(detail.seen as SeenState | null, viewerId)
    : (detail.evidence?.missing ?? []);
  if (!isSeen) {
    const checks = { companyMatched, inBusiness, ownerConfirmed };
    const confirmations = [
      {
        label: "Enterprise number and name match BizPortal",
        value: companyMatched,
        set: setCompanyMatched,
      },
      { label: "BizPortal shows In Business", value: inBusiness, set: setInBusiness },
      {
        label:
          detail.route === "representative"
            ? "Applicant ID matches the profile and director ID matches BizPortal"
            : "ID matches the applicant and an active director or member on BizPortal",
        value: ownerConfirmed,
        set: setOwnerConfirmed,
      },
    ];
    const canApprove =
      !blocked &&
      !busy &&
      detail.evidence?.ready &&
      !missing.length &&
      (detail.kind === "cipc_link" || (!unread && confirmations.every((item) => item.value)));
    return (
      <div className="space-y-3">
        {missing.length > 0 && !blocked && (
          <ul className="space-y-1 rounded-lg bg-meaning-warn/10 p-3 text-sm">
            {missing.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {rejecting ? (
          <>
            <Label htmlFor="rejection-note">Why are you rejecting this application?</Label>
            <Textarea
              id="rejection-note"
              required
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
              aria-describedby="note-help"
            />
            <p id="note-help" className="text-xs text-muted-foreground">
              The applicant sees this note. Leave out ID numbers and contact details.
            </p>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                disabled={blocked || !!busy || !note.trim()}
                onClick={() => run("reject", { reasonCode: "other", note: note.trim() })}
              >
                Confirm rejection
              </Button>
              <Button
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setRejecting(false);
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            {detail.kind === "cipc" && (
              <fieldset disabled={blocked || !!busy}>
                <legend className="sr-only">Confirm before approving</legend>
                {confirmations.map((item) => (
                  <label
                    key={item.label}
                    className="flex min-h-10 cursor-pointer items-center gap-3 py-1 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-brand-green-700"
                      checked={item.value}
                      onChange={(e) => item.set(e.target.checked)}
                    />
                    {item.label}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                className="h-11"
                disabled={!canApprove}
                onClick={() => run("approve", { checks })}
              >
                {busy === "approve" ? (
                  <Loader2 aria-hidden size={16} className="animate-spin" />
                ) : (
                  <Check aria-hidden size={16} />
                )}{" "}
                Approve
              </Button>
              <Button
                variant="outline"
                className="h-11 text-destructive"
                disabled={blocked || !!busy}
                onClick={() => {
                  setRejecting(true);
                  setError(null);
                }}
              >
                Reject
              </Button>
              {unread > 0 && !missing.length && !blocked && (
                <span role="status" className="text-sm text-muted-foreground">
                  View all documents to approve.
                </span>
              )}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {missing.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-meaning-bad/10 p-3 text-sm text-foreground">
          {missing.map((m) => (
            <li key={m}>• {m}</li>
          ))}
        </ul>
      )}
      <Button
        className="h-11 gap-1.5"
        disabled={busy !== null || blocked || !waitingOnStaff || missing.length > 0}
        onClick={() => run("approve", { note: note || undefined })}
      >
        {busy === "approve" ? (
          <Loader2 aria-hidden size={16} className="animate-spin" />
        ) : (
          <Check aria-hidden size={16} />
        )}{" "}
        Approve
      </Button>

      {!waitingOnStaff && (
        <p className="rounded-xl bg-muted p-3 text-sm">
          Waiting on the owner. Approve once they reply and the case is back with staff.
        </p>
      )}
      <div className="space-y-3 border-t pt-4">
        <ReasonPicker
          reasons={SEEN_REASONS}
          reason={reason}
          setReason={setReason}
          note={note}
          setNote={setNote}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-11"
            disabled={busy !== null || blocked || !note.trim()}
            onClick={() => run("request_info", { note })}
          >
            Ask the owner
          </Button>
          <Button
            variant="destructive"
            className="h-11"
            disabled={busy !== null || blocked || !reason || !note.trim()}
            onClick={() => run("reject", { reasonCode: reason, note })}
          >
            Reject
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The applicant sees this note. Never include ID numbers or private contact details.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function ReasonPicker({
  reasons = REASONS,
  reason,
  setReason,
  note,
  setNote,
}: {
  reasons?: typeof REASONS;
  reason: string;
  setReason: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-[14rem,1fr]">
      <div className="space-y-1">
        <Label htmlFor="decision-reason">Reason</Label>
        <select
          id="decision-reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            const preset = reasons.find((r) => r.code === e.target.value)?.note;
            if (preset && !note.trim()) setNote(preset);
          }}
          className="h-11 w-full rounded-xl border border-input bg-muted px-3 text-sm"
        >
          <option value="">Choose…</option>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="decision-note">Note to the owner</Label>
        <Textarea
          id="decision-note"
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </div>
  );
}

export function CaseReview({
  detail,
  viewerId,
  canDecideSenior,
}: {
  detail: Detail;
  viewerId: string;
  canDecideSenior: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const refresh = () => startTransition(() => router.refresh());
  const [opened, setOpened] = useState<string[]>([]);
  const { blocked, blockedReason, heldByOther } = useQueueClaim("business_verification", detail.id);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  const open = detail.status === "pending" || detail.status === "info_requested";

  if (detail.kind === "seen" && detail.seen) {
    const seen = detail.seen as SeenState;
    const assigned = seen.assignedTo === viewerId && !seen.report;
    const needClaim =
      open && blocked && !assigned && seen.report?.by !== viewerId && detail.status === "pending";
    const listing = seen.postKind === "listing";
    const claim = async () => {
      setClaiming(true);
      setClaimError("");
      try {
        await postJson("/api/admin/business-verification/" + detail.id + "/visit", {
          action: "claim",
        });
        refresh();
      } catch {
        setClaimError("Could not claim this booking. Refresh and try again.");
      } finally {
        setClaiming(false);
      }
    };
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Section title={seen.method === "video" ? "WhatsApp video call" : "In-person visit"}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-sm">
            <span>
              {[detail.owner.displayName, detail.business?.location_city]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {detail.business?.status === "live" && (
              <a
                className="font-medium text-link underline"
                target="_blank"
                rel="noopener noreferrer"
                href={(listing ? "/listing/" : "/mzansi-business/") + detail.business.id}
              >
                Open {listing ? "item" : "business"} ↗
              </a>
            )}
            <ClaimBadge type="business_verification" id={detail.id} />
          </div>
          {needClaim ? (
            <div className="space-y-2 text-sm">
              {heldByOther ? (
                <p>{blockedReason}</p>
              ) : (
                <Button disabled={claiming} onClick={claim}>
                  Claim this viewing
                </Button>
              )}
              {claimError && <p role="alert">{claimError}</p>}
            </div>
          ) : (
            <SeenPanel
              caseId={detail.id}
              updatedAt={detail.updatedAt}
              seen={seen}
              ownerLegalName={detail.owner.legalName}
              viewerId={viewerId}
              blocked={blocked && !assigned}
              open={detail.status === "pending"}
              onDone={refresh}
            />
          )}
        </Section>
        {detail.files.length > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">
              Private files ({detail.files.length})
            </summary>
            <ul>
              {detail.files.map((f) => (
                <FileViewer key={f.id} file={f} onOpened={() => {}} />
              ))}
            </ul>
          </details>
        )}
        {(!open || (!needClaim && seen.report && seen.report.by !== viewerId)) && (
          <Section title="Decision">
            <Decide
              key={detail.updatedAt}
              detail={detail}
              viewerId={viewerId}
              canDecideSenior={canDecideSenior}
              blocked={blocked}
              unread={0}
              onDone={refresh}
            />
          </Section>
        )}
        {open && !needClaim && !seen.report && (
          <details open={detail.status === "info_requested"}>
            <summary className="cursor-pointer font-medium">
              Messages ({detail.messages.length})
            </summary>
            <Messages detail={detail} onDone={refresh} />
          </details>
        )}
      </div>
    );
  }

  const files = detail.files.filter((file) => !open || file.kind !== "admin_copy");
  const required = [
    ["owner_upload", "CIPC document"],
    ["applicant_id", "Applicant ID"],
  ];
  if (detail.route === "representative") required.push(["director_id", "Director ID"]);
  const absent =
    detail.kind === "cipc" && open && !blocked
      ? required.filter(([kind]) => !files.some((f) => f.kind === kind)).map(([, label]) => label)
      : [];
  return (
    <div className="space-y-4">
      <Section title="Applicant and business">
        <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
          <div>
            <p className="font-semibold">
              {detail.owner.legalName ?? detail.owner.displayName ?? "Applicant"}
            </p>
            <p>
              {detail.owner.displayName} ·{" "}
              {detail.owner.idReviewed ? "Account ID reviewed" : "Account ID review needed"}
            </p>
            {detail.kind !== "cipc" && detail.owner.joinedAt && (
              <p>
                Member since{" "}
                {new Date(detail.owner.joinedAt).toLocaleDateString("en-ZA", {
                  month: "long",
                  year: "numeric",
                })}
              </p>
            )}
            {detail.kind !== "cipc" && detail.owner.bio && (
              <p className="max-w-md break-words text-muted-foreground">{detail.owner.bio}</p>
            )}
            {detail.kind === "cipc" && (
              <p>
                {detail.route === "representative"
                  ? "Company representative"
                  : "Director or member"}
              </p>
            )}
          </div>
          <div>
            <p className="font-semibold">{detail.business?.business_name}</p>
            <p>
              {[detail.business?.location_city, detail.business?.location_province]
                .filter(Boolean)
                .join(", ")}
            </p>
            {(!open || detail.kind !== "cipc") && <p>{detail.registrationNumber}</p>}
            {detail.business?.status === "live" && (
              <a
                href={"/mzansi-business/" + detail.business.id}
                className="font-medium underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                View business profile
              </a>
            )}
          </div>
          <ClaimBadge type="business_verification" id={detail.id} />
        </div>
        {open && blockedReason && <p className="mt-2 text-sm">{blockedReason}</p>}
        {detail.kind === "cipc_link" && (
          <p className="text-sm">
            Check that this profile represents{" "}
            {detail.evidence?.registeredName ?? "the verified company"} before linking the badge.
          </p>
        )}
      </Section>
      <div className="space-y-4">
        {detail.kind === "cipc" && open && (
          <Section title="Look up the company">
            <Lookup key={detail.id} detail={detail} />
          </Section>
        )}
        {(files.length > 0 || (detail.kind === "cipc" && open && !blocked)) && (
          <Section title={detail.kind === "cipc" ? "Documents" : "Photos and attachments"}>
            <ul className="grid gap-2 sm:grid-cols-2">
              {files.map((f) => (
                <DocumentViewer
                  key={f.id}
                  file={f}
                  opened={opened.includes(f.id)}
                  onOpened={() =>
                    setOpened((list) => (list.includes(f.id) ? list : [...list, f.id]))
                  }
                />
              ))}
              {absent.map((label) => (
                <li className="rounded-xl border border-dashed p-3 text-sm" key={label}>
                  {label} unavailable
                </li>
              ))}
            </ul>
          </Section>
        )}

        {detail.route === "representative" && open && (
          <Section title="Company representative">
            <CallbackForm
              caseId={detail.id}
              updatedAt={detail.updatedAt}
              representative={detail.representative}
              blocked={blocked}
              onDone={refresh}
            />
          </Section>
        )}

        {(detail.kind === "seen" || detail.messages.length > 0) && (
          <details open={detail.status === "info_requested"}>
            <summary className="cursor-pointer font-medium">
              Messages ({detail.messages.length})
            </summary>
            <Messages detail={detail} onDone={refresh} />
          </details>
        )}
      </div>

      <div className="space-y-4">
        <Section title="Decision">
          <Decide
            key={detail.updatedAt}
            detail={detail}
            viewerId={viewerId}
            canDecideSenior={canDecideSenior}
            blocked={blocked}
            unread={
              detail.kind === "cipc"
                ? absent.length + files.filter((f) => !opened.includes(f.id)).length
                : 0
            }
            onDone={refresh}
          />
        </Section>

        {detail.kind === "cipc" && open && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Correct the registered office
            </summary>
            <OfficeForm key={detail.updatedAt} detail={detail} onDone={refresh} blocked={blocked} />
          </details>
        )}

        {detail.accessLog.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Recent review activity</summary>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {detail.accessLog.map((a) => (
                <li key={`${a.actor_id}-${a.created_at}`}>
                  {new Date(a.created_at).toLocaleString("en-ZA")} ·{" "}
                  {a.action === "view_file" ? "viewed a file" : a.action}
                  {a.actor_id === viewerId ? " (you)" : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
