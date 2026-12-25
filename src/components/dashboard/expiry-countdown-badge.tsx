"use client";

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { cn } from "@/lib/utils";
import { getExpiryCountdownLabel, isExpiringSoon } from "@/lib/utils/expiry-countdown";

interface ExpiryCountdownBadgeProps {
  expiresAt: string | null | undefined;
  className?: string;
}

/** When a post ends, e.g. "Expires 07 Mar 2026 (in 2 days)": amber only near the end. */
export function ExpiryCountdownBadge({ expiresAt, className }: ExpiryCountdownBadgeProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const label = getExpiryCountdownLabel(expiresAt, nowMs);
  const exactDate = formatExpiryDate(expiresAt);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!label) return null;

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ring-1 ring-inset",
        isExpiringSoon(expiresAt, nowMs)
          ? "bg-brand-gold-50 text-meaning-star ring-brand-gold-300/60 dark:bg-brand-gold-400/10 dark:ring-brand-gold-400/25"
          : "bg-muted text-muted-foreground ring-border",
        className
      )}
    >
      <Clock3 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span suppressHydrationWarning>
        {exactDate ? formatExpiryLabel(label, exactDate) : label}
      </span>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** South Africa Standard Time is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/**
 * Deterministic "07 Mar 2026" in South African time. `Intl` output differs between
 * Node and browsers (and by device time zone), which caused hydration mismatches.
 */
function formatExpiryDate(expiresAt: string | null | undefined) {
  if (!expiresAt) return null;
  const time = new Date(expiresAt).getTime();
  if (!Number.isFinite(time)) return null;
  const sast = new Date(time + SAST_OFFSET_MS);
  const day = String(sast.getUTCDate()).padStart(2, "0");
  return `${day} ${MONTHS[sast.getUTCMonth()]} ${sast.getUTCFullYear()}`;
}

function formatExpiryLabel(label: string, exactDate: string) {
  if (label === "Expired") return `Expired ${exactDate}`;

  return `Expires ${exactDate} (${label.replace(/^Expires /, "")})`;
}
