import { describe, it, expect } from "vitest";
import { getFocalPositionStyle, getProgressWidthStyle } from "@/lib/utils/media-position-classes";

describe("getFocalPositionStyle", () => {
  it("returns undefined when focalX is null", () => {
    expect(getFocalPositionStyle(null, 0.5)).toBeUndefined();
  });

  it("returns undefined when focalY is null", () => {
    expect(getFocalPositionStyle(0.5, null)).toBeUndefined();
  });

  it("returns undefined when both are undefined", () => {
    expect(getFocalPositionStyle()).toBeUndefined();
  });

  it("returns CSS custom properties with 50%/50% for normal 0.5/0.5 values", () => {
    expect(getFocalPositionStyle(0.5, 0.5)).toEqual({
      "--focal-pos-x": "50%",
      "--focal-pos-y": "50%",
    });
  });

  it("returns 0%/0% for 0/0 values", () => {
    expect(getFocalPositionStyle(0, 0)).toEqual({
      "--focal-pos-x": "0%",
      "--focal-pos-y": "0%",
    });
  });

  it("returns 100%/100% for 1/1 values", () => {
    expect(getFocalPositionStyle(1, 1)).toEqual({
      "--focal-pos-x": "100%",
      "--focal-pos-y": "100%",
    });
  });

  it("clamps at 100% when value exceeds 1", () => {
    expect(getFocalPositionStyle(1.5, 1.5)).toEqual({
      "--focal-pos-x": "100%",
      "--focal-pos-y": "100%",
    });
  });

  it("clamps at 0% when value is negative", () => {
    expect(getFocalPositionStyle(-0.5, -0.5)).toEqual({
      "--focal-pos-x": "0%",
      "--focal-pos-y": "0%",
    });
  });

  it("falls back to 50% when value is Infinity", () => {
    expect(getFocalPositionStyle(Infinity, Infinity)).toEqual({
      "--focal-pos-x": "50%",
      "--focal-pos-y": "50%",
    });
  });

  it("falls back to 50% when value is NaN", () => {
    expect(getFocalPositionStyle(NaN, NaN)).toEqual({
      "--focal-pos-x": "50%",
      "--focal-pos-y": "50%",
    });
  });
});

describe("getProgressWidthStyle", () => {
  it("returns 0% width when progress is undefined", () => {
    expect(getProgressWidthStyle()).toEqual({ width: "0%" });
  });

  it("rounds fractional progress values before clamping", () => {
    expect(getProgressWidthStyle(0.5)).toEqual({ width: "1%" });
  });

  it("returns 50% width for 50", () => {
    expect(getProgressWidthStyle(50)).toEqual({ width: "50%" });
  });

  it("clamps at 100% when progress exceeds 100", () => {
    expect(getProgressWidthStyle(150)).toEqual({ width: "100%" });
  });

  it("clamps at 0% when progress is negative", () => {
    expect(getProgressWidthStyle(-20)).toEqual({ width: "0%" });
  });
});
