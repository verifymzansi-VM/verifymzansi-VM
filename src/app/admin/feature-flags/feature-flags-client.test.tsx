import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchStaffEvidence, refresh, toast } = vi.hoisted(() => ({
  fetchStaffEvidence: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/auth/staff-evidence-fetch", () => ({ fetchStaffEvidence }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

import { FeatureFlagsClient } from "./feature-flags-client";

const flag = {
  id: "11111111-1111-4111-8111-111111111111",
  key: "kyc_evidence_desk",
  enabled: false,
  mode: "off" as const,
  rollout_percent: 0,
  allowlist_roles: [],
  description: "Evidence desk",
  revision: 3,
  updated_at: "2026-12-01T08:00:00.000Z",
  updated_reason: null,
};
const flip = () =>
  fireEvent.click(screen.getByRole("switch", { name: "Toggle kyc_evidence_desk" }));

describe("FeatureFlagsClient", () => {
  beforeEach(() => vi.clearAllMocks());

  it("switches only after a confirmation with a reason, and keeps Advanced in step", async () => {
    fetchStaffEvidence.mockResolvedValue(
      Response.json({
        success: true,
        flag: { ...flag, enabled: true, mode: "on", rollout_percent: 100, revision: 4 },
      })
    );
    render(<FeatureFlagsClient initialFlags={[flag]} />);
    flip();
    const confirm = screen.getByRole("button", { name: "Turn on" });
    expect(confirm).toBeDisabled();
    expect(fetchStaffEvidence).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for change (required)"), {
      target: { value: "Ready for everyone" },
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(fetchStaffEvidence.mock.calls[0][1].body)).toEqual({
      key: "kyc_evidence_desk",
      enabled: true,
      reason: "Ready for everyone",
      expectedRevision: 3,
    });
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByLabelText("Rollout mode")).toHaveValue("on");
  });

  it("changes nothing when the switch is cancelled", () => {
    render(<FeatureFlagsClient initialFlags={[flag]} />);
    flip();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchStaffEvidence).not.toHaveBeenCalled();
    expect(screen.getByRole("switch")).not.toBeChecked();
  });

  it("offers the governor in the role list", () => {
    render(<FeatureFlagsClient initialFlags={[{ ...flag, enabled: true, mode: "allowlist" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByRole("checkbox", { name: "Governor" })).toBeInTheDocument();
  });
});
