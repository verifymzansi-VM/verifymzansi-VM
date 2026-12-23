import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { auditActionLabel } from "@/lib/admin/action-labels";
import {
  auditTargetName,
  auditTargetTypeLabel,
  auditTime,
  type AuditGroup,
} from "@/lib/admin/audit-display";
import type { AuditLogEntry } from "@/lib/utils/admin-queries";
import { formatRelativeTime } from "@/lib/utils/format";

/** Everything the audit log shows about one record. */
function AuditRecord({
  entry,
  actorMap,
  countLabel,
  exactTime,
}: {
  entry: AuditLogEntry;
  actorMap: ReadonlyMap<string, string>;
  /** On the line of a group: how many records it covers. */
  countLabel?: string;
  /** Inside a group: tells apart records that are seconds from each other. */
  exactTime?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-medium">{auditActionLabel(entry.action)}</span>
        {countLabel && (
          <span className="text-xs font-semibold text-muted-foreground">{countLabel}</span>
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
        {entry.actor_id ? actorMap.get(entry.actor_id) || entry.actor_id.slice(0, 8) : "System"}{" "}
        &middot; {formatRelativeTime(entry.created_at)}
        {exactTime ? ` (${auditTime(entry.created_at)})` : null}
      </p>
      {entry.reason ? <p className="text-xs">Reason: {entry.reason}</p> : null}
      {entry.previous_value || entry.new_value ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Previous / new value</summary>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2">
            {JSON.stringify({ previous: entry.previous_value, new: entry.new_value }, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

/** One line of the audit log: a single record, or a group that opens to all of its records. */
export function AuditLine({
  group: { entries, mayContinue },
  actorMap,
}: {
  group: AuditGroup;
  actorMap: ReadonlyMap<string, string>;
}) {
  const newest = entries[0];
  const oldest = entries[entries.length - 1];
  const count = entries.length;
  const onPage = mayContinue ? " on this page" : "";
  return (
    <Card>
      <CardContent className="py-3">
        <AuditRecord
          entry={newest}
          actorMap={actorMap}
          countLabel={count > 1 ? `${count} entries${onPage}` : undefined}
        />
        {count > 1 && (
          <>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {`First${onPage} ${auditTime(oldest.created_at)} · last${onPage} ${auditTime(newest.created_at)}`}
            </p>
            {mayContinue && (
              <p className="text-xs text-muted-foreground">
                There may be more of these on another page.
              </p>
            )}
            <details className="mt-1">
              <summary className="cursor-pointer py-3 text-sm font-medium">
                <span>
                  {mayContinue
                    ? `Show the ${count} entries on this page`
                    : `Show all ${count} entries`}
                  <span className="sr-only">
                    {`: ${auditActionLabel(newest.action)}, ${auditTargetName(newest)}`}
                  </span>
                </span>
              </summary>
              <ol className="mt-1 space-y-3 border-l-2 pl-3">
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <AuditRecord entry={entry} actorMap={actorMap} exactTime />
                  </li>
                ))}
              </ol>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
