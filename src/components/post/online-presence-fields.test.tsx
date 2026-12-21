import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OnlinePresenceFields } from "./online-presence-fields";

const values = {
  website: "",
  mapDirections: "",
  socialFacebook: "",
  socialYoutube: "",
  socialTiktok: "",
  socialInstagram: "",
  socialTwitter: "",
};
function startLocation() {
  const getCurrentPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
  const onChange = vi.fn();
  const view = render(<OnlinePresenceFields values={values} onChange={onChange} />);
  expect(getCurrentPosition).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
  const [success, failure] = getCurrentPosition.mock.calls[0];
  return {
    ...view,
    onChange,
    success: () =>
      act(() => success({ coords: { latitude: -29.8587, longitude: 31.0218, accuracy: 8.2 } })),
    failure: () => act(() => failure()),
  };
}
afterEach(() => vi.unstubAllGlobals());
it("publishes a Maps pin only after a deliberate location request", () => {
  const { success, onChange } = startLocation();
  success();
  expect(onChange).toHaveBeenCalledWith(
    "mapDirections",
    "https://www.google.com/maps/search/?api=1&query=-29.858700%2C31.021800"
  );
  expect(screen.getByText(/Estimated accuracy 9 m/)).toBeInTheDocument();
});
it("keeps a manually chosen pin when a GPS result arrives late", () => {
  const { success, onChange } = startLocation();
  fireEvent.change(screen.getByPlaceholderText(/maps.app.goo.gl/), {
    target: { value: "https://maps.app.goo.gl/venue" },
  });
  success();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith("mapDirections", "https://maps.app.goo.gl/venue");
});
it("preserves the manual option when permission is denied", () => {
  const { failure, onChange } = startLocation();
  failure();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByText(/Location unavailable/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open Maps" })).toHaveAttribute(
    "href",
    "https://www.google.com/maps"
  );
});

it("discards GPS results when the location step has been left", () => {
  const { success, onChange, unmount } = startLocation();
  unmount();
  success();
  expect(onChange).not.toHaveBeenCalled();
});

it("offers the manual fallback when a device blocks access before requesting a position", () => {
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition() {
        throw new Error("Unavailable");
      },
    },
  });
  const onChange = vi.fn();
  render(<OnlinePresenceFields values={values} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByText(/Location unavailable/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Use my location" })).toBeEnabled();
});
