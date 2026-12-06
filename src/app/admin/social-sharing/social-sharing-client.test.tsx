import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CaptionBox, CopyButton, PostingButtons } from "./social-sharing-client";

const { postStaffCommand, refresh, push } = vi.hoisted(() => ({
  postStaffCommand: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@/lib/admin/post-staff-command", () => ({ postStaffCommand }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

const ID = "11111111-1111-4111-8111-111111111111";
const TITLE = "Jazz on the lawn";
const writeText = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("CopyButton", () => {
  it("copies its text and says so", async () => {
    render(
      <CopyButton
        text="https://x"
        label="Copy Facebook link"
        accessibleLabel={`Copy Facebook link for ${TITLE}`}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: `Copy Facebook link for ${TITLE}` }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x"));
    // The button's name says so, and the status beside it is announced once.
    expect(
      await screen.findByRole("button", { name: `Copied: Copy Facebook link for ${TITLE}` })
    ).toBeVisible();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Copied");
    expect(screen.getByRole("button").contains(status)).toBe(false);
  });

  it("says when the browser refuses", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<CopyButton text="x" label="Copy caption" accessibleLabel="Copy caption" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy caption" }));
    expect(await screen.findByText("Copy failed")).toBeVisible();
  });
});

describe("CaptionBox", () => {
  it("switches the caption's link to the account chosen and copies it", async () => {
    render(
      <CaptionBox
        title={TITLE}
        captions={{ facebook: "fb caption", instagram: "ig caption", tiktok: "tt", youtube: "yt" }}
      />
    );
    const caption = screen.getByLabelText(`Caption for ${TITLE}`);
    expect(caption).toHaveValue("fb caption");
    fireEvent.change(screen.getByLabelText("Caption link for"), { target: { value: "instagram" } });
    expect(caption).toHaveValue("ig caption");
    fireEvent.click(
      screen.getByRole("button", { name: `Copy caption for ${TITLE} (Instagram link)` })
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("ig caption"));
  });
});

describe("PostingButtons", () => {
  const facebook = { postedAt: "2026-12-06T08:00:00+00:00", by: "Thabo M.", byMe: false };

  it("offers a mark per account, at least 44 px tall, and records one", async () => {
    postStaffCommand.mockResolvedValue({ ok: true, data: {} });
    render(<PostingButtons postId={ID} title={TITLE} marks={{ facebook }} mode="share" />);
    expect(screen.getByText("Posted on Facebook, Sun 6 Dec 2026, by Thabo M.")).toBeVisible();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);
    for (const button of buttons) expect(button.className).toContain("min-h-11");
    fireEvent.click(screen.getByRole("button", { name: `Mark as posted on TikTok: ${TITLE}` }));
    await waitFor(() =>
      expect(postStaffCommand).toHaveBeenCalledWith(
        "/api/admin/social-sharing",
        { action: "mark", postId: ID, platform: "tiktok" },
        expect.any(String)
      )
    );
    expect(await screen.findByText("Marked as posted on TikTok.")).toBeVisible();
    expect(refresh).toHaveBeenCalled();
  });

  it("clears a mark after a confirm: Removed from Facebook", async () => {
    postStaffCommand.mockResolvedValue({ ok: true, data: {} });
    render(<PostingButtons postId={ID} title={TITLE} marks={{ facebook }} mode="take-down" />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: `Removed from Facebook: ${TITLE}` }));
    expect(postStaffCommand).not.toHaveBeenCalled();
    // Cancel keeps the mark.
    fireEvent.click(screen.getByRole("button", { name: `Cancel: ${TITLE} is still on Facebook` }));
    expect(postStaffCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: `Removed from Facebook: ${TITLE}` }));
    const confirm = screen.getByRole("button", {
      name: `Confirm removed from Facebook: ${TITLE}`,
    });
    expect(confirm.className).toContain("min-h-11");
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(postStaffCommand).toHaveBeenCalledWith(
        "/api/admin/social-sharing",
        { action: "clear", postId: ID, platform: "facebook" },
        expect.any(String)
      )
    );
    expect(await screen.findByText("Removed from Facebook.")).toBeVisible();
  });

  it("clears a mark straight away on the share card", async () => {
    postStaffCommand.mockResolvedValue({ ok: true, data: {} });
    render(<PostingButtons postId={ID} title={TITLE} marks={{ facebook }} mode="share" />);
    fireEvent.click(screen.getByRole("button", { name: `Removed from Facebook: ${TITLE}` }));
    await waitFor(() =>
      expect(postStaffCommand).toHaveBeenCalledWith(
        "/api/admin/social-sharing",
        { action: "clear", postId: ID, platform: "facebook" },
        expect.any(String)
      )
    );
  });

  it("keeps every button disabled while a change is saved", async () => {
    let finish: (value: unknown) => void = () => {};
    postStaffCommand.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<PostingButtons postId={ID} title={TITLE} marks={{}} mode="share" />);
    fireEvent.click(screen.getByRole("button", { name: `Mark as posted on TikTok: ${TITLE}` }));
    await waitFor(() =>
      screen.getAllByRole("button").forEach((button) => expect(button).toBeDisabled())
    );
    finish({ ok: true, data: {} });
    expect(await screen.findByText("Marked as posted on TikTok.")).toBeVisible();
  });

  it("shows a refusal, and sends staff to verify their authenticator again", async () => {
    postStaffCommand.mockResolvedValueOnce({
      ok: false,
      reason: "social_share_not_shareable",
      message: "This post may not be shared now.",
    });
    render(<PostingButtons postId={ID} title={TITLE} marks={{}} mode="share" />);
    fireEvent.click(screen.getByRole("button", { name: `Mark as posted on Facebook: ${TITLE}` }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This post may not be shared now.");
    postStaffCommand.mockResolvedValueOnce({
      ok: false,
      reason: "staff_mfa_required",
      message: "Verify",
      verifyUrl: "/staff/two-step",
    });
    fireEvent.click(screen.getByRole("button", { name: `Mark as posted on YouTube: ${TITLE}` }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/staff/two-step?next=%2Fadmin%2Fsocial-sharing")
    );
  });

  it("shows nothing on the take-down list for a post on no account", () => {
    const { container } = render(
      <PostingButtons postId={ID} title={TITLE} marks={{}} mode="take-down" />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
