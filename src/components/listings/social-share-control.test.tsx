import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SocialShareLine, SocialShareProvider } from "./social-share-control";
import { SERVED_POSTING_TERMS } from "@/test/foundation-post-transport";
import { SOCIAL_SHARE_WORDING } from "@/lib/social-share";

const post = "11111111-1111-4111-8111-111111111111";

function renderLine(answers: Record<string, boolean> = {}) {
  render(
    <SocialShareProvider available termsAccepted={false} answers={answers}>
      <SocialShareLine postId={post} title="Blue bicycle" />
    </SocialShareProvider>
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("SocialShareLine", () => {
  it("shows the answer and nothing at all while sharing is not offered", () => {
    const { unmount } = render(
      <SocialShareProvider available={false} termsAccepted answers={{ [post]: true }}>
        <SocialShareLine postId={post} title="Blue bicycle" />
      </SocialShareProvider>
    );
    expect(screen.queryByText(/Social sharing permission/)).toBeNull();
    unmount();
    renderLine({ [post]: true });
    expect(screen.getByText("Yes")).toBeVisible();
  });

  it("says when the Terms could not be loaded after Yes, and loads them again", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({
        ok: true,
        json: async () => ({ ...SERVED_POSTING_TERMS, accepted_at: null }),
      });
    vi.stubGlobal("fetch", fetchMock);
    renderLine();
    expect(screen.getByText("Not answered")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Change social media sharing for Blue bicycle" })
    );
    fireEvent.click(screen.getByLabelText(SOCIAL_SHARE_WORDING.yes));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load the Terms.");
    expect(screen.getByRole("button", { name: "Save choice" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save choice" })).toBeEnabled());
    expect(screen.queryByText("We couldn't load the Terms.")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
