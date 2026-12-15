"use client";

import { useState } from "react";
import { getRestoredFoundationBrowserClient as createClient } from "@/lib/foundation/restored-browser-client";
import {
  verifyAuthenticatorCode,
  withAuthenticatorDeadline,
} from "@/lib/foundation/authenticator-code";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Verify an already enrolled factor without leaving a password/recovery form. */
export function PasswordMfaChallenge({
  onVerified,
  onCancel,
  prompt = "Verify your authenticator, then submit your password again.",
}: {
  onVerified: () => void;
  /** Shows a Cancel button that closes the step without verifying. */
  onCancel?: () => void;
  /** The line above the code box. */
  prompt?: string;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    if (!/^\d{6}$/.test(code) || busy) return;
    setBusy(true);
    setError(null);
    try {
      const client = createClient();
      const { data, error: factorError } = await withAuthenticatorDeadline(
        client.auth.mfa.listFactors()
      );
      if (factorError) throw factorError;
      const factor = data?.totp.find((item) => item.status === "verified");
      if (!factor) {
        setError("No verified authenticator is available. Contact support for account recovery.");
        return;
      }
      const result = await verifyAuthenticatorCode(client, factor.id, code);
      if (result === "wrong_code") {
        setError("That code did not work. Enter the current code from your authenticator app.");
        setCode("");
        return;
      }
      if (result === "rate_limited") {
        setError("Too many attempts. Wait a minute, then enter the current code from your app.");
        setCode("");
        return;
      }
      if (result === "not_raised") {
        setError("Your code was accepted but could not be confirmed. Refresh and try again.");
        return;
      }
      setCode("");
      onVerified();
    } catch {
      setError("Your authenticator could not be verified. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm">{prompt}</p>
      <Label htmlFor="password-authenticator-code">Authenticator code</Label>
      <Input
        id="password-authenticator-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void verify();
          }
        }}
        disabled={busy}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void verify()} disabled={busy || code.length !== 6}>
          {busy ? "Verifying…" : "Verify authenticator"}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
