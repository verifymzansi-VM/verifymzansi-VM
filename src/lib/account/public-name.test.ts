import { describe, expect, it } from "vitest";

import { publicPersonName, withPublicName } from "./public-name";

describe("publicPersonName", () => {
  it.each([
    ["Thando Dlamini", "T. Dlamini"],
    ["  Thando   Sipho   Dlamini ", "T. Dlamini"],
    ["thando dlamini", "T. dlamini"],
    ["René du Plessis", "R. du Plessis"],
    ["Pieter van der Merwe", "P. van der Merwe"],
    ["Anna De Klerk", "A. De Klerk"],
    ["Van Wyk", "V. Wyk"],
    ["Élise Botha", "É. Botha"],
    ["Thando", "Thando"],
    ["Thando D.", "Thando D."],
    ["T. Dlamini", "T. Dlamini"],
  ])("shows %s as %s", (input, expected) => {
    expect(publicPersonName(input)).toBe(expected);
  });

  it("returns null for empty names", () => {
    expect(publicPersonName("")).toBeNull();
    expect(publicPersonName(null)).toBeNull();
  });

  it("rewrites only the display name of a profile row", () => {
    expect(withPublicName({ display_name: "Thando Dlamini", user_id: "u1" })).toEqual({
      display_name: "T. Dlamini",
      user_id: "u1",
    });
    expect(withPublicName(null)).toBeNull();
  });
});
