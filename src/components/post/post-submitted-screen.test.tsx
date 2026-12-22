import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PostSubmittedScreen, createdPostId } from "./post-submitted-screen";

describe("PostSubmittedScreen", () => {
  it("says the post is submitted and links to it, shown In review", () => {
    render(<PostSubmittedScreen postTitle="Red jacket" area="MZANSI_MARKET" />);
    expect(screen.getByRole("heading", { name: "Submitted" })).toHaveFocus();
    expect(
      screen.getByText(
        "Our team reviews every post before it goes live. This usually takes 1–2 working days. It shows as In review in My posts until then, and we notify you as soon as it is live."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Red jacket\s*In review/ })).toHaveAttribute(
      "href",
      "/dashboard/listings?area=MZANSI_MARKET&tab=pending"
    );
    expect(screen.getByRole("link", { name: "Go to My posts" })).toHaveAttribute(
      "href",
      "/dashboard/listings?area=MZANSI_MARKET&tab=pending"
    );
    expect(screen.getByRole("link", { name: "Create another post" })).toHaveAttribute(
      "href",
      "/post/create"
    );
  });

  it("links to the review tab and private preview", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    render(<PostSubmittedScreen postTitle="Red jacket" area="MZANSI_MARKET" postId={id} />);
    expect(screen.getByRole("link", { name: /Red jacket\s*In review/ })).toHaveAttribute(
      "href",
      `/dashboard/listings?area=MZANSI_MARKET&tab=pending`
    );
    expect(screen.getByRole("link", { name: "Preview your post" })).toHaveAttribute(
      "href",
      `/dashboard/listings/preview/${id}`
    );
  });

  it("reads the new post's id from a copy of the create answer", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const response = new Response(JSON.stringify({ success: true, id }));
    await expect(createdPostId(response)).resolves.toBe(id);
    await expect(response.json()).resolves.toMatchObject({ id });
    await expect(createdPostId(new Response("not json"))).resolves.toBeNull();
  });
});
