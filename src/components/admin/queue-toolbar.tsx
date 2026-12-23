"use client";

import { useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

/**
 * The queue toolbar (plan B3, owner cut 3): a search box and a "waiting
 * over 1 day / 3 days" filter over the rows a queue page already loaded,
 * oldest first. No sort control and no new database command; queues hold at
 * most 50 to 100 rows, and a capped queue says so.
 */

export type QueueAge = "all" | "1d" | "3d";
const AGE_DAYS: Record<Exclude<QueueAge, "all">, number> = { "1d": 1, "3d": 3 };
const DAY_MS = 86_400_000;

/** Rows matching the search and age filter, oldest first. */
export function filterQueue<T>(
  rows: readonly T[],
  { query, age }: { query: string; age: QueueAge },
  text: (row: T) => string,
  createdAt: (row: T) => string | null | undefined,
  now = Date.now()
): T[] {
  const needle = query.trim().toLowerCase();
  const time = (row: T) => {
    const value = createdAt(row);
    const parsed = value ? Date.parse(value) : Number.NaN;
    return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
  };
  return rows
    .filter(
      (row) =>
        (!needle || text(row).toLowerCase().includes(needle)) &&
        (age === "all" || time(row) <= now - AGE_DAYS[age] * DAY_MS)
    )
    .map((row, index) => ({ row, index, at: time(row) }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map(({ row }) => row);
}

export function QueueToolbar({
  query,
  onQueryChange,
  age,
  onAgeChange,
  placeholder = "Search by title or name",
  loaded,
  total,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  age: QueueAge;
  onAgeChange: (value: QueueAge) => void;
  placeholder?: string;
  /** Rows loaded, and how many are waiting in all, when the page knows. */
  loaded?: number;
  total?: number;
}) {
  return (
    <div className="space-y-1">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Search this queue"
            placeholder={placeholder}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            className="pl-9"
          />
        </div>
        <select
          aria-label="How long items have waited"
          data-refresh-keeps
          value={age}
          onChange={(event) => onAgeChange(event.target.value as QueueAge)}
          className="h-10 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="all">Any wait</option>
          <option value="1d">Waiting over 1 day</option>
          <option value="3d">Waiting over 3 days</option>
        </select>
      </div>
      {typeof loaded === "number" && typeof total === "number" && total > loaded && (
        <p className="text-xs text-muted-foreground">
          Showing the first {loaded} of {total}, oldest first.
        </p>
      )}
    </div>
  );
}

/** A queue's toolbar state and the rows it leaves, oldest first. */
export function useQueueFilter<T>(
  rows: readonly T[],
  text: (row: T) => string,
  createdAt: (row: T) => string | null | undefined
) {
  const [query, setQuery] = useState("");
  const [age, setAge] = useState<QueueAge>("all");
  return {
    visible: filterQueue(rows, { query, age }, text, createdAt),
    filtering: query.trim() !== "" || age !== "all",
    toolbarProps: { query, onQueryChange: setQuery, age, onAgeChange: setAge },
  };
}

/** For a server-rendered queue: each row's own markup, filtered here. */
export function FilteredQueue({
  rows,
  placeholder,
  loaded,
  total,
}: {
  rows: Array<{ key: string; text: string; createdAt: string | null; node: ReactNode }>;
  placeholder?: string;
  loaded?: number;
  total?: number;
}) {
  const { visible, toolbarProps } = useQueueFilter(
    rows,
    (row) => row.text,
    (row) => row.createdAt
  );
  return (
    <div className="space-y-3">
      <QueueToolbar {...toolbarProps} placeholder={placeholder} loaded={loaded} total={total} />
      {visible.length === 0 ? (
        <NoQueueMatch />
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => (
            <li key={row.key} className="rounded-2xl border bg-card">
              {row.node}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NoQueueMatch() {
  return (
    <p className="py-6 text-center text-sm text-muted-foreground">
      Nothing in this queue matches that search or wait.
    </p>
  );
}
