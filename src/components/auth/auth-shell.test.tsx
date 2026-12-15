import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthShell } from "./auth-shell";

describe("AuthShell", () => {
  it("gives the sign-in page the skip link's main-content target", () => {
    const { container } = render(<AuthShell>form</AuthShell>);

    expect(container.querySelector("main")).toHaveAttribute("id", "main-content");
  });

  it("leaves the id off as a loading frame, so the page that replaces it owns it", () => {
    const { container } = render(<AuthShell loadingFrame>form</AuthShell>);

    expect(container.querySelector("main")).not.toHaveAttribute("id");
  });
});
