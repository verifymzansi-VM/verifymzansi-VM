"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import {
  PARTNER_AGREEMENT_POINTS,
  PARTNER_AGREEMENT_VERSION,
} from "@/lib/partners/partner-agreement";

/** The partner agreement, accepted with the partner's typed full name
 * (api.accept_partner_agreement). Shown until the partner accepts it. */
export function PartnerAgreementCard() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = name.trim().length >= 2;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/foundation/partner", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ version: PARTNER_AGREEMENT_VERSION, signed_name: name.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "The agreement could not be saved. Try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle as="h2" className="text-lg">
          Partner agreement
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ol className="list-decimal space-y-1 pl-5">
          {PARTNER_AGREEMENT_POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ol>
        <Link className="inline-block underline" href="/partner-programme">
          Read the partner guide
        </Link>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) void accept();
          }}
        >
          <label className="block space-y-1">
            <span className="font-medium">Your full name</span>
            <input
              className="h-11 w-full rounded-md border bg-background px-3"
              autoComplete="name"
              required
              minLength={2}
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <Button type="submit" className="h-11" disabled={busy || !valid}>
            I accept
          </Button>
        </form>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
