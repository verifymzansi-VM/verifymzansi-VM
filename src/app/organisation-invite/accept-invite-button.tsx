"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { leavePageFor } from "@/lib/foundation/auth-navigation";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

export function AcceptInviteButton({
  token,
  organisationName,
}: {
  token: string;
  organisationName: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organisations/invites/accept", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ token }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "The invitation could not be accepted. Please try again.");
        setBusy(false);
        return;
      }
      // A full page load, not a client navigation: an administrator now owes
      // an authenticator app, and the console's own check sends them to set
      // it up and back to the console. The header's check must not send them
      // there first with this (now used) invitation as the way back.
      // The button stays busy while the page is left.
      leavePageFor(`/dashboard/organisation/${body.data?.organisationSlug ?? ""}`);
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button className="h-11 w-full rounded-full sm:w-auto" disabled={busy} onClick={accept}>
        {busy ? "Accepting…" : `Become an administrator of ${organisationName}`}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A business joins an organisation from its invitation link. */
export function JoinInviteForm({
  token,
  organisationName,
}: {
  token: string;
  organisationName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [memberReference, setMemberReference] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function join(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const reference = memberReference.trim();
      const res = await fetch("/api/organisations/invites/join", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          token,
          consent: true,
          ...(reference ? { member_reference: reference } : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "You could not join. Please try again.");
        return;
      }
      router.push("/dashboard/affiliations");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={join}>
      <div className="space-y-1">
        <label htmlFor="member-reference" className="text-sm font-medium">
          Member or registration number (optional)
        </label>
        <input
          id="member-reference"
          className="h-11 w-full rounded-lg border bg-background px-3 text-sm"
          maxLength={120}
          value={memberReference}
          onChange={(event) => setMemberReference(event.target.value)}
        />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
        />
        <span>{organisationName} sees your business name, posts and their status.</span>
      </label>
      <Button
        type="submit"
        className="h-11 w-full rounded-full sm:w-auto"
        disabled={busy || !consent}
      >
        {busy ? "Joining…" : "Join"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}
