"use client";

import { formatSaLongDate } from "@/lib/utils/format";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

export interface OrganisationApplicationRow {
  id: string;
  status: string;
  business_id: string;
  business_name: string;
  category: string | null;
  city: string | null;
  province: string | null;
  business_phone: string | null;
  business_email: string | null;
  business_website: string | null;
  representative_name: string | null;
  identity_verified: boolean;
  programme_name: string | null;
  reason: string | null;
  member_reference: string | null;
  info_request: string | null;
  info_response: string | null;
  submitted_at: string;
  decision_at: string | null;
  decision_note: string | null;
}

export interface OrganisationMemberRow {
  affiliation_id: string;
  /** The post the business applied from; none for an invitation. */
  business_id: string | null;
  business_name: string;
  category: string | null;
  city: string | null;
  business_status: string;
  programme_name: string | null;
  confirmed_at: string;
  sponsorship_id: string | null;
  sponsorship_status: string | null;
  sponsor_type: string | null;
  sponsorship_ends_at: string | null;
  affiliation_type?: string | null;
  /** The badge ends on this day (YYYY-MM-DD), if set. */
  member_until?: string | null;
  /** The business's posts, and whether each shows the organisation's tag. */
  posts?: Array<{
    post_id: string;
    title: string | null;
    area: "market" | "business" | "tourism_events";
    status: string;
    badge_showing: boolean;
  }>;
}

// The fixed tag wording: "Part of the {programme} programme" or "Member of".
const AFFILIATION_TYPES: ReadonlyArray<[string, string]> = [
  ["participant", "Part of the programme"],
  ["member", "Member of"],
];

const POST_PATHS = {
  market: "/listing/",
  business: "/mzansi-business/",
  tourism_events: "/tourism-events/",
} as const;

// Deterministic SA date (Intl output differs between server and browser → hydration errors).
const date = { format: (value: Date) => formatSaLongDate(value) };
const label = (value: string | null) => (value ? value.replace(/_/g, " ") : "—");

function useOrganisationAction(
  organisationId: string,
  refusalMessage?: (reason: string | undefined) => string | null
) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function act(key: string, payload: Record<string, unknown>) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(`/api/organisations/${organisationId}/manage`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(refusalMessage?.(body.reason) ?? body.error ?? "The change could not be applied.");
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("Network error. Please try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { act, busy, error };
}

type RevealedContact = { phone: string | null; email: string | null; website: string | null };

/** "Show contact" for one pending application: the organisation dashboard's
 * data carries no applicant contacts (owner decision, 18 November 2026). */
function useApplicantContact(organisationId: string) {
  const [shown, setShown] = useState<Record<string, RevealedContact>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function reveal(applicationId: string) {
    setBusy(applicationId);
    setError(null);
    try {
      const res = await fetch(`/api/organisations/${organisationId}/applicant-contact`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ applicationId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "The contact could not be shown.");
        return;
      }
      setShown((current) => ({
        ...current,
        [applicationId]: { phone: body.phone, email: body.email, website: body.website },
      }));
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }
  return { shown, reveal, busy, error };
}

function askReason(prompt: string): string | null {
  const reason = window.prompt(prompt) ?? "";
  return reason.trim().length >= 5 ? reason.trim() : null;
}

/**
 * Affiliation requests. Shows only the minimum business information and a
 * yes/no identity indicator — never identity documents or verification data.
 */
export function ApplicationsReview({
  organisationId,
  applications,
  revealContacts = false,
  organisationName,
  adminCount = 2,
}: {
  organisationId: string;
  applications: OrganisationApplicationRow[];
  /** Pending applicants' contacts are shown one at a time on request. */
  revealContacts?: boolean;
  organisationName?: string;
  adminCount?: number;
}) {
  // No one decides on their own business (the database refuses it).
  const { act, busy, error } = useOrganisationAction(organisationId, (reason) =>
    reason === "self_approval"
      ? `Ask another admin of ${organisationName ?? "your organisation"} to decide.` +
        (adminCount < 2 ? " Add a second admin first." : "")
      : null
  );
  const contact = useApplicantContact(organisationId);
  const [filter, setFilter] = useState("submitted");
  const visible = applications.filter((row) => filter === "all" || row.status === filter);
  const counts = (status: string) => applications.filter((row) => row.status === status).length;

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Application status" className="flex flex-wrap gap-2">
        {[
          ["submitted", "Pending"],
          ["more_info_required", "More information"],
          ["approved", "Approved"],
          ["declined", "Declined"],
          ["all", "All"],
        ].map(([value, text]) => (
          <Button
            key={value}
            role="tab"
            aria-selected={filter === value}
            variant={filter === value ? "default" : "outline"}
            size="sm"
            className="h-10"
            onClick={() => setFilter(value!)}
          >
            {text}
            {value !== "all" ? ` (${counts(value!)})` : ""}
          </Button>
        ))}
      </div>
      {error || contact.error ? (
        <p role="alert" className="text-sm text-destructive">
          {error ?? contact.error}
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No applications here.</p>
      ) : (
        <ul className="space-y-3">
          {visible.map((row) => (
            <li
              key={row.id}
              className="space-y-2 rounded-xl border p-4"
              data-testid="organisation-application"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{row.business_name}</p>
                <Badge variant={row.identity_verified ? "default" : "secondary"}>
                  {row.identity_verified
                    ? "VerifyMzansi identity check completed"
                    : "Identity check not completed"}
                </Badge>
                <Badge variant="outline">{label(row.status)}</Badge>
              </div>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="inline text-muted-foreground">Category: </dt>
                  <dd className="inline">{label(row.category)}</dd>
                </div>
                <div>
                  <dt className="inline text-muted-foreground">Location: </dt>
                  <dd className="inline">
                    {[row.city, row.province].filter(Boolean).join(", ") || "—"}
                  </dd>
                </div>
                {row.representative_name ? (
                  <div>
                    <dt className="inline text-muted-foreground">Representative: </dt>
                    <dd className="inline">{row.representative_name}</dd>
                  </div>
                ) : null}
                {row.programme_name ? (
                  <div>
                    <dt className="inline text-muted-foreground">Programme: </dt>
                    <dd className="inline">{row.programme_name}</dd>
                  </div>
                ) : null}
                {row.member_reference ? (
                  <div>
                    <dt className="inline text-muted-foreground">Reference: </dt>
                    <dd className="inline">{row.member_reference}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="inline text-muted-foreground">Business contact: </dt>
                  <dd className="inline break-all">
                    {(() => {
                      const revealed = contact.shown[row.id];
                      const inline = [row.business_phone, row.business_email, row.business_website]
                        .filter(Boolean)
                        .join(" · ");
                      if (inline) return inline;
                      if (revealed)
                        return (
                          [revealed.phone, revealed.email, revealed.website]
                            .filter(Boolean)
                            .join(" · ") || "—"
                        );
                      return revealContacts &&
                        (row.status === "submitted" || row.status === "more_info_required") ? (
                        <button
                          type="button"
                          className="underline"
                          disabled={contact.busy !== null}
                          onClick={() => void contact.reveal(row.id)}
                        >
                          Show contact
                        </button>
                      ) : (
                        "—"
                      );
                    })()}
                  </dd>
                </div>
                <div>
                  <dt className="inline text-muted-foreground">Submitted: </dt>
                  <dd className="inline">{date.format(new Date(row.submitted_at))}</dd>
                </div>
              </dl>
              {row.reason ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">Reason: </span>
                  {row.reason}
                </p>
              ) : null}
              {row.info_request ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">You asked: </span>
                  {row.info_request}
                </p>
              ) : null}
              {row.info_response ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">Response: </span>
                  {row.info_response}
                </p>
              ) : null}
              {row.decision_note ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">Decision note: </span>
                  {row.decision_note}
                </p>
              ) : null}
              <Link
                href={`/mzansi-business/${row.business_id}`}
                className="text-sm underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                View public profile
              </Link>
              {row.status === "submitted" || row.status === "more_info_required" ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    className="h-11"
                    disabled={busy !== null}
                    onClick={() =>
                      void act(`a-${row.id}`, {
                        action: "decide",
                        applicationId: row.id,
                        decision: "approve",
                      })
                    }
                  >
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    className="h-11"
                    disabled={busy !== null}
                    onClick={() => {
                      const note = window.prompt(
                        "What information do you need? (sent to the applicant)"
                      );
                      if (note && note.trim().length >= 5)
                        void act(`i-${row.id}`, {
                          action: "decide",
                          applicationId: row.id,
                          decision: "request_info",
                          note: note.trim(),
                        });
                    }}
                  >
                    Request information
                  </Button>
                  <Button
                    variant="outline"
                    className="h-11 text-destructive"
                    disabled={busy !== null}
                    onClick={() => {
                      const note = askReason(
                        "Reason for declining (at least 5 characters; the business sees it)"
                      );
                      if (note)
                        void act(`d-${row.id}`, {
                          action: "decide",
                          applicationId: row.id,
                          decision: "decline",
                          note,
                        });
                    }}
                  >
                    Decline
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Affiliated and sponsored businesses, with capped sponsorship controls. */
export function MembersManager({
  organisationId,
  members,
  sponsoredCapacity,
  canSponsor,
  allowFoundingSponsorship,
}: {
  organisationId: string;
  members: OrganisationMemberRow[];
  sponsoredCapacity: number;
  canSponsor: boolean;
  allowFoundingSponsorship: boolean;
}) {
  const { act, busy, error } = useOrganisationAction(organisationId);
  const [query, setQuery] = useState("");
  const [onlySponsored, setOnlySponsored] = useState(false);
  const active = members.filter((m) => m.sponsorship_status === "active").length;
  const waiting = members.filter((m) => m.sponsorship_status === "waitlisted").length;
  const visible = members.filter(
    (m) =>
      (!onlySponsored || m.sponsorship_status) &&
      (!query ||
        m.business_name.toLowerCase().includes(query.toLowerCase()) ||
        (m.city ?? "").toLowerCase().includes(query.toLowerCase()))
  );

  return (
    <div className="space-y-3">
      <p className="text-sm">
        <strong>{members.length}</strong> affiliated · <strong>{active}</strong> of{" "}
        {sponsoredCapacity} sponsored positions used
        {waiting ? ` · ${waiting} waiting` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search business or town"
          aria-label="Search members"
          className="h-11 min-w-[14rem] flex-1 rounded-md border bg-background px-3 text-sm"
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlySponsored}
            onChange={(e) => setOnlySponsored(e.target.checked)}
            className="h-4 w-4 accent-brand-green-600"
          />
          Sponsored or waiting only
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No businesses match.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visible.map((m) => (
            <li key={m.affiliation_id} className="space-y-2 rounded-xl border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{m.business_name}</p>
                {m.sponsorship_status === "active" ? (
                  <Badge>Supported place</Badge>
                ) : m.sponsorship_status === "waitlisted" ? (
                  <Badge variant="secondary">Waiting list</Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {m.city ?? "—"} · confirmed {date.format(new Date(m.confirmed_at))}
                {m.sponsorship_ends_at
                  ? ` · supported place until ${date.format(new Date(m.sponsorship_ends_at))}`
                  : ""}
              </p>
              {m.posts && m.posts.length > 0 ? (
                <ul className="space-y-1 text-xs" aria-label={`Posts of ${m.business_name}`}>
                  {m.posts.map((post) => (
                    <li key={post.post_id} className="flex flex-wrap justify-between gap-2">
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={POST_PATHS[post.area] + post.post_id}
                      >
                        {post.title ?? "Post"}
                      </Link>
                      <span className="text-muted-foreground">
                        {post.badge_showing ? "Badge showing" : "Hidden: not on a paid plan"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <label className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">Member until</span>
                <input
                  type="date"
                  aria-label={`Member until for ${m.business_name}`}
                  className="h-10 rounded-md border border-input bg-muted px-2 text-sm text-foreground"
                  defaultValue={m.member_until ?? ""}
                  disabled={busy !== null}
                  onBlur={(event) => {
                    const next = event.target.value || null;
                    if (next !== (m.member_until ?? null))
                      void act(`u-${m.affiliation_id}`, {
                        action: "set_member_until",
                        affiliationId: m.affiliation_id,
                        memberUntil: next,
                      });
                  }}
                />
              </label>
              <label className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Relationship</span>
                <select
                  aria-label={`Relationship for ${m.business_name}`}
                  className="h-10 rounded-md border border-input bg-muted px-2 text-sm text-foreground"
                  value={m.affiliation_type ?? "participant"}
                  disabled={busy !== null}
                  onChange={(event) =>
                    void act(`t-${m.affiliation_id}`, {
                      action: "set_type",
                      affiliationId: m.affiliation_id,
                      affiliationType: event.target.value,
                    })
                  }
                >
                  {AFFILIATION_TYPES.map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                {canSponsor && !m.sponsorship_status ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-10"
                      disabled={busy !== null}
                      onClick={() => {
                        const reason = askReason("Reason for sponsoring this business (recorded)");
                        if (reason)
                          void act(`s-${m.affiliation_id}`, {
                            action: "sponsor",
                            affiliationId: m.affiliation_id,
                            sponsorType: "ORGANISATION",
                            reason,
                          });
                      }}
                    >
                      Sponsor (paid by organisation)
                    </Button>
                    {allowFoundingSponsorship ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-10"
                        disabled={busy !== null}
                        onClick={() => {
                          const reason = askReason(
                            "Reason for adding to the founding cohort (recorded)"
                          );
                          if (reason)
                            void act(`f-${m.affiliation_id}`, {
                              action: "sponsor",
                              affiliationId: m.affiliation_id,
                              sponsorType: "VERIFYMZANSI_FOUNDING",
                              reason,
                            });
                        }}
                      >
                        Add to founding cohort
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {m.sponsorship_id ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-10"
                    disabled={busy !== null}
                    onClick={() => {
                      const reason = askReason(
                        "Reason for ending sponsorship (the affiliation stays active)"
                      );
                      if (reason)
                        void act(`e-${m.sponsorship_id}`, {
                          action: "end_sponsorship",
                          sponsorshipId: m.sponsorship_id,
                          reason,
                        });
                    }}
                  >
                    End sponsorship
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-10 text-destructive"
                  disabled={busy !== null}
                  onClick={() => {
                    const reason = askReason(
                      "Reason for removing this business (at least 5 characters; the business sees it)"
                    );
                    if (reason)
                      void act(`r-${m.affiliation_id}`, {
                        action: "revoke",
                        affiliationId: m.affiliation_id,
                        reason,
                      });
                  }}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The agreement card: the organisation's page is not listed until an
 * administrator accepts its agreement (one click, with an optional typed name). */
export function AgreementCard({
  organisationId,
  organisationName,
  institution,
}: {
  organisationId: string;
  organisationName: string;
  /** A membership body (no places): the institution agreement. */
  institution: boolean;
}) {
  const { act, busy, error } = useOrganisationAction(organisationId);
  const [name, setName] = useState("");
  const terms = institution
    ? [
        "We confirm members truthfully.",
        "We keep our member list up to date.",
        "VerifyMzansi may show our logo with our tag.",
        "VerifyMzansi may suspend our page for false confirmations.",
      ]
    : [
        "We choose which businesses show our tag; VerifyMzansi reviews each person's ID first.",
        "We pay for the places on our invoice; nothing renews automatically.",
        "VerifyMzansi may show our logo with our tag.",
        "VerifyMzansi may suspend our page for abuse of the programme.",
      ];
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm" aria-labelledby="agreement-title">
      <h2 id="agreement-title" className="font-semibold">
        {organisationName} agreement
      </h2>
      <ul className="list-disc space-y-1 pl-5">
        {terms.map((term) => (
          <li key={term}>{term}</li>
        ))}
      </ul>
      <label className="block space-y-1">
        <span className="text-muted-foreground">Your name (optional)</span>
        <input
          className="h-11 w-full rounded-md border bg-background px-3"
          maxLength={160}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <Button
        className="h-11"
        disabled={busy !== null}
        onClick={() =>
          void act("agreement", {
            action: "accept_agreement",
            agreementVersion: institution ? "institution-agreement-v1" : "sponsor-agreement-v1",
            ...(name.trim().length >= 2 ? { signedName: name.trim() } : {}),
          })
        }
      >
        I accept
      </Button>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** "Invite a business": a single-use link for 14 days, copied by the
 * administrator; the token is shown once and only its hash is stored. */
export function InviteBusinessCard({
  organisationId,
  organisationSlug,
}: {
  organisationId: string;
  organisationSlug: string;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function invite() {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/organisations/${organisationId}/manage`, {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "invite_business" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "The link could not be made.");
        return;
      }
      setLink(new URL(body.data.link, window.location.origin).toString());
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm" aria-labelledby="invite-title">
      <h2 id="invite-title" className="font-semibold">
        Invite a business
      </h2>
      <p className="text-muted-foreground">
        Each link works once, for 14 days. The business signs in, agrees to share its business name,
        posts and their status with you, and joins.
      </p>
      {link ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            readOnly
            aria-label="Invitation link"
            className="h-11 min-w-0 flex-1 rounded-md border bg-muted px-3 text-xs"
            value={link}
          />
          <Button
            variant="outline"
            className="h-11"
            onClick={() =>
              void navigator.clipboard.writeText(link).then(
                () => setCopied(true),
                () => setError("Copy the link by hand.")
              )
            }
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      ) : null}
      <Button className="h-11" disabled={busy} onClick={() => void invite()}>
        {link ? "Make another link" : "Invite a business"}
      </Button>
      <p>
        <Link className="underline" href={`/organisation/${organisationSlug}`}>
          Find our members
        </Link>{" "}
        <span className="text-muted-foreground">(your public page, to send out)</span>
      </p>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
