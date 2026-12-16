import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthRetryableFetchError } from "@supabase/supabase-js";

const listFactors = vi.fn();
const challengeAndVerify = vi.fn();
const getAuthenticatorAssuranceLevel = vi.fn();

vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({
    auth: { mfa: { listFactors, challengeAndVerify, getAuthenticatorAssuranceLevel } },
  }),
}));

import { TwoStepClient } from "./two-step-client";

const originalLocation = window.location;
const replace = vi.fn();

async function enterCode(value = "123456") {
  const input = await screen.findByLabelText("6-digit code");
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
}

describe("TwoStepClient code step", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A "never answers" implementation must not leak into the next test.
    challengeAndVerify.mockReset();
    getAuthenticatorAssuranceLevel.mockReset();
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, replace },
      writable: true,
    });
    listFactors.mockResolvedValue({
      data: { totp: [{ id: "factor-1", status: "verified" }], all: [] },
      error: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, "location", { value: originalLocation, writable: true });
  });

  it("opens the next page with a full page load once the session is raised", async () => {
    challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal2", nextLevel: "aal2" },
      error: null,
    });
    render(<TwoStepClient next="/dashboard" />);
    await enterCode();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(challengeAndVerify).toHaveBeenCalledWith({ factorId: "factor-1", code: "123456" });
  });

  it("says when the code is wrong and lets the member try again", async () => {
    challengeAndVerify.mockResolvedValue({
      data: null,
      error: { message: "Invalid TOTP code", status: 422, code: "mfa_verification_failed" },
    });
    render(<TwoStepClient next="/dashboard" />);
    await enterCode();
    expect(await screen.findByRole("alert")).toHaveTextContent("That code did not work");
    expect(screen.getByLabelText("6-digit code")).toHaveValue("");
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not leave the page when the session was not raised", async () => {
    challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal2" },
      error: null,
    });
    render(<TwoStepClient next="/dashboard" />);
    await enterCode();
    expect(await screen.findByRole("alert")).toHaveTextContent("did not finish");
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Verify code" })).toBeEnabled();
  });

  it("stops waiting and says so when the check never answers", async () => {
    challengeAndVerify.mockReturnValue(new Promise(() => {}));
    render(<TwoStepClient next="/dashboard" />);
    const input = await screen.findByLabelText("6-digit code");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not verify that code");
    expect(screen.getByRole("button", { name: "Verify code" })).toBeEnabled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("says the code could not be checked, not that it was wrong, when Auth is unreachable", async () => {
    challengeAndVerify.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    render(<TwoStepClient next="/dashboard" />);
    await enterCode();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify that code");
    expect(screen.getByLabelText("6-digit code")).toHaveValue("123456");
    expect(replace).not.toHaveBeenCalled();
  });

  it("asks the member to wait after too many attempts", async () => {
    challengeAndVerify.mockResolvedValue({
      data: null,
      error: { message: "Too many requests", status: 429, code: "over_request_rate_limit" },
    });
    render(<TwoStepClient next="/dashboard" />);
    await enterCode();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
  });

  it("offers to try again, never setup, when the app list cannot be read", async () => {
    listFactors.mockResolvedValueOnce({ data: null, error: { message: "offline", status: 0 } });
    render(<TwoStepClient next="/dashboard" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByRole("button", { name: "Set up authenticator app" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("6-digit code")).toBeInTheDocument();
    expect(listFactors).toHaveBeenCalledTimes(2);
  });

  it("shows the code box at once when the page already knows the verified app", async () => {
    listFactors.mockReturnValue(new Promise(() => {}));
    challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal2", nextLevel: "aal2" },
      error: null,
    });
    render(<TwoStepClient next="/dashboard" verifiedFactorId="factor-9" />);
    expect(screen.getByLabelText("6-digit code")).toBeInTheDocument();
    expect(listFactors).not.toHaveBeenCalled();
    await enterCode();
    expect(challengeAndVerify).toHaveBeenCalledWith({ factorId: "factor-9", code: "123456" });
  });

  it("stops the spinner within a few seconds when the app list never answers", async () => {
    vi.useFakeTimers();
    listFactors.mockReturnValue(new Promise(() => {}));
    render(<TwoStepClient next="/dashboard" />);
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
