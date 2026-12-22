import { describe, expect, it } from "vitest";
import { isUntouchedForm, withFormWork } from "./form-work";

const blank = {
  title: "",
  category: "",
  details: {} as Record<string, unknown>,
  priceMode: "amount",
  price: "",
  province: "",
  city: "",
};
const saved = {
  ...blank,
  title: "Saved",
  category: "phones",
  details: { brand: "Apple", colour: "Black" } as Record<string, unknown>,
  priceMode: "on_request",
  province: "Limpopo",
  city: "Polokwane",
};
const linked = [
  ["category", "details"],
  ["priceMode", "price"],
  ["province", "city"],
] as const;
const autofilled = { province: ["Gauteng"], city: ["Johannesburg"] };
const form = (changes: Partial<typeof blank>) => ({
  blank,
  data: { ...blank, ...changes },
  autofilled,
});

describe("isUntouchedForm", () => {
  it("ignores what the form filled in itself, not what the poster chose", () => {
    expect(isUntouchedForm(form({}))).toBe(true);
    expect(isUntouchedForm(form({ province: "Gauteng", city: "Johannesburg" }))).toBe(true);
    expect(isUntouchedForm(form({ province: "Limpopo" }))).toBe(false);
    expect(isUntouchedForm(form({ title: "A" }))).toBe(false);
  });
});

describe("withFormWork", () => {
  it("returns the draft as it is over an untouched form", () => {
    expect(withFormWork(saved, form({ province: "Gauteng" }), linked)).toEqual(saved);
  });

  it("keeps typed text and takes the rest from the draft", () => {
    expect(withFormWork(saved, form({ title: "Typed" }), linked)).toEqual({
      ...saved,
      title: "Typed",
    });
  });

  it("a different category brings its own details, never the draft's", () => {
    const merged = withFormWork(
      saved,
      form({ category: "vehicles", details: { make: "Toyota" } }),
      linked
    );
    expect(merged).toMatchObject({ title: "Saved", category: "vehicles" });
    expect(merged.details).toEqual({ make: "Toyota" });
  });

  it("the same category keeps the draft's details under the filled-in ones", () => {
    const merged = withFormWork(
      saved,
      form({ category: "phones", details: { brand: "Samsung", colour: "" } }),
      linked
    );
    expect(merged.details).toEqual({ brand: "Samsung", colour: "Black" });
  });

  it("a typed price brings its price choice along", () => {
    expect(withFormWork(saved, form({ price: "500" }), linked)).toMatchObject({
      priceMode: "amount",
      price: "500",
    });
  });
});
