// verifymzansi-video-copies (video plan, phase 3): every few minutes, asks the
// app for posted videos without copies and has a Cloudflare Container running
// FFmpeg (containers/video-copies/) make them:
// - a converted HD file of a video that broke the keep rule (or a MOV), which
//   replaces the original at the video's own address;
// - a light copy (540p H.264/AAC) of every video, made from the file posts
//   play (the converted one when there is one).
// Each copy goes back to the app, which checks, stores and records it
// (src/app/api/internal/video-copies/route.ts). Uploads never wait for this.
//
// Cost guard: one video per run (every 5 minutes) on one container instance
// (wrangler.video-copies.toml: standard-3, 2 vCPU), reserved for the whole job
// (conversion and light copy); the instance stops 2 minutes after its last
// job; a video is tried at most 3 times, 30 minutes then 2 hours apart (the
// database's claim; a busy container does not use a try). Estimate: a
// 2-minute light copy takes about a minute, a 2-minute 4K conversion up to
// 10 minutes; at the Containers rates (about $0.00006 a second for 2 vCPU and
// 8 GiB) that is about $0.01 and $0.04, and an instance busy all month (a
// backlog that never empties, one job at a time) is at most about $155 before
// the included usage. The hourly health alert says when videos wait.
//
// This Worker holds only its own job credential (VIDEO_COPIES_SECRET), which
// the app accepts on the video copies routes only: no database or storage
// credentials. The container has no internet access; the Worker streams each
// file into it from the app.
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
  VIDEO_COPIES_SECRET: string;
  VIDEO_COPIER: CopierNamespace;
};

const PORT = 8080;
/** An instance stops this long after its last job (the container's sleepAfter). */
const IDLE_STOP_MS = 2 * 60_000;
/** A job's hold on its instance: longer than a run can last, so a lost release ends. */
const RESERVATION_MS = 15 * 60_000;
/** Container instances (max_instances in wrangler.video-copies.toml). */
const INSTANCES = 1;
const APP_PATH = "/api/internal/video-copies";

type Job = {
  objectId: string;
  claimToken: string;
  sizeBytes: number;
  convert: boolean;
};
type Outcome = "done" | "busy" | "failed";

/** The container (or its instance) was busy: the claim is given back unspent. */
class CopierBusy extends Error {
  override name = "CopierBusy";
}

/**
 * One container instance. A job reserves it for all its steps (the HD
 * conversion and the light copy), so no other run takes it in between; a
 * second reservation while it is held is refused.
 */
export class VideoCopier {
  private reservedUntil = 0;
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
    const held = Date.now() < this.reservedUntil;
    if (url.pathname === "/reserve" && request.method === "POST") {
      if (held) return new Response("Busy", { status: 409 });
      this.reservedUntil = Date.now() + RESERVATION_MS;
      return new Response("Reserved");
    }
    if (url.pathname === "/release" && request.method === "POST") {
      this.reservedUntil = 0;
      return new Response("Released");
    }
    if (url.pathname !== "/convert" || request.method !== "POST")
      return new Response("Not found", { status: 404 });
    if (!held) return new Response("Not reserved", { status: 409 });
    const container = await this.ready();
    return container.getTcpPort(PORT).fetch(`http://container/convert${url.search}`, {
      method: "POST",
      headers: { "Content-Length": request.headers.get("Content-Length") ?? "" },
      body: request.body,
    });
  }
}

function appRequest(env: Env, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${env.VIDEO_COPIES_SECRET}`);
  return env.APP.fetch(new URL(path, env.APP_URL).href, { ...init, headers, redirect: "manual" });
}

/**
 * Has the container make one copy from the video's `source` file and sends it
 * to the app. Returns the stored copy's size, or null when there is nothing
 * worth storing (a light copy no smaller than its source, or one the app's
 * checks refuse).
 */
async function makeCopy(
  env: Env,
  copier: CopierStub,
  job: Job,
  copy: "light" | "hd",
  source: "original" | "played"
): Promise<number | null> {
  const where = new URLSearchParams({ object: job.objectId, token: job.claimToken, source });
  const input = await appRequest(env, `${APP_PATH}?${where}`);
  // The app also names the size in its own header (a streamed answer may lose Content-Length).
  const size = Number(input.headers.get("X-Video-Size") ?? "0");
  if (!input.ok || !input.body || !(size > 0)) {
    await input.body?.cancel();
    throw new Error(`Source unavailable (HTTP ${input.status})`);
  }
  const made = await copier.fetch(`http://copier/convert?mode=${copy}&original=${size}`, {
    method: "POST",
    headers: { "Content-Length": String(size) },
    body: input.body,
  });
  if (made.status === 503 || made.status === 409) {
    await made.body?.cancel();
    throw new CopierBusy("Copier busy");
  }
  // 204: the light copy would not be smaller than its source.
  if (made.status === 204) return null;
  if (!made.ok || !made.body) throw new Error(`Container answered HTTP ${made.status}`);
  const length = Number(made.headers.get("Content-Length") ?? "0");
  const query = new URLSearchParams({
    object: job.objectId,
    token: job.claimToken,
    copy,
    original: String(size),
  });
  const stored = await appRequest(env, `${APP_PATH}?${query}`, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(length) },
    body: made.body,
  });
  await stored.body?.cancel();
  // Refused by the app's checks: never stored. A light copy is then left out;
  // a converted file is required, so the attempt fails.
  if (stored.status === 422 && copy === "light") return null;
  if (!stored.ok) throw new Error(`App store answered HTTP ${stored.status}`);
  return length;
}

/**
 * The HD conversion first (when the upload broke the keep rule), then the
 * light copy, made from the file posts play (the converted one, which
 * replaced the original). The claim is always ended, whatever happened: done,
 * busy (the attempt is given back) or failed (copies already stored are
 * deleted and the video is tried again on a later run, at most 3 times).
 */
async function copyVideo(env: Env, copier: CopierStub, job: Job) {
  let outcome: Outcome = "failed";
  let hd = false;
  let light = false;
  try {
    if (job.convert) hd = (await makeCopy(env, copier, job, "hd", "original")) !== null;
    light = (await makeCopy(env, copier, job, "light", "played")) !== null;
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
    console.error("ALERT video copies gave up after 3 attempts", { objectId: job.objectId });
}

/**
 * Once an hour (the first run of each hour), before anything else so a busy
 * instance never skips it: the app checks how many posted videos wait for
 * copies and logs an ALERT when any do.
 */
async function checkHealth(env: Env, scheduledTime: number) {
  if (new Date(scheduledTime).getUTCMinutes() >= 5) return;
  try {
    const answered = await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "health" }),
    });
    await answered.body?.cancel();
    if (!answered.ok)
      console.error("ALERT video copies health check refused", { status: answered.status });
  } catch (error) {
    console.error("ALERT video copies health check failed", { error: String(error) });
  }
}

/** One video per run, on a reserved instance, so a run stays inside its time limit. */
async function run(env: Env, scheduledTime: number) {
  await checkHealth(env, scheduledTime);
  let copier: CopierStub | undefined;
  for (let index = 0; index < INSTANCES && !copier; index++) {
    const candidate = env.VIDEO_COPIER.getByName(`copier-${index}`);
    const reserved = await candidate.fetch("http://copier/reserve", { method: "POST" });
    await reserved.body?.cancel();
    if (reserved.ok) copier = candidate;
  }
  if (!copier) return;
  try {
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
  } finally {
    const released = await copier.fetch("http://copier/release", { method: "POST" });
    await released.body?.cancel();
  }
}

const worker: ScheduledWorker<Env> = {
  async scheduled(event, env) {
    await run(env, event.scheduledTime);
  },
  async fetch(request, env, ctx) {
    if (request.method === "POST")
      return runAuthorizedWorkerTrigger(request, env.VIDEO_COPIES_SECRET, () =>
        this.scheduled!({ cron: "manual", scheduledTime: Date.now() }, env, ctx)
      );
    return new Response(
      JSON.stringify({ worker: "verifymzansi-video-copies", status: "healthy" }),
      { headers: { "Content-Type": "application/json" } }
    );
  },
};

export default worker;
