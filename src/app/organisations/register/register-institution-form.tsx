"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { normalizeUserEnteredUrl } from "@/lib/utils/external-url";
import { MAX_FILE_SIZE_BYTES } from "@/lib/validations/verification";

const field =
  "mt-1 block h-11 w-full rounded-xl border border-input bg-background px-3 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:text-sm";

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
    const formData = new FormData(event.currentTarget);
    const letter = formData.get("letter");
    if (letter instanceof File && letter.size > MAX_FILE_SIZE_BYTES) {
      setError({
        text: "The letterhead file must be 5 MB or smaller.",
        signIn: false,
        review: false,
      });
      return;
    }
    const rawWebsite = formData.get("website");
    if (typeof rawWebsite === "string" && rawWebsite.trim()) {
      formData.set("website", normalizeUserEnteredUrl(rawWebsite));
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organisations/register", {
        method: "POST",
        headers: withCsrfHeaders({}),
        body: formData,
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
      <p role="status" className="rounded-2xl border border-border bg-card p-5 text-sm">
        Thank you. We phone your institution&apos;s switchboard before we approve it, and email you
        our decision.
      </p>
    );

  return (
    <form className="surface-card space-y-5 p-4 sm:p-6" onSubmit={submit}>
      <label className="block text-sm font-medium">
        Institution name (Required)
        <input name="name" required minLength={2} maxLength={160} className={field} />
      </label>
      <label className="block text-sm font-medium">
        Type (Required)
        <select name="type" required className={field} defaultValue="chamber_of_commerce">
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-medium">
        Website (Optional)
        <input
          name="website"
          type="text"
          inputMode="url"
          placeholder="https://example.org.za"
          maxLength={300}
          className={field}
        />
      </label>
      <label className="block text-sm font-medium">
        Official email (Required)
        <input name="officialEmail" type="email" required maxLength={254} className={field} />
      </label>
      <label className="block text-sm font-medium">
        Letter on letterhead (Required)
        <input
          name="letter"
          type="file"
          required
          accept="application/pdf,image/jpeg,image/png"
          className="mt-1 block w-full cursor-pointer rounded-xl border border-input bg-background p-1.5 text-sm font-normal text-muted-foreground file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border-0 file:bg-muted file:px-4 file:text-sm file:font-semibold file:text-foreground hover:file:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        />
        <span className="mt-1 block text-xs font-normal text-muted-foreground">
          PDF, JPEG or PNG, up to 5 MB. It names you as the institution&apos;s representative and
          gives written permission to show its logo.
        </span>
      </label>
      <Button type="submit" className="h-11 w-full rounded-full px-6 sm:w-auto" disabled={busy}>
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
