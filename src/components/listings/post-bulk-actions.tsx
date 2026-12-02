"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  POST_BULK_LABELS,
  POST_BULK_LIMIT,
  runPostBulkAction,
  type PostBulkAction,
  type PostBulkResult,
} from "@/lib/posting/post-bulk-client";

type Picked = { revision: number; title: string };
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
}: {
  id: string;
  revision: number | undefined;
  title: string;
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
          selection.toggle(id, event.target.checked ? { revision, title } : null)
        }
        className="h-5 w-5 rounded accent-brand-green-600"
      />
    </label>
  );
}

const ACTIONS: PostBulkAction[] = ["pause", "reactivate", "mark_sold", "send_for_review"];

/** The bar under the list while posts are ticked: one action for all of them,
 * then each post's answer in plain words. */
function PostBulkBar() {
  const selection = useContext(BulkContext)!;
  const router = useRouter();
  const [running, setRunning] = useState<PostBulkAction | null>(null);
  const [answers, setAnswers] = useState<{ title: string; result: PostBulkResult }[] | null>(null);
  const count = selection.picked.size;
  if (count === 0 && !answers) return null;
  const tooMany = count > POST_BULK_LIMIT;

  async function run(action: PostBulkAction) {
    const posts = [...selection.picked.entries()].map(([id, item]) => ({ id, ...item }));
    setRunning(action);
    setAnswers(null);
    const results = await runPostBulkAction(action, posts);
    const titles = new Map(posts.map((post) => [post.id, post.title]));
    setAnswers(results.map((result) => ({ title: titles.get(result.id) ?? "Post", result })));
    setRunning(null);
    selection.clear();
    router.refresh();
  }

  return (
    <div
      role="region"
      aria-label="Selected posts"
      className="sticky bottom-3 z-20 mt-4 space-y-3 rounded-2xl border border-border bg-card/95 p-3 elev-md backdrop-blur"
    >
      {count > 0 ? (
        <>
          <p className="text-sm font-medium" aria-live="polite">
            {tooMany
              ? `${count} selected. Choose at most ${POST_BULK_LIMIT} posts at a time.`
              : `${count} selected`}
          </p>
          <div className="flex flex-wrap gap-2">
            {ACTIONS.map((action) => (
              <Button
                key={action}
                variant={action === "send_for_review" ? "trust-verified" : "outline"}
                size="sm"
                className="h-11 rounded-full px-4"
                disabled={tooMany || running !== null}
                onClick={() => void run(action)}
              >
                {running === action ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : null}
                {POST_BULK_LABELS[action]}
              </Button>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="h-11 px-3"
              disabled={running !== null}
              onClick={selection.clear}
            >
              Clear
            </Button>
          </div>
        </>
      ) : null}
      {answers ? (
        <div className="space-y-1 text-sm" role="status">
          <ul className="space-y-1" aria-label="Results">
            {answers.map(({ title, result }) => (
              <li key={result.id} className={result.ok ? "text-foreground" : "text-destructive"}>
                <span className="font-medium">{title}</span>
                {result.ok ? ": done" : `: ${result.message}`}
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="h-11 px-3" onClick={() => setAnswers(null)}>
            Close
          </Button>
        </div>
      ) : null}
    </div>
  );
}
