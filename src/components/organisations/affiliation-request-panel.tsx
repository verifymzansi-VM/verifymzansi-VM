"use client";

import { formatSaLongDate } from "@/lib/utils/format";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

export interface MemberApplication {
  id: string;
  organisation_id: string;
  business_id: string;
  status: string;
  info_request: string | null;
  decision_note: string | null;
  created_at: string;
  organisations: { name: string; slug: string } | null;
}

export interface MemberAffiliation {
  id: string;
  organisation_id: string;
  /** The post the business applied from; none for an invitation. */
  business_id: string | null;
  confirmed_at: string;
  organisations: { name: string; slug: string; affiliation_wording: string } | null;
  /** Since the link is to the business: its status, tag, reason and date. */
  status?: "active" | "revoked" | "ended";
  label?: string;
  member_until?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
  can_leave?: boolean;
}

interface SearchResult {
  id: string;
  slug: string;
  name: string;
  organisation_type: string;
  service_area: string | null;
  organisation_programmes: Array<{ id: string; name: string; active: boolean }> | null;
}

const STATUS_LABELS: Record<string, string> = {
  submitted: "Waiting for the organisation",
  more_info_required: "More information requested",
  approved: "Confirmed",
  declined: "Not confirmed",
  withdrawn: "Withdrawn",
};

// Deterministic SA date (Intl output differs between server and browser → hydration errors).
const date = { format: (value: Date) => formatSaLongDate(value) };
const field = "mt-1 block h-11 w-full rounded-md border bg-background px-3 text-sm";

async function post(body: unknown) {
  const res = await fetch("/api/affiliations", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok ? null : ((data.error as string | undefined) ?? "Request failed");
}

export function AffiliationRequestPanel({
  businesses,
  applications,
  affiliations,
  sharedFields,
  organisationTypeLabels = {},
  preselect,
}: {
  businesses: Array<{ id: string; name: string; status: string }>;
  applications: MemberApplication[];
  affiliations: MemberAffiliation[];
  sharedFields: string[];
  /** Words for each organisation type, e.g. "Chamber of commerce". */
  organisationTypeLabels?: Record<string, string>;
  /** Programme chosen from its public page ("Apply to join this programme"). */
  preselect?: { slug: string; name: string } | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(preselect?.name ?? "");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [search, setSearch] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? "");
  const [consent, setConsent] = useState(false);
  const [shareName, setShareName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/organisations/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then((res) => {
          if (!res.ok) throw new Error("Organisation search failed");
          return res.json();
        })
        .then((data: { organisations?: SearchResult[] }) => {
          const found = data.organisations ?? [];
          if (controller.signal.aborted) return;
          setResults(found);
          setSearch("ready");
          const match = preselect ? found.find((org) => org.slug === preselect.slug) : undefined;
          if (match) setSelected((current) => current ?? match);
        })
        .catch(() => {
          // A newer search replaced this one: its own answer decides what shows.
          if (controller.signal.aborted) return;
          setResults([]);
          setSearch("error");
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, preselect, attempt]);

  const businessName = (id: string | null) =>
    businesses.find((b) => b.id === id)?.name ?? "Business";
  const active = affiliations.filter((row) => (row.status ?? "active") === "active");
  const ended = affiliations.filter((row) => (row.status ?? "active") !== "active");

  if (businesses.length === 0) {
    return (
      <section className="rounded-xl border bg-card p-5 text-sm">
        <p>Post first (in any section), then send a request from that post.</p>
        <Button asChild className="mt-3 h-11">
          <Link href="/post/create">Create a post</Link>
        </Button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {active.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Confirmed affiliations</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {active.map((row) => (
              <AffiliationItem key={row.id} row={row} />
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            A tag shows only on your paid posts, in every section.
          </p>
        </section>
      ) : null}
      {ended.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Ended affiliations</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {ended.map((row) => (
              <li key={row.id} className="rounded-xl border bg-card p-3 text-sm">
                <p className="font-medium">{row.organisations?.name}</p>
                <p className="text-muted-foreground">
                  Ended {row.revoked_at ? date.format(new Date(row.revoked_at)) : ""}
                  {row.revoke_reason ? ` · Reason: ${row.revoke_reason}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="text-base font-semibold">Request organisation affiliation</h2>
        <label className="block text-sm">
          Find an organisation or programme
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearch("loading");
            }}
            placeholder="e.g. municipality, chamber, tourism association"
            className={field}
          />
        </label>
        {results.length > 0 ? (
          <ul className="grid gap-2 sm:grid-cols-2" aria-label="Organisations">
            {results.map((org) => (
              <li key={org.id}>
                <button
                  type="button"
                  onClick={() => setSelected(org)}
                  aria-pressed={selected?.id === org.id}
                  className={`w-full rounded-lg border p-3 text-left text-sm transition-colors ${
                    selected?.id === org.id
                      ? "border-brand-green bg-brand-green/5"
                      : "hover:bg-muted/50"
                  }`}
                >
                  <span className="block font-medium">{org.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {organisationTypeLabels[org.organisation_type] ?? "Organisation"}
                    {org.service_area ? ` · ${org.service_area}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : search === "error" ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <p>We couldn&apos;t load the organisations. Check your connection and try again.</p>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => {
                setSearch("loading");
                setAttempt((current) => current + 1);
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {search === "loading"
              ? "Loading organisations…"
              : query.trim()
                ? `No organisations accepting requests match "${query.trim()}".`
                : "No organisations are accepting requests yet."}
          </p>
        )}

        {selected ? (
          <form
            className="space-y-4 border-t pt-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setBusy(true);
              setMessage(null);
              const error = await post({
                action: "submit",
                businessId,
                organisationId: selected.id,
                programmeId: (form.get("programmeId") as string) || undefined,
                reason: (form.get("reason") as string) || undefined,
                reference: (form.get("reference") as string) || undefined,
                consent: { accepted: consent, shareRepresentativeName: shareName },
              });
              setBusy(false);
              if (error) {
                setMessage({ tone: "error", text: error });
                return;
              }
              setMessage({ tone: "success", text: `Request sent to ${selected.name}.` });
              setSelected(null);
              setConsent(false);
              router.refresh();
            }}
          >
            <p className="text-sm font-medium">Request to {selected.name}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Send from post
                <select
                  value={businessId}
                  onChange={(e) => setBusinessId(e.target.value)}
                  className={field}
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              {(selected.organisation_programmes ?? []).filter((p) => p.active).length > 0 ? (
                <label className="text-sm">
                  Programme
                  <select name="programmeId" className={field}>
                    <option value="">Not sure / general</option>
                    {(selected.organisation_programmes ?? [])
                      .filter((p) => p.active)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
              ) : null}
              <label className="text-sm">
                Membership or registration reference (optional)
                <input name="reference" maxLength={120} className={field} />
              </label>
              <label className="text-sm sm:col-span-2">
                Why are you part of this programme? (optional)
                <textarea
                  name="reason"
                  maxLength={1000}
                  rows={2}
                  className="mt-1 block w-full rounded-md border bg-background p-2 text-sm"
                />
              </label>
            </div>

            <fieldset className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
              <legend className="px-1 font-medium">Information shared with {selected.name}</legend>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                {sharedFields.map((text) => (
                  <li key={text}>{text}</li>
                ))}
                {shareName ? <li>Your verified legal name</li> : null}
              </ul>
              <p className="text-xs text-muted-foreground">
                Your ID document, selfie and verification records are never shared.
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={shareName}
                  onChange={(e) => setShareName(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-brand-green-600"
                />
                Also share my verified legal name as the business representative
              </label>
              <label className="flex items-start gap-2 font-medium">
                <input
                  type="checkbox"
                  required
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-brand-green-600"
                />
                I consent to VerifyMzansi sharing this information with {selected.name} so it can
                confirm my business&apos;s participation.
              </label>
            </fieldset>
            <Button type="submit" className="h-11" disabled={busy || !consent}>
              {busy ? "Sending…" : "Send request"}
            </Button>
          </form>
        ) : null}
        {message ? (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-link"}
          >
            {message.text}
            {message.tone === "error" && /ID review/.test(message.text) ? (
              <>
                {" "}
                <Link className="underline" href="/verification">
                  Finish your ID review
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Your requests</h2>
        {applications.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        ) : (
          <ul className="space-y-3">
            {applications.map((app) => (
              <ApplicationItem
                key={app.id}
                app={app}
                businessName={businessName(app.business_id)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ApplicationItem({ app, businessName }: { app: MemberApplication; businessName: string }) {
  const router = useRouter();
  const [response, setResponse] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: "respond" | "withdraw") {
    setBusy(true);
    setError(null);
    const failure = await post({
      action,
      applicationId: app.id,
      response: action === "respond" ? response : undefined,
    });
    setBusy(false);
    if (failure) setError(failure);
    else router.refresh();
  }

  return (
    <li className="space-y-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{app.organisations?.name ?? "Organisation"}</p>
        <Badge variant={app.status === "approved" ? "default" : "outline"}>
          {STATUS_LABELS[app.status] ?? app.status}
        </Badge>
      </div>
      <p className="text-muted-foreground">
        {businessName} · sent {date.format(new Date(app.created_at))}
      </p>
      {app.status === "declined" ? (
        <p className="text-muted-foreground">
          Your VerifyMzansi account and listings are unaffected.{" "}
          {app.decision_note ? `Reason: ${app.decision_note}` : ""}
        </p>
      ) : null}
      {app.status === "more_info_required" ? (
        <div className="space-y-2">
          <p>Requested: {app.info_request}</p>
          <textarea
            value={response}
            onChange={(e) => setResponse(e.target.value)}
            rows={2}
            maxLength={2000}
            aria-label="Your response"
            className="block w-full rounded-md border bg-background p-2"
          />
          <Button
            className="h-11"
            disabled={busy || response.trim().length < 2}
            onClick={() => void run("respond")}
          >
            Send response
          </Button>
        </div>
      ) : null}
      {app.status === "submitted" || app.status === "more_info_required" ? (
        <Button
          variant="ghost"
          className="h-11"
          disabled={busy}
          onClick={() => void run("withdraw")}
        >
          Withdraw request
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function AffiliationItem({ row }: { row: MemberAffiliation }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function leave() {
    setBusy(true);
    setError(null);
    const failure = await post({ action: "leave", affiliationId: row.id });
    setBusy(false);
    if (failure) setError(failure);
    else router.refresh();
  }
  return (
    <li className="space-y-2 rounded-xl border bg-card p-3 text-sm">
      <p className="font-medium">{row.organisations?.name}</p>
      <p className="text-muted-foreground">
        {row.label ?? row.organisations?.affiliation_wording} · since{" "}
        {date.format(new Date(row.confirmed_at))}
        {row.member_until ? ` · member until ${date.format(new Date(row.member_until))}` : ""}
      </p>
      {row.can_leave !== false ? (
        <Button variant="ghost" className="h-11" disabled={busy} onClick={() => void leave()}>
          Leave
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}
