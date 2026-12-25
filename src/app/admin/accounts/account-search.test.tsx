import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/utils/csrf", () => ({ withCsrfHeaders: (h: Record<string, string>) => h }));

import { AccountSearch } from "./account-search";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const search = (query: string) => {
  fireEvent.change(screen.getByLabelText("Email address or account number"), {
    target: { value: query },
  });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
};

describe("AccountSearch", () => {
  it("posts the query (never in the address) and shows the account", async () => {
    answer({
      account: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Thando D.",
        joinedAt: "2026-11-01T08:00:00+00:00",
        closedAt: null,
        eraseAfter: null,
        erasedAt: null,
        idCheck: "accepted",
        restrictions: 0,
      },
    });
    render(<AccountSearch />);
    search("person@example.invalid");
    expect(await screen.findByText("Thando D.")).toBeInTheDocument();
    expect(screen.getByText("ID checked")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("1 November 2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Payments & refunds" })).toHaveAttribute(
      "href",
      "/admin/payments"
    );
    expect(screen.getByRole("link", { name: "Data requests" })).toHaveAttribute(
      "href",
      "/admin/dsar"
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/accounts");
    expect(JSON.parse(init.body)).toEqual({ query: "person@example.invalid" });
  });

  it("asks staff to confirm it's them when the last code is too old", async () => {
    answer({ code: "step_up_required" }, 403);
    render(<AccountSearch />);
    search("person@example.invalid");
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/staff/two-step?confirm=1&next=%2Fadmin%2Faccounts")
    );
  });

  it("says when no account matches exactly", async () => {
    answer({ account: null });
    render(<AccountSearch />);
    search("nobody@example.invalid");
    await waitFor(() =>
      expect(
        screen.getByText("No account has exactly this email address or account number.")
      ).toBeInTheDocument()
    );
  });

  it("asks for an exact email or account number when the query is refused", async () => {
    answer({ error: "x" }, 422);
    render(<AccountSearch />);
    search("Thando");
    expect(
      await screen.findByText("Type an exact email address or account number.")
    ).toBeInTheDocument();
  });
});
