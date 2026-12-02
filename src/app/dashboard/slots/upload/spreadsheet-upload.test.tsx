import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpreadsheetUpload } from "./spreadsheet-upload";
import { sheetColumns } from "@/lib/posting/spreadsheet-import";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
const terms = { version: "posting-v6", document_hash: "a".repeat(43) };
vi.mock("@/hooks/use-post-transport", () => ({
  usePostTransport: () => ({
    fields: () => ({ postRequestId: "x", postingTerms: terms }),
    needsTerms: false,
  }),
}));
const uploadListingImages = vi.fn();
vi.mock("@/app/post/_lib/listing-media-upload", () => ({
  uploadListingImages: (...args: unknown[]) => uploadListingImages(...args),
}));

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

function csv(rows: string[][]) {
  return rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
}

afterEach(() => vi.unstubAllGlobals());

describe("SpreadsheetUpload", () => {
  it("checks the file, makes drafts from ready rows and sends them with photos", async () => {
    const headers = sheetColumns("other_items").map((c) => c.header);
    const row = (title: string, photos: string) =>
      headers.map(
        (h) =>
          ({
            "Title *": title,
            "Description *": "Solid wood, seats six, one small scratch on a leg.",
            "Price (R) *": "1500",
            "Province *": "Gauteng",
            "City or town *": "Pretoria",
            "Photo file names": photos,
          })[h] ?? ""
      );
    const file = new File(
      [csv([headers, row("Wooden table", "table.jpg"), row("Bad", "")])],
      "stock.csv",
      { type: "text/csv" }
    );
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/foundation/post-imports") {
        const body = JSON.parse(String(init!.body));
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                postRequestId: body.rows[0].postRequestId,
                ok: true,
                id: uuid(1),
                status: "draft",
                revision: 4,
              },
            ],
          }),
        };
      }
      if (url === `/api/listings/${uuid(1)}`)
        return { ok: true, json: async () => ({ success: true, id: uuid(1), revision: 6 }) };
      return {
        ok: true,
        json: async () => ({ results: [{ id: uuid(1), ok: true, status: "pending_moderation" }] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    uploadListingImages.mockResolvedValue(["https://media.verifymzansi.com/media/" + uuid(9)]);

    render(<SpreadsheetUpload />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), {
      target: { value: "other_items" },
    });
    expect(screen.getByRole("link", { name: /Download the template/ })).toHaveAttribute(
      "href",
      "/templates/spreadsheet/other_items.csv"
    );
    fireEvent.change(screen.getByLabelText(/Spreadsheet/), { target: { files: [file] } });
    expect(await screen.findByText("1 ready · 1 need fixing")).toBeInTheDocument();
    expect(screen.getByText(/Row 3:/)).toBeInTheDocument();

    const create = screen.getByRole("button", { name: "Create 1 draft" });
    expect(create).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /these posts/ }));
    fireEvent.click(create);
    expect(await screen.findByText("1 draft made.")).toBeInTheDocument();
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(sent).toMatchObject({ termsAccepted: true, postingTerms: terms });
    expect(sent.rows[0]).toMatchObject({ title: "Wooden table", price_zar: 1500 });
    expect(sent.rows[0]).not.toHaveProperty("photoNames");

    const photo = new File(["x"], "TABLE.JPG", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Choose photos"), { target: { files: [photo] } });
    expect(await screen.findByText("1 photo added")).toBeInTheDocument();
    const edit = JSON.parse(String(fetchMock.mock.calls[1]![1]!.body));
    expect(edit).toMatchObject({ expectedRevision: 4, images: [expect.any(String)] });

    fireEvent.click(screen.getByRole("button", { name: "Send 1 for review" }));
    expect(await screen.findByText("Sent for review")).toBeInTheDocument();
    await waitFor(() =>
      expect(JSON.parse(String(fetchMock.mock.calls[2]![1]!.body))).toMatchObject({
        action: "send_for_review",
        posts: [{ id: uuid(1), expectedRevision: 6 }],
      })
    );
  });

  it("refuses a file over 2 MB before reading it (LIM-APP-spreadsheet-upload-size)", async () => {
    const file = new File(["x"], "stock.csv", { type: "text/csv" });
    Object.defineProperty(file, "size", { value: 2 * 1024 * 1024 + 1 });
    render(<SpreadsheetUpload />);
    fireEvent.change(screen.getByLabelText(/Spreadsheet/), { target: { files: [file] } });
    expect(await screen.findByText("The file is larger than 2 MB.")).toBeInTheDocument();
  });
});
