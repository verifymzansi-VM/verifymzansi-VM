import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OwnerVerificationPanel } from "./owner-verification-panel";

const STATE = {
  business: { id: "b1", name: "Example Kitchen" },
  stickers: { idReviewed: true, cipc: null, seen: null },
  cases: [],
  linkable: [],
};

const PREVIEW = {
  readable: true,
  docType: "registration_certificate",
  registrationNumber: "2020/123456/07",
  registeredName: "EXAMPLE TRADING (PTY) LTD",
  status: "In Business",
  directors: [{ name: "DLAMINI, THANDO", role: "Director" }],
  registeredOffice: "KwaDlangezwa, Empangeni, KwaZulu-Natal",
  ownerListedAs: "Director",
  looksOriginal: true,
  officeUsable: true,
  profileHasAddress: false,
};

const json = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);

let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(preview: Partial<typeof PREVIEW> = {}) {
  fetchMock = vi.fn((url: string) => {
    if (url.endsWith("/cipc/preview")) return json({ preview: { ...PREVIEW, ...preview } });
    if (url.endsWith("/cipc")) return json({ caseId: "c1", status: "pending" }, 201);
    return json(STATE);
  });
  vi.stubGlobal("fetch", fetchMock);
}

const pdf = () => new File(["%PDF-1.7"], "cor14-3.pdf", { type: "application/pdf" });

async function choose(file: File) {
  const input = await screen.findByLabelText(/Upload your CIPC PDF/);
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => stubFetch());
afterEach(() => vi.unstubAllGlobals());

describe("CIPC upload", () => {
  it("shows which document we need", async () => {
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(await screen.findByText("Which document do we need?")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /CoR14.3 Registration Certificate/ })
    ).toBeInTheDocument();
  });

  it("refuses a photo before uploading anything", async () => {
    render(<OwnerVerificationPanel businessId="b1" />);
    await choose(new File(["x"], "cert.jpg", { type: "image/jpeg" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Upload the PDF you got from CIPC/);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/cipc"))).toBe(false);
  });

  it("LIM-APP-business-check-precheck: reads a 5 MB PDF, refuses one byte more before uploading", async () => {
    const sized = (bytes: number) => {
      const file = pdf();
      Object.defineProperty(file, "size", { value: bytes });
      return file;
    };
    const previews = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cipc/preview")).length;
    render(<OwnerVerificationPanel businessId="b1" />);
    await choose(sized(5 * 1024 * 1024 + 1));
    expect(await screen.findByRole("alert")).toHaveTextContent("Files can be up to 5 MB.");
    expect(previews()).toBe(0);
    await choose(sized(5 * 1024 * 1024));
    expect(await screen.findByText(/Looks like an original CIPC download/)).toBeInTheDocument();
    expect(previews()).toBe(1);
  });

  it("confirms an original download and offers the office as the address", async () => {
    render(<OwnerVerificationPanel businessId="b1" />);
    await choose(pdf());
    expect(await screen.findByText(/Looks like an original CIPC download/)).toBeInTheDocument();
    const useOffice = screen.getByRole("checkbox", { name: /registered office as my business/ });
    expect(useOffice).not.toBeChecked();
    fireEvent.click(useOffice);
    fireEvent.click(screen.getByRole("radio", { name: /I’m a director/ }));
    fireEvent.change(screen.getByLabelText("Your ID"), {
      target: { files: [new File(["identity"], "identity.jpg", { type: "image/jpeg" })] },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /agree to the use/ }));

    fireEvent.click(screen.getByRole("button", { name: /Send for review/ }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/cipc"))).toBe(true)
    );
    const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/cipc"))!;
    const sent = (init as RequestInit).body as FormData;
    expect(sent.get("applicantId")).toBeInstanceOf(File);
    expect(sent.has("directorId")).toBe(false);
    expect(sent.get("useOfficeAsAddress")).toBe("1");
    expect(sent.get("registrationNumber")).toBe("2020/123456/07");
  });

  it("warns about a changed file but still lets the owner send it", async () => {
    stubFetch({ looksOriginal: false, profileHasAddress: true });
    render(<OwnerVerificationPanel businessId="b1" />);
    await choose(pdf());
    expect(await screen.findByText(/changed after CIPC issued it/)).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: /registered office as my business/ })
    ).not.toBeChecked();
    const submit = screen.getByRole("button", { name: /Send for review/ });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /represent the company/ }));
    const upload = (label: RegExp, name: string) =>
      fireEvent.change(screen.getByLabelText(label), {
        target: { files: [new File([name], name, { type: "image/jpeg" })] },
      });
    upload(/Your ID/, "me.jpg");
    expect(submit).toBeDisabled();
    upload(/ID of the director/, "director.jpg");
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /director’s permission/ }));
    expect(submit).toBeEnabled();
  });

  it("hides the address choice when the office can't fill the profile", async () => {
    stubFetch({ officeUsable: false });
    render(<OwnerVerificationPanel businessId="b1" />);
    await choose(pdf());
    await screen.findByText(/Looks like an original CIPC download/);
    expect(screen.queryByRole("checkbox", { name: /registered office as my business/ })).toBeNull();
  });
});

describe("Seen renewal", () => {
  const withSeen = (days: number) => {
    const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
    fetchMock = vi.fn(() =>
      json({
        ...STATE,
        stickers: {
          idReviewed: true,
          cipc: null,
          seen: { verifiedAt: "2025-12-20T10:00:00Z", expiresAt, method: "video", city: null },
        },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
  };
  it("offers the booking form from 60 days before the sticker ends", async () => {
    withSeen(30);
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(await screen.findByText(/Seen on live video · .* · renew by /)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book my check" })).toBeInTheDocument();
  });
  it("shows the renew-by date in South African time, whatever the browser's time zone", async () => {
    // 22:30 UTC is 00:30 the next day in South Africa.
    const day = new Date(Date.now() + 25 * 86_400_000);
    day.setUTCHours(22, 30, 0, 0);
    const expiresAt = day.toISOString();
    const shown = (timeZone: string) =>
      day.toLocaleDateString("en-ZA", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone,
      });
    expect(shown("Africa/Johannesburg")).not.toBe(shown("UTC"));
    fetchMock = vi.fn(() =>
      json({
        ...STATE,
        stickers: {
          idReviewed: true,
          cipc: null,
          seen: { verifiedAt: "2025-12-20T10:00:00Z", expiresAt, method: "video", city: null },
        },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    // A browser outside South Africa (Node applies TZ when it is assigned).
    const zone = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      render(<OwnerVerificationPanel businessId="b1" />);
      expect(
        await screen.findByText((text) => text.endsWith(`renew by ${shown("Africa/Johannesburg")}`))
      ).toBeInTheDocument();
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
  it("shows only the sticker while its end is further away", async () => {
    withSeen(200);
    render(<OwnerVerificationPanel businessId="b1" />);
    expect((await screen.findAllByText(/Seen on live video · /)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/renew by/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Book my check" })).not.toBeInTheDocument();
  });
});

describe("Check states", () => {
  const day = 86_400_000;
  const caseOf = (over: Record<string, unknown>) => ({
    id: "11111111-1111-4111-8111-111111111111",
    kind: "cipc",
    status: "approved",
    route: "director",
    registrationNumber: null,
    reasonCode: null,
    note: null,
    createdAt: new Date(Date.now() - 400 * day).toISOString(),
    decidedAt: new Date(Date.now() - 399 * day).toISOString(),
    expiresAt: null,
    messages: [],
    representative: null,
    ...over,
  });
  const withState = (over: Record<string, unknown>) => {
    fetchMock = vi.fn(() => json({ ...STATE, ...over }));
    vi.stubGlobal("fetch", fetchMock);
  };

  it("opens a video booking independently without the CIPC upload", async () => {
    render(<OwnerVerificationPanel businessId="b1" initialCheck="seen" />);
    expect(
      await screen.findByRole("heading", { name: "Viewed by VerifyMzansi" })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Upload your CIPC/)).toBeNull();
    expect(screen.getByRole("button", { name: "Book my check" })).toBeDisabled();
  });
  it("shows each check with its badge artwork, its meaning and a text chip", async () => {
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(await screen.findByRole("heading", { name: "CIPC registered" })).toBeInTheDocument();
    expect(screen.getByText(/You don't need CIPC registration/)).toBeInTheDocument();
    expect(screen.getAllByText("Not yet")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "CIPC registered" })).toBeInTheDocument();
  });

  it("requires fresh files once an approved CIPC badge has ended", async () => {
    withState({
      cases: [caseOf({ expiresAt: new Date(Date.now() - 3 * day).toISOString() })],
    });
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(await screen.findByText(/Renew with a fresh/)).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();
  });

  it("explains a Seen check that was not approved, with the team's note for other", async () => {
    withState({
      cases: [
        caseOf({
          kind: "seen",
          status: "rejected",
          reasonCode: "other",
          note: "We couldn't see a sign at the address.",
        }),
      ],
    });
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(await screen.findByText("Last check not approved")).toBeInTheDocument();
    expect(screen.getByText("We couldn't see a sign at the address.")).toBeInTheDocument();
    expect(screen.getByText("Not approved")).toBeInTheDocument();
  });

  it("says a badge is paused while the ID needs to be reviewed again", async () => {
    withState({
      stickers: { idReviewed: false, cipc: null, seen: null },
      cases: [caseOf({ expiresAt: new Date(Date.now() + 100 * day).toISOString() })],
    });
    render(<OwnerVerificationPanel businessId="b1" />);
    expect(
      await screen.findByText("Paused: your ID needs to be reviewed again")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to verification" })).toHaveAttribute(
      "href",
      "/verification"
    );
  });
});
