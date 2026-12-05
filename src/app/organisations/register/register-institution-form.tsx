"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

const field = "mt-1 block h-11 w-full rounded-md border bg-background px-3 text-sm";

const TYPES: ReadonlyArray<[string, string]> = [
  ["chamber_of_commerce", "Chamber of commerce"],
  ["professional_body", "Professional body"],
  ["business_association", "Business association"],
  ["tourism_association", "Tourism association"],
];

/** The registration form: details and one letter on letterhead. */
export function RegisterInstitutionForm() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<{ text: string; signIn: boolean; review: boolean } | null>(
    null
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organisations/register", {
        method: "POST",
        headers: withCsrfHeaders({}),
        body: new FormData(event.currentTarget),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError({
          text: body.error ?? "The registration could not be sent. Please try again.",
          signIn: res.status === 401,
          review: /ID review/.test(String(body.error ?? "")),
        });
        return;
      }
      setSent(true);
    } catch {
      setError({ text: "Network error. Please try again.", signIn: false, review: false });
    } finally {
      setBusy(false);
    }
  }

  if (sent)
    return (
      <p role="status" className="rounded-xl border p-4 text-sm">
        Thank you. We phone your institution&apos;s switchboard before we approve it, and email you
        our decision.
      </p>
    );

  return (
    <form className="space-y-4" onSubmit={submit}>
      <label className="block text-sm">
        Institution name
        <input name="name" required minLength={2} maxLength={160} className={field} />
      </label>
      <label className="block text-sm">
        Type
        <select name="type" required className={field} defaultValue="chamber_of_commerce">
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Website (optional)
        <input name="website" type="url" placeholder="https://" maxLength={300} className={field} />
      </label>
      <label className="block text-sm">
        Official email
        <input name="officialEmail" type="email" required maxLength={254} className={field} />
      </label>
      <label className="block text-sm">
        Letter on letterhead (PDF, JPEG or PNG, up to 5 MB)
        <input
          name="letter"
          type="file"
          required
          accept="application/pdf,image/jpeg,image/png"
          className="mt-1 block w-full text-sm"
        />
        <span className="mt-1 block text-xs text-muted-foreground">
          It names you as the institution&apos;s representative and gives written permission to show
          its logo.
        </span>
      </label>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Sending…" : "Send for review"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.text}{" "}
          {error.signIn ? (
            <Link className="underline" href="/login?returnUrl=%2Forganisations%2Fregister">
              Sign in
            </Link>
          ) : error.review ? (
            <Link className="underline" href="/verification">
              Finish your ID review
            </Link>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}
