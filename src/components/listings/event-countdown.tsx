import { CalendarPlus, Timer } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The time left before an event starts (or ends), on the post page and in the
 * desktop viewer. The numbers are the largest thing on the panel and scale with
 * its width; the heading says what they count down to.
 */
export function EventCountdownPanel({
  remaining,
  phase,
  calendarUrl,
}: {
  /** Milliseconds left; nothing shows once it reaches zero. */
  remaining: number;
  phase: "upcoming" | "ongoing";
  calendarUrl: string | null;
}) {
  // Also covers a date that cannot be read (NaN).
  if (!(remaining > 0)) return null;
  const label = phase === "upcoming" ? "Event starts in" : "Event ends in";
  const units = [
    { value: Math.floor(remaining / 86_400_000), label: "days" },
    { value: Math.floor((remaining % 86_400_000) / 3_600_000), label: "hours" },
    { value: Math.floor((remaining % 3_600_000) / 60_000), label: "min" },
    { value: Math.floor((remaining % 60_000) / 1000), label: "sec" },
  ];
  return (
    <div
      data-event-countdown
      className="rounded-3xl bg-gradient-to-br from-brand-green-900 to-brand-green-950 p-4 text-white ring-1 ring-inset ring-white/10 [container-type:inline-size]"
    >
      <p className="flex items-center gap-2 text-base font-semibold text-brand-gold-300">
        <Timer className="h-5 w-5 shrink-0" aria-hidden="true" />
        {label}
      </p>
      {/* Read once as a sentence, not digit by digit every second. */}
      <p role="timer" className="sr-only">
        {units[0].value} days {units[1].value} hours {units[2].value} minutes
      </p>
      <div className="mt-3 grid grid-cols-4 gap-1.5" aria-hidden="true">
        {units.map((unit) => (
          <span
            key={unit.label}
            className="rounded-2xl bg-white/[0.08] px-0.5 py-3 text-center ring-1 ring-inset ring-white/10"
          >
            <span
              className={cn(
                "block font-display font-bold leading-none tabular-nums",
                // Three-digit days need a little more room.
                units[0].value > 99
                  ? "text-[clamp(1.5rem,12.5cqw,3.25rem)]"
                  : "text-[clamp(1.75rem,16cqw,3.5rem)]"
              )}
            >
              {String(unit.value).padStart(2, "0")}
            </span>
            <span className="mt-1.5 block text-[13px] font-medium text-white/80">{unit.label}</span>
          </span>
        ))}
      </div>
      {calendarUrl ? (
        <a
          href={calendarUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/25 px-4 text-sm font-semibold transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300"
        >
          <CalendarPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
          Add to calendar
        </a>
      ) : null}
    </div>
  );
}
