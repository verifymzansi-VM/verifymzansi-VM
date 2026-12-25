import { describe, expect, it } from "vitest";
import { emailHistoryDetail } from "./email-history-detail";

const ID = "11111111-1111-4111-8111-111111111111";

describe("emailHistoryDetail", () => {
  it("names the business, the check and what changed, and links to the check", () => {
    expect(
      emailHistoryDetail({
        template: "business_check_update",
        post_id: ID,
        post_title: "Joe's Plumbing",
        check_kind: "seen",
        check_outcome: "approved",
      })
    ).toEqual({
      title: "Viewed badge update",
      about: "Joe's Plumbing · Approved",
      href: `/dashboard/businesses/${ID}/verification?check=seen`,
    });
  });

  it("names the post for a post email and links to My posts", () => {
    expect(
      emailHistoryDetail({ template: "post_expiry_reminder", post_id: ID, post_title: "Couch" })
    ).toEqual({ title: "Post ending soon", about: "Couch", href: "/dashboard/listings" });
  });

  it("falls back to a readable kind when the database sends no details", () => {
    expect(emailHistoryDetail({ template: "business_check_update" })).toEqual({
      title: "Update about a business or badge review",
    });
    expect(emailHistoryDetail({ template: "slot_renewal_reminder" })).toEqual({
      title: "Slot renewal reminder",
    });
    expect(emailHistoryDetail(undefined)).toEqual({ title: "Account email" });
  });

  it("never links a deleted post", () => {
    expect(
      emailHistoryDetail({ template: "post_deleted", post_id: ID, post_title: "Old couch" })
    ).toEqual({ title: "Post deleted", about: "Old couch" });
  });
});
