"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

/** One field and a Link button (api.enter_partner_code). */
export function PartnerCodeForm() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState<string | null>(null);

  async function link() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/foundation/partner/code", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ code: code.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "The partner code could not be checked. Try again later.");
        return;
      }
      setLinked(body.partner_code ?? code.trim().toUpperCase());
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Partner code"
      className="space-y-3 rounded-2xl border bg-card p-4 elev-xs sm:p-5"
    >
      <h2 className="font-display text-base font-semibold text-foreground">
        Were you referred by a partner?
      </h2>
      {linked ? (
        <p role="status" className="text-sm">
          Linked to partner code {linked}.
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim()) void link();
          }}
        >
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Enter their code</span>
            <input
              className="h-11 w-full rounded-md border bg-background px-3 uppercase"
              autoComplete="off"
              autoCapitalize="characters"
              required
              minLength={4}
              maxLength={16}
              pattern="[A-Za-z0-9]{4,16}"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\s+/g, ""))}
            />
          </label>
          <Button
            type="submit"
            variant="outline"
            className="h-11 w-full rounded-full"
            disabled={busy}
          >
            Link
          </Button>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
