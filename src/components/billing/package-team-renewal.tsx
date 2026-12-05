"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LockKeyhole, Minus, Plus, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatSaLongDate } from "@/lib/utils/format";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { formatPlanPrice } from "@/lib/constants/pricing";
import { BILLING_EMAIL } from "@/lib/billing/slot-checkout";
import { postCheckoutOrder, useBackForwardReset } from "@/lib/billing/checkout-client";
import {
  PendingPaymentActions,
  usePendingPayment,
} from "@/components/billing/pending-payment-actions";
import { CheckoutTermsLinks } from "@/components/billing/checkout-terms-links";
import type { FoundationPackageOptions } from "@/lib/foundation/billing-runtime";

type PackageOptions = NonNullable<FoundationPackageOptions["package"]>;
type PackagePost = { id: string; title: string | null };

/** Online package renewals: 5 to 100 slots (the database checks again). */
const RENEW_MIN_SLOTS = 5;
const RENEW_MAX_SLOTS = 100;
/** The renewal consent the database records (package-renewal-v1). */
const RENEWAL_CONSENT =
  "My renewed term starts when my current term ends. Nothing renews automatically. If I cancel before it starts, I get a full refund.";

/** The posts kept by default when renewing with fewer slots: the newest. */
export function defaultKeep(posts: PackagePost[], slots: number) {
  return slots >= posts.length ? [] : posts.slice(-slots).map((post) => post.id);
}

async function post(url: string, body: unknown) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: withCsrfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok
      ? { ok: true as const }
      : {
          ok: false as const,
          error:
            typeof data.error === "string"
              ? data.error
              : "The change could not be made. Try again.",
        };
  } catch {
    return { ok: false as const, error: "Network error. Please try again." };
  }
}

function Message({ message }: { message: { tone: "error" | "success"; text: string } | null }) {
  if (!message) return null;
  return (
    <p
      role={message.tone === "error" ? "alert" : "status"}
      className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-link"}
    >
      {message.text}
    </p>
  );
}

/** The package's team (plan B4, part 1): up to 10 people who post into it. */
function PackageTeam({ options }: { options: PackageOptions }) {
  const router = useRouter();
  const ids = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function change(action: "add" | "remove", email: string) {
    setBusy(true);
    setMessage(null);
    const result = await post("/api/billing/plan-admins", {
      entitlementId: options.team_entitlement_id,
      action,
      email,
    });
    setBusy(false);
    if (!result.ok) {
      setMessage({ tone: "error", text: result.error });
      return false;
    }
    setMessage({
      tone: "success",
      text:
        action === "add"
          ? "Invitation sent. They join when they accept it on My slots."
          : "Removed. Their posts in this package are now yours.",
    });
    router.refresh();
    return true;
  }

  const full = options.team.length + options.invited.length >= options.team_max;
  return (
    <Card>
      <CardContent className="space-y-3 py-5">
        <div className="flex items-center gap-2">
          <Users aria-hidden="true" className="h-5 w-5 text-brand-green" />
          <h2 className="font-display text-base font-semibold">Team</h2>
          <span className="text-sm text-muted-foreground">{`${options.team.length + options.invited.length} of up to ${options.team_max}`}</span>
        </div>
        <ul className="space-y-1 text-sm" aria-label="Team members">
          <li>You (owner)</li>
          {options.team.map((member) => (
            <li key={member.member_id} className="flex flex-wrap items-center gap-2">
              <span>
                {member.name}
                <span className="text-muted-foreground"> · {member.email}</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-11"
                disabled={busy}
                onClick={() => void change("remove", member.email)}
              >
                Remove
              </Button>
            </li>
          ))}
          {options.invited.map((invite) => (
            <li key={invite.member_id} className="flex flex-wrap items-center gap-2">
              <span>
                {invite.email}
                <span className="text-muted-foreground"> · invited, not answered yet</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-11"
                disabled={busy}
                onClick={() => void change("remove", invite.email)}
              >
                Withdraw
              </Button>
            </li>
          ))}
        </ul>
        {full ? null : (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const email = String(new FormData(form).get("email") ?? "");
              if (await change("add", email)) form.reset();
            }}
          >
            <label className="block flex-1 text-sm" htmlFor={`${ids}-email`}>
              <span className="font-medium">Email of a team member</span>
              <input
                id={`${ids}-email`}
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="off"
                className="mt-1 block h-11 w-full rounded-md border bg-background px-3"
              />
            </label>
            <Button type="submit" className="h-11" disabled={busy}>
              Invite to team
            </Button>
          </form>
        )}
        <p className="text-xs text-muted-foreground">
          They need a VerifyMzansi account, and an accepted ID review before they post. They join
          when they accept your invitation, then post into this package and edit only their own
          posts. When someone leaves or you remove them, their posts in this package move to you and
          stay live.
        </p>
        <Message message={message} />
      </CardContent>
    </Card>
  );
}

/** Renew the whole package (plan B4, part 2): from 14 days before it ends. */
function PackageRenewal({
  options,
  posts,
  now,
}: {
  options: PackageOptions;
  posts: PackagePost[];
  now: Date;
}) {
  const router = useRouter();
  const ids = useId();
  const current = Math.min(RENEW_MAX_SLOTS, Math.max(RENEW_MIN_SLOTS, options.places));
  const [slots, setSlots] = useState(current);
  const [keep, setKeep] = useState<string[]>(() => defaultKeep(posts, current));
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<"idle" | "submitting" | "redirecting">("idle");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const { pendingPayment, setPendingPayment, cancelling, cancelPending } =
    usePendingPayment(setError);
  const pending = useRef(false);
  useBackForwardReset(() => {
    pending.current = false;
    setState("idle");
  });

  const renewal = options.renewal;
  if (renewal) {
    return (
      <Card>
        <CardContent className="space-y-3 py-5 text-sm">
          <div className="flex items-center gap-2">
            <RefreshCw aria-hidden="true" className="h-5 w-5 text-brand-green" />
            <h2 className="font-display text-base font-semibold">Renewal booked</h2>
          </div>
          <p data-testid="package-renewal-booked">
            {`${renewal.slots} slots from ${formatSaLongDate(renewal.starts_at)} to ${formatSaLongDate(renewal.ends_at)}.`}
          </p>
          {renewal.cancel_requested_at ? (
            <p role="status">
              {`You asked to cancel it on ${formatSaLongDate(renewal.cancel_requested_at)}. Our staff refund it in full.`}
            </p>
          ) : (
            <>
              <p className="text-muted-foreground">
                If you cancel before it starts, our staff refund it in full.
              </p>
              <Button
                variant="outline"
                className="h-11 rounded-full"
                disabled={state !== "idle"}
                onClick={async () => {
                  setState("submitting");
                  setMessage(null);
                  const result = await post("/api/billing/package-renewal-cancel", {
                    packageId: options.id,
                  });
                  setState("idle");
                  if (!result.ok) setMessage({ tone: "error", text: result.error });
                  else router.refresh();
                }}
              >
                Cancel renewal
              </Button>
            </>
          )}
          <Message message={message} />
        </CardContent>
      </Card>
    );
  }

  if (!options.renew_open || options.renewal_unit_price_cents === null) {
    return Date.parse(options.renew_from) > now.getTime() ? (
      <p className="text-sm text-muted-foreground" data-testid="package-renew-from">
        {`You can renew this package from ${formatSaLongDate(options.renew_from)}.`}
      </p>
    ) : null;
  }

  const unit = Number(options.renewal_unit_price_cents);
  const total = unit * slots;
  const overLimit = total > Number(options.online_limit_cents);
  const choosing = slots < posts.length;
  const setCount = (next: number) => {
    const value = Math.min(RENEW_MAX_SLOTS, Math.max(RENEW_MIN_SLOTS, next));
    setSlots(value);
    setKeep(defaultKeep(posts, value));
    setConsent(false);
  };
  const canPay = consent && !overLimit && state === "idle" && (!choosing || keep.length <= slots);

  async function pay() {
    if (!canPay || pending.current) return;
    pending.current = true;
    setState("submitting");
    setError(null);
    const started = await postCheckoutOrder(
      "/api/billing/package-renewal-checkout",
      {
        packageId: options.id,
        slots,
        keepPostIds: choosing ? keep : [],
        expectedTotalCents: total,
        consent: true,
      },
      "your renewal"
    );
    if (started.kind === "redirect") {
      setState("redirecting");
      window.location.assign(started.url);
      return;
    }
    if (started.pendingPayment) setPendingPayment(started.pendingPayment);
    setError(started.message);
    pending.current = false;
    setState("idle");
  }

  return (
    <Card>
      <CardContent className="space-y-4 py-5 text-sm">
        <div className="flex items-center gap-2">
          <RefreshCw aria-hidden="true" className="h-5 w-5 text-brand-green" />
          <h2 className="font-display text-base font-semibold">Renew</h2>
        </div>
        <p className="text-muted-foreground">
          {`The next ${options.term_days} days start when this package ends, ${formatSaLongDate(options.ends_at)}. Nothing renews automatically.`}
        </p>
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`${ids}-slots`} className="font-medium text-muted-foreground">
            Slots
          </label>
          <div className="flex items-center gap-1 rounded-full border border-border/80 bg-card p-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0 rounded-full"
              aria-label="One slot fewer"
              disabled={slots <= RENEW_MIN_SLOTS}
              onClick={() => setCount(slots - 1)}
            >
              <Minus aria-hidden="true" className="h-4 w-4" />
            </Button>
            <input
              id={`${ids}-slots`}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              size={3}
              value={slots}
              onChange={(event) => {
                const value = Number(event.target.value.replace(/[^0-9]/g, "").slice(0, 3));
                if (value) setCount(value);
              }}
              className="h-11 w-14 rounded-xl bg-transparent text-center font-display text-2xl font-bold tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0 rounded-full"
              aria-label="One slot more"
              disabled={slots >= RENEW_MAX_SLOTS}
              onClick={() => setCount(slots + 1)}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <p className="font-medium tabular-nums" data-testid="package-renew-total">
          {`${slots} slots × ${formatPlanPrice(unit)} = ${formatPlanPrice(total)}`}
        </p>
        {choosing ? (
          <fieldset className="space-y-2">
            <legend className="font-medium">{`Posts to keep (${keep.length} of ${slots})`}</legend>
            <p className="text-xs text-muted-foreground">
              Your package has more posts than slots. The posts you don&rsquo;t keep end with this
              term. We ticked the newest.
            </p>
            <ul className="space-y-1">
              {posts.map((item) => {
                const ticked = keep.includes(item.id);
                return (
                  <li key={item.id}>
                    <label className="flex min-h-11 items-center gap-3">
                      <input
                        type="checkbox"
                        checked={ticked}
                        disabled={!ticked && keep.length >= slots}
                        onChange={(event) => {
                          setKeep((list) =>
                            event.target.checked
                              ? [...list, item.id]
                              : list.filter((id) => id !== item.id)
                          );
                          setConsent(false);
                        }}
                        className="h-5 w-5 shrink-0 accent-brand-green-600"
                      />
                      <span>{item.title ?? "Untitled post"}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ) : null}
        {overLimit ? (
          <p role="status" className="rounded-xl border border-border/80 bg-muted/40 p-3.5">
            {`Above ${formatPlanPrice(Number(options.online_limit_cents))}, renewals are not paid online. Email ${BILLING_EMAIL}, or choose fewer slots.`}
          </p>
        ) : (
          <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/40 p-3.5">
            <input
              type="checkbox"
              id={`${ids}-consent`}
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-input accent-brand-green-600"
            />
            <label htmlFor={`${ids}-consent`} className="cursor-pointer leading-6 text-foreground">
              {RENEWAL_CONSENT} <CheckoutTermsLinks />
            </label>
          </div>
        )}
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-destructive"
          >
            {error}
          </p>
        ) : null}
        {pendingPayment ? (
          <PendingPaymentActions
            pendingPayment={pendingPayment}
            cancelling={cancelling}
            onCancel={cancelPending}
          />
        ) : null}
        {overLimit ? null : (
          <Button
            variant="trust-verified"
            size="lg"
            className="h-12 w-full rounded-full"
            disabled={!canPay}
            onClick={pay}
          >
            {state === "idle" ? (
              <LockKeyhole aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            )}
            {state === "idle"
              ? `Pay ${formatPlanPrice(total)} securely`
              : state === "submitting"
                ? "Opening secure checkout…"
                : "Redirecting to Ozow…"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

const TEAM_TERMS =
  "Posts you make while in this team go into their package and become theirs if you leave or are removed.";

/** Package teams that invited the member (Accept / Decline) and the ones they
 * post in (Leave), on My slots (plan B4). */
export function PackageTeamMemberships({ options }: { options: FoundationPackageOptions }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  if (options.invites.length === 0 && options.member_of.length === 0 && !message) return null;

  async function answer(packageId: string, action: "accept" | "decline" | "leave") {
    setBusy(true);
    setMessage(null);
    const result = await post("/api/billing/plan-admins", { packageId, action });
    setBusy(false);
    setMessage(
      result.ok
        ? { tone: "success", text: action === "accept" ? "You joined the team." : "Done." }
        : { tone: "error", text: result.error }
    );
    if (result.ok) router.refresh();
  }

  const row = (packageId: string, text: string, actions: ["accept", "decline"] | ["leave"]) => (
    <li key={packageId} className="space-y-2">
      <p>{text}</p>
      <p className="text-muted-foreground">{TEAM_TERMS}</p>
      <div className="flex gap-2">
        {actions.map((action) => (
          <Button
            key={action}
            variant={action === "accept" ? "default" : "outline"}
            className="h-11"
            disabled={busy}
            onClick={() => void answer(packageId, action)}
          >
            {action === "accept" ? "Accept" : action === "decline" ? "Decline" : "Leave team"}
          </Button>
        ))}
      </div>
    </li>
  );
  return (
    <Card>
      <CardContent className="space-y-3 py-5 text-sm">
        <div className="flex items-center gap-2">
          <Users aria-hidden="true" className="h-5 w-5 text-brand-green" />
          <h2 className="font-display text-base font-semibold">Package teams</h2>
        </div>
        <ul className="space-y-4">
          {options.invites.map((invite) =>
            row(invite.package_id, `${invite.owner_name} added you to their package team.`, [
              "accept",
              "decline",
            ])
          )}
          {options.member_of.map((team) =>
            row(
              team.package_id,
              `You post in ${team.owner_name}'s package until ${formatSaLongDate(team.ends_at)}.`,
              ["leave"]
            )
          )}
        </ul>
        <Message message={message} />
      </CardContent>
    </Card>
  );
}

/** Team and Renew under the package card on My slots (plan B4). */
export function PackageTeamRenewal({
  options,
  posts,
  now,
}: {
  options: PackageOptions;
  posts: PackagePost[];
  now: Date;
}) {
  return (
    <div className="space-y-4">
      <PackageRenewal options={options} posts={posts} now={now} />
      <PackageTeam options={options} />
    </div>
  );
}
