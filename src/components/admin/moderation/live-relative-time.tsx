"use client";

import { useEffect, useState } from "react";
import { formatRelativeTime } from "@/lib/utils/format";

/** "13 minutes ago" that keeps itself current while a moderator reads. */
export function LiveRelativeTime({ date, everyMs = 30_000 }: { date: string; everyMs?: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return (
    <time dateTime={date} suppressHydrationWarning>
      {formatRelativeTime(date)}
    </time>
  );
}
