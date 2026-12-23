import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { AdminRealtimeRefresh } from "./admin-realtime-refresh";

const realtimeOptions: Array<Record<string, unknown>> = [];
const mockRefresh = vi.fn();
const nav = vi.hoisted(() => ({ pathname: "/admin/dsar", search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

vi.mock("@/hooks/use-realtime", () => ({
  useRealtime: (options: Record<string, unknown>) => {
    realtimeOptions.push(options);
  },
}));

const check = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown) => async () => Response.json(body, { status });
const FRESH = { role: "admin", recentCode: true };
const OLDER = { role: "admin", recentCode: false };

function open(pathname: string, search = "") {
  nav.pathname = pathname;
  nav.search = search;
  window.history.replaceState(null, "", pathname + (search ? `?${search}` : ""));
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const comeBack = () =>
  act(async () => {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
  });
const notice = () => screen.getByRole("status");

beforeEach(() => {
  vi.useFakeTimers();
  mockRefresh.mockReset();
  check.mockReset().mockImplementation(answer(200, FRESH));
  vi.stubGlobal("fetch", check);
  realtimeOptions.length = 0;
  open("/admin/dsar");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("AdminRealtimeRefresh", () => {
  const notify = (href: string) => {
    const onEvent = realtimeOptions.at(-1)?.onEvent as (payload: Record<string, unknown>) => void;
    onEvent({ eventType: "INSERT", new: { href } });
  };

  it("listens only to the viewer's own notifications, never to queue tables", () => {
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);

    expect(realtimeOptions[0]).toMatchObject({
      table: "notifications",
      event: "INSERT",
      filterColumn: "user_id",
      filterValue: "staff-1",
      enabled: true,
    });
  });

  it("refreshes for an admin notification, after the minimum gap", async () => {
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);

    notify("/admin/moderation");

    // The page was rendered moments ago, so the refresh waits out the minimum gap.
    await advance(9_999);
    expect(mockRefresh).not.toHaveBeenCalled();
    await advance(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("ignores notifications that are not about admin work", async () => {
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(60_000);
    notify("/dashboard/listings");
    await advance(10_000);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("merges a burst of events into one refresh, at most every 10 seconds", async () => {
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);

    await advance(60_000);
    for (let i = 0; i < 50; i++) notify("/admin/moderation");
    await advance(400);
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    await advance(2_000);
    notify("/admin/moderation");
    await advance(7_999);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it("refreshes without a notification and cleans up its fallback", async () => {
    const { unmount } = render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(30_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    await comeBack();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    await comeBack();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    await advance(210_000);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    await comeBack();
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    unmount();
    await advance(120_000);
    await comeBack();
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it("does not refresh twice when a notification overlaps the fallback", async () => {
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);

    await advance(119_800);
    notify("/admin/moderation");
    await advance(600);

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("a page that needs a newer code", () => {
  it("is left as it is, with a link to confirm that returns to the same page", async () => {
    open("/admin/dsar", "view=open&page=2");
    check.mockImplementation(answer(200, OLDER));
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    expect(notice()).toBeEmptyDOMElement();
    await advance(120_000);

    expect(mockRefresh).not.toHaveBeenCalled();
    expect(notice()).toHaveTextContent("This page has stopped updating");
    expect(screen.getByRole("link", { name: "Confirm to see this" })).toHaveAttribute(
      "href",
      `/staff/two-step?confirm=1&next=${encodeURIComponent("/admin/dsar?view=open&page=2")}`
    );
  });

  it("shows the same message when any staff access needs a code (12 hours)", async () => {
    check.mockImplementation(answer(403, { code: "mfa_required" }));
    open("/admin/moderation");
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="moderator" />);
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Confirm to see this" })).toBeVisible();
  });

  it("updates again by itself once a new code was entered in another tab", async () => {
    check.mockImplementationOnce(answer(200, OLDER));
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    await advance(30_000);
    await comeBack();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(notice()).toBeEmptyDOMElement();
  });

  it("drops the message when the person moves to another page", async () => {
    check.mockImplementation(answer(200, OLDER));
    const { rerender } = render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    expect(screen.getByRole("link")).toBeVisible();
    open("/admin/moderation");
    rerender(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    expect(notice()).toBeEmptyDOMElement();
  });

  it("does not bring an old message back with its page", async () => {
    check.mockImplementation(answer(401, { error: "Unauthorized" }));
    const page = <AdminRealtimeRefresh userId="staff-1" staffRole="admin" />;
    const { rerender } = render(page);
    await advance(120_000);
    expect(screen.getByRole("link", { name: "Sign in" })).toBeVisible();
    check.mockImplementation(answer(200, FRESH));
    for (const pathname of ["/admin/moderation", "/admin/dsar"]) {
      open(pathname);
      rerender(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    }
    expect(notice()).toBeEmptyDOMElement();
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it.each(["/admin/moderation", "/admin/moderation/preview/1", "/admin/payments/invoices/VM-1"])(
    "keeps refreshing a page that opens with an older code: %s",
    async (pathname) => {
      check.mockImplementation(answer(200, { role: "moderator", recentCode: false }));
      open(pathname);
      render(<AdminRealtimeRefresh userId="staff-1" staffRole="moderator" />);
      await advance(120_000);
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(notice()).toBeEmptyDOMElement();
    }
  );
});

describe("staff access that has ended", () => {
  it.each([
    ["signed out", 401, { error: "Unauthorized" }, "Sign in"],
    ["no longer staff", 403, { error: "Forbidden" }, "Go to your dashboard"],
    ["in another role", 200, { role: "moderator", recentCode: true }, "Go to your dashboard"],
  ])("stops for good on the page: %s", async (_name, status, body, link) => {
    check.mockImplementation(answer(status, body));
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    expect(notice()).toHaveTextContent("This page has stopped updating");
    expect(screen.getByRole("link", { name: link })).toBeVisible();
    expect(realtimeOptions.at(-1)?.enabled).toBe(false);

    const asked = check.mock.calls.length;
    await advance(600_000);
    await comeBack();
    expect(check).toHaveBeenCalledTimes(asked);
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("an answer that cannot be used", () => {
  it.each([
    ["the service is unavailable", answer(503, { error: "x" })],
    ["too many requests", answer(429, { error: "x" })],
    ["a page instead of an answer", async () => new Response("<html>", { status: 403 })],
    ["an unknown answer", answer(200, { ok: true })],
    ["no connection", () => Promise.reject(new TypeError("offline"))],
  ])("skips this refresh and tries again later: %s", async (_name, reply) => {
    check.mockImplementationOnce(reply as typeof fetch);
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(notice()).toBeEmptyDOMElement();
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not act on an answer for a page the person has left", async () => {
    let reply = (_: Response) => {};
    check.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    open("/admin/audit-log");
    await act(async () => reply(Response.json(FRESH)));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("does not act on an answer that arrives long after it was asked for", async () => {
    let reply = (_: Response) => {};
    check.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    render(<AdminRealtimeRefresh userId="staff-1" staffRole="admin" />);
    await advance(120_000);
    // The computer slept: the clock moved on, timers did not.
    vi.setSystemTime(Date.now() + 3_600_000);
    await act(async () => reply(Response.json(FRESH)));
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("work in progress", () => {
  const Field = ({ children }: { children: React.ReactNode }) => (
    <>
      {children}
      <AdminRealtimeRefresh userId="staff-1" staffRole="admin" />
    </>
  );
  const type = (value: string) => {
    const field = screen.getByLabelText("Reason");
    fireEvent.focusIn(field);
    fireEvent.input(field, { target: { value } });
  };

  it("holds the refresh while a field has unsaved typing, then catches up", async () => {
    render(
      <Field>
        <textarea aria-label="Reason" />
      </Field>
    );
    type("half a sentence");
    await advance(120_000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(notice()).toHaveTextContent("This page is waiting to update");
    type("");
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(notice()).toBeEmptyDOMElement();
  });

  it("holds the refresh while a dialog is open", async () => {
    render(<Field>{null}</Field>);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.append(dialog);
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    dialog.setAttribute("data-state", "closed");
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("updates on request, then counts what the field holds as done", async () => {
    render(
      <Field>
        <textarea aria-label="Reason" />
      </Field>
    );
    type("already saved");
    await advance(120_000);
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    await advance(0);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(notice()).toBeEmptyDOMElement();
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a tick box", <input key="a" type="checkbox" aria-label="Reason" />],
    [
      "a tick box's label",
      <label key="b">
        <input type="checkbox" aria-label="Reason" />
        Reason text
      </label>,
    ],
    [
      "a radio button",
      <span key="c">
        <input type="radio" name="r" defaultChecked aria-label="Other" />
        <input type="radio" name="r" aria-label="Reason" />
      </span>,
    ],
  ])("holds the refresh for %s, and not once it is put back", async (_name, field) => {
    render(<Field>{field}</Field>);
    const press = (element: Element) => {
      fireEvent.pointerDown(element);
      fireEvent.click(element);
    };
    const target = screen.queryByText("Reason text") ?? screen.getByLabelText("Reason");
    press(target);
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
    press(screen.queryByLabelText("Other") ?? target);
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  const list = (props: object = {}) => (
    <select aria-label="Reason" {...props}>
      <option value="">Any</option>
      <option value="a">A</option>
    </select>
  );
  it("holds the refresh for a changed list", async () => {
    render(<Field>{list()}</Field>);
    fireEvent.focusIn(screen.getByLabelText("Reason"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "a" } });
    await advance(120_000);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each([
    ["a marked filter", list({ "data-refresh-keeps": true })],
    [
      "a filter form",
      <form key="f" method="get">
        {list()}
      </form>,
    ],
  ])("does not hold for %s", async (_name, field) => {
    render(<Field>{field}</Field>);
    fireEvent.focusIn(screen.getByLabelText("Reason"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "a" } });
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not hold for read-only text that the page changes itself", async () => {
    render(
      <Field>
        <textarea readOnly aria-label="Reason" defaultValue="Caption" />
      </Field>
    );
    type("Another caption");
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not hold for a queue's search box, which a refresh keeps", async () => {
    render(
      <Field>
        <input type="search" aria-label="Reason" />
      </Field>
    );
    type("bicycle");
    await advance(120_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("still says when the page needs a newer code", async () => {
    check.mockImplementation(answer(200, OLDER));
    render(
      <Field>
        <textarea aria-label="Reason" />
      </Field>
    );
    type("half a sentence");
    await advance(120_000);
    expect(screen.getByRole("link", { name: "Confirm to see this" })).toBeVisible();
    expect(screen.getByLabelText("Reason")).toHaveValue("half a sentence");
  });
});
