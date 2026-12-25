"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionMessage, askReason, askText, useCommercialAction } from "./commercial-action";
import type { StaffOrganisationRegistration } from "@/lib/foundation/staff-organisations";

const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeZone: "Africa/Johannesburg",
});

/**
 * Registrations waiting: an institution's own registration with its letter
 * on letterhead. Staff phone the institution's switchboard, then approve
 * (the institution is created as membership only, the applicant its owner)
 * or refuse with a reason the applicant is emailed.
 */
export function OrganisationRegistrations({
  registrations,
}: {
  registrations: StaffOrganisationRegistration[];
}) {
  const { run, busy, message } = useCommercialAction();
  const decide = (row: StaffOrganisationRegistration, decision: "approve" | "refuse") => {
    const reason =
      decision === "approve"
        ? askText(
            "How was the switchboard call made? (recorded, at least 5 characters)",
            5,
            "answer"
          )
        : askReason("Reason for refusing (at least 5 characters; the applicant sees it)");
    if (!reason) return;
    void run(
      {
        action: "organisation.registration_decide",
        registrationId: row.id,
        decision,
        reason,
      },
      decision === "approve" ? "Institution created" : "Registration refused"
    );
  };
  return (
    <section className="space-y-2" aria-labelledby="registrations-title">
      <h2 id="registrations-title" className="text-base font-semibold">
        Registrations waiting
      </h2>
      <ActionMessage message={message} />
      {registrations.length === 0 ? (
        <p className="text-sm text-muted-foreground">No registrations.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {registrations.map((row) => (
            <li key={row.id} className="space-y-2 rounded-xl border p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{row.name}</p>
                <Badge variant="outline">{row.organisation_type.replace(/_/g, " ")}</Badge>
                {row.status !== "submitted" ? (
                  <Badge variant="secondary">{row.status}</Badge>
                ) : null}
              </div>
              <p className="text-muted-foreground">
                {row.applicant_name ?? "Member"} · {date.format(new Date(row.created_at))} ·{" "}
                {row.official_email}
                {row.website ? ` · ${row.website}` : ""}
              </p>
              {row.decision_reason ? <p>Reason: {row.decision_reason}</p> : null}
              {row.letter_ready ? (
                <a
                  className="underline"
                  href={`/api/admin/organisations/registrations/${row.id}/letter`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open the letter
                </a>
              ) : (
                <p className="text-muted-foreground">The letter is not ready.</p>
              )}
              {row.status === "submitted" ? (
                <div className="flex flex-wrap gap-2">
                  <Button className="h-10" disabled={busy} onClick={() => decide(row, "approve")}>
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 text-destructive"
                    disabled={busy}
                    onClick={() => decide(row, "refuse")}
                  >
                    Refuse
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
