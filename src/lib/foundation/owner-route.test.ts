import { describe, expect, it, vi } from "vitest";
import { FoundationAccountContextError } from "./account-context";
import { memberSecondStepRefusal, thrownMemberSecondStep } from "./owner-route";

vi.mock("server-only", () => ({}));

describe("member second sign-in step refusals", () => {
  const refusal = (details: string) => ({ code: "42501", message: "refused", details });

  it("reads the step from a database error, an account read or a wrapping error's cause", () => {
    expect(thrownMemberSecondStep(refusal("second_step_required"))).toBe("code");
    expect(thrownMemberSecondStep(refusal("second_step_setup_required"))).toBe("setup");
    expect(thrownMemberSecondStep(new FoundationAccountContextError("forbidden", "setup"))).toBe(
      "setup"
    );
    expect(
      thrownMemberSecondStep(new Error("wrapped", { cause: refusal("second_step_required") }))
    ).toBe("code");
  });

  it("ignores other refusals and the same reason with another code", () => {
    expect(thrownMemberSecondStep(refusal("recent_sign_in_required"))).toBeNull();
    expect(
      thrownMemberSecondStep({ ...refusal("second_step_required"), code: "PT409" })
    ).toBeNull();
    expect(thrownMemberSecondStep(new FoundationAccountContextError("forbidden"))).toBeNull();
    expect(thrownMemberSecondStep(null)).toBeNull();
    expect(thrownMemberSecondStep("second_step_required")).toBeNull();
  });

  it("answers 403 with the two-step page for the member's screen", () => {
    expect(memberSecondStepRefusal("code")).toEqual({
      status: 403,
      error: "Enter the code from your authenticator app to continue.",
      reason: "second_step_required",
      code: "second_step_required",
      redirectUrl: "/account/two-step?next=%2Fdashboard",
    });
    expect(memberSecondStepRefusal("setup").redirectUrl).toBe(
      "/account/two-step?next=%2Fdashboard&setup=1"
    );
  });
});
