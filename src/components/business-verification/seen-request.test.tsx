import { afterEach, expect, it, vi } from "vitest";
import { nextBookableDay } from "@/test/bookable-day";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { isBookable } from "@/lib/business-verification/seen";
import { SeenRequest, BookingStatus, VisitAlert } from "./seen-request";
import { SeenPanel } from "@/components/admin/business-verification/seen-panel";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));
const tomorrow = nextBookableDay();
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
it("allows bookings up to exactly 30 days ahead", () => {
  const now = Date.parse("2026-12-01T08:00:00.000Z");
  expect(isBookable("2026-12-31T08:00:00.000Z", now)).toBe(true);
  expect(isBookable("2026-12-31T09:00:00.000Z", now)).toBe(false);
});
it("submits one South African hour without typing and resets the hour when the date changes", async () => {
  const body = mock(),
    done = vi.fn();
  render(<SeenRequest businessId="a" area={area} onBooked={done} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("radio", { name: /In-person visit/ })).toBeNull();
  const [day, time] = screen.getAllByRole("combobox");
  expect(time).toBeDisabled();
  fireEvent.change(day, { target: { value: tomorrow } });
  fireEvent.change(time, { target: { value: hour } });
  expect(time).toHaveDisplayValue("10:00 – 11:00");
  expect(screen.getByRole("option", { name: "16:00 – 17:00" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "09:00 – 10:00" })).toBeNull();
  expect(screen.queryByRole("option", { name: "17:00 – 18:00" })).toBeNull();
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
      seen={{ method: "video", slots: [hour], lines: ["+27810000001", "+27810000002"] }}
      ownerLegalName={null}
      blocked={false}
      onDone={done}
    />
  );
  fireEvent.change(screen.getByLabelText(/Call from/), { target: { value: "+27810000002" } });
  expect(screen.getByText(/WhatsApp from 081 000 0002/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Accept requested hour" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toEqual({
    action: "schedule",
    expectedUpdatedAt: "v1",
    scheduledFor: hour,
    callerPhone: "+27810000002",
  });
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

it("disables an occupied hour but leaves the next hour open", () => {
  render(<SeenRequest businessId="b" onBooked={vi.fn()} area={{ ...area, unavailable: [hour] }} />);
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: tomorrow } });
  expect(screen.getByRole("option", { name: /10:00.*Unavailable/ })).toBeDisabled();
  expect(screen.getByRole("option", { name: "11:00 – 12:00" })).toBeEnabled();
});
it("stops the call on a selfie mismatch and never asks for ID", async () => {
  const body = mock(),
    done = vi.fn();
  render(
    <SeenPanel
      caseId="b"
      viewerId="a"
      updatedAt="v"
      ownerLegalName={null}
      blocked={false}
      onDone={done}
      seen={{
        method: "video",
        assignedTo: "a",
        callPhone: "+27821112222",
        scheduledFor: new Date(Date.now() - 60000).toISOString(),
      }}
    />
  );
  const same = screen.getByRole("button", { name: "Same person" });
  expect(same).toBeDisabled();
  fireEvent.load(screen.getByAltText("Private account selfie"));
  expect(screen.getByRole("link", { name: /WhatsApp/ })).toHaveAttribute(
    "href",
    "https://wa.me/27821112222"
  );
  await waitFor(() => expect(same).toBeEnabled());
  fireEvent.click(same);
  expect(screen.getByRole("button", { name: "Send for final review" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Different person" }));
  expect(screen.queryByRole("button", { name: "Send for final review" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Report mismatch" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(body()).toMatchObject({ identityConfirmed: false, outcome: "not_confirmed" });
});

it("shows the official number on a confirmed video call only", () => {
  const item = { id: "c", seenScheduledFor: hour, callerPhone: "+27810000001" };
  const { rerender } = render(
    <BookingStatus businessId="b" item={{ ...item, seenMethod: "video" }} onDone={vi.fn()} />
  );
  expect(screen.getByText("081 000 0001")).toBeVisible();
  expect(screen.getByText(/VerifyMzansi will call from/)).toBeVisible();
  rerender(
    <BookingStatus businessId="b" item={{ ...item, seenMethod: "visit" }} onDone={vi.fn()} />
  );
  expect(screen.queryByText("081 000 0001")).toBeNull();
});

it("lets a senior reviewer register a team number in local format", async () => {
  const body = mock();
  render(
    <SeenPanel
      caseId="b"
      viewerId="c"
      updatedAt="v1"
      canManageLines
      seen={{ method: "video", slots: [hour], lines: [] }}
      ownerLegalName={null}
      blocked={false}
      onDone={vi.fn()}
    />
  );
  expect(screen.queryByRole("button", { name: "Accept requested hour" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Team WhatsApp number"), {
    target: { value: "081 000 0001" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  expect(await screen.findByText("Number saved.")).toBeVisible();
  expect(body()).toEqual({ action: "line", phone: "+27810000001", enabled: true });
});
