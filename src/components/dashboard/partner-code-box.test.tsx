import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PartnerCodeBox } from "./partner-code-box";
import { PartnerCodeForm } from "./partner-code-form";

const { readFoundationPartnerCodeBox, session } = vi.hoisted(() => ({
  readFoundationPartnerCodeBox: vi.fn(),
  session: { createdAt: "" },
}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({
    api: { rpc: vi.fn() },
    user: { id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0003", created_at: session.createdAt },
  })),
}));
vi.mock("@/lib/foundation/partners", () => ({ readFoundationPartnerCodeBox }));

const fetchMock = vi.fn();
beforeEach(() => {
  session.createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  readFoundationPartnerCodeBox.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("partner code box on the dashboard", () => {
  it("shows only while the database says the box is open", async () => {
    readFoundationPartnerCodeBox.mockResolvedValue({ open: true });
    render((await PartnerCodeBox())!);
    expect(screen.getByRole("heading", { name: "Were you referred by a partner?" })).toBeVisible();
    readFoundationPartnerCodeBox.mockResolvedValue({ open: false });
    expect(await PartnerCodeBox()).toBeNull();
    readFoundationPartnerCodeBox.mockRejectedValue(new Error("down"));
    expect(await PartnerCodeBox()).toBeNull();
  });

  it("skips the database once the account is older than 7 days", async () => {
    session.createdAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    readFoundationPartnerCodeBox.mockResolvedValue({ open: true });
    expect(await PartnerCodeBox()).toBeNull();
    expect(readFoundationPartnerCodeBox).not.toHaveBeenCalled();
  });

  it("links the typed code and says which partner it was", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ partner_code: "THANDO1", linked: true }), { status: 200 })
    );
    render(<PartnerCodeForm />);
    fireEvent.change(screen.getByRole("textbox", { name: "Enter their code" }), {
      target: { value: "thando1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked to partner code THANDO1.")).toBeVisible();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/foundation/partner/code");
    expect(JSON.parse(init.body)).toEqual({ code: "thando1" });
  });

  it("shows the refusal in words", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Your own partner code does not count." }), {
        status: 409,
      })
    );
    render(<PartnerCodeForm />);
    fireEvent.change(screen.getByRole("textbox", { name: "Enter their code" }), {
      target: { value: "MINE01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your own partner code does not count."
    );
  });

  it("strips surrounding whitespace when pasting a partner code", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ partner_code: "MZANSI26", linked: true }), { status: 200 })
    );
    render(<PartnerCodeForm />);
    const input = screen.getByRole("textbox", { name: "Enter their code" });
    fireEvent.change(input, { target: { value: " MZANSI26 " } });
    expect(input).toHaveValue("MZANSI26");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked to partner code MZANSI26.")).toBeVisible();
  });
});
