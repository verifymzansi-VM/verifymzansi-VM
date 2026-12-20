"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  POST_BULK_DELETE_LIMIT,
  POST_BULK_LABELS,
  POST_BULK_LIMIT,
  runPostBulkAction,
  runPostBulkDelete,
  type PostBulkAction,
  type PostBulkResult,
} from "@/lib/posting/post-bulk-client";
import { CONFIRM_ARM_MS } from "@/components/listings/delete-post-button";
import {
  businessDeleteLosses,
  businessDeleteWarning,
} from "@/lib/business-verification/delete-warning";
import type { CheckCase, CheckStickers } from "@/lib/business-verification/check-status";
import type { MarketplaceArea } from "@/types/enums";

type ContentType = "listing" | "business" | "promotion";
type Picked = {
  revision: number;
  title: string;
  /** The bulk actions that apply to this post in its current state. */
  actions: readonly PostBulkAction[];
  area: MarketplaceArea;
  contentType: ContentType;
};
type Selection = {
  picked: Map<string, Picked>;
  toggle: (id: string, item: Picked | null) => void;
  clear: () => void;
};

const BulkContext = createContext<Selection | null>(null);

/** My posts' selection for the bulk actions (plan B4, part 3). */
export function PostBulkProvider({ children }: { children: ReactNode }) {
  const [picked, setPicked] = useState<Map<string, Picked>>(new Map());
  const toggle = (id: string, item: Picked | null) =>
    setPicked((current) => {
      const next = new Map(current);
      if (item) next.set(id, item);
      else next.delete(id);
      return next;
    });
  return (
    <BulkContext.Provider value={{ picked, toggle, clear: () => setPicked(new Map()) }}>
      {children}
      <PostBulkBar />
    </BulkContext.Provider>
  );
}

/** The tick on one post's card. */
export function PostSelectBox({
  id,
  revision,
  title,
  actions,
  area,
  contentType,
}: {
  id: string;
  revision: number | undefined;
  title: string;
  actions: readonly PostBulkAction[];
  area: MarketplaceArea;
  contentType: ContentType;
}) {
  const selection = useContext(BulkContext);
  if (!selection || revision === undefined) return null;
  return (
    <label className="-m-2 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        aria-label={`Select ${title}`}
        checked={selection.picked.has(id)}
        onChange={(event) =>
          selection.toggle(
            id,
            event.target.checked ? { revision, title, actions, area, contentType } : null
          )
        }
        className="h-5 w-5 rounded accent-brand-green-600"
      />
    </label>
  );
}

const ACTIONS: PostBulkAction[] = ["pause", "reactivate", "mark_sold", "send_for_review"];

const BADGE_CHECK_UNAVAILABLE =
  "We could not check every business's badges. Deleting a business removes any badge or check on it.";

/** Badges and open checks the ticked businesses would lose, as one warning. */
async function businessWarnings(
  businesses: { id: string; title: string }[]
): Promise<string[] | null> {
  const warnings: (string | null)[] = await Promise.all(
    businesses.map(async ({ id, title }) => {
      const res = await fetch(`/api/businesses/${encodeURIComponent(id)}/verification`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("unavailable");
      const data = (await res.json()) as { stickers: CheckStickers; cases?: CheckCase[] };
      const warning = businessDeleteWarning(businessDeleteLosses(data.stickers, data.cases ?? []));
      return warning ? `${title}: ${warning}` : null;
    })
  ).catch(() => [BADGE_CHECK_UNAVAILABLE]);
  const found = warnings.filter((w): w is string => w !== null);
  return found.length ? found : null;
}

/** The bar fixed to the bottom of the screen while posts are ticked: the
 * actions that apply to them, then each post's answer in plain words. */
function PostBulkBar() {
  const selection = useContext(BulkContext)!;
  const router = useRouter();
  const [running, setRunning] = useState<PostBulkAction | "delete" | null>(null);
  const [answers, setAnswers] = useState<{ title: string; result: PostBulkResult }[] | null>(null);
  // The ticks the delete question was asked for: ticking or unticking a post
  // closes the question, so it always names what is ticked.
  const [confirmingFor, setConfirmingFor] = useState<Map<string, Picked> | null>(null);
  const confirming = confirmingFor !== null && confirmingFor === selection.picked;
  const setConfirming = (open: boolean) => setConfirmingFor(open ? selection.picked : null);
  const [armed, setArmed] = useState(false);
  const [warnings, setWarnings] = useState<{ loading: boolean; lines: string[] | null }>({
    loading: false,
    lines: null,
  });
  const keepRef = useRef<HTMLButtonElement>(null);
  const inFlightRef = useRef(false);
  const warningReqRef = useRef(0);
  const count = selection.picked.size;
  const tooMany = count > POST_BULK_LIMIT;

  // As the single delete: arm "Yes, delete" a moment after it appears and put
  // keyboard focus on the safe choice.
  useEffect(() => {
    if (!confirming) return;
    keepRef.current?.focus();
    const timer = setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (count === 0 && !answers) return null;

  const posts = [...selection.picked.entries()].map(([id, item]) => ({ id, ...item }));

  function finish(results: PostBulkResult[]) {
    const titles = new Map(posts.map((post) => [post.id, post.title]));
    setAnswers(results.map((result) => ({ title: titles.get(result.id) ?? "Post", result })));
    setRunning(null);
    setConfirming(false);
    selection.clear();
    router.refresh();
  }

  async function run(action: PostBulkAction) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(action);
    setAnswers(null);
    try {
      // Only the ticked posts this action applies to.
      finish(
        await runPostBulkAction(
          action,
          posts.filter((post) => post.actions.includes(action))
        )
      );
    } finally {
      inFlightRef.current = false;
      setRunning(null);
    }
  }

  function askDelete() {
    setArmed(false);
    setConfirming(true);
    const requestId = ++warningReqRef.current;
    const businesses = posts.filter((post) => post.contentType === "business");
    if (!businesses.length) {
      setWarnings({ loading: false, lines: null });
      return;
    }
    setWarnings({ loading: true, lines: null });
    void businessWarnings(businesses).then((lines) => {
      if (warningReqRef.current === requestId) {
        setWarnings({ loading: false, lines });
      }
    });
  }

  async function runDelete() {
    if (!armed || running || inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning("delete");
    setAnswers(null);
    try {
      finish(await runPostBulkDelete(posts));
    } finally {
      inFlightRef.current = false;
      setRunning(null);
    }
  }

  const busy = running !== null;

  return (
    <>
      {/* Room under the list, so the fixed bar never covers the last post. */}
      <div aria-hidden="true" className="h-44" />
      <div
        role="region"
        aria-label="Selected posts"
        className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-3xl space-y-3 rounded-2xl border border-border bg-card/95 p-3 elev-md backdrop-blur [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))]"
      >
        {count > 0 ? (
          <>
            <p className="text-sm font-medium" aria-live="polite">
              {tooMany
                ? `${count} selected. Choose at most ${POST_BULK_LIMIT} posts at a time.`
                : count > POST_BULK_DELETE_LIMIT
                  ? `${count} selected. Delete works on at most ${POST_BULK_DELETE_LIMIT} at a time.`
                  : `${count} selected`}
            </p>
            {confirming ? (
              <div className="space-y-2" role="group" aria-label={`Delete ${count} posts?`}>
                <p className="text-xs text-muted-foreground">
                  {count === 1 ? "Delete this post?" : `Delete these ${count} posts?`} This
                  can&apos;t be undone.
                </p>
                {warnings.lines?.map((line) => (
                  <p key={line} role="alert" className="text-xs font-medium text-destructive">
                    {line}
                  </p>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    ref={keepRef}
                    variant="ghost"
                    size="sm"
                    className="h-11 px-3"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    {count === 1 ? "Keep it" : "Keep them"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-11 gap-1.5 rounded-full px-4"
                    disabled={busy || !armed || warnings.loading}
                    aria-busy={busy || warnings.loading}
                    onClick={() => void runDelete()}
                  >
                    {busy || warnings.loading ? (
                      <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    )}
                    Yes, delete
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {ACTIONS.map((action) => {
                  const applies = posts.filter((post) => post.actions.includes(action)).length;
                  if (applies === 0) return null;
                  return (
                    <Button
                      key={action}
                      variant={action === "send_for_review" ? "trust-verified" : "outline"}
                      size="sm"
                      className="h-11 rounded-full px-4"
                      disabled={tooMany || busy}
                      onClick={() => void run(action)}
                    >
                      {running === action ? (
                        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                      ) : null}
                      {POST_BULK_LABELS[action]}
                      {applies < count ? ` (${applies} of ${count})` : ""}
                    </Button>
                  );
                })}
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 gap-1.5 rounded-full px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={count > POST_BULK_DELETE_LIMIT || busy}
                  title={
                    count > POST_BULK_DELETE_LIMIT
                      ? `Delete at most ${POST_BULK_DELETE_LIMIT} posts at a time`
                      : undefined
                  }
                  onClick={askDelete}
                >
                  <Trash2 aria-hidden="true" className="h-4 w-4" />
                  Delete
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 px-3"
                  disabled={busy}
                  onClick={selection.clear}
                >
                  Clear
                </Button>
              </div>
            )}
          </>
        ) : null}
        {answers ? (
          <div className="space-y-1 text-sm" role="status">
            <ul className="max-h-40 space-y-1 overflow-y-auto" aria-label="Results">
              {answers.map(({ title, result }) => (
                <li key={result.id} className={result.ok ? "text-foreground" : "text-destructive"}>
                  <span className="font-medium">{title}</span>
                  {result.ok ? ": done" : `: ${result.message}`}
                </li>
              ))}
            </ul>
            <Button
              variant="ghost"
              size="sm"
              className="h-11 px-3"
              onClick={() => setAnswers(null)}
            >
              Close
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}
