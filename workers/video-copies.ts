// verifymzansi-video-copies (video plan, phase 3): every few minutes, asks the
// app for posted videos without copies and has a Cloudflare Container running
// FFmpeg (containers/video-copies/) make them:
// - a light copy (540p H.264/AAC) of every video, for phones on mobile data;
// - a converted HD file of a video that broke the keep rule.
// Each copy goes back to the app, which checks, stores and records it
// (src/app/api/internal/video-copies/route.ts). Uploads never wait for this.
//
// Cost guard: one video per run (every 5 minutes) on one of at most 2
// container instances (wrangler.video-copies.toml), one video each at a time;
// an instance stops 2 minutes after its last job; a video is tried at most 3
// times (the database's claim; a busy container does not use a try).
//
// This Worker holds only the scoped job credential (WORKER_API_KEY): no
// database or storage credentials. The container has no internet access; the
// Worker streams each original into it.
import { runAuthorizedWorkerTrigger } from "./manual-trigger";
import type { ScheduledWorker } from "./handler-types";

declare interface ContainerControl {
  readonly running: boolean;
  start(options?: { enableInternet: boolean }): void;
  getTcpPort(port: number): {
    fetch(input: string | Request, init?: RequestInit): Promise<Response>;
  };
  setInactivityTimeout(durationMs: number): Promise<void>;
}
declare interface CopierState {
  container?: ContainerControl;
}
declare interface CopierStub {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}
declare interface CopierNamespace {
  getByName(name: string): CopierStub;
}
type AppFetcher = { fetch(input: string, init?: RequestInit): Promise<Response> };

type Env = {
  APP: AppFetcher;
  APP_URL: string;
  WORKER_API_KEY: string;
  VIDEO_COPIER: CopierNamespace;
};

const PORT = 8080;
/** An instance stops this long after its last job (the container's sleepAfter). */
const IDLE_STOP_MS = 2 * 60_000;
/** Container instances (max_instances in wrangler.video-copies.toml). */
const INSTANCES = 2;
const APP_PATH = "/api/internal/video-copies";

type Job = {
  objectId: string;
  claimToken: string;
  sizeBytes: number;
  convert: boolean;
  sourceUrl: string;
};
type Outcome = "done" | "busy" | "failed";

/** The container (or its instance) was busy: the claim is given back unspent. */
class CopierBusy extends Error {
  override name = "CopierBusy";
}

/**
 * One container instance. It runs one video at a time: a second request
 * while it works is told it is busy.
 */
export class VideoCopier {
  private busy = false;
  constructor(private readonly state: CopierState) {}

  private async ready(): Promise<ContainerControl> {
    const container = this.state.container;
    if (!container) throw new Error("No container");
    if (!container.running) container.start({ enableInternet: false });
    await container.setInactivityTimeout(IDLE_STOP_MS);
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const health = await container.getTcpPort(PORT).fetch("http://container/health");
        if (health.ok) return container;
      } catch {
        // Still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Container did not start");
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/idle") return new Response(this.busy ? "busy" : "idle");
    if (url.pathname !== "/convert" || request.method !== "POST")
      return new Response("Not found", { status: 404 });
    if (this.busy) return new Response("Busy", { status: 503 });
    this.busy = true;
    try {
      const container = await this.ready();
      return await container.getTcpPort(PORT).fetch(`http://container/convert${url.search}`, {
        method: "POST",
        headers: { "Content-Length": request.headers.get("Content-Length") ?? "" },
        body: request.body,
      });
    } finally {
      this.busy = false;
    }
  }
}

function appRequest(env: Env, path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${env.WORKER_API_KEY}`);
  return env.APP.fetch(new URL(path, env.APP_URL).href, { ...init, headers, redirect: "manual" });
}

/**
 * Has the container make one copy from `sourceUrl` and sends it to the app.
 * True when stored; false when there is nothing worth storing (a light copy
 * no smaller than the original, or one the app's checks refuse).
 */
async function makeCopy(
  env: Env,
  copier: CopierStub,
  job: Job,
  copy: "light" | "hd",
  sourceUrl: string
) {
  const source = await fetch(sourceUrl);
  if (!source.ok || !source.body) throw new Error(`Source unavailable (HTTP ${source.status})`);
  const made = await copier.fetch(`http://copier/convert?mode=${copy}&original=${job.sizeBytes}`, {
    method: "POST",
    headers: { "Content-Length": source.headers.get("Content-Length") ?? "" },
    body: source.body,
  });
  if (made.status === 503) {
    await made.body?.cancel();
    throw new CopierBusy("Copier busy");
  }
  // 204: the light copy would not be smaller than the original.
  if (made.status === 204) return false;
  if (!made.ok || !made.body) throw new Error(`Container answered HTTP ${made.status}`);
  const query = new URLSearchParams({
    object: job.objectId,
    token: job.claimToken,
    copy,
    original: String(job.sizeBytes),
  });
  const stored = await appRequest(env, `${APP_PATH}?${query}`, {
    method: "PUT",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": made.headers.get("Content-Length") ?? "",
    },
    body: made.body,
  });
  await stored.body?.cancel();
  // Refused by the app's checks: never stored. A light copy is then left out;
  // a converted file is required, so the attempt fails.
  if (stored.status === 422 && copy === "light") return false;
  if (!stored.ok) throw new Error(`App store answered HTTP ${stored.status}`);
  return true;
}

/**
 * The HD conversion first (when the upload broke the keep rule), then the
 * light copy, made from the converted file when there is one. The claim is
 * always ended, whatever happened: done, busy (the attempt is given back) or
 * failed (copies already stored are deleted and the video is tried again on
 * a later run, at most 3 times).
 */
async function copyVideo(env: Env, copier: CopierStub, job: Job) {
  let outcome: Outcome = "failed";
  let hd = false;
  let light = false;
  try {
    if (job.convert) hd = await makeCopy(env, copier, job, "hd", job.sourceUrl);
    light = await makeCopy(
      env,
      copier,
      job,
      "light",
      hd ? `${job.sourceUrl}.hd.mp4` : job.sourceUrl
    );
    outcome = "done";
  } catch (error) {
    if (error instanceof CopierBusy) outcome = "busy";
    else console.error("Video copy failed", { error: String(error) });
  }
  // Always reached: the catch above takes every error of the copies.
  const finished = await appRequest(env, APP_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "finish",
      objectId: job.objectId,
      claimToken: job.claimToken,
      light,
      hd,
      outcome,
    }),
  });
  if (!finished.ok) {
    await finished.body?.cancel();
    throw new Error(`App finish answered HTTP ${finished.status}`);
  }
  const { result } = (await finished.json()) as { result?: string };
  // Picked up by Workers Logs alerts; the app raises the same alert.
  if (result === "gave_up")
    console.error("ALERT video copies gave up after 3 attempts; the video plays its original", {
      objectId: job.objectId,
    });
}

/** One video per run, on an idle instance, so a run stays inside its time limit. */
async function run(env: Env) {
  let copier: CopierStub | undefined;
  for (let index = 0; index < INSTANCES && !copier; index++) {
    const candidate = env.VIDEO_COPIER.getByName(`copier-${index}`);
    if ((await (await candidate.fetch("http://copier/idle")).text()) === "idle") copier = candidate;
  }
  if (!copier) return;
  const claimed = await appRequest(env, APP_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "claim", limit: 1 }),
  });
  if (!claimed.ok) {
    await claimed.body?.cancel();
    throw new Error(`App claim answered HTTP ${claimed.status}`);
  }
  const { jobs } = (await claimed.json()) as { jobs: Job[] };
  if (jobs[0]) await copyVideo(env, copier, jobs[0]);
}

const worker: ScheduledWorker<Env> = {
  async scheduled(_event, env) {
    await run(env);
  },
  async fetch(request, env, ctx) {
    if (request.method === "POST")
      return runAuthorizedWorkerTrigger(request, env.WORKER_API_KEY, () =>
        this.scheduled!({ cron: "manual", scheduledTime: Date.now() }, env, ctx)
      );
    return new Response(
      JSON.stringify({ worker: "verifymzansi-video-copies", status: "healthy" }),
      { headers: { "Content-Type": "application/json" } }
    );
  },
};

export default worker;
