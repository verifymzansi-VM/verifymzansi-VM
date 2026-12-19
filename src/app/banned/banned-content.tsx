"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, LogOut, Mail } from "lucide-react";
import { BrandShieldAlert } from "@/components/shared/brand-shield";
import { Button } from "@/components/ui/button";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { clearClientAccountState } from "@/hooks/use-auth";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";

const CONSEQUENCES = [
  "Your listings are hidden from the marketplace",
  "You cannot post or publish content",
  "Hidden listings are restored if the decision is reversed",
] as const;

export function BannedPageContent() {
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      try {
        const { getRestoredFoundationBrowserClient } =
          await import("@/lib/foundation/restored-browser-client");
        await getRestoredFoundationBrowserClient().auth.signOut({ scope: "local" });
      } catch {
        // Local sign-out clears the browser session even if the server rejects a banned JWT.
      }
      await clearClientAccountState();
      window.location.assign(new URL("/login", window.location.origin).toString());
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main
        id="main-content"
        className="flex flex-1 items-center justify-center px-4 py-12 sm:py-16"
      >
        <div className="hero-panel w-full max-w-lg p-6 sm:p-8">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-red/10 text-destructive dark:bg-brand-red/15">
            <BrandShieldAlert className="h-7 w-7" aria-hidden="true" />
          </span>

          <h1 className="mt-5 font-display text-2xl font-bold tracking-tight sm:text-3xl">
            Your account has been banned
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
            This account was banned after a moderation review found a serious breach of our{" "}
            <Link
              href="/terms"
              className="font-semibold text-foreground underline underline-offset-4 hover:text-link"
            >
              Terms of Service
            </Link>
            .
          </p>

          <div className="mt-6 rounded-2xl bg-muted/70 p-4">
            <h2 className="text-sm font-semibold text-foreground">What this means</h2>
            <ul className="mt-2 space-y-1.5">
              {CONSEQUENCES.map((item) => (
                <li key={item} className="flex items-center gap-2.5 text-sm text-foreground">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-red-500"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-6 border-t border-border/70 pt-6">
            <h2 className="text-sm font-semibold text-foreground">Think this is a mistake?</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Ask for a review. Someone who was not involved in the decision will look at it, and
              you will be told the outcome.
            </p>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <Button asChild variant="trust-verified" className="h-11">
                <Link href="/appeals">See the decision and appeal</Link>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <a href={`mailto:${SUPPORT_CONTACT_EMAIL}`}>
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Email {SUPPORT_CONTACT_EMAIL}
                </a>
              </Button>
            </div>
            <div className="mt-4">
              <Button
                type="button"
                variant="ghost"
                className="h-11 gap-2"
                disabled={signingOut}
                onClick={() => void handleSignOut()}
              >
                {signingOut ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                )}
                {signingOut ? "Signing out…" : "Sign out"}
              </Button>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
