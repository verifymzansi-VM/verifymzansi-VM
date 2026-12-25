import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AffiliationRequestPanel } from "./affiliation-request-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const chamber = {
  id: "org-1",
  slug: "bay-chamber",
  name: "Bay Chamber",
  organisation_type: "chamber_of_commerce",
  service_area: null,
  organisation_programmes: [],
};
const answer = (organisations: unknown[]) =>
  new Response(JSON.stringify({ organisations }), { status: 200 });
const refused = () => new Response(JSON.stringify({ error: "Unavailable" }), { status: 503 });
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

function renderPanel() {
  render(
    <AffiliationRequestPanel
      businesses={[{ id: "business-1", name: "Nomsa Beauty Studio", status: "live" }]}
      applications={[]}
      affiliations={[]}
      sharedFields={[]}
      organisationTypeLabels={{ chamber_of_commerce: "Chamber of commerce" }}
    />
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("AffiliationRequestPanel organisation search", () => {
  it("says it is loading until the first answer, then lists organisations by type", async () => {
    fetchMock.mockResolvedValue(answer([chamber]));
    renderPanel();
    expect(screen.getByRole("status")).toHaveTextContent("Loading organisations…");
    expect(screen.queryByText(/No organisations/)).toBeNull();

    expect(await screen.findByRole("button", { name: /Bay Chamber/ })).toHaveTextContent(
      "Chamber of commerce"
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells an empty list apart from a search without a match", async () => {
    fetchMock.mockImplementation(async () => answer([]));
    renderPanel();
    expect(
      await screen.findByText("No organisations are accepting requests yet.")
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Harbour" } });
    expect(screen.getByRole("status")).toHaveTextContent("Loading organisations…");
    expect(
      await screen.findByText('No organisations accepting requests match "Harbour".')
    ).toBeInTheDocument();
  });

  it.each([
    ["a refused answer", async () => refused()],
    [
      "a lost connection",
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("reports %s as an error, never as an empty list, and can try again", async (_name, fail) => {
    fetchMock.mockImplementationOnce(fail).mockImplementation(async () => answer([chamber]));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't load the organisations."
    );
    expect(screen.queryByText(/No organisations/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Bay Chamber/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
