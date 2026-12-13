"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AppointmentPicker } from "./appointment-picker";
import { formatAppointment, type VisitArea } from "@/lib/business-verification/seen";
import { cn } from "@/lib/utils";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

async function send(businessId: string, body: unknown) {
  const res = await fetch("/api/businesses/" + businessId + "/verification/seen", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(
      res.status === 409
        ? "Availability changed. Refresh and choose another time."
        : (data.error ?? "Please try again.")
    );
  }
}
export function VisitAlert({
  businessId,
  area,
  onDone,
}: {
  businessId: string;
  area?: VisitArea;
  onDone: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!area?.city || area.available) return null;
  return (
    <div className="rounded-xl bg-muted p-3 text-sm">
      <p>
        Want an in-person visit in {area.city}?{" "}
        {area.alert ? "We’ll notify you here when visits open." : ""}
      </p>
      <Button
        variant="outline"
        className="mt-2 h-11"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            await send(businessId, { action: "alert", enabled: !area.alert });
            onDone();
          } catch (err) {
            setMessage(err instanceof Error ? err.message : "Please try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {area.alert ? "Stop visit alerts" : "Notify me when visits open"}
      </Button>
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
export function BookingStatus({
  businessId,
  item,
  onDone,
}: {
  businessId: string;
  item: {
    id: string;
    reported?: boolean;
    seenMethod?: string | null;
    callerPhone?: string | null;
    seenScheduledFor?: string | null;
    requestedFor?: string | null;
    proposedFor?: string | null;
    updatedAt?: string;
  };
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());
  async function reply(accept: boolean) {
    setBusy(true);
    setError("");
    try {
      await send(businessId, {
        action: "respond",
        caseId: item.id,
        expectedUpdatedAt: item.updatedAt,
        accept,
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 text-sm">
      {item.reported ? (
        <p role="status">
          In review · The verifier sent the report. We’ll notify you of the decision.
        </p>
      ) : (
        <>
          {" "}
          <p>
            {item.seenScheduledFor
              ? "Booked for " + formatAppointment(item.seenScheduledFor)
              : item.requestedFor
                ? "Requested " + formatAppointment(item.requestedFor) + ". Awaiting confirmation."
                : "Waiting for a time from our team."}
          </p>
          {item.seenMethod === "video" && item.seenScheduledFor && (
            <div className="space-y-1 rounded-xl border bg-muted/40 p-3">
              {item.callerPhone ? (
                <>
                  <p>Our WhatsApp video call will come from</p>
                  <p className="select-all text-lg font-semibold tabular-nums">
                    {item.callerPhone}
                  </p>
                  <p>
                    Decline calls from any other number. Show your face first, then what’s in this
                    post.
                  </p>
                </>
              ) : (
                <p>Wait for our official WhatsApp number to appear here before taking a call.</p>
              )}
              <p className="font-medium">
                Never share your ID, a one-time code or a payment on this call.
              </p>
            </div>
          )}
        </>
      )}
      {item.proposedFor && (
        <div className="space-y-2 rounded-xl border p-3">
          <p className="font-semibold">Our team suggests {formatAppointment(item.proposedFor)}</p>
          <p>
            {item.seenScheduledFor
              ? "Your existing booking stays in place unless you accept."
              : "This hour is not booked yet."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || Date.parse(item.proposedFor) <= now}
              onClick={() => reply(true)}
            >
              Accept this time
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => reply(false)}>
              Ask for another time
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function SeenRequest({
  businessId,
  onBooked,
  listing = false,
  area,
}: {
  businessId: string;
  listing?: boolean;
  onBooked: () => void;
  area?: VisitArea;
}) {
  const [method, setMethod] = useState<"video" | "visit">("video");
  const [slot, setSlot] = useState("");
  const canVisit = Boolean(area?.available && area.address);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function book() {
    setBusy(true);
    setError(null);
    try {
      await send(businessId, { method, slots: [slot], consentScreenshots: consent });
      onBooked();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      {!listing && area?.available && (
        <fieldset className="space-y-2">
          <legend className="font-medium">How should we see your business?</legend>
          {(
            [
              ["video", "Live video call", "Show your premises, stock or work on WhatsApp."],
              [
                "visit",
                "In-person visit",
                area?.available
                  ? area.address
                    ? "Visit " + area.address + ", " + area.city
                    : "Add a street address to your business profile first."
                  : "Visits are not available in this area yet.",
              ],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              aria-label={`${label}. ${hint}`}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border p-3",
                method === value && "border-link bg-muted"
              )}
            >
              <input
                type="radio"
                name="seen-method"
                value={value}
                disabled={value === "visit" && !canVisit}
                checked={method === value}
                onChange={() => {
                  setMethod(value);
                  setSlot("");
                  setConsent(false);
                }}
                className="mt-1 h-4 w-4 accent-brand-green-700"
              />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <p className="rounded-xl bg-muted p-3">
        {listing
          ? "Show this item on WhatsApp. The badge covers this post only."
          : method === "video"
            ? "Show your business on WhatsApp. Individual items need their own call."
            : "This visit covers the business at your saved address."}
      </p>
      <AppointmentPicker
        unavailable={
          method === "video" ? (area?.videoUnavailable ?? area?.unavailable) : area?.unavailable
        }
        value={slot}
        onChange={setSlot}
      />
      <p className="text-muted-foreground">
        We’ll confirm your hour or suggest another time.{" "}
        {method === "video" &&
          "We’ll compare your face with your account selfie. No ID document needed."}
      </p>
      <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-1 h-4 w-4 accent-brand-green-700"
        />
        <span>
          {method === "video"
            ? "I agree to a WhatsApp video call on my verified number, a selfie check and private screenshots of what I show."
            : "I agree that the verifier may photograph my business for this check."}
          <span className="block text-muted-foreground">
            {method === "video"
              ? "Calls aren’t recorded. Screenshots are deleted within 30 days unless a hold applies."
              : "Photos stay private and are deleted within 30 days of upload unless a hold applies."}
          </span>
        </span>
      </label>

      <Button
        className="h-11 w-full sm:w-auto"
        disabled={busy || !consent || !slot || (method === "visit" && !canVisit)}
        onClick={book}
      >
        {busy && <Loader2 aria-hidden="true" className="mr-1 h-4 w-4 animate-spin" />}
        Book my check
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
