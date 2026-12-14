"use client";

import { ViewingLines } from "./visit-coverage";
import { VideoCall } from "./video-call";
import { useState } from "react";
import { Camera, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AppointmentPicker } from "@/components/business-verification/appointment-picker";
import {
  isBookable,
  viewingPhone,
  formatAppointment,
  MIN_SEEN_PHOTOS,
  PREMISES_TYPES,
  type SeenState,
} from "@/lib/business-verification/seen";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";

const PREMISES_LABELS: Record<(typeof PREMISES_TYPES)[number], string> = {
  shop: "Shop or showroom",
  home_based: "Home-based",
  market_stall: "Market stall",
  mobile_service: "Mobile service",
  online_with_stock: "Online, with stock or work samples",
  office: "Office",
};

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? "That did not work.");
}

function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000 }
    )
  );
}

/**
 * Verifier workspace for a Seen case: book the check, add photos (with the
 * device's location for visits), and file the report a second person approves.
 */
export function SeenPanel({
  caseId,
  updatedAt,
  seen,
  ownerLegalName,
  viewerId,
  blocked,
  canManageLines = false,
  open = true,
  onDone,
}: {
  caseId: string;
  updatedAt: string;
  seen: SeenState;
  ownerLegalName: string | null;
  viewerId: string;
  blocked: boolean;
  /** Pending or waiting on the owner. A decided or withdrawn case shows only
   * what is kept: the daily clean-up clears a closed account's undecided
   * checks, so their times, booking and photos may be gone. */
  canManageLines?: boolean;
  open?: boolean;
  onDone: () => void;
}) {
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState({
    outcome: "seen" as "seen" | "not_confirmed",
    identityConfirmed: false,
    signage: false,
    productsSeen: "",
    premisesType: "shop" as (typeof PREMISES_TYPES)[number],
    notes: "",
    city: "",
  });
  const [choice, setChoice] = useState("");
  const lines = seen.lines ?? [];
  const selected = lines.includes(choice) ? choice : (seen.callerPhone ?? lines[0]);
  const noLine = seen.method === "video" && seen.lines !== undefined && !selected;
  const changing = Boolean(seen.scheduledFor && selected && selected !== seen.callerPhone);
  const mine = seen.assignedTo === viewerId;
  const myPhotos = (seen.photos ?? []).filter((p) => p.by === viewerId).length;
  const photoCount = (seen.photos ?? []).length;
  const raw = seen.slots?.[0];
  const requested =
    raw && isBookable(raw) && !seen.unavailable?.some((t) => Date.parse(t) === Date.parse(raw))
      ? raw
      : undefined;
  const slots =
    raw && raw.endsWith(".000Z") ? formatAppointment(raw) : (seen.slots ?? []).join(" · ");
  const schedule = (scheduledFor: string) =>
    run("schedule", () =>
      post("/api/admin/business-verification/" + caseId + "/visit", {
        action: "schedule",
        expectedUpdatedAt: updatedAt,
        scheduledFor,
        ...(seen.method === "video" && selected ? { callerPhone: selected } : {}),
      })
    );
  const nothingKept =
    !open && !seen.address && !slots && !seen.scheduledFor && photoCount === 0 && !seen.report;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  async function addPhoto(file: File) {
    await run("photo", async () => {
      const form = new FormData();
      form.set("file", file);
      if (seen.method === "visit") {
        const pos = await currentPosition();
        if (pos) {
          form.set("lat", String(pos.lat));
          form.set("lng", String(pos.lng));
        }
      }
      const res = await fetch(`/api/admin/business-verification/${caseId}/visit-photo`, {
        method: "POST",
        headers: withCsrfHeaders(),
        body: form,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Upload failed.");
      }
    });
  }

  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1">
        {(!open || seen.method === "visit") && (
          <>
            <dt className="text-muted-foreground">Method</dt>
            <dd>{seen.method === "visit" ? "In-person visit" : "Live video call"}</dd>
          </>
        )}
        {seen.address && (
          <>
            <dt className="text-muted-foreground">Address</dt>
            <dd>{seen.address}</dd>
          </>
        )}
        {!seen.scheduledFor && (open || slots) && (
          <>
            <dt className="text-muted-foreground">Requested hour</dt>
            <dd>{slots || "—"}</dd>
          </>
        )}
        {((open && seen.method === "visit") || seen.scheduledFor) && (
          <>
            <dt className="text-muted-foreground">Booked</dt>
            <dd>
              {seen.scheduledFor ? formatAppointment(seen.scheduledFor) : "Not yet"}
              {seen.assignedTo ? (mine ? " · you" : " · another verifier") : ""}
            </dd>
          </>
        )}
        {((open && seen.method === "visit") || photoCount > 0) && (
          <>
            <dt className="text-muted-foreground">Photos</dt>
            <dd>{photoCount}</dd>
          </>
        )}
      </dl>

      {nothingKept && (
        <p className="text-muted-foreground">No visit details are kept for this case.</p>
      )}

      {open && !seen.report && seen.method === "video" && !blocked && (
        <div className="space-y-2">
          {seen.scheduledFor && seen.callerPhone && !changing && (
            <p className="rounded-xl border p-3">
              Call from <strong>{viewingPhone(seen.callerPhone)}</strong> on WhatsApp. The applicant
              has this number.
            </p>
          )}
          {(!seen.scheduledFor || isBookable(seen.scheduledFor)) && (
            <>
              {lines.length > 0 && (
                <label className="block font-medium">
                  Call from
                  <select
                    className="mt-1 block h-11 w-full rounded-xl border bg-background px-3"
                    value={selected ?? ""}
                    onChange={(e) => setChoice(e.target.value)}
                    disabled={!!busy}
                  >
                    {lines.map((line) => (
                      <option key={line} value={line}>
                        {viewingPhone(line)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {canManageLines && seen.lines && <ViewingLines inline lines={lines} />}
              {noLine && !canManageLines && <p>Ask a team lead to add a WhatsApp number.</p>}
              {selected && (!seen.scheduledFor || changing) && (
                <div className="space-y-1 rounded-xl bg-muted p-3">
                  <p className="font-medium">Message to applicant</p>
                  <p>
                    VerifyMzansi will call your verified number on WhatsApp from{" "}
                    {viewingPhone(selected)}.
                  </p>
                </div>
              )}
              {changing && seen.scheduledFor && mine && (
                <Button disabled={!!busy} onClick={() => schedule(seen.scheduledFor!)}>
                  Update number and notify applicant
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {open && !seen.report && !noLine && (
        <div className="space-y-3">
          {seen.proposedFor && (
            <p role="status">
              Waiting for the applicant to accept {formatAppointment(seen.proposedFor)}.
            </p>
          )}
          {!seen.scheduledFor && !seen.proposedFor && requested && (
            <Button disabled={blocked || !!busy} onClick={() => schedule(requested)}>
              Accept requested hour
            </Button>
          )}
          <details open={!requested && !seen.scheduledFor} className="rounded-xl border p-3">
            <summary className="cursor-pointer font-medium">Suggest a different time</summary>
            <div className="mt-3 space-y-3">
              <AppointmentPicker
                unavailable={seen.unavailable}
                value={when}
                onChange={setWhen}
                initialDay={requested?.slice(0, 10)}
              />
              <p className="text-muted-foreground">
                The applicant must accept before the booking changes.
              </p>
              <Button
                variant="outline"
                disabled={
                  blocked ||
                  !!busy ||
                  !when ||
                  (!seen.scheduledFor && when === requested) ||
                  Date.parse(when) === Date.parse(seen.proposedFor ?? "") ||
                  Date.parse(when) === Date.parse(seen.scheduledFor ?? "")
                }
                onClick={() => schedule(when)}
              >
                Send proposal
              </Button>
            </div>
          </details>
        </div>
      )}

      {open &&
        mine &&
        !changing &&
        !noLine &&
        !seen.report &&
        seen.method === "video" &&
        seen.scheduledFor && (
          <VideoCall
            key={seen.scheduledFor}
            caseId={caseId}
            phone={seen.callPhone}
            scheduledFor={seen.scheduledFor}
            disabled={blocked || !!busy}
            submit={(matched, description) =>
              run("report", () =>
                post("/api/admin/business-verification/" + caseId + "/visit", {
                  action: "report",
                  expectedUpdatedAt: updatedAt,
                  outcome: matched ? "seen" : "not_confirmed",
                  identityConfirmed: matched,
                  signage: false,
                  productsSeen: description,
                  premisesType: null,
                  notes: null,
                })
              )
            }
          />
        )}
      {open && mine && !seen.report && seen.method === "visit" && (
        <>
          <div className="space-y-1">
            <Label htmlFor="seen-photo" className="flex items-center gap-1.5">
              <Camera aria-hidden="true" className="h-4 w-4" />
              Add a photo or screenshot ({myPhotos}/{MIN_SEEN_PHOTOS})
            </Label>
            <Input
              id="seen-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              disabled={blocked || busy !== null}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void addPhoto(file);
                e.target.value = "";
              }}
            />
            <p className="text-xs text-muted-foreground">
              Screenshots only with the owner&apos;s consent (given when they booked). Photos stay
              private.
            </p>
          </div>

          <fieldset className="space-y-2 rounded-xl border p-3">
            <legend className="px-1 font-medium">What you saw</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={report.identityConfirmed}
                onChange={(e) => setReport({ ...report, identityConfirmed: e.target.checked })}
                className="h-4 w-4"
              />
              The person showed an ID matching the owner&apos;s verified name
              {ownerLegalName ? ` (${ownerLegalName})` : ""}
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={report.signage}
                onChange={(e) => setReport({ ...report, signage: e.target.checked })}
                className="h-4 w-4"
              />
              Business name or signage seen
            </label>
            <div className="space-y-1">
              <Label htmlFor="seen-products">Products or services seen</Label>
              <Textarea
                id="seen-products"
                value={report.productsSeen}
                maxLength={500}
                onChange={(e) => setReport({ ...report, productsSeen: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="seen-premises">Premises</Label>
              <select
                id="seen-premises"
                value={report.premisesType}
                onChange={(e) =>
                  setReport({
                    ...report,
                    premisesType: e.target.value as (typeof PREMISES_TYPES)[number],
                  })
                }
                className="h-11 w-full rounded-xl border border-input bg-muted px-3"
              >
                {PREMISES_TYPES.map((p) => (
                  <option key={p} value={p}>
                    {PREMISES_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            {seen.method === "visit" && (
              <div className="space-y-1">
                <Label htmlFor="seen-city">Town or city visited (shown on the patch)</Label>
                <Input
                  id="seen-city"
                  value={report.city}
                  maxLength={80}
                  autoComplete="off"
                  onChange={(e) => setReport({ ...report, city: e.target.value })}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="seen-notes">Notes</Label>
              <Textarea
                id="seen-notes"
                value={report.notes}
                maxLength={1000}
                onChange={(e) => setReport({ ...report, notes: e.target.value })}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                className="h-11"
                disabled={
                  blocked ||
                  busy !== null ||
                  report.productsSeen.trim().length < 3 ||
                  myPhotos < MIN_SEEN_PHOTOS
                }
                onClick={() =>
                  run("report", () =>
                    post(`/api/admin/business-verification/${caseId}/visit`, {
                      action: "report",
                      expectedUpdatedAt: updatedAt,
                      ...report,
                      outcome: "seen",
                      notes: report.notes.trim() || null,
                      city: report.city.trim() || null,
                    })
                  )
                }
              >
                {busy === "report" && (
                  <Loader2 aria-hidden="true" className="mr-1 h-4 w-4 animate-spin" />
                )}
                Submit report
              </Button>
              <Button
                variant="outline"
                className="h-11"
                disabled={blocked || busy !== null || report.productsSeen.trim().length < 3}
                onClick={() =>
                  run("report", () =>
                    post(`/api/admin/business-verification/${caseId}/visit`, {
                      action: "report",
                      expectedUpdatedAt: updatedAt,
                      ...report,
                      outcome: "not_confirmed",
                      notes: report.notes.trim() || null,
                      city: report.city.trim() || null,
                    })
                  )
                }
              >
                Couldn&apos;t confirm
              </Button>
            </div>
          </fieldset>
        </>
      )}

      {seen.report && (
        <div className="rounded-xl border p-3">
          <p className="font-medium">
            Report: {seen.report.outcome === "seen" ? "viewing complete" : "could not confirm"}
            {seen.report.by === viewerId ? " (yours — another staff member approves)" : ""}
          </p>
          {seen.method === "video" ? (
            <p>Account selfie · {seen.report.identityConfirmed ? "Matched" : "No match"}</p>
          ) : (
            <p>
              ID matched owner: {seen.report.identityConfirmed ? "yes" : "no"} · Signage:{" "}
              {seen.report.signage ? "yes" : "no"}
            </p>
          )}
          {seen.report.premisesType && <p>Premises: {PREMISES_LABELS[seen.report.premisesType]}</p>}
          <p>Seen: {seen.report.productsSeen}</p>
          {seen.report.notes && <p className="text-muted-foreground">{seen.report.notes}</p>}
        </div>
      )}

      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
