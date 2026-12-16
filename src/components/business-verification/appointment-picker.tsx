"use client";
import { useState } from "react";
import { BOOKING_DAYS, hourLabel, hourOptions, isBookable } from "@/lib/business-verification/seen";

export function AppointmentPicker({
  value,
  onChange,
  initialDay,
  unavailable = [],
}: {
  value: string;
  onChange: (value: string) => void;
  unavailable?: string[];
  initialDay?: string;
}) {
  const [now] = useState(() => Date.now());
  const days = Array.from({ length: BOOKING_DAYS + 1 }, (_, i) =>
    new Date(now + 7200000 + i * 86400000).toISOString().slice(0, 10)
  );
  const [day, setDay] = useState(initialDay ?? "");
  const instant = (d: string, h: number) =>
    new Date(d + "T" + String(h).padStart(2, "0") + ":00:00+02:00").toISOString();
  const available = (d: string) => hourOptions.filter((h) => isBookable(instant(d, h), now));
  const full = new Set(unavailable.map((t) => Date.parse(t)));
  const free = (d: string, h: number) => !full.has(Date.parse(instant(d, h)));
  const openDays = days.filter((d) => available(d).some((h) => free(d, h)));
  const style = "mt-1 min-h-11 w-full rounded-lg border bg-background px-3 text-sm";
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">Choose one hour · South African time</legend>
      <p className="text-sm text-muted-foreground">
        Book up to {BOOKING_DAYS} days ahead, Monday to Saturday from 10:00 to 17:00. Sundays and
        public holidays are closed.
      </p>
      {openDays.length === 0 && (
        <p role="status">All hours are currently full. Please check again later.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Date
          <select
            className={style}
            value={day}
            onChange={(e) => {
              setDay(e.target.value);
              onChange("");
            }}
          >
            <option value="">Select a day</option>
            {openDays.map((d) => (
              <option key={d} value={d}>
                {new Date(d + "T12:00Z").toLocaleDateString("en-ZA", {
                  timeZone: "Africa/Johannesburg",
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </option>
            ))}
          </select>
        </label>
        <label>
          Time
          <select
            className={style}
            disabled={!day || !openDays.includes(day)}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Select an hour</option>
            {day &&
              available(day).map((h) => (
                <option key={h} disabled={!free(day, h)} value={instant(day, h)}>
                  {hourLabel(h)}
                  {!free(day, h) ? " · Unavailable" : ""}
                </option>
              ))}
          </select>
        </label>
      </div>
    </fieldset>
  );
}
