"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { EyeOff, Loader2, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";
import type { StaffLivePost, StaffLivePosts } from "@/lib/foundation/staff-live-posts";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { formatSaShortDate } from "@/lib/utils/format";
import type { MarketplaceArea } from "@/types/enums";

const MIN_REASON = 10;

async function send<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetchStaffEvidence("/api/admin/live-posts", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "That did not work. Try again.");
  return data as T;
}
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "That did not work. Try again.";

/** Every live post of one area, with a search and, for senior staff, Take down. */
export function LivePostsBrowser({
  area,
  canTakeDown,
}: {
  area: MarketplaceArea;
  canTakeDown: boolean;
}) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [wanted, setWanted] = useState({ query: "", page: 1 });
  const [answer, setAnswer] = useState<{ for: typeof wanted; list: StaffLivePosts } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StaffLivePost | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = !error && answer?.for !== wanted;
  const list = answer?.list ?? null;

  useEffect(() => {
    let current = true;
    send<StaffLivePosts>({ action: "list", area, ...wanted }).then(
      (found) => current && setAnswer({ for: wanted, list: found }),
      (failure) => current && setError(messageOf(failure))
    );
    return () => {
      current = false;
    };
  }, [area, wanted]);

  const load = useCallback((query: string, page: number) => {
    setError(null);
    setWanted({ query, page });
  }, []);

  return (
    <div className="space-y-4">
      <form
        className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          setDone(null);
          load(typed.trim(), 1);
        }}
      >
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="live-post-query">Title, seller&apos;s public name or post number</Label>
          <Input
            id="live-post-query"
            type="search"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={100}
            autoComplete="off"
          />
        </div>
        <Button type="submit" className="gap-2" disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search
        </Button>
      </form>

      {done && (
        <p role="status" className="text-sm font-medium">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!error && !list && <p className="text-sm text-muted-foreground">Loading live posts...</p>}
      {!error && list && (
        <>
          <p className="text-sm text-muted-foreground">
            {list.total === 0
              ? wanted.query
                ? "No live post matches that search."
                : "No live posts here yet."
              : `${list.total} live ${list.total === 1 ? "post" : "posts"}`}
          </p>
          <ul className="space-y-2" aria-busy={busy}>
            {list.posts.map((post) => (
              <li key={post.id}>
                <Card>
                  <CardContent className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <a
                        href={post.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate text-sm font-medium underline underline-offset-2"
                      >
                        {post.title}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                      <p className="text-xs text-muted-foreground">
                        {post.ownerName ? `${post.ownerName} · ` : ""}Published{" "}
                        {formatSaShortDate(post.publishedAt)}
                      </p>
                    </div>
                    {post.openReports > 0 && (
                      <Badge variant="outline">
                        {post.openReports} open {post.openReports === 1 ? "report" : "reports"}
                      </Badge>
                    )}
                    {post.mine ? (
                      <Badge variant="secondary">Your post</Badge>
                    ) : (
                      canTakeDown && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1.5 text-destructive hover:bg-destructive/10"
                          aria-label={`Take down ${post.title}`}
                          onClick={() => {
                            setDone(null);
                            setSelected(post);
                          }}
                        >
                          <EyeOff className="h-4 w-4" />
                          Take down
                        </Button>
                      )
                    )}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
          {list.pages > 1 && (
            <nav aria-label="Live post pages" className="flex items-center gap-3 text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || list.page <= 1}
                onClick={() => load(wanted.query, list.page - 1)}
              >
                Previous
              </Button>
              <span>
                Page {list.page} of {list.pages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || list.page >= list.pages}
                onClick={() => load(wanted.query, list.page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}

      {selected && (
        <TakeDownDialog
          key={selected.id}
          post={selected}
          onClose={() => setSelected(null)}
          onTakenDown={() => {
            setDone(`Taken down "${selected.title}". The member has been told why.`);
            setSelected(null);
            load(wanted.query, 1);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function TakeDownDialog({
  post,
  onClose,
  onTakenDown,
}: {
  post: StaffLivePost;
  onClose: () => void;
  onTakenDown: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function takeDown() {
    if (reason.trim().length < MIN_REASON) {
      setError(`Give a reason of at least ${MIN_REASON} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await send({
        action: "take_down",
        postId: post.id,
        revision: post.revision,
        reason: reason.trim(),
      });
      onTakenDown();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Take down this post?</DialogTitle>
          <DialogDescription>
            Visitors stop seeing &quot;{post.title}&quot; straight away. The member is told and can
            appeal. You cannot put it back yourself: another staff member decides the appeal.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="take-down-reason">Reason (the member sees this)</Label>
          <Textarea
            id="take-down-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void takeDown()} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Take down
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
