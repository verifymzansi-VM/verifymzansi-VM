import { requireStaff } from "@/lib/auth/require-staff";
import { readStaffAuditPage } from "@/lib/services/staff-audit-page";
import { PageHeader } from "@/components/layout/page-header";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { auditTargetTypeLabel, groupAuditEntries } from "@/lib/admin/audit-display";
import { AuditLine } from "./audit-line";

export const metadata = {
  title: "Audit log — Admin",
  description: "Review admin actions, moderation decisions, and system events.",
};

const PAGE_SIZE = 50;

/** How the logged actions start, offered as suggestions; any other start can be typed. */
const ACTION_STARTS: Record<string, string> = {
  account_looked_up: "Account looked up",
  appeal_: "Appeals",
  business_check_: "Business checks",
  decision_: "Governance decisions",
  evidence_read: "ID evidence opened",
  feature_flag_: "Feature flags",
  fraud_hold_: "Fraud holds",
  free_credit_: "Free credits",
  house_slot_: "House slots",
  identity_: "ID check settings and authority requests",
  legal_hold_: "Legal holds",
  member_invitation_: "Member invitations",
  organisation_: "Organisations",
  partner_: "Partners",
  payment_: "Payments, invoices and refunds",
  phone_release_: "Phone number releases",
  post_: "Posts",
  privacy_: "Data requests and erasure",
  queue_: "Review queue claims",
  report_: "Reports",
  restriction_: "Restrictions lifted",
  staff_: "Staff roles",
  support_ticket_: "Support messages",
  verification_: "ID checks",
};

/** What a logged action can be about, as the database names it. */
const TARGET_TYPES = [
  "account",
  "case",
  "cost_alarm",
  "feature_flag",
  "member_invitation",
  "organisation",
  "organisation_registration",
  "partner",
  "payment",
  "phone_number",
  "post",
  "report",
  "setting",
  "support_ticket",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AuditFilters = {
  action?: string;
  target?: string;
  actor?: string;
  type?: string;
  from?: string;
  to?: string;
  q?: string;
  page?: string;
};

function clean(value: string | undefined, max = 80): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export default async function AdminAuditLogPage({
  searchParams,
}: {
  searchParams: Promise<AuditFilters>;
}) {
  const raw = await searchParams;
  const filters = {
    action: clean(raw.action)?.replace(/[^a-z0-9_:]/gi, ""),
    target: clean(raw.target),
    actor: clean(raw.actor),
    type: clean(raw.type)?.replace(/[^a-z0-9_]/gi, ""),
    from: clean(raw.from, 10),
    to: clean(raw.to, 10),
    q: clean(raw.q, 100)?.replace(/[%_,()]/g, " "),
  };
  await requireStaff("audit:view");

  const parsedPage = Number(raw.page || 1);
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 100_000) : 1;
  const filtered = Object.values(filters).some(Boolean);
  const invalidIds = [
    filters.target && !UUID.test(filters.target) ? "Target ID" : null,
    filters.actor && !UUID.test(filters.actor) ? "Staff / actor ID" : null,
  ].filter((v): v is string => Boolean(v));

  const { logs, error, total, hasOlder, actorMap } = await readStaffAuditPage(filters, page);
  const groups = groupAuditEntries(logs, { hasNewer: page > 1, hasOlder });
  const hrefFor = (nextPage: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    if (nextPage > 1) params.set("page", String(nextPage));
    const query = params.toString();
    return query ? `/admin/audit-log?${query}` : "/admin/audit-log";
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Track admin actions and system events."
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Audit log" }]}
      />

      <form method="get" className="grid gap-2 rounded-xl border p-3 text-sm sm:grid-cols-4">
        <label>
          Action starts with
          <input
            name="action"
            defaultValue={filters.action}
            placeholder="e.g. organisation_"
            list="audit-action-starts"
            aria-describedby="audit-action-hint"
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label>
          Target type
          <select
            name="type"
            defaultValue={filters.type ?? ""}
            className="mt-1 block h-[38px] w-full rounded-md border bg-background p-2"
          >
            <option value="">Any</option>
            {filters.type && !TARGET_TYPES.includes(filters.type) && (
              <option value={filters.type}>{auditTargetTypeLabel(filters.type)}</option>
            )}
            {TARGET_TYPES.map((type) => (
              <option key={type} value={type}>
                {auditTargetTypeLabel(type)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Target ID
          <input
            name="target"
            defaultValue={filters.target}
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label>
          Staff / actor ID
          <input
            name="actor"
            defaultValue={filters.actor}
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label>
          From
          <input
            type="date"
            name="from"
            defaultValue={filters.from}
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label>
          To
          <input
            type="date"
            name="to"
            defaultValue={filters.to}
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label className="sm:col-span-1">
          Reason contains
          <input
            name="q"
            defaultValue={filters.q}
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <button type="submit" className="h-11 self-end rounded-md border px-4 font-medium">
          Search
        </button>
        <datalist id="audit-action-starts">
          {Object.entries(ACTION_STARTS).map(([start, label]) => (
            <option key={start} value={start}>
              {label}
            </option>
          ))}
        </datalist>
        <p id="audit-action-hint" className="text-xs text-muted-foreground sm:col-span-4">
          Actions are searched by their code. Pick a suggestion or type how the code starts, for
          example post_ for everything done to posts.
        </p>
      </form>

      {invalidIds.length > 0 && (
        <p role="alert" className="text-sm text-destructive">
          {invalidIds.join(" and ")} must be a full ID (for example
          3f2b8c1e-5d4a-4b6f-9c2e-1a7d8e9f0b3c), so{" "}
          {invalidIds.length === 1 ? "it was" : "they were"} not used to filter.
        </p>
      )}

      {error ? (
        <p role="alert">
          The audit log could not be loaded. Refresh to try again. This does not mean nothing was
          recorded.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {filtered ? "" : "About "}
          {total.toLocaleString("en-ZA")} {total === 1 ? "entry" : "entries"}
          {total > PAGE_SIZE &&
            ` · Page ${page} of ${Math.max(1, Math.ceil(total / PAGE_SIZE)).toLocaleString("en-ZA")}`}
        </p>
      )}

      {error ? null : !logs?.length ? (
        <div className="text-center py-6 text-muted-foreground">
          <ScrollText className="h-8 w-8 mx-auto mb-3" />
          {filtered ? (
            <p>
              No audit entries match these filters.{" "}
              <Link href="/admin/audit-log" className="underline">
                Clear the filters
              </Link>
            </p>
          ) : (
            <p>No audit entries recorded yet.</p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {groups.length < logs.length && (
            <p className="text-sm text-muted-foreground">
              {`${logs.length} entries on this page, shown in ${groups.length} ${groups.length === 1 ? "line" : "lines"}. Repeated views within 15 minutes share a line; open it to see each one.`}
            </p>
          )}
          {groups.map((group) => (
            // The oldest row stays the same when a newer repeat joins the group.
            <AuditLine
              key={group.entries[group.entries.length - 1].id}
              group={group}
              actorMap={actorMap}
            />
          ))}
        </div>
      )}

      {!error && (page > 1 || hasOlder) && (
        <nav aria-label="Audit log pages" className="flex gap-4">
          {page > 1 && (
            <Link href={hrefFor(page - 1)} className="underline">
              Newer entries
            </Link>
          )}
          {hasOlder && (
            <Link href={hrefFor(page + 1)} className="underline">
              Older entries
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
