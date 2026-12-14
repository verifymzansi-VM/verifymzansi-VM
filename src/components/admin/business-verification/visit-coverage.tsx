"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { viewingPhone } from "@/lib/business-verification/seen";
import { isValidSaPhone, normalizeSaPhone } from "@/lib/utils/phone";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
export function VisitCoverage({
  cities,
}: {
  cities: { id: string; label: string; enabled: boolean; waiting: number }[];
}) {
  const router = useRouter();
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const city = cities.find((c) => c.id === id);
  async function update() {
    if (!city) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/business-verification/" + city.id + "/visit", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "coverage", enabled: !city.enabled }),
      });
      if (!res.ok) throw new Error();
      setMessage(
        city.enabled ? "New visits paused." : "Visits opened. Subscribers have been notified."
      );
      setId("");
      router.refresh();
    } catch {
      setMessage("Could not update visit coverage. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Visit coverage · {cities.filter((c) => c.enabled).length} cities open
      </summary>
      <p className="my-2">
        Video calls are available everywhere. Opening a city sends an in-app alert to people waiting
        there. Pausing leaves existing bookings in place.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Visit city"
          className="h-11 max-w-full rounded-lg border bg-background px-2"
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setMessage("");
          }}
        >
          <option value="">Select a city</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} · {c.enabled ? "Open" : c.waiting + " waiting"}
            </option>
          ))}
        </select>
        <Button disabled={!city || busy} onClick={update}>
          {city?.enabled ? "Pause visits" : "Open visits and notify"}
        </Button>
      </div>
      <p role="status">{message}</p>
    </details>
  );
}

export function ViewingLines({
  lines,
  inline = false,
  initialNumber = "",
}: {
  lines: string[];
  inline?: boolean;
  initialNumber?: string;
}) {
  const router = useRouter();
  const [number, setNumber] = useState(lines.length ? "" : initialNumber);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(phone: string, enabled: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/business-verification/whatsapp/visit", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "line", phone, enabled }),
      });
      if (!res.ok) throw new Error();
      setNumber("");
      setMessage(enabled ? "Number saved." : "Number removed.");
      router.refresh();
    } catch {
      setMessage(
        enabled
          ? "Could not save this number. Please try again."
          : "Check for upcoming calls or proposed times on this number before removing it."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details open={!lines.length || undefined} className="rounded-xl border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {inline ? "Add a WhatsApp number" : "VerifyMzansi WhatsApp numbers (" + lines.length + ")"}
      </summary>
      <div className="mt-3 space-y-3">
        {!inline &&
          lines.map((phone) => (
            <div key={phone} className="flex items-center justify-between">
              <span>{viewingPhone(phone)}</span>
              <Button variant="outline" disabled={busy} onClick={() => save(phone, false)}>
                Remove
              </Button>
            </div>
          ))}
        <label className="block" htmlFor="team-whatsapp">
          Team WhatsApp number
          <Input
            id="team-whatsapp"
            className="mt-1"
            type="tel"
            autoComplete="off"
            maxLength={18}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="0XX XXX XXXX"
          />
        </label>
        <p className="text-muted-foreground">
          Use a team phone you control. Each number can take one call per hour.
        </p>
        <Button
          disabled={busy || !isValidSaPhone(number) || lines.includes(normalizeSaPhone(number))}
          onClick={() => save(normalizeSaPhone(number), true)}
        >
          Save number
        </Button>
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
