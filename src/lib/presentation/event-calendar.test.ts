import { expect, it } from "vitest";
import { buildEventCalendarUrl } from "./event-facts";

it.each([
  ["2026-12-30T22:30:00Z", null, "20261231T215900Z"],
  ["2026-12-31T21:59:00Z", null, "20261231T220000Z"],
  ["2026-12-31T19:00:00Z", "2026-12-31T22:30:00Z", "20261231T223000Z"],
])("uses the published SAST end for %s ending %s", (start_date, end_date, expected) => {
  const url = buildEventCalendarUrl({
    title: "Concert",
    description: null,
    location: [],
    start_date,
    end_date,
  });
  expect(new URL(url!).searchParams.get("dates")?.split("/")[1]).toBe(expected);
});
