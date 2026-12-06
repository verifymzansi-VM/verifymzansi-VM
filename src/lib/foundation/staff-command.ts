import { z } from "zod";
import type { FoundationRefusal } from "./owner-route";
export class FoundationStaffCommandError extends Error {
  override name = "FoundationStaffCommandError";
  constructor(
    readonly status: number,
    message: string,
    readonly mfaRequired = false
  ) {
    super(message);
  }
}
import { hasDatabaseReason, isStaffSecondFactorRefusal } from "./error-reasons";
import { HELD_VIDEO_MESSAGES } from "../media/video-copies";
export async function settleStaffCommand<T>(
  result: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>,
  schema: z.ZodType<T>
): Promise<T> {
  const { data, error } = await result;
  if (error) {
    if (error.code === "42501") {
      const mfa = isStaffSecondFactorRefusal(error);
      throw new FoundationStaffCommandError(
        403,
        mfa
          ? "Verify your authenticator again, then reload the queue."
          : "Staff access or the claim changed. Reload the queue before continuing.",
        mfa
      );
    }
    // A ban, suspension or emergency containment of a person who holds an
    // active admin role (20261125174942_end_admin_role_before_restriction.sql).
    // Governors see it too, so it says who ends the role, not "end it".
    if (error.code === "PT409" && hasDatabaseReason(error, "subject_is_admin"))
      throw new FoundationStaffCommandError(
        409,
        "This person holds an admin role. An admin must propose ending it and another admin approve that before you try again."
      );
    // Approving a post whose video the server still converts
    // (20261201160000_video_copy_retries.sql): it waits, like YouTube's processing.
    if (error.code === "PT409" && hasDatabaseReason(error, "video_processing"))
      throw new FoundationStaffCommandError(409, HELD_VIDEO_MESSAGES.processing);
    // Approving a post that no plan or free week can fund any more.
    if (error.code === "PT402")
      throw new FoundationStaffCommandError(
        409,
        "No plan or free week is left to fund this post. Reject it with a reason, or ask the member to choose a plan."
      );
    throw new FoundationStaffCommandError(
      error.code === "PT409"
        ? 409
        : error.code === "PT429"
          ? 429
          : error.code === "22023"
            ? 422
            : 503,
      error.code === "PT429"
        ? "The queue limit has been reached. Reload the queue."
        : "The item could not be confirmed. Reload the queue before continuing."
    );
  }
  try {
    return schema.parse(data);
  } catch {
    throw new FoundationStaffCommandError(
      503,
      "The response could not be confirmed. Reload the queue before continuing."
    );
  }
}
export function staffCommandRefusal(error: unknown): FoundationRefusal | null {
  if (error instanceof z.ZodError)
    return {
      status: 422,
      error: "Reload the queue and check the decision details.",
      reason: "invalid_staff_command",
    };
  if (!(error instanceof FoundationStaffCommandError)) return null;
  return {
    status: error.status,
    error: error.message,
    reason: error.mfaRequired ? "staff_mfa_required" : "staff_command_refused",
    ...(error.mfaRequired ? { redirectUrl: "/staff/two-step", code: "step_up_required" } : {}),
  };
}
