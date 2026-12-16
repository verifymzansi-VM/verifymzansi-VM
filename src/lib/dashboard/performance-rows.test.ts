import { describe, expect, it } from "vitest";
import { oneDecimal, perPostRows, timesLabel, type PerPostRow } from "./performance-rows";

const row = (key: string): PerPostRow => ({
  key,
  title: key,
  area: "Mzansi Market",
  appearances: 1,
  opens: 2,
  views: 1,
  contacts: 0,
  saves: 0,
  shares: 0,
});
const live = (id: string) => ({ id, title: id, area: "Tourism & Events" });

describe("perPostRows", () => {
  it("lists every live post, adding the ones with no activity", () => {
    const { rows, cutShort } = perPostRows([row("a"), row("b")], [live("a"), live("venue")]);
    expect(cutShort).toBe(false);
    expect(rows.map((r) => r.key)).toEqual(["a", "b", "venue"]);
    expect(rows[2]).toMatchObject({ opens: 0, views: 0, appearances: 0 });
  });

  it("adds no false zeros when the older read stopped at 10 posts", () => {
    const ten = Array.from({ length: 10 }, (_, i) => row(`p${i}`));
    const { rows, cutShort } = perPostRows(ten, [live("p0"), live("venue")]);
    expect(cutShort).toBe(true);
    expect(rows).toHaveLength(10);
  });

  it("is not cut short when every live post is already listed", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => row(`p${i}`));
    expect(
      perPostRows(
        eleven,
        eleven.map((r) => live(r.key))
      ).cutShort
    ).toBe(false);
  });
});

describe("wording", () => {
  it("says 1 time and 2 times, and shows one decimal with a point", () => {
    expect(timesLabel(1)).toBe("time");
    expect(timesLabel(0)).toBe("times");
    expect(timesLabel(2)).toBe("times");
    expect(oneDecimal(6.1)).toBe("6.1");
    expect(oneDecimal(6)).toBe("6.0");
  });
});
