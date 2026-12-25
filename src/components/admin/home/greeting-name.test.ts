import { describe, expect, it } from "vitest";
import { greetingName } from "./greeting-name";

describe("greetingName", () => {
  it("takes the first word of the first name that is filled in", () => {
    expect(greetingName(["  ", null, "Thandi Example", "Other"])).toBe("Thandi");
  });

  it.each([
    ["THANDI", "Thandi"],
    ["thandi", "Thandi"],
    ["ANNE-MARIE", "Anne-Marie"],
    ["McKenzie", "McKenzie"],
  ])("shows %s as %s", (typed, shown) => {
    expect(greetingName([typed])).toBe(shown);
  });

  it("gives nothing when no name is known", () => {
    expect(greetingName([undefined, null, ""])).toBeNull();
  });
});
