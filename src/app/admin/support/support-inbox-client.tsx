"use client";

import { StatusFilterButtons } from "@/components/admin/status-filter-buttons";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import type { SupportSubmission } from "./page";
import { supportReference } from "@/lib/contact-email";
import { QueueToolbar, useQueueFilter } from "@/components/admin/queue-toolbar";
import { formatRelativeTime } from "@/lib/utils/format";

type StatusFilter = "all" | "new" | "in_progress" | "resolved";

const STATUS_FILTERS: readonly StatusFilter[] = ["all", "new", "in_progress", "resolved"];

const STATUS_BADGE: Record<
  SupportSubmission["status"],
  { variant: "destructive" | "secondary" | "outline"; label: string }
> = {
  new: { variant: "destructive", label: "New" },
  in_progress: { variant: "secondary", label: "In progress" },
  resolved: { variant: "outline", label: "Resolved" },
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Johannesburg",
  });
}

export function SupportInboxClient({
  submissions,
  canRespond = true,
}: {
  submissions: SupportSubmission[];
  /** Governors read the inbox; moderators and admins work it (case:recommend). */
  canRespond?: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const { visible: filtered, toolbarProps } = useQueueFilter(
    submissions.filter((s) => filter === "all" || s.status === filter),
    (s) => `${s.id} ${supportReference(s.id)} ${s.name} ${s.email} ${s.message}`,
    (s) => s.created_at
  );

  async function updateStatus(id: string, status: SupportSubmission["status"]) {
    const revision = submissions.find((item) => item.id === id)?.revision;
    setPendingId(id);
    setError("");
    try {
      const res = await fetch("/api/admin/support/update", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ submissionId: id, status, revision }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to update submission");
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <QueueToolbar
        {...toolbarProps}
        placeholder="Search this page by reference, email or message"
      />
      <StatusFilterButtons
        statuses={STATUS_FILTERS}
        value={filter}
        onChange={setFilter}
        rows={submissions}
        label="Filter this page by status"
      />
      <p className="text-xs text-muted-foreground">
        Search and the status filter cover only the requests on this page.
      </p>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No submissions match this status, search or wait.
        </p>
      ) : (
        <ul className="space-y-3">
          {filtered.map((sub) => {
            const badge = STATUS_BADGE[sub.status] ?? STATUS_BADGE.new;
            const busy = pendingId === sub.id;
            return (
              <li key={sub.id} id={sub.id} className="rounded-xl border bg-card p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{sub.name}</p>
                    <a
                      href={`mailto:${encodeURIComponent(sub.email)}?subject=${encodeURIComponent(`Re: VerifyMzansi request (${supportReference(sub.id)})`)}`}
                      className="truncate text-xs text-primary hover:underline"
                    >
                      {sub.email}
                    </a>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(sub.created_at)} · {formatRelativeTime(sub.created_at)}
                    </span>
                  </div>
                </div>
                <p className="break-all text-xs text-muted-foreground">
                  Reference: {supportReference(sub.id)}
                </p>

                <p className="whitespace-pre-wrap text-sm text-foreground">{sub.message}</p>
                <div className="text-xs text-muted-foreground space-y-1">
                  {sub.emailActivity?.length ? (
                    sub.emailActivity.map((event, index) => (
                      <p key={`${event.created_at}-${index}`}>
                        {event.template === "support_acknowledgement"
                          ? "Sender acknowledgement"
                          : "Team email alert"}
                        :{" "}
                        {event.accepted
                          ? "Accepted by email provider; inbox delivery unconfirmed"
                          : "Send failed"}
                      </p>
                    ))
                  ) : (
                    <p>
                      No recorded email notification. Older requests may have been saved without
                      sending an email.
                    </p>
                  )}
                </div>

                {canRespond && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {sub.status !== "in_progress" && sub.status !== "resolved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => updateStatus(sub.id, "in_progress")}
                      >
                        Mark in progress
                      </Button>
                    )}
                    {sub.status !== "resolved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => updateStatus(sub.id, "resolved")}
                      >
                        Mark resolved
                      </Button>
                    )}
                    {sub.status === "resolved" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => updateStatus(sub.id, "new")}
                      >
                        Reopen
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
