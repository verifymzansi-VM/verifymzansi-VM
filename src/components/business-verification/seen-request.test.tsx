import { afterEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SeenRequest, BookingStatus, VisitAlert } from "./seen-request";
import { SeenPanel } from "@/components/admin/business-verification/seen-panel";
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const hour = tomorrow + "T08:00:00.000Z";
const area = { city: "Durban", available: false, address: "1 Test Street", alert: false };
const mock = () => {
  const submit = vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    json: async () => ({ ok: true }),
  }));
  vi.stubGlobal("fetch", submit);
  return () => JSON.parse(String(submit.mock.calls[0][1].body));
};
afterEach(() => vi.unstubAllGlobals());
it("submits one South African hour without typing and resets the hour when the date changes", async () => {
  const body = mock(),
    done = vi.fn();
  render(<SeenRequest businessId="a" area={area} onBooked={done} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("radio", { name: /In-person visit/ })).toBeDisabled();
  const [day, time] = screen.getAllByRole("combobox");
  expect(time).toBeDisabled();
  fireEvent.change(day, { target: { value: tomorrow } });
  fireEvent.change(time, { target: { value: hour } });
  expect(time).toHaveDisplayValue("10:00 – 11:00");
  fireEvent.change(day, { target: { value: "" } });
  expect(time).toHaveValue("");
  fireEvent.change(day, { target: { value: tomorrow } });
  fireEvent.change(time, { target: { value: hour } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Book my check" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toEqual({ method: "video", slots: [hour], consentScreenshots: true });
});
it("allows a city alert without a video booking", async () => {
  const body = mock(),
    done = vi.fn();
  render(<VisitAlert area={area} businessId="b" onDone={done} />);
  fireEvent.click(screen.getByRole("button", { name: /Notify me/ }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toEqual({ action: "alert", enabled: true });
});
it("confirms the exact requested hour in one action", async () => {
  const body = mock(),
    done = vi.fn();
  render(
    <SeenPanel
      caseId="b"
      viewerId="c"
      updatedAt="v1"
      seen={{ method: "video", slots: [hour] }}
      ownerLegalName={null}
      blocked={false}
      onDone={done}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Accept requested hour" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toEqual({ action: "schedule", expectedUpdatedAt: "v1", scheduledFor: hour });
});
it("binds the response to the proposal version, with no client-supplied time", async () => {
  const body = mock(),
    done = vi.fn();
  render(
    <BookingStatus
      businessId="b"
      onDone={done}
      item={{ id: "c", proposedFor: hour, updatedAt: "v2" }}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Accept this time" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toEqual({ action: "respond", caseId: "c", expectedUpdatedAt: "v2", accept: true });
});
