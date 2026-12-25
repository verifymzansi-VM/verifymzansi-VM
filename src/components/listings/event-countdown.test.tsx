import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EventCountdownPanel } from "./event-countdown";

const remaining = ((7 * 24 + 4) * 3600 + 57 * 60 + 47) * 1000;

describe("EventCountdownPanel", () => {
  it("says what it counts down to and reads as one sentence", () => {
    const { container } = render(
      <EventCountdownPanel remaining={remaining} phase="upcoming" calendarUrl="https://cal.test/" />
    );
    expect(screen.getByText("Event starts in")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("7 days 4 hours 57 minutes");
    expect([...container.querySelectorAll(".font-display")].map((n) => n.textContent)).toEqual([
      "07",
      "04",
      "57",
      "47",
    ]);
    expect(screen.getByRole("link", { name: "Add to calendar" })).toHaveAttribute(
      "href",
      "https://cal.test/"
    );
  });

  it("counts to the end while the event is on, without a missing calendar link", () => {
    render(<EventCountdownPanel remaining={remaining} phase="ongoing" calendarUrl={null} />);
    expect(screen.getByText("Event ends in")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows nothing once the time has passed", () => {
    const { container } = render(
      <EventCountdownPanel remaining={0} phase="upcoming" calendarUrl={null} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
