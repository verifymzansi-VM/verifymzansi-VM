import type { NavItem } from "@/lib/admin/nav";

type Waiting = { count: number; unread: boolean };

/** The spoken part of a menu link's count, starting with a comma, or "". */
export function waitingLabel(pages: readonly NavItem[], { count, unread }: Waiting): string {
  const word = pages.every((page) => page.badge === "dsar_overdue") ? "overdue" : "waiting";
  // Unknown is not empty: a count that could not be read says so.
  if (unread)
    return count > 0
      ? `, at least ${count} ${word}, some counts unavailable`
      : ", count unavailable";
  return count > 0 ? `, ${count} ${word}` : "";
}

/**
 * The count beside a menu link: nothing when nothing waits, and a dash (never
 * 0 or a part of the total) when a figure could not be read. The link's own
 * name says the same in words (`waitingLabel`).
 */
export function WaitingMark({
  count,
  unread,
  dot = false,
}: Waiting & {
  /** Only a dot, for the collapsed menu. */
  dot?: boolean;
}) {
  if (!unread && count === 0) return null;
  if (dot)
    return (
      <span
        className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${unread ? "border border-muted-foreground" : "bg-destructive"}`}
        aria-hidden="true"
      />
    );
  return unread ? (
    <span className="min-w-[20px] text-center text-xs text-muted-foreground" aria-hidden="true">
      –
    </span>
  ) : (
    <span
      className="min-w-[20px] rounded-full bg-destructive px-1.5 text-center text-[10px] font-bold leading-5 text-destructive-foreground"
      aria-hidden="true"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
