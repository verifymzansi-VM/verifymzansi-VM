import { describe, expect, it } from "vitest";
import { validatePromotionForm, ticketTierProblem } from "./promotion-form";

describe("promotion-form helpers", () => {
  it("treats a same-day end without time as the SAST evening, and rejects an explicit equal end", () => {
    const input = {
      priceZar: "0",
      startDate: "2026-03-19T18:00",
      endDate: "2026-03-19",
      contactMethods: ["form"],
    };
    expect(validatePromotionForm(input)).toEqual({});
    expect(validatePromotionForm({ ...input, endDate: input.startDate }).end_date).toMatch(/after/);
  });

  it("checks ticket names and amounts before media upload", () => {
    expect(ticketTierProblem([{ name: " ", price_cents: 50 }])).toMatch(/name/);
    expect(ticketTierProblem([{ name: "VIP", price_cents: -1 }])).toMatch(/price/);
    expect(ticketTierProblem([{ name: "VIP", price_cents: 1550 }])).toBeUndefined();
  });

  it("rejects prices with more than two decimal places", () => {
    expect(
      validatePromotionForm({
        priceZar: "99.999",
        startDate: "",
        endDate: "",
        contactMethods: ["call"],
      })
    ).toEqual({
      price_zar: "Price can have at most 2 decimal places.",
    });
  });

  it("rejects an end date before the start date", () => {
    expect(
      validatePromotionForm({
        priceZar: "",
        startDate: "2026-03-20",
        endDate: "2026-03-19",
        contactMethods: ["call"],
      })
    ).toEqual({
      end_date: "End date must be on or after the start date.",
    });
  });
});
