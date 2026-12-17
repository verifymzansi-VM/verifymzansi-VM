import { requireStaff } from "@/lib/auth/require-staff";
import { readStaffAuditPage } from "@/lib/services/staff-audit-page";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatRelativeTime } from "@/lib/utils/format";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { auditActionLabel } from "@/lib/admin/action-labels";
import {
  auditTargetName,
  auditTargetTypeLabel,
  groupAuditEntries,
} from "@/lib/admin/audit-display";

export const metadata = {
  title: "Audit log — Admin",
  description: "Review admin actions, moderation decisions, and system events.",
};

const PAGE_SIZE = 50;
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
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
        </label>
        <label>
          Target type
          <input
            name="type"
            defaultValue={filters.type}
            placeholder="e.g. commercial_contract"
            className="mt-1 block w-full rounded-md border bg-background p-2"
          />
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
          {groupAuditEntries(logs).map(({ entry, count }) => (
            <Card key={entry.id}>
              <CardContent className="py-3">
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium">{auditActionLabel(entry.action)}</span>
                      {count > 1 && (
                        <span
                          className="text-xs font-semibold text-muted-foreground"
                          title={`${count} identical entries in a row; the newest is shown`}
                        >
                          ×{count}
                        </span>
                      )}
                      {entry.target_type && (
                        <Badge variant="secondary" className="text-[10px]">
                          {auditTargetTypeLabel(entry.target_type)}
                        </Badge>
                      )}
                    </div>
                    {entry.target_id && (
                      <Link
                        href={`/admin/audit-log?target=${entry.target_id}`}
                        className="block truncate text-sm underline-offset-2 hover:underline"
                      >
                        {auditTargetName(entry)}
                      </Link>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {entry.actor_id
                        ? actorMap.get(entry.actor_id) || entry.actor_id.slice(0, 8)
                        : "System"}{" "}
                      &middot; {formatRelativeTime(entry.created_at)}
                    </p>
                    {entry.reason ? <p className="text-xs">Reason: {entry.reason}</p> : null}
                    {entry.previous_value || entry.new_value ? (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-muted-foreground">
                          Previous / new value
                        </summary>
                        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2">
                          {JSON.stringify(
                            { previous: entry.previous_value, new: entry.new_value },
                            null,
                            2
                          )}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                </div>
              </CardContent>
            </Card>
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
