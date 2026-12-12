"use client";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, Copy, ExternalLink, FileText, Loader2, Send, X } from "lucide-react";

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

type DirectorMatch = Detail["parsed"]["directors"][number];

const CHIP = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium";
const CHIP_OK = "bg-meaning-ok/10 text-foreground";
const CHIP_WARN = "bg-meaning-warn/10 text-foreground";
const CHIP_PLAIN = "bg-muted text-muted-foreground";

/** Each director on a document against the owner's reviewed ID and name. */
function DirectorMatches({ title, directors }: { title: string; directors: DirectorMatch[] }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {directors.length === 0 ? (
        <p className="text-sm text-muted-foreground">No directors read.</p>
      ) : (
        <ul className="space-y-1.5">
          {directors.map((d) => (
            <li
              key={d.name}
              className={cn(
                "rounded-lg border p-2 text-sm",
                d.isOwner ? "border-brand-green-600/40" : "border-border"
              )}
            >
              <p className="font-medium">
                {d.name}
                {d.role ? (
                  <span className="font-normal text-muted-foreground"> · {d.role}</span>
                ) : null}
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {d.isOwner ? (
                  <span className={cn(CHIP, CHIP_OK)}>
                    <Check aria-hidden="true" className="h-3 w-3" /> Same ID
                  </span>
                ) : (
                  <span className={cn(CHIP, CHIP_PLAIN)}>
                    {d.hasSaId ? (
                      <>
                        <X aria-hidden="true" className="h-3 w-3" /> Other ID
                      </>
                    ) : (
                      "No SA ID"
                    )}
                  </span>
                )}
                {d.nameMatch === "match" && (
                  <span className={cn(CHIP, CHIP_OK)}>
                    <Check aria-hidden="true" className="h-3 w-3" /> Name
                  </span>
                )}
                {d.nameMatch === "partial" && (
                  <span className={cn(CHIP, CHIP_WARN)}>
                    <CircleAlert aria-hidden="true" className="h-3 w-3" /> Name partly
                  </span>
                )}
                {d.nameMatch === "differs" && (
                  <span className={cn(CHIP, d.isOwner ? CHIP_WARN : CHIP_PLAIN)}>
                    <X aria-hidden="true" className="h-3 w-3" /> Other name
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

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
    label: "Couldn't confirm the business",
    note: "We couldn't confirm the business on the check. You can book a new check when you're ready.",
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

function FileViewer({ file, onOpened }: { file: Detail["files"][number]; onOpened: () => void }) {
  const [state, setState] = useState<{
    url?: string;
    text?: string;
    error?: string;
    loading?: boolean;
  }>({});
  useEffect(() => {
    const url = state.url;
    if (!url) return;
    const timer = setTimeout(() => setState({}), 5 * 60 * 1000);
    return () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
  }, [state.url]);
  const label =
    file.kind === "applicant_id"
      ? "Applicant ID"
      : file.kind === "director_id"
        ? "Listed director ID"
        : file.kind === "admin_copy"
          ? "Official CIPC disclosure"
          : file.kind === "owner_upload"
            ? "Submitted CIPC document"
            : file.kind === "visit_photo"
              ? "Visit photo"
              : "Attachment";

  async function open() {
    setState({ loading: true });
    try {
      const res = await fetchStaffEvidence(`/api/admin/business-verification/files/${file.id}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return setState({ error: data.error ?? "Could not load the file." });
      }
      if (res.headers.get("X-Quarantined")) return setState({ text: await res.text() });
      setState({ url: URL.createObjectURL(await res.blob()) });
      onOpened();
    } catch {
      setState({ error: "Could not open the file. Try again." });
    }
  }

  return (
    <li className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <FileText aria-hidden="true" className="h-4 w-4" />
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {file.content_type} · {Math.round(file.size_bytes / 1024)} KB
          {file.producer ? ` · ${file.producer}` : ""}
          {file.revision_count && file.revision_count > 1 ? ` · saved ${file.revision_count}×` : ""}
        </span>
        {file.quarantined && <span className="font-semibold text-destructive">Quarantined</span>}
        {state.url && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setState({})}>
            Close
          </Button>
        )}
        {file.purged_at ? (
          <span className="text-muted-foreground">Deleted (retention)</span>
        ) : (
          !state.url &&
          !state.text && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto h-9"
              aria-label={"View " + label}
              onClick={open}
              disabled={state.loading}
            >
              {state.loading ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                "View"
              )}
            </Button>
          )
        )}
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.text !== undefined && (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
          {state.text}
        </pre>
      )}
      {state.url &&
        (file.content_type === "application/pdf" ? (
          <iframe title={label} src={state.url} className="h-[32rem] w-full rounded-lg border" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- decrypted blob URL
          <img src={state.url} alt={label} className="max-h-[32rem] w-auto rounded-lg border" />
        ))}
    </li>
  );
}

function Compare({ detail }: { detail: Detail }) {
  const copy = detail.adminCopy;
  const officeLine = (lines: string[] | undefined) => (lines?.length ? lines.join(", ") : "—");
  const adminOffice = copy?.registeredOffice as {
    suburb?: string;
    city?: string;
    province?: string;
  } | null;
  const rows: Array<[string, string | null, string | null, string | null]> = [
    [
      "Registration number",
      detail.parsed.registrationNumber,
      copy?.registrationNumber ?? null,
      detail.registrationNumber,
    ],
    [
      "Registered name",
      detail.parsed.registeredName,
      copy?.registeredName ?? null,
      detail.business?.business_name ?? null,
    ],
    ["Status", detail.parsed.enterpriseStatus, copy?.enterpriseStatus ?? null, null],
    [
      "Registered office",
      officeLine(detail.parsed.registeredOfficeLines),
      adminOffice
        ? [adminOffice.suburb, adminOffice.city, adminOffice.province].filter(Boolean).join(", ")
        : null,
      [detail.business?.location_city, detail.business?.location_province]
        .filter(Boolean)
        .join(", ") || null,
    ],
    [
      "Applicant on director list",
      detail.ownerMatchOnUpload ? `Yes — ${detail.ownerMatchOnUpload}` : "No",
      copy
        ? copy.directors.find((d) => d.isOwner)?.name
          ? `Yes — ${copy.directors.find((d) => d.isOwner)?.name}`
          : "No"
        : null,
      null,
    ],
  ];
  const differs = new Set(copy?.differences.map((d) => d.field) ?? []);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Field</th>
            <th className="py-2 pr-3 font-medium">Owner&apos;s document</th>
            <th className="py-2 pr-3 font-medium">Your CIPC copy</th>
            <th className="py-2 font-medium">Profile</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([field, owner, cipc, profile]) => (
            <tr
              key={field}
              className={cn(
                "border-t",
                (differs.has(field) ||
                  (field === "Applicant on director list" && differs.has("Directors"))) &&
                  "bg-meaning-bad/10"
              )}
            >
              <th scope="row" className="py-2 pr-3 text-left font-medium">
                {field}
              </th>
              <td className="py-2 pr-3">{owner ?? "—"}</td>
              <td className="py-2 pr-3">{cipc ?? (copy ? "—" : "Attach your copy")}</td>
              <td className="py-2">{profile ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {copy && (
        <p
          className={cn(
            "mt-3 flex items-center gap-2 rounded-xl p-3 text-sm font-medium",
            copy.differences.length
              ? "bg-meaning-bad/10 text-foreground"
              : "bg-meaning-ok/10 text-foreground"
          )}
        >
          {copy.differences.length ? (
            <>
              <X aria-hidden="true" className="h-4 w-4" /> {copy.differences.length} difference(s)
              between the owner&apos;s document and CIPC.
            </>
          ) : (
            <>
              <Check aria-hidden="true" className="h-4 w-4" /> No differences detected in the fields
              read. Check the originals.
            </>
          )}
        </p>
      )}
    </div>
  );
}

function AdminCopyForm({
  detail,
  onDone,
  blocked,
}: {
  detail: Detail;
  onDone: () => void;
  blocked: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("file", file);
    if (reference.trim()) form.set("cipcReference", reference.trim());
    form.set("expectedUpdatedAt", detail.updatedAt);
    try {
      const res = await fetch(`/api/admin/business-verification/${detail.id}/admin-copy`, {
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return setError(data.error ?? "Upload failed.");
      }
      onDone();
    } catch {
      setError("Could not upload the CIPC copy. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>
          Sign in and search by registration number under BizProfile.{" "}
          <a
            href="https://bizportal.gov.za/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline"
          >
            Open CIPC BizPortal <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </li>
        <li>Download the current disclosure showing the company status and directors.</li>
        <li>Attach it here unchanged. We compare it with the owner&apos;s document.</li>
      </ol>
      {detail.registrationNumber && (
        <Button
          size="sm"
          variant="outline"
          className="h-9 gap-1.5"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(detail.registrationNumber ?? "");
              setCopied(true);
            } catch {
              setError("Select the registration number above and copy it manually.");
            }
          }}
        >
          <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          {copied ? "Copied" : `Copy ${detail.registrationNumber}`}
        </Button>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="admin-copy-file">CIPC copy (PDF)</Label>
          <Input
            id="admin-copy-file"
            type="file"
            accept="application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="admin-copy-ref">CIPC reference (optional)</Label>
          <Input
            id="admin-copy-ref"
            value={reference}
            maxLength={80}
            onChange={(e) => setReference(e.target.value)}
          />
        </div>
      </div>
      <Button onClick={upload} disabled={!file || busy || blocked} className="h-11">
        {busy && <Loader2 aria-hidden="true" className="mr-1 h-4 w-4 animate-spin" />}
        Attach and compare
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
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
  const exception = detail.checks?.exception;
  const exceptionPending = Boolean(exception?.proposedBy && !exception.confirmedBy);
  const open = detail.status === "pending" || detail.status === "info_requested";
  // Approve and exceptions need the case back with staff, not with the owner.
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
  const isLink = detail.kind === "cipc_link" || isSeen;

  return (
    <div className="space-y-4">
      {unread > 0 && (
        <p role="status" className="rounded-xl bg-muted p-3 text-sm">
          Open the remaining {unread} {unread === 1 ? "file" : "files"} above before approval.
        </p>
      )}

      {exceptionPending ? (
        <div className="space-y-2 rounded-xl border border-brand-gold-300 p-3 text-sm">
          <p className="font-semibold">Exception proposed — needs a second reviewer</p>
          <p>{exception?.reason}</p>
          {canDecideSenior && exception?.proposedBy !== viewerId ? (
            <>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={ownerConfirmed}
                  onChange={(e) => setOwnerConfirmed(e.target.checked)}
                />
                I checked the ID, both company records and In Business status.
              </label>
              <Button
                className="h-11"
                disabled={
                  unread > 0 ||
                  !ownerConfirmed ||
                  busy !== null ||
                  blocked ||
                  !!detail.evidence?.unwaivable.length
                }
                onClick={() =>
                  run("confirm_exception", { checks: { inBusiness: true, ownerConfirmed } })
                }
              >
                Confirm exception and approve
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">
              A different governance controller or admin must confirm it.
            </p>
          )}
          {(exception?.proposedBy === viewerId || canDecideSenior) && (
            <Button
              variant="ghost"
              className="h-11"
              disabled={busy !== null || blocked}
              onClick={() => run("withdraw_exception")}
            >
              Withdraw exception
            </Button>
          )}
        </div>
      ) : (
        <>
          {!isLink && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">What you confirmed on your CIPC copy</legend>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={inBusiness}
                  onChange={(e) => setInBusiness(e.target.checked)}
                  className="h-4 w-4"
                />
                The company is In Business
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={ownerConfirmed}
                  onChange={(e) => setOwnerConfirmed(e.target.checked)}
                  className="h-4 w-4"
                />
                {detail.route === "representative"
                  ? "I matched the applicant ID to the profile and the director ID to both company records. Email and callback confirmed."
                  : "I matched the applicant ID to the profile and both company records as an active director or member."}
              </label>
            </fieldset>
          )}
          {missing.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-meaning-bad/10 p-3 text-sm text-foreground">
              {missing.map((m) => (
                <li key={m}>• {m}</li>
              ))}
            </ul>
          )}
          <Button
            className="h-11 gap-1.5"
            disabled={
              busy !== null ||
              blocked ||
              !waitingOnStaff ||
              unread > 0 ||
              missing.length > 0 ||
              (!isLink && (!inBusiness || !ownerConfirmed))
            }
            onClick={() =>
              run("approve", { checks: { inBusiness, ownerConfirmed }, note: note || undefined })
            }
          >
            {busy === "approve" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Check aria-hidden="true" className="h-4 w-4" />
            )}
            Approve
          </Button>
        </>
      )}

      {!waitingOnStaff && (
        <p className="rounded-xl bg-muted p-3 text-sm">
          Waiting on the owner. Approve once they reply and the case is back with staff.
        </p>
      )}
      <div className="space-y-3 border-t pt-4">
        <ReasonPicker
          reasons={isSeen ? SEEN_REASONS : REASONS}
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
          {!exceptionPending &&
            waitingOnStaff &&
            detail.kind === "cipc" &&
            missing.length > 0 &&
            (detail.evidence?.unwaivable ?? []).length === 0 && (
              <Button
                variant="ghost"
                className="h-11"
                disabled={busy !== null || blocked || unread > 0 || note.trim().length < 10}
                onClick={() => run("propose_exception", { note })}
              >
                Propose exception
              </Button>
            )}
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
  const { blocked, blockedReason } = useQueueClaim("business_verification", detail.id);
  const open = detail.status === "pending" || detail.status === "info_requested";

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
            {detail.owner.joinedAt && (
              <p>
                Member since{" "}
                {new Date(detail.owner.joinedAt).toLocaleDateString("en-ZA", {
                  month: "long",
                  year: "numeric",
                })}
              </p>
            )}
            {detail.owner.bio && (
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
            <p>{detail.registrationNumber}</p>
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
          <Section title="1. Look up the company">
            <AdminCopyForm detail={detail} onDone={refresh} blocked={blocked} />
          </Section>
        )}
        {detail.files.length > 0 && (
          <Section
            title={
              detail.kind === "cipc"
                ? "2. Compare the original documents"
                : "Photos and attachments"
            }
          >
            <ul className="grid gap-2 lg:grid-cols-2">
              {detail.files.map((f) => (
                <FileViewer
                  key={f.id}
                  file={f}
                  onOpened={() =>
                    setOpened((list) => (list.includes(f.id) ? list : [...list, f.id]))
                  }
                />
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Private previews close after five minutes. Keep ID numbers out of notes and messages.
            </p>
          </Section>
        )}
        {detail.kind === "cipc" && (
          <Section title="3. Check the captured details">
            <Compare detail={detail} />
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <DirectorMatches title="Submitted directors" directors={detail.parsed.directors} />
              {detail.adminCopy && (
                <DirectorMatches
                  title="Official directors"
                  directors={detail.adminCopy.directors}
                />
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              “Same ID” compares the account’s identity code with the CIPC record. Check the
              uploaded ID visually.
            </p>
          </Section>
        )}
        {detail.kind === "seen" && (
          <Section
            title={(detail.seen as SeenState | null)?.method === "visit" ? "Visit" : "Video check"}
          >
            <SeenPanel
              caseId={detail.id}
              updatedAt={detail.updatedAt}
              seen={(detail.seen ?? { method: "video" }) as SeenState}
              ownerLegalName={detail.owner.legalName}
              viewerId={viewerId}
              blocked={blocked}
              open={open}
              onDone={refresh}
            />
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

        {detail.kind === "cipc" && open && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Correct the registered office
            </summary>
            <OfficeForm key={detail.updatedAt} detail={detail} onDone={refresh} blocked={blocked} />
          </details>
        )}

        <details open={!!detail.messages.length || detail.status === "info_requested"}>
          <summary className="cursor-pointer font-medium">
            Messages ({detail.messages.length})
          </summary>
          <Messages detail={detail} onDone={refresh} />
        </details>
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
              detail.kind === "cipc" ? detail.files.filter((f) => !opened.includes(f.id)).length : 0
            }
            onDone={refresh}
          />
        </Section>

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
