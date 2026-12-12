"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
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
