import { beforeEach, describe, expect, it, vi } from "vitest";

// Roadmap M2.8: the engagement and analytics beacons called database commands
// that the live backend does not have. They now answer 204 and touch nothing.
// The view and like routes store views and likes on the live backend
// (20261119172135_post_views_and_likes.sql), and so does the Performance page
// events route (20261121100028_post_performance_stats.sql); they are tested in
// src/app/api/engagement/engagement-routes.test.ts.
const { databaseClient } = vi.hoisted(() => ({ databaseClient: vi.fn() }));

vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: databaseClient,
}));
vi.mock("@/lib/foundation/service-api", () => ({ createFoundationServiceApi: databaseClient }));

import { POST as postVisit } from "@/app/api/analytics/visit/route";
import { POST as postShare } from "@/app/api/engagement/share/route";

const routes = [
  ["/api/analytics/visit", postVisit],
  ["/api/engagement/share", postShare],
] as const;

describe.each(routes)("POST %s", (_path, post) => {
  beforeEach(() => {
    databaseClient.mockReset();
  });

  it("answers 204 with no body, no cookie and no database client", async () => {
    const response = post();

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(databaseClient).not.toHaveBeenCalled();
  });

  it("takes no request, so it cannot read or store what a visitor sends", () => {
    expect(post.length).toBe(0);
  });
});
