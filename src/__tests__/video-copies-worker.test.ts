/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, { VideoCopier } from "../../workers/video-copies";

const objectId = "0f8fad5b-d9cb-469f-a165-70867728950e";
const claimUuid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
/** Not a minute of the hour's first run, so no health check is sent. */
const scheduledTime = Date.UTC(2026, 11, 2, 10, 30);

type Answer = (init: RequestInit) => Response;
let jobs: unknown[];
let storeAnswer: Answer;
let containerAnswer: (mode: string) => Response;
let movesAnswer: () => Response;
let coverAnswer: () => Response;
const app = vi.fn(async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? "GET";
  if (method === "POST") {
    const body = JSON.parse(String(init.body)) as { action: string };
    if (body.action === "claim") return Response.json({ jobs });
    if (body.action === "moves") return movesAnswer();
    if (body.action === "cover") return coverAnswer();
    return Response.json({ result: "recorded" });
  }
  if (method === "PUT") return storeAnswer(init);
  return new Response("video-bytes", { headers: { "X-Video-Size": "11" } });
});
const copier = {
  fetch: vi.fn(async (url: string) => containerAnswer(new URL(url).searchParams.get("mode")!)),
};
const env = {
  APP: { fetch: app },
  APP_URL: "https://verifymzansi.com",
  VIDEO_COPIES_SECRET: "x".repeat(40),
  VIDEO_COPIER: { getByName: vi.fn(() => copier) },
};

const mp4 = () => new Response("copy", { headers: { "Content-Length": "4" } });
const job = (convert: boolean) => ({ objectId, claimToken: claimUuid, sizeBytes: 11, convert });
/** The body of the finish call that ended the claim. */
function finished() {
  const call = app.mock.calls.find(([, init]) => String(init?.body).includes('"finish"'));
  return JSON.parse(String(call?.[1]?.body));
}
const run = () => worker.scheduled!({ cron: "*/5 * * * *", scheduledTime }, env, {} as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  jobs = [job(false)];
  storeAnswer = () => Response.json({ stored: true });
  containerAnswer = () => mp4();
  movesAnswer = () => Response.json({ moved: 0 });
  coverAnswer = () => Response.json({ needed: false });
});
/** The modes the container was asked for, in order. */
const modes = () => copier.fetch.mock.calls.map(([url]) => new URL(url).searchParams.get("mode"));
/** The actions of the app's POST calls, in order. */
const actions = () =>
  app.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => (JSON.parse(String(init?.body)) as { action: string }).action);

describe("video copies Worker", () => {
  it("claims through the app only (no separate reservation); no job, no container", async () => {
    jobs = [];
    await run();
    expect(actions()).toEqual(["moves", "claim"]);
    expect(env.VIDEO_COPIER.getByName).not.toHaveBeenCalled();
    expect(copier.fetch).not.toHaveBeenCalled();
  });

  it("moves taken-down videos before the claim; a failed move still lets the copies run", async () => {
    movesAnswer = () => Response.json({ error: "failed" }, { status: 503 });
    await run();
    expect(actions()).toEqual(["moves", "claim", "finish"]);
    expect(finished()).toMatchObject({ outcome: "done" });
  });

  it("records a finished light copy", async () => {
    await run();
    expect(finished()).toMatchObject({ outcome: "done", light: true, hd: false });
  });

  it.each([
    [
      "the container did not start (503)",
      () => new Response("Container unavailable", { status: 503 }),
    ],
    ["the container failed (500)", () => new Response("Failed", { status: 500 })],
  ])("tries later without using a try when %s", async (_, answer) => {
    containerAnswer = answer;
    await run();
    expect(finished()).toMatchObject({ outcome: "busy", light: false });
  });

  it("tries later when the app could not store the copy (5xx)", async () => {
    storeAnswer = () => Response.json({ error: "Video copy could not be stored" }, { status: 503 });
    await run();
    expect(finished().outcome).toBe("busy");
  });

  it("uses a try when FFmpeg refuses the video (422)", async () => {
    containerAnswer = () => new Response("Conversion failed", { status: 422 });
    await run();
    expect(finished().outcome).toBe("failed");
  });

  it("names a conversion job even when a later step failed, so a removed video loses the converted file", async () => {
    jobs = [job(true)];
    containerAnswer = (mode) =>
      mode === "hd" ? mp4() : new Response("Conversion failed", { status: 422 });
    await run();
    expect(finished()).toMatchObject({ outcome: "failed", light: false, hd: true });
  });

  it("makes a cover only when a post still needs one", async () => {
    jobs = [job(true)];
    await run();
    expect(actions()).toEqual(["moves", "claim", "cover", "finish"]);
    expect(modes()).toEqual(["hd", "light"]);
    expect(finished()).toMatchObject({ outcome: "done", light: true, hd: true });

    vi.clearAllMocks();
    coverAnswer = () => Response.json({ needed: true });
    await run();
    expect(modes()).toEqual(["hd", "cover", "light"]);
    expect(finished().outcome).toBe("done");
  });

  it("a refused cover fails the attempt only when one is needed", async () => {
    jobs = [job(true)];
    containerAnswer = (mode) =>
      mode === "cover" ? new Response("No frame", { status: 422 }) : mp4();
    await run();
    expect(finished().outcome).toBe("done");

    vi.clearAllMocks();
    coverAnswer = () => Response.json({ needed: true });
    await run();
    expect(finished()).toMatchObject({ outcome: "failed", hd: true });
  });

  it("does not ask about a cover for a video that is not converted", async () => {
    await run();
    expect(actions()).not.toContain("cover");
  });
});

describe("VideoCopier", () => {
  it("answers 503 (try later) when its container cannot start", async () => {
    const answer = await new VideoCopier({}).fetch(
      new Request("http://copier/convert?mode=light", { method: "POST", body: "x" })
    );
    expect(answer.status).toBe(503);
  });

  it("has no reservation paths any more", async () => {
    const answer = await new VideoCopier({}).fetch(
      new Request("http://copier/reserve", { method: "POST" })
    );
    expect(answer.status).toBe(404);
  });
});
