"use client";
import { FieldHelp } from "./field-help";

export function EventDateFields({
  start,
  end,
  onStart,
  onEnd,
}: {
  start: string;
  end: string;
  onStart: (value: string) => void;
  onEnd: (value: string) => void;
}) {
  const inputClass =
    "mt-1 h-11 w-full rounded-xl border border-input bg-muted px-3 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2";
  const startDate = start.slice(0, 10);
  const startTime = start.slice(11, 16);
  const endDate = end.slice(0, 10);
  const endTime = end.slice(11, 16);

  return (
    <fieldset className="space-y-3">
      <legend className="font-medium">When is your event?</legend>
      <p className="text-sm text-muted-foreground">
        All times are South African Standard Time (SAST). Without an end time, the event ends at
        23:59, or one minute later if it starts at 23:59.
      </p>
      <FieldHelp label="event dates">
        Leave the end date blank for a single-day event. You can still give an end time on that day.
        An end time must be after the start time.
      </FieldHelp>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">
          Start date (Required)
          <input
            id="start_date"
            type="date"
            className={inputClass}
            value={startDate}
            onChange={(e) => {
              const nextDate = e.target.value;
              onStart(nextDate ? `${nextDate}${startTime ? `T${startTime}` : ""}` : "");
              // Keep a single-day event's end time aligned when the start date changes.
              if (nextDate && endDate && endDate === startDate) {
                onEnd(`${nextDate}${endTime ? `T${endTime}` : ""}`);
              }
            }}
          />
        </label>
        <label className="text-sm font-medium">
          Start time (Required)
          <input
            id="start_time"
            type="time"
            className={inputClass}
            value={startTime}
            disabled={!startDate}
            onChange={(e) => onStart(e.target.value ? `${startDate}T${e.target.value}` : startDate)}
          />
        </label>
        <label className="text-sm font-medium">
          End date (Optional)
          <input
            id="end_date"
            type="date"
            className={inputClass}
            value={endDate}
            onChange={(e) =>
              onEnd(e.target.value ? `${e.target.value}${endTime ? `T${endTime}` : ""}` : "")
            }
          />
        </label>
        <label className="text-sm font-medium">
          End time (Optional)
          <input
            id="end_time"
            type="time"
            aria-describedby="event-midnight-hint"
            className={inputClass}
            disabled={!startDate}
            value={endTime}
            onChange={(e) =>
              onEnd(e.target.value ? `${endDate || startDate}T${e.target.value}` : endDate)
            }
          />
        </label>
      </div>
      <p id="event-midnight-hint" className="text-sm text-muted-foreground">
        Ends at midnight? Choose the next day and 00:00.
      </p>
    </fieldset>
  );
}
