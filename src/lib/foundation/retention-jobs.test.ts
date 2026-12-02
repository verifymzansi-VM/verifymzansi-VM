/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationServiceApi } from "./service-api";
import {
  CLEANUP_LIMITS,
  runFoundationRetention,
  type CleanupStorage,
  type EdgePurge,
} from "./retention-jobs";
vi.mock("server-only", () => ({}));
vi.mock("../services/storage", () => ({
  deleteFromR2: vi.fn(),
  deleteManyFromR2: vi.fn(),
  R2_DELETE_BATCH_LIMIT: 1000,
}));

const LEASE_MS = 5 * 60 * 1000;
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const variants = (key: string) => [
  key,
  `${key}.w400.webp`,
  `${key}.w800.webp`,
  `${key}.w1600.webp`,
  `${key}.light.mp4`,
];
/** The keys a removed object's edge purge names: its key and its light copy. */
const purged = (key: string) => [key, `${key}.light.mp4`];
const busy = () => Object.assign(new Error("SlowDown"), { retryLater: true });

type StoredObject = {
  id: string;
  key: string;
  inUse: boolean;
  state: "ready" | "cleanup_required" | "deleted";
  token?: string;
  leaseUntil?: number;
  acknowledged: number;
};
type Artifact = Omit<StoredObject, "inUse">;
type Override = (args: Record<string, unknown>, signal: AbortSignal) => unknown;

/**
 * Stand-in for the SQL claim contract (claim_media_cleanup and friends):
 * every claim gets a fresh token and a 5-minute lease, a claimed object is
 * not returned again while its lease runs, and an acknowledgement needs the
 * current token within the lease. That lease plus the token-checked
 * acknowledgement is what keeps overlapping runs apart.
 *
 * In-use objects are simply never returned here. The real SQL drops in-use
 * `ready` objects before its limit and re-checks every row under its lock,
 * skipping any that turned out to be in use, so it can return fewer rows than
 * the limit while more are waiting; the worker then treats the queue as
 * drained for this run, which only delays work to the next run.
 *
 * Storage holds every key, so a test can see what was deleted. Every database
 * call must pass the run's abort signal (the stand-in only answers through
 * `.abortSignal()`).
 */
function createWorld(
  options: { media?: number; inUse?: number[]; evidence?: number; clockStep?: number } = {}
) {
  const clock = { at: Date.parse("2026-11-09T10:00:00Z") };
  const now = () => {
    const at = clock.at;
    clock.at += options.clockStep ?? 0;
    return at;
  };
  const objects: StoredObject[] = Array.from({ length: options.media ?? 0 }, (_, i) => ({
    id: uuid(i + 1),
    key: `media/${uuid(i + 1)}`,
    inUse: options.inUse?.includes(i + 1) ?? false,
    state: "ready",
    acknowledged: 0,
  }));
  const artifacts: Artifact[] = Array.from({ length: options.evidence ?? 0 }, (_, i) => ({
    id: uuid(5000 + i),
    key: `evidence/${uuid(9000)}/${uuid(5000 + i)}`,
    state: "ready",
    acknowledged: 0,
  }));
  const stored = new Set([
    ...objects.flatMap((o) => variants(o.key)),
    ...artifacts.map((a) => a.key),
  ]);
  let tokens = 0;
  const claimable = (o: StoredObject | Artifact) =>
    o.state === "ready" || (o.state === "cleanup_required" && (o.leaseUntil ?? 0) <= clock.at);
  const claim = <T extends StoredObject | Artifact>(rows: T[], limit: number) =>
    rows
      .filter((o) => !("inUse" in o && o.inUse) && claimable(o))
      .slice(0, limit)
      .map((o) => {
        o.state = "cleanup_required";
        o.token = uuid(100000 + ++tokens);
        o.leaseUntil = clock.at + LEASE_MS;
        return o;
      });
  const acknowledge = (o: StoredObject | Artifact | undefined, token: string) => {
    if (o?.state === "deleted" && o.token === token) return { data: true, error: null };
    if (!o || o.state !== "cleanup_required" || o.token !== token || o.leaseUntil! <= clock.at)
      return { data: null, error: { message: "object is not awaiting deletion" } };
    o.state = "deleted";
    o.acknowledged++;
    return { data: true, error: null };
  };
  const overrides: Record<string, Override> = {};
  const answer = (name: string, args: Record<string, unknown>, signal: AbortSignal) => {
    if (overrides[name]) return overrides[name](args, signal);
    switch (name) {
      case "run_retention":
      case "purge_frontend_form_drafts":
        return { data: {}, error: null };
      case "claim_media_cleanup":
        return {
          data: claim(objects, args.p_limit as number).map((o) => ({
            object_id: o.id,
            object_key: o.key,
            claim_token: o.token,
            lease_until: new Date(o.leaseUntil!).toISOString(),
          })),
          error: null,
        };
      case "claim_evidence_cleanup":
        return {
          data: claim(artifacts, args.p_limit as number).map((a) => ({
            artifact_id: a.id,
            object_key: a.key,
            claim_token: a.token,
            lease_until: new Date(a.leaseUntil!).toISOString(),
          })),
          error: null,
        };
      case "mark_media_deleted":
        return acknowledge(
          objects.find((o) => o.id === args.p_object_id),
          args.p_claim_token as string
        );
      case "mark_evidence_deleted":
        return acknowledge(
          artifacts.find((a) => a.id === args.p_artifact),
          args.p_claim_token as string
        );
    }
    throw new Error(`unexpected command ${name}`);
  };
  const signals: AbortSignal[] = [];
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => ({
    abortSignal: (signal: AbortSignal) => {
      signals.push(signal);
      return Promise.resolve().then(() => answer(name, args, signal));
    },
  }));
  const storage = {
    deleteOne: vi.fn<CleanupStorage["deleteOne"]>(async (_bucket, key, signal) => {
      signals.push(signal);
      stored.delete(key);
    }),
    deleteMany: vi.fn<CleanupStorage["deleteMany"]>(async (_bucket, keys, signal) => {
      signals.push(signal);
      for (const key of keys) stored.delete(key);
      return [];
    }),
  };
  const subrequests = () =>
    rpc.mock.calls.length +
    storage.deleteOne.mock.calls.length +
    storage.deleteMany.mock.calls.length;
  const claims = () => rpc.mock.calls.filter(([name]) => name === "claim_media_cleanup");
  /** Batch deletes in the public bucket (each round also sends one to the private bucket). */
  const publicBatches = () =>
    storage.deleteMany.mock.calls.filter(([bucket]) => bucket !== "verifymzansi-private");
  const run = (limits?: NonNullable<Parameters<typeof runFoundationRetention>[2]>["limits"]) =>
    runFoundationRetention({ rpc } as unknown as FoundationServiceApi, storage, { now, limits });
  return {
    clock,
    objects,
    artifacts,
    stored,
    rpc,
    storage,
    overrides,
    signals,
    subrequests,
    claims,
    publicBatches,
    run,
  };
}

const info = vi.spyOn(console, "info");
const warn = vi.spyOn(console, "warn");
/** The run's single log line and its level. */
function logLine() {
  const lines = [
    ...info.mock.calls.map(([line]) => ({ level: "info", line: String(line) })),
    ...warn.mock.calls.map(([line]) => ({ level: "warn", line: String(line) })),
  ].filter(({ line }) => line.includes("Storage cleanup run"));
  expect(lines).toHaveLength(1);
  return lines[0]!;
}
beforeEach(() => {
  vi.clearAllMocks();
  info.mockImplementation(() => {});
  warn.mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.R2_PUBLIC_BUCKET;
  delete process.env.R2_PRIVATE_BUCKET;
});

it("deletes a claimed object, its display variants and a held original in one batch request per bucket, then acknowledges it with its claim token", async () => {
  const world = createWorld({ media: 1, evidence: 1 });
  expect(await world.run()).toEqual({ claimed: 2, deleted: 2, retrying: 0, backlog: "drained" });
  const [object] = world.objects;
  expect(world.storage.deleteMany).toHaveBeenCalledTimes(2);
  expect(world.storage.deleteMany).toHaveBeenNthCalledWith(
    1,
    "verifymzansi-public",
    variants(object!.key),
    expect.any(AbortSignal)
  );
  // A video kept private until converted (src/lib/foundation/media-upload.ts),
  // or withheld with its light copy while its post was taken down.
  expect(world.storage.deleteMany).toHaveBeenNthCalledWith(
    2,
    "verifymzansi-private",
    [object!.key, `${object!.key}.light.mp4`],
    expect.any(AbortSignal)
  );
  expect(world.storage.deleteOne).toHaveBeenCalledExactlyOnceWith(
    "verifymzansi-private",
    world.artifacts[0]!.key,
    expect.any(AbortSignal)
  );
  expect(world.rpc).toHaveBeenCalledWith("mark_media_deleted", {
    p_object_id: object!.id,
    p_claim_token: object!.token,
  });
  expect(world.rpc).toHaveBeenCalledWith("purge_frontend_form_drafts", { p_limit: 500 });
  expect(world.rpc).toHaveBeenCalledWith("run_retention", { p_limit: 100 });
  expect(world.stored.size).toBe(0);
  expect(logLine().level).toBe("info");
});

it("passes one run-wide deadline to every database and storage call", async () => {
  const world = createWorld({ media: 3, evidence: 2 });
  await world.run();
  expect(world.signals).toHaveLength(world.subrequests());
  expect(new Set(world.signals).size).toBe(1);
  expect(world.signals[0]!.aborted).toBe(false);
});

it("uses the configured buckets", async () => {
  process.env.R2_PUBLIC_BUCKET = "public-fixture";
  process.env.R2_PRIVATE_BUCKET = "private-fixture";
  const world = createWorld({ media: 1, evidence: 1 });
  await world.run();
  expect(world.storage.deleteMany.mock.calls[0]![0]).toBe("public-fixture");
  expect(world.storage.deleteOne.mock.calls[0]![0]).toBe("private-fixture");
});

it("stays within 40 subrequests per run and reports the backlog that remains", async () => {
  const world = createWorld({ media: 500, evidence: 10 });
  const first = await world.run();
  expect(world.subrequests()).toBeLessThanOrEqual(CLEANUP_LIMITS.subrequests);
  // 40 - 2 sweeps - 9 evidence (claim of 4, delete + acknowledgement each)
  // - claim - batch delete in each bucket = 26 acknowledgements.
  expect(world.rpc).toHaveBeenCalledWith("claim_evidence_cleanup", { p_limit: 4 });
  expect(world.rpc).toHaveBeenCalledWith("claim_media_cleanup", { p_limit: 26 });
  expect(world.publicBatches()).toHaveLength(1);
  expect(first).toEqual({ claimed: 30, deleted: 30, retrying: 0, backlog: "remaining" });

  let runs = 1;
  while ((await world.run()).backlog === "remaining") runs++;
  expect(world.objects.every((o) => o.state === "deleted" && o.acknowledged === 1)).toBe(true);
  expect(world.stored.size).toBe(0);
  // 500 objects at 26+ per run: about 19 runs, i.e. under 2 hours at one run every 5 minutes.
  expect(runs).toBeLessThanOrEqual(19);
});

it("never spends more than the budget across every run of a long backlog", async () => {
  const world = createWorld({ media: 200, evidence: 30 });
  for (let run = 0; run < 12; run++) {
    const before = world.subrequests();
    await world.run();
    expect(world.subrequests() - before).toBeLessThanOrEqual(CLEANUP_LIMITS.subrequests);
  }
});

it("claims further rounds until a claim comes back short, then claims no more", async () => {
  const world = createWorld({ media: 35 });
  expect(await world.run({ subrequests: 200, mediaClaimPerRound: 10 })).toMatchObject({
    claimed: 35,
    deleted: 35,
    backlog: "drained",
  });
  expect(world.claims()).toEqual([
    ["claim_media_cleanup", { p_limit: 10 }],
    ["claim_media_cleanup", { p_limit: 10 }],
    ["claim_media_cleanup", { p_limit: 10 }],
    ["claim_media_cleanup", { p_limit: 10 }],
  ]);
  expect(world.publicBatches()).toHaveLength(4);
  expect(world.stored.size).toBe(0);
});

it("starts no round after the time limit but finishes the round it started", async () => {
  // Every clock read moves 3 s on, so the limit passes partway through.
  const world = createWorld({ media: 1000, clockStep: 3000 });
  const result = await world.run({
    subrequests: 1000,
    mediaClaimPerRound: 5,
    slowClaimMs: 1_000_000,
  });
  const claims = world.claims().length;
  expect(claims).toBeGreaterThan(0);
  expect(claims).toBeLessThan(CLEANUP_LIMITS.rounds);
  expect(result).toMatchObject({ claimed: claims * 5, backlog: "remaining" });
  // Rows inside a claimed round are not abandoned because time ran out.
  expect(result.deleted + result.retrying).toBe(claims * 5);
});

it("stops after the round limit even with budget and time to spare", async () => {
  const world = createWorld({ media: 1000 });
  await world.run({ subrequests: 1000, mediaClaimPerRound: 5 });
  expect(world.claims()).toHaveLength(CLEANUP_LIMITS.rounds);
});

it("aborts calls that are still waiting at the run's deadline and claims nothing more", async () => {
  const world = createWorld({ media: 10 });
  let seen: AbortSignal | undefined;
  world.overrides.claim_media_cleanup = (_args, signal) => {
    seen = signal;
    return new Promise((resolve) =>
      signal.addEventListener("abort", () =>
        resolve({ data: null, error: { message: "AbortError" } })
      )
    );
  };
  const started = Date.now();
  await expect(world.run({ runMs: 50, deadlineMs: 150 })).rejects.toThrow("incomplete");
  expect(Date.now() - started).toBeLessThan(5000);
  expect(seen?.aborted).toBe(true);
  expect(world.claims()).toHaveLength(1);
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toContain('"media_claim"');
});

it.each([
  ["an error reply", () => ({ data: null, error: { message: "statement timeout" } })],
  [
    "a thrown request",
    () => {
      throw new Error("network unavailable");
    },
  ],
])("ends the run's claims after %s, reporting it as a warning", async (_, fail) => {
  const world = createWorld({ media: 100 });
  world.overrides.claim_media_cleanup = fail;
  await expect(world.run({ subrequests: 1000, mediaClaimPerRound: 10 })).rejects.toThrow(
    "Storage cleanup run was incomplete"
  );
  expect(world.claims()).toHaveLength(1);
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toContain('"media_claim"');
});

it("reports a slow claim and claims no more in that run", async () => {
  const world = createWorld({ media: 100 });
  let claims = 0;
  world.overrides.claim_media_cleanup = (args) => {
    claims++;
    world.clock.at += 2500;
    delete world.overrides.claim_media_cleanup;
    const rows = world.objects.slice(0, args.p_limit as number).map((o, index) => {
      o.state = "cleanup_required";
      o.token = uuid(200000 + index);
      o.leaseUntil = world.clock.at + LEASE_MS;
      return {
        object_id: o.id,
        object_key: o.key,
        claim_token: o.token,
        lease_until: new Date(o.leaseUntil).toISOString(),
      };
    });
    return { data: rows, error: null };
  };
  const result = await world.run({ subrequests: 1000, mediaClaimPerRound: 10 });
  expect(claims).toBe(1);
  expect(world.claims()).toHaveLength(1);
  expect(result).toMatchObject({ claimed: 10, deleted: 10, backlog: "remaining" });
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toMatch(/"slow_claim".*"claimMs":2500/);
});

it("never deletes or acknowledges an object that is still in use", async () => {
  const inUse = [1, 2, 3, 10, 27, 28, 40];
  const world = createWorld({ media: 60, inUse });
  while ((await world.run()).backlog === "remaining");
  const requested = new Set([
    ...world.storage.deleteMany.mock.calls.flatMap(([, keys]) => keys),
    ...world.storage.deleteOne.mock.calls.map(([, key]) => key),
  ]);
  for (const object of world.objects) {
    const keys = variants(object.key);
    if (object.inUse) {
      expect(object.state).toBe("ready");
      expect(keys.some((key) => requested.has(key))).toBe(false);
      expect(keys.every((key) => world.stored.has(key))).toBe(true);
    } else {
      expect(object.state).toBe("deleted");
    }
  }
  expect(world.rpc.mock.calls.filter(([name]) => name === "mark_media_deleted")).toHaveLength(53);
});

it("acknowledges only objects whose every key storage confirmed, and retries the rest later", async () => {
  const world = createWorld({ media: 3 });
  const unconfirmed = `${world.objects[1]!.key}.w800.webp`;
  world.storage.deleteMany.mockImplementationOnce(async (_bucket, keys) => {
    for (const key of keys) if (key !== unconfirmed) world.stored.delete(key);
    return [unconfirmed];
  });
  expect(await world.run()).toEqual({ claimed: 3, deleted: 2, retrying: 1, backlog: "drained" });
  expect(world.objects.map((o) => o.state)).toEqual(["deleted", "cleanup_required", "deleted"]);
  expect(logLine().line).toContain('"objects_retrying"');
  const firstToken = world.objects[1]!.token;

  // Inside the lease nothing is claimed again; after it, a new claim finishes the object.
  vi.clearAllMocks();
  expect(await world.run()).toMatchObject({ claimed: 0, deleted: 0 });
  world.clock.at += LEASE_MS;
  expect(await world.run()).toEqual({ claimed: 1, deleted: 1, retrying: 0, backlog: "drained" });
  expect(world.objects[1]!.token).not.toBe(firstToken);
  expect(world.objects.every((o) => o.acknowledged === 1)).toBe(true);
  expect(world.stored.size).toBe(0);
});

it("retries an object whose acknowledgement failed without counting it twice", async () => {
  const world = createWorld({ media: 2 });
  let failures = 0;
  world.overrides.mark_media_deleted = () => {
    if (failures++ === 0) throw new Error("network unavailable");
    delete world.overrides.mark_media_deleted;
    return { data: false, error: null };
  };
  expect(await world.run()).toEqual({ claimed: 2, deleted: 0, retrying: 2, backlog: "drained" });
  world.clock.at += LEASE_MS;
  // Deleting an already deleted key again is harmless; the new claim acknowledges once.
  expect(await world.run()).toEqual({ claimed: 2, deleted: 2, retrying: 0, backlog: "drained" });
  expect(world.objects.every((o) => o.state === "deleted" && o.acknowledged === 1)).toBe(true);
});

it("does not touch rows whose lease is too close to its end", async () => {
  const world = createWorld({ media: 2 });
  let claims = 0;
  world.overrides.claim_media_cleanup = () => {
    if (claims++ > 0) return { data: [], error: null };
    return {
      data: world.objects.map((o, index) => ({
        object_id: o.id,
        object_key: o.key,
        claim_token: uuid(777 + index),
        lease_until: new Date(world.clock.at + (index === 0 ? 59_000 : 0)).toISOString(),
      })),
      error: null,
    };
  };
  // The first round is full, so a second claim runs and finds nothing left.
  expect(await world.run({ mediaClaimPerRound: 2 })).toEqual({
    claimed: 2,
    deleted: 0,
    retrying: 2,
    backlog: "drained",
  });
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
  expect(world.rpc.mock.calls.some(([name]) => name === "mark_media_deleted")).toBe(false);
  expect(world.stored.size).toBe(10);
});

it("falls back to one request per key when storage refuses the batch request, inside the same budget", async () => {
  const world = createWorld({ media: 100 });
  world.storage.deleteMany.mockRejectedValue(new Error("batch reply names no requested key"));
  const result = await world.run();
  expect(world.subrequests()).toBeLessThanOrEqual(CLEANUP_LIMITS.subrequests);
  // 40 - 2 sweeps - evidence claim - media claim - the two batches (one
  // refused) = 34: four objects at seven deletes (five public keys, and the
  // private original and light copy) plus an acknowledgement each.
  expect(world.storage.deleteOne).toHaveBeenCalledTimes(28);
  expect(result).toEqual({ claimed: 34, deleted: 4, retrying: 30, backlog: "remaining" });
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toMatch(/"batch_fallback".*"deferred":30.*"batchFallback":true/);

  // Later runs try the batch again first and keep making progress either way.
  world.clock.at += LEASE_MS;
  await world.run();
  expect(world.storage.deleteMany).toHaveBeenCalledTimes(2);
  expect(world.objects.filter((o) => o.state === "deleted")).toHaveLength(8);
});

it("sizes later claims for the per-key cost once storage has refused the batch request", async () => {
  const world = createWorld({ media: 100 });
  world.storage.deleteMany.mockRejectedValue(new Error("batch reply names no requested key"));
  await world.run({ subrequests: 100, mediaClaimPerRound: 10 });
  // Round 1: 100 - 2 sweeps - evidence claim - claim - two batches - 10 x (7 + 1) = 14 left.
  // Round 2 claims floor((14 - 1) / 8) = 1 and never tries the batch again.
  expect(world.claims()).toEqual([
    ["claim_media_cleanup", { p_limit: 10 }],
    ["claim_media_cleanup", { p_limit: 1 }],
  ]);
  expect(world.storage.deleteMany).toHaveBeenCalledOnce();
  expect(world.objects.filter((o) => o.state === "deleted")).toHaveLength(11);
  expect(world.subrequests()).toBeLessThanOrEqual(100);
});

it("sends nothing more in a run once storage is busy, and retries on a later run", async () => {
  const world = createWorld({ media: 100 });
  world.storage.deleteMany.mockRejectedValueOnce(busy());
  expect(await world.run({ subrequests: 200, mediaClaimPerRound: 10 })).toEqual({
    claimed: 10,
    deleted: 0,
    retrying: 10,
    backlog: "remaining",
  });
  expect(world.storage.deleteOne).not.toHaveBeenCalled();
  expect(world.claims()).toHaveLength(1);
  expect(logLine().line).toMatch(/"storage_busy".*"objects_retrying"/);

  vi.clearAllMocks();
  world.clock.at += LEASE_MS;
  // Eight rounds of 10; the 10 left by the busy run are claimed again first.
  expect(await world.run({ subrequests: 200, mediaClaimPerRound: 10 })).toMatchObject({
    deleted: 80,
  });
  expect(world.objects.slice(0, 10).every((o) => o.state === "deleted")).toBe(true);
});

it("stops after a busy reply during the per-key fallback", async () => {
  const world = createWorld({ media: 100 });
  world.storage.deleteMany.mockRejectedValue(new Error("batch reply names no requested key"));
  world.storage.deleteOne.mockImplementation(async (_bucket, key) => {
    if (key === `${world.objects[0]!.key}.w800.webp`) throw busy();
    world.stored.delete(key);
  });
  await world.run({ subrequests: 200, mediaClaimPerRound: 10 });
  expect(world.claims()).toHaveLength(1);
  expect(world.objects[0]!.state).toBe("cleanup_required");
  expect(logLine().line).toContain('"storage_busy"');
});

it("does not acknowledge an object if any single delete fails during the fallback", async () => {
  const world = createWorld({ media: 2 });
  world.storage.deleteMany.mockRejectedValue(new Error("batch reply names no requested key"));
  world.storage.deleteOne.mockImplementation(async (_bucket, key) => {
    if (key === `${world.objects[0]!.key}.w400.webp`) throw new Error("storage unavailable");
    world.stored.delete(key);
  });
  expect(await world.run()).toEqual({ claimed: 2, deleted: 1, retrying: 1, backlog: "drained" });
  expect(world.objects.map((o) => o.state)).toEqual(["cleanup_required", "deleted"]);
});

it("does not acknowledge evidence whose deletion failed", async () => {
  const world = createWorld({ evidence: 2 });
  world.storage.deleteOne.mockRejectedValue(new Error("storage unavailable"));
  expect(await world.run()).toEqual({ claimed: 2, deleted: 0, retrying: 2, backlog: "drained" });
  expect(world.rpc.mock.calls.some(([name]) => name.startsWith("mark_"))).toBe(false);
});

it("overlapping runs never act on the same object (leased claims, token-checked acknowledgements)", async () => {
  const world = createWorld({ media: 50 });
  await Promise.all([world.run(), world.run()]);
  const batches = world.publicBatches().map(([, keys]) => keys);
  expect(batches).toHaveLength(2);
  const [first, second] = batches.map((keys) => new Set(keys));
  expect([...first!].some((key) => second!.has(key))).toBe(false);
  expect(world.objects.filter((o) => o.acknowledged > 1)).toEqual([]);
});

it("refuses unbounded or unrecognised object paths before any R2 deletion", async () => {
  const world = createWorld({ media: 1 });
  world.overrides.claim_media_cleanup = () => ({
    data: [
      {
        object_id: uuid(1),
        object_key: "old-archive/private-document",
        claim_token: uuid(2),
        lease_until: new Date(world.clock.at + LEASE_MS).toISOString(),
      },
    ],
    error: null,
  });
  await expect(world.run()).rejects.toThrow();
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
  expect(world.storage.deleteOne).not.toHaveBeenCalled();
});

it.each([
  ["object", (n: number) => ({ object_id: uuid(1), object_key: `media/${uuid(n)}` })],
  ["key", (n: number) => ({ object_id: uuid(n), object_key: `media/${uuid(1)}` })],
])("refuses a claim that repeats an %s before any deletion", async (_, row) => {
  const world = createWorld({ media: 2 });
  world.overrides.claim_media_cleanup = () => ({
    data: [1, 2].map((n) => ({
      ...row(n),
      claim_token: uuid(3),
      lease_until: new Date(world.clock.at + LEASE_MS).toISOString(),
    })),
    error: null,
  });
  await expect(world.run()).rejects.toThrow();
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
  expect(world.storage.deleteOne).not.toHaveBeenCalled();
});

it("refuses a claim that returns more rows than it asked for before any deletion", async () => {
  const world = createWorld({ media: 40 });
  world.overrides.claim_media_cleanup = (args) => ({
    data: world.objects.slice(0, (args.p_limit as number) + 1).map((o) => ({
      object_id: o.id,
      object_key: o.key,
      claim_token: uuid(3),
      lease_until: new Date(world.clock.at + LEASE_MS).toISOString(),
    })),
    error: null,
  });
  await expect(world.run()).rejects.toThrow();
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
});

it("refuses an evidence claim larger than it asked for before any deletion", async () => {
  const world = createWorld({ evidence: 5 });
  world.overrides.claim_evidence_cleanup = (args) => ({
    data: world.artifacts.slice(0, (args.p_limit as number) + 1).map((a) => ({
      artifact_id: a.id,
      object_key: a.key,
      claim_token: uuid(4),
      lease_until: new Date(world.clock.at + LEASE_MS).toISOString(),
    })),
    error: null,
  });
  await expect(world.run()).rejects.toThrow();
  expect(world.storage.deleteOne).not.toHaveBeenCalled();
  expect(logLine().line).toContain('"evidence_claim"');
});

it("fails the run when a claim fails, after finishing the work it could do", async () => {
  const world = createWorld({ evidence: 1, media: 1 });
  world.overrides.claim_media_cleanup = () => ({ data: null, error: { message: "unavailable" } });
  await expect(world.run()).rejects.toThrow("Storage cleanup run was incomplete");
  expect(world.artifacts[0]!.state).toBe("deleted");
  expect(world.storage.deleteMany).not.toHaveBeenCalled();
  expect(logLine()).toMatchObject({ level: "warn" });
});

it.each([
  ["run_retention", "retention_sweep"],
  ["purge_frontend_form_drafts", "draft_purge"],
])("still cleans storage when %s fails, then reports it", async (command, alert) => {
  const world = createWorld({ media: 2, evidence: 1 });
  world.overrides[command] = () => ({ data: null, error: { message: "statement timeout" } });
  await expect(world.run()).rejects.toThrow("Storage cleanup run was incomplete");
  expect(world.objects.every((o) => o.state === "deleted")).toBe(true);
  expect(world.artifacts[0]!.state).toBe("deleted");
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toContain(`"${alert}"`);
});

it("raises an alert while account erasures are recorded as failed", async () => {
  const world = createWorld({ media: 1 });
  world.overrides.run_retention = () => ({
    data: { accounts: { erased: 0, failed: 1, stuck: 2 } },
    error: null,
  });
  await world.run();
  expect(logLine()).toMatchObject({ level: "warn" });
  expect(logLine().line).toContain('"account_erasure_errors"');
  expect(logLine().line).toContain('"accountErasureErrors":2');
  expect(world.objects.every((o) => o.state === "deleted")).toBe(true);
});

it("still cleans storage when a sweep request throws", async () => {
  const world = createWorld({ media: 2 });
  world.overrides.run_retention = () => {
    throw new Error("network unavailable");
  };
  await expect(world.run()).rejects.toThrow("Storage cleanup run was incomplete");
  expect(world.objects.every((o) => o.state === "deleted")).toBe(true);
});

it("logs counts only, never keys or identifiers", async () => {
  const world = createWorld({ media: 100, evidence: 1 });
  await world.run();
  const { level, line } = logLine();
  expect(level).toBe("info");
  expect(line).toContain('"alerts":[]');
  expect(line).toContain('"backlog":"remaining"');
  expect(line).toContain('"subrequests":40');
  expect(line).toMatch(/"claimMs":\d+/);
  expect(line).not.toMatch(/media\/|evidence\/|[0-9a-f]{8}-[0-9a-f]{4}-/);
});

it("refuses limits a single batch request, the claim commands or the deadline cannot honour", async () => {
  const world = createWorld({ media: 1 });
  for (const limits of [
    { mediaClaimPerRound: 251 },
    { evidenceClaim: 101 },
    { subrequests: 0 },
    { runMs: 1.5 },
    { runMs: 40_000 },
  ])
    await expect(world.run(limits)).rejects.toThrow("Invalid storage cleanup limits");
  expect(world.rpc).not.toHaveBeenCalled();
});

it("deletes due automatic ID check sessions at the partner, then records each deletion", async () => {
  const world = createWorld();
  const sessions = [1, 2, 3].map((n) => ({ check_id: uuid(7000 + n), session_id: uuid(8000 + n) }));
  world.overrides.claim_identity_check_deletions = (args) => {
    expect(args.p_limit).toBe(CLEANUP_LIMITS.identityCheckClaim);
    return { data: sessions, error: null };
  };
  const marked: unknown[] = [];
  world.overrides.mark_identity_check_provider_deleted = (args) => {
    marked.push(args.p_check);
    return { data: { check_id: args.p_check }, error: null };
  };
  const partner = {
    delete: vi.fn(async (sessionId: string) => {
      // The second session cannot be deleted now: it is not recorded.
      if (sessionId === sessions[1]!.session_id) throw new Error("partner unavailable");
    }),
  };
  await runFoundationRetention(
    { rpc: world.rpc } as unknown as FoundationServiceApi,
    world.storage,
    {
      identityChecks: partner,
    }
  );
  expect(partner.delete.mock.calls.map(([id]) => id)).toEqual(sessions.map((s) => s.session_id));
  expect(marked).toEqual([sessions[0]!.check_id, sessions[2]!.check_id]);
  expect(logLine().level).toBe("warn");
  expect(logLine().line).toContain("objects_retrying");
});

it("skips partner deletions without the partner key, and fails the run when the claim fails", async () => {
  const world = createWorld();
  world.overrides.claim_identity_check_deletions = () => {
    throw new Error("the claim must not run without the partner key");
  };
  await runFoundationRetention(
    { rpc: world.rpc } as unknown as FoundationServiceApi,
    world.storage,
    {
      identityChecks: null,
    }
  );
  expect(world.rpc).not.toHaveBeenCalledWith("claim_identity_check_deletions", expect.anything());
  // Said in the run log with a reason code, not skipped silently.
  expect(logLine().line).toContain("didit_delete_skipped_no_key");
  info.mockClear();
  warn.mockClear();
  world.overrides.claim_identity_check_deletions = () => ({
    data: null,
    error: { code: "PGRST202" },
  });
  await expect(
    runFoundationRetention({ rpc: world.rpc } as unknown as FoundationServiceApi, world.storage, {
      identityChecks: { delete: vi.fn() },
    })
  ).rejects.toThrow("incomplete");
  expect(logLine().line).toContain("identity_check_claim");
});

describe("edge cache purge of removed media", () => {
  /** A refused purge as the Cloudflare client reports it; null status: no reply. */
  const refused = (status: number | null) =>
    status === null
      ? new TypeError("fetch failed")
      : Object.assign(new Error(`Edge cache purge refused (HTTP ${status})`), { status });
  /**
   * An edge purge that records each request (one subrequest each). `fail`
   * refuses every request with that status (null: no reply).
   */
  const recordingPurge = (world: ReturnType<typeof createWorld>, fail?: number | null) => {
    const purge = vi.fn<EdgePurge["purge"]>(async (keys) => {
      // Purged only after storage deleted every key of every object.
      for (const key of keys) expect(world.stored.has(key)).toBe(false);
      if (fail !== undefined) throw refused(fail);
    });
    return { purge };
  };
  const error = vi.spyOn(console, "error");
  beforeEach(() => error.mockImplementation(() => {}));
  const alerts = () =>
    error.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("ALERT"));
  const pause = vi.fn(async (_ms: number, _signal: AbortSignal) => {});
  const runWith = (
    world: ReturnType<typeof createWorld>,
    edgePurge: EdgePurge | null,
    limits?: Parameters<typeof runFoundationRetention>[2] extends infer O
      ? O extends { limits?: infer L }
        ? L
        : never
      : never
  ) =>
    runFoundationRetention({ rpc: world.rpc } as unknown as FoundationServiceApi, world.storage, {
      edgePurge,
      limits,
      now: () => world.clock.at,
      pause,
    });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MEDIA_CACHE_PURGE_TOKEN;
    delete process.env.MEDIA_CACHE_ZONE_ID;
    delete process.env.NEXT_PUBLIC_MEDIA_URL;
  });

  it("is off without the purge token: objects are deleted and acknowledged as before, and the run says so", async () => {
    const world = createWorld({ media: 2 });
    expect(await world.run()).toMatchObject({ deleted: 2 });
    expect(logLine()).toMatchObject({ level: "info" });
    expect(logLine().line).toContain('"edgePurge":"off"');
  });

  it("purges the round's deleted objects in one request, then acknowledges them", async () => {
    const world = createWorld({ media: 3 });
    const edge = recordingPurge(world);
    const order: string[] = [];
    edge.purge.mockImplementation(async () => {
      order.push("purge");
    });
    world.overrides.mark_media_deleted = (args) => {
      order.push("acknowledge");
      const object = world.objects.find((o) => o.id === args.p_object_id)!;
      object.state = "deleted";
      object.acknowledged++;
      return { data: true, error: null };
    };
    expect(await runWith(world, edge)).toMatchObject({ deleted: 3, retrying: 0 });
    // Each object's key, and its video copies by name (defensive: the prefix
    // already covers them when the edge matches prefixes as strings).
    expect(edge.purge).toHaveBeenCalledExactlyOnceWith(
      world.objects.flatMap((o) => purged(o.key)),
      expect.any(AbortSignal)
    );
    expect(order).toEqual(["purge", "acknowledge", "acknowledge", "acknowledge"]);
    expect(logLine().line).toContain('"edgePurge":"purged"');
  });

  it("sends a failed purge again in the round, and acknowledges once it goes through", async () => {
    const world = createWorld({ media: 2 });
    const edge = recordingPurge(world);
    edge.purge.mockRejectedValueOnce(refused(429)).mockRejectedValueOnce(refused(503));
    expect(await runWith(world, edge)).toMatchObject({ deleted: 2, retrying: 0 });
    expect(edge.purge).toHaveBeenCalledTimes(3);
    expect(pause.mock.calls.map(([ms]) => ms)).toEqual([1_000, 3_000]);
    expect(logLine().line).toContain('"edgePurge":"purged"');
    expect(alerts()).toEqual([]);
  });

  it("after a setup error (HTTP 403) acknowledges the deletions at once, so a revoked token cannot stop media cleanup", async () => {
    const world = createWorld({ media: 80 });
    for (let run = 1; run <= 3; run++) {
      info.mockClear();
      warn.mockClear();
      error.mockClear();
      const edge = recordingPurge(world, 403);
      // The run still fails, so the owner sees it, but only after acknowledging.
      await expect(runWith(world, edge)).rejects.toThrow("incomplete");
      expect(edge.purge).toHaveBeenCalledOnce();
      expect(logLine()).toMatchObject({ level: "warn" });
      expect(logLine().line).toContain("edge_purge");
      expect(logLine().line).toContain('"edgePurgeStatus":403');
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0]).toContain("ALERT edge purge failing (HTTP 403)");
    }
    expect(pause).not.toHaveBeenCalled();
    // Each run took newer objects: 3 runs x 32 = all 80 (no lease wait needed).
    expect(world.objects.every((o) => o.state === "deleted" && o.acknowledged === 1)).toBe(true);
    expect(world.stored.size).toBe(0);
  });

  it("acknowledges after three failed purges (HTTP 429), with the status in the run line", async () => {
    const world = createWorld({ media: 50 });
    for (let run = 1; run <= 2; run++) {
      info.mockClear();
      warn.mockClear();
      error.mockClear();
      const edge = recordingPurge(world, 429);
      await expect(runWith(world, edge)).rejects.toThrow("incomplete");
      expect(edge.purge).toHaveBeenCalledTimes(3);
      expect(logLine().line).toContain('"edgePurgeStatus":429');
      expect(logLine().line).toMatch(/"unpurged":\d+/);
      expect(alerts()).toEqual([expect.stringContaining("ALERT edge purge failing (HTTP 429)")]);
    }
    expect(world.objects.every((o) => o.state === "deleted")).toBe(true);
  });

  it("names a purge that got no reply, and never logs the token", async () => {
    process.env.MEDIA_CACHE_PURGE_TOKEN = "purge-token-fixture";
    process.env.MEDIA_CACHE_ZONE_ID = "0123456789abcdef0123456789abcdef";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      })
    );
    const world = createWorld({ media: 2 });
    await expect(
      runFoundationRetention({ rpc: world.rpc } as unknown as FoundationServiceApi, world.storage, {
        now: () => world.clock.at,
        pause,
      })
    ).rejects.toThrow("incomplete");
    expect(logLine().line).toContain('"edgePurgeStatus":"none"');
    expect(alerts()).toEqual([expect.stringContaining("ALERT edge purge failing (HTTP none)")]);
    expect(world.objects.every((o) => o.state === "deleted")).toBe(true);
    const everything = [...info.mock.calls, ...warn.mock.calls, ...error.mock.calls].join("\n");
    expect(everything).not.toContain("purge-token-fixture");
  });

  it("acknowledges nothing when the run has no time left to try three times, and finishes on a later run", async () => {
    const world = createWorld({ media: 2 });
    const failing = recordingPurge(world, 503);
    failing.purge.mockImplementationOnce(async () => {
      world.clock.at += CLEANUP_LIMITS.deadlineMs - 10_000;
      throw refused(503);
    });
    await expect(runWith(world, failing)).rejects.toThrow("incomplete");
    expect(failing.purge).toHaveBeenCalledOnce();
    expect(world.objects.every((o) => o.state === "cleanup_required" && !o.acknowledged)).toBe(
      true
    );
    expect(logLine().line).toContain('"edgePurge":"failed"');
    expect(alerts()).toEqual([]);
    // After the lease the objects are claimed again: deleting a missing key is
    // harmless, the purge is sent again and the objects are acknowledged.
    world.clock.at += LEASE_MS;
    info.mockClear();
    warn.mockClear();
    const edge = recordingPurge(world);
    expect(await runWith(world, edge)).toMatchObject({ deleted: 2 });
    expect(edge.purge).toHaveBeenCalledOnce();
    expect(world.objects.every((o) => o.acknowledged === 1)).toBe(true);
  });

  it("after a slow start-up, hanging purge requests still end in acknowledgements within the deadline", async () => {
    const world = createWorld({ media: 3 });
    // The sweeps take 7 s; every purge request hangs until its 5 s timeout.
    world.overrides.run_retention = () => {
      world.clock.at += 7_000;
      return { data: {}, error: null };
    };
    const started = world.clock.at;
    const edge = recordingPurge(world);
    edge.purge.mockImplementation(async () => {
      world.clock.at += 5_000;
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const run = runFoundationRetention(
      { rpc: world.rpc } as unknown as FoundationServiceApi,
      world.storage,
      {
        edgePurge: edge,
        now: () => world.clock.at,
        pause: async (ms) => {
          world.clock.at += ms;
        },
      }
    );
    await expect(run).rejects.toThrow("incomplete");
    expect(edge.purge).toHaveBeenCalledTimes(3);
    expect(world.objects.every((o) => o.state === "deleted" && o.acknowledged === 1)).toBe(true);
    expect(world.clock.at - started).toBeLessThan(CLEANUP_LIMITS.deadlineMs);
    expect(logLine().line).toContain('"edgePurgeStatus":"none"');
  });

  it("keeps room for the purge requests when storage refuses the batch request", async () => {
    for (const fail of [undefined, 429] as const) {
      info.mockClear();
      warn.mockClear();
      const world = createWorld({ media: 9 });
      world.storage.deleteMany.mockRejectedValue(new Error("batch reply names no requested key"));
      const edge = recordingPurge(world, fail);
      const run = runWith(world, edge);
      if (fail) await expect(run).rejects.toThrow("incomplete");
      else await run;
      // The run reached its single log line instead of overrunning its budget.
      expect(logLine().line).toContain('"batchFallback":true');
      expect(world.subrequests() + edge.purge.mock.calls.length).toBeLessThanOrEqual(
        CLEANUP_LIMITS.subrequests
      );
      expect(world.objects.filter((o) => o.state === "deleted").length).toBeGreaterThan(0);
    }
  });

  it("claims at most 50 objects a round (Cloudflare's 100 prefixes, two per object) and counts the purge in the budget", async () => {
    const world = createWorld({ media: 300 });
    const edge = recordingPurge(world);
    await runWith(world, edge, { subrequests: 400, mediaClaimPerRound: 150 });
    for (const [, args] of world.claims()) expect(args.p_limit).toBeLessThanOrEqual(50);
    for (const [keys] of edge.purge.mock.calls) expect(keys.length).toBeLessThanOrEqual(100);
    expect(world.subrequests() + edge.purge.mock.calls.length).toBeLessThanOrEqual(400);

    const small = createWorld({ media: 500 });
    const smallEdge = recordingPurge(small);
    await runWith(small, smallEdge);
    // 40 - 2 sweeps - evidence claim - media claim - batch delete in each
    // bucket - 3 purge requests = 31 acknowledgements (three fewer than
    // without the purge).
    expect(small.rpc).toHaveBeenCalledWith("claim_media_cleanup", { p_limit: 31 });
    expect(small.subrequests() + smallEdge.purge.mock.calls.length).toBeLessThanOrEqual(
      CLEANUP_LIMITS.subrequests
    );
  });

  it("with the token set, purges by prefix on the media host through Cloudflare's API", async () => {
    process.env.MEDIA_CACHE_PURGE_TOKEN = "purge-token-fixture";
    process.env.MEDIA_CACHE_ZONE_ID = "0123456789abcdef0123456789abcdef";
    process.env.NEXT_PUBLIC_MEDIA_URL = "https://media.verifymzansi.com";
    const fetchMock = vi.fn(async () => Response.json({ success: true, errors: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const world = createWorld({ media: 2 });
    expect(await world.run()).toMatchObject({ deleted: 2 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/zones/0123456789abcdef0123456789abcdef/purge_cache"
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer purge-token-fixture" });
    expect(JSON.parse(String(init.body))).toEqual({
      prefixes: world.objects.flatMap((o) =>
        purged(o.key).map((key) => `media.verifymzansi.com/${key}`)
      ),
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("treats a refused purge reply as a failure, and stays off for a bad zone id or another host", async () => {
    process.env.MEDIA_CACHE_PURGE_TOKEN = "purge-token-fixture";
    process.env.MEDIA_CACHE_ZONE_ID = "0123456789abcdef0123456789abcdef";
    const fetchMock = vi.fn(async () =>
      Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 403 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const refusedWorld = createWorld({ media: 1 });
    await expect(refusedWorld.run()).rejects.toThrow("incomplete");
    // A 403 is a setup error: not sent again, and the deletion is acknowledged.
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(refusedWorld.objects[0]!.state).toBe("deleted");
    expect(alerts()).toEqual([expect.stringContaining("(HTTP 403)")]);

    fetchMock.mockClear();
    info.mockClear();
    warn.mockClear();
    process.env.MEDIA_CACHE_ZONE_ID = "not-a-zone";
    await createWorld({ media: 1 }).run();
    process.env.MEDIA_CACHE_ZONE_ID = "0123456789abcdef0123456789abcdef";
    process.env.NEXT_PUBLIC_MEDIA_URL = "https://cdn.example.com";
    await createWorld({ media: 1 }).run();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
