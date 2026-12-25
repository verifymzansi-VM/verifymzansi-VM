import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganisationActionsForm, type AdminOrganisation } from "./organisation-forms";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const org: AdminOrganisation = {
  id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0001",
  revision: 2,
  slug: "example-chamber",
  name: "Example Chamber",
  organisation_type: "chamber_of_commerce",
  description: null,
  programme_description: null,
  service_area: null,
  province: null,
  website: null,
  public_email: null,
  public_phone: null,
  logo_url: null,
  logo_permission_at: null,
  logo_permission_reference: null,
  programme_status: "affiliation_only",
  is_public: true,
  accepting_applications: true,
  trial_starts_at: null,
  trial_ends_at: null,
  sponsored_capacity: 0,
  admin_limit: 3,
  show_on_strip: false,
  show_on_home: false,
  display_order: 0,
  invoices: [],
};

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { id: "x" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const choose = (operation: string) =>
  fireEvent.change(screen.getByLabelText("Action"), { target: { value: operation } });

describe("organisation actions", () => {
  it("ends a showroom at the end of the chosen day, South African time", async () => {
    render(<OrganisationActionsForm org={org} />);
    choose("upsert_showcase");
    const ends = screen.getByLabelText("Ends");
    fireEvent.change(ends, { target: { value: "2027-01-31" } });
    fireEvent.change(screen.getByLabelText("Reason (audited)"), {
      target: { value: "Agreed with the chamber" },
    });
    fireEvent.submit(ends.closest("form")!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).values.endsAt).toBe(
      "2027-01-31T21:59:00.000Z"
    );
  });

  it("says there is no unpaid invoice to mark paid, and offers nothing to send", () => {
    const { rerender } = render(<OrganisationActionsForm org={org} />);
    choose("mark_invoice_paid");
    expect(screen.getByText("No unpaid invoices. Record an invoice first.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    rerender(
      <OrganisationActionsForm
        org={{
          ...org,
          invoices: [{ id: "i", invoice_number: "VM-2026-000001", status: "issued" }],
        }}
      />
    );
    expect(screen.getByRole("option", { name: "VM-2026-000001" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("sends staff to the Accounts page for an account number", () => {
    render(<OrganisationActionsForm org={org} />);
    choose("add_admin");
    expect(screen.getByRole("link", { name: "Accounts" })).toHaveAttribute(
      "href",
      "/admin/accounts"
    );
  });
});
