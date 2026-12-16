import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NotFoundTitle } from "./not-found-title";

const POST_NOT_FOUND_TITLE = "Post not found | VerifyMzansi";

describe("NotFoundTitle", () => {
  it("sets the tab title and puts it back when a layout title replaces it", async () => {
    document.title = "Marketplace | VerifyMzansi";
    const view = render(<NotFoundTitle />);
    expect(document.title).toBe(POST_NOT_FOUND_TITLE);
    // Next.js writes the layout's title into the head after the page renders.
    document.title = "Marketplace | VerifyMzansi";
    await waitFor(() => expect(document.title).toBe(POST_NOT_FOUND_TITLE));
    // Once the visitor leaves the page, the next page's title stays.
    view.unmount();
    document.title = "Mzansi Market | VerifyMzansi";
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.title).toBe("Mzansi Market | VerifyMzansi");
  });
});
