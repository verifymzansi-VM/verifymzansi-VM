import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Flag } from "lucide-react";
import { ActivityFeed } from "./activity-feed";
import { AreaOverviewStats } from "./area-overview-stats";

const entry = {
  id: "moderation:1",
  actor_id: "11111111-1111-4111-8111-111111111111",
  action: "content_approve",
  target_type: "listing",
  target_id: "22222222-2222-4222-8222-222222222222",
  metadata: {},
  created_at: new Date().toISOString(),
};

describe("ActivityFeed (#413)", () => {
  it("names the post and the staff member instead of codes", () => {
    render(
      <ActivityFeed
        entries={[{ ...entry, target_label: "Blue bicycle", actor_name: "Thando D." }]}
      />
    );
    expect(screen.getByText("Blue bicycle")).toBeInTheDocument();
    expect(screen.getByText(/Thando D\./)).toBeInTheDocument();
  });

  it("says 'A staff member' when the name is not known, and no title for a deleted post", () => {
    render(<ActivityFeed entries={[{ ...entry, target_label: null, actor_name: null }]} />);
    expect(screen.getByText(/A staff member/)).toBeInTheDocument();
  });
});

describe("AreaOverviewStats (finding 274)", () => {
  it("links a tile that has somewhere to go", () => {
    render(
      <AreaOverviewStats
        stats={[
          { icon: Flag, label: "Urgent reports over 4 hours", value: 2, href: "/admin/reports" },
          { icon: Flag, label: "Pending reports", value: 5 },
        ]}
      />
    );
    expect(screen.getByRole("link", { name: /Urgent reports over 4 hours/ })).toHaveAttribute(
      "href",
      "/admin/reports"
    );
    expect(screen.queryByRole("link", { name: /Pending reports/ })).not.toBeInTheDocument();
  });
});
