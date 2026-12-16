"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getRestoredFoundationBrowserClient as createClient } from "@/lib/foundation/restored-browser-client";
import {
  AUTHENTICATOR_LIST_DEADLINE_MS,
  verifyAuthenticatorCode,
  withAuthenticatorDeadline,
} from "@/lib/foundation/authenticator-code";

type Step =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "enrol" }
  | { kind: "scan"; factorId: string; qrUrl: string | null; secret: string }
  | { kind: "verify"; factorId: string };

/** Supabase returns the QR code as an SVG data URI; the CSP only allows blob: images. */
function svgDataUriToBlobUrl(dataUri: string): string | null {
  const comma = dataUri.indexOf(",");
  if (!dataUri.startsWith("data:image/svg+xml") || comma < 0) return null;
  const payload = dataUri.slice(comma + 1);
  const svg = dataUri.slice(0, comma).endsWith(";base64")
    ? atob(payload)
    : decodeURIComponent(payload);
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}

/**
 * Sets up or checks an authenticator app (Supabase TOTP), then goes to `next`.
 * Used by the staff page (/staff/two-step) and the member page
 * (/account/two-step); each page checks `next` before passing it here.
 */
export function TwoStepClient({
  next,
  factorName = "VerifyMzansi",
  verifiedFactorId,
}: {
  next: string;
  /** The name the authenticator app shows for this account. */
  factorName?: string;
  /** The account's verified app, when the page has read it: the code box shows at once. */
  verifiedFactorId?: string | null;
}) {
  const [step, setStep] = useState<Step>(
    verifiedFactorId ? { kind: "verify", factorId: verifiedFactorId } : { kind: "loading" }
  );
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Which step the member is on comes from Auth's own list. When it cannot be
  // read, the page offers to try again: offering setup instead would ask a
  // member who already has an app to add a second one.
  const [loadAttempt, setLoadAttempt] = useState(0);
  const knownFactor = Boolean(verifiedFactorId) && loadAttempt === 0;
  useEffect(() => {
    if (knownFactor) return;
    let cancelled = false;
    const unavailable = () => {
      if (cancelled) return;
      setStep({ kind: "unavailable" });
    };
    withAuthenticatorDeadline(createClient().auth.mfa.listFactors(), AUTHENTICATOR_LIST_DEADLINE_MS)
      .then(({ data, error: listError }) => {
        if (cancelled) return;
        if (listError) return unavailable();
        const verified = data?.totp.find((factor) => factor.status === "verified");
        setStep(verified ? { kind: "verify", factorId: verified.id } : { kind: "enrol" });
      })
      .catch(unavailable);
    return () => {
      cancelled = true;
    };
  }, [loadAttempt, knownFactor]);

  useEffect(() => {
    return () => {
      if (step.kind === "scan" && step.qrUrl) URL.revokeObjectURL(step.qrUrl);
    };
  }, [step]);

  async function startEnrolment() {
    setBusy(true);
    setError(null);
    const supabase = createClient();
    try {
      // Remove any half-finished setup so enrolment can start cleanly.
      const { data: factors } = await withAuthenticatorDeadline(supabase.auth.mfa.listFactors());
      for (const factor of factors?.all ?? []) {
        if (factor.factor_type === "totp" && factor.status === "unverified") {
          await withAuthenticatorDeadline(supabase.auth.mfa.unenroll({ factorId: factor.id }));
        }
      }
      const { data, error: enrolError } = await withAuthenticatorDeadline(
        supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: factorName })
      );
      if (enrolError || !data) throw enrolError ?? new Error("No enrolment data");
      setStep({
        kind: "scan",
        factorId: data.id,
        qrUrl: svgDataUriToBlobUrl(data.totp.qr_code),
        secret: data.totp.secret,
      });
    } catch {
      setError("Setup could not start. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (step.kind !== "scan" && step.kind !== "verify") return;
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError(null);
    const fail = (message: string, clearCode = false) => {
      setBusy(false);
      if (clearCode) setCode("");
      setError(message);
    };
    try {
      const result = await verifyAuthenticatorCode(createClient(), step.factorId, code);
      if (result === "wrong_code") {
        fail("That code did not work. Enter the current code from your app.", true);
        return;
      }
      if (result === "rate_limited") {
        fail("Too many attempts. Wait a minute, then enter the current code from your app.", true);
        return;
      }
      // The raised session must be in place before the next page asks the
      // server: otherwise the server sends the member straight back here.
      if (result === "not_raised") {
        fail("Your code was accepted but the sign-in did not finish. Refresh and try again.");
        return;
      }
      // A full page load, never an in-place swap: the server reads the new
      // session cookies afresh, and if it sends the member back here the page
      // starts over instead of leaving this button spinning.
      window.location.replace(next);
    } catch {
      fail("Could not verify that code. Check your connection and try again.");
    }
  }

  if (step.kind === "loading") {
    return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />;
  }

  if (step.kind === "unavailable") {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-destructive">
          Your authenticator settings could not be loaded. Check your connection and try again.
        </p>
        <Button
          onClick={() => {
            setStep({ kind: "loading" });
            setLoadAttempt((attempt) => attempt + 1);
          }}
          className="w-full"
        >
          Try again
        </Button>
      </div>
    );
  }

  if (step.kind === "enrol") {
    return (
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <p className="text-sm">
          Install an authenticator app such as Google Authenticator, Microsoft Authenticator or
          1Password, then set it up here.
        </p>
        <Button onClick={startEnrolment} disabled={busy} className="w-full gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Set up authenticator app
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-4">
      {step.kind === "scan" && (
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <p className="text-sm">Scan this code with your authenticator app.</p>
          {step.qrUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- local blob URL of a generated QR code
            <img
              src={step.qrUrl}
              alt="QR code for your authenticator app"
              className="mx-auto h-44 w-44 bg-white p-2"
            />
          )}
          <p className="text-xs text-muted-foreground">
            Can&apos;t scan it? Enter this key instead:{" "}
            <code className="break-all font-mono text-foreground">{step.secret}</code>
          </p>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="two-step-code">6-digit code</Label>
        <Input
          id="two-step-code"
          type="text"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          autoComplete="one-time-code"
          required
          autoFocus
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy || code.length !== 6} className="w-full gap-2">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        Verify code
      </Button>
    </form>
  );
}
