"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { formatSaLongDate } from "@/lib/utils/format";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import type { StaffAccount } from "@/lib/foundation/staff-accounts";

const ID_CHECK: Record<StaffAccount["idCheck"], string> = {
  accepted: "ID checked",
  pending: "ID check waiting",
  none: "No ID check",
};

/** The account's state in a few words. */
function accountState(account: StaffAccount): string {
  if (account.erasedAt) return `Erased ${formatSaLongDate(account.erasedAt)}`;
  if (account.closedAt)
    return `Closed ${formatSaLongDate(account.closedAt)}${account.eraseAfter ? `; erased from ${formatSaLongDate(account.eraseAfter)}` : ""}`;
  return "Open";
}

export function AccountSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ account: StaffAccount | null } | null>(null);

  async function search(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/accounts", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ query: query.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.code === "step_up_required") {
        router.push(staffVerifyHref("/staff/two-step?confirm=1", "/admin/accounts"));
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 422
            ? "Type an exact email address or account number."
            : (data.error ?? "The search could not be completed. Try again.")
        );
        return;
      }
      setResult(data as { account: StaffAccount | null });
    } catch {
      setError("The search could not be completed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={search} className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="account-query">Email address or account number</Label>
          <Input
            id="account-query"
            data-refresh-keeps
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={254}
            required
          />
        </div>
        <Button type="submit" disabled={busy || query.trim().length < 3} className="gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result && !result.account && (
        <p role="status" className="text-sm text-muted-foreground">
          No account has exactly this email address or account number.
        </p>
      )}
      {result?.account && (
        <Card>
          <CardContent className="space-y-2 py-4 text-sm">
            <p className="text-base font-semibold">{result.account.name ?? "No name given"}</p>
            <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted-foreground">Account number</dt>
              <dd className="font-mono text-xs break-all">{result.account.id}</dd>
              <dt className="text-muted-foreground">Joined</dt>
              <dd>{formatSaLongDate(result.account.joinedAt)}</dd>
              <dt className="text-muted-foreground">State</dt>
              <dd>{accountState(result.account)}</dd>
              <dt className="text-muted-foreground">ID check</dt>
              <dd>{ID_CHECK[result.account.idCheck]}</dd>
              <dt className="text-muted-foreground">Restrictions</dt>
              <dd>{result.account.restrictions === 0 ? "None" : result.account.restrictions}</dd>
            </dl>
            <div className="flex flex-wrap gap-4 pt-2">
              <Link href="/admin/payments" className="underline">
                Payments &amp; refunds
              </Link>
              <Link href="/admin/dsar" className="underline">
                Data requests
              </Link>
              {result.account.restrictions > 0 && (
                <Link href="/admin/governance/enforcement" className="underline">
                  Restrictions
                </Link>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
