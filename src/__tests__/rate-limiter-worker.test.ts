import { describe, expect, it, vi } from "vitest";
import rateLimiterWorker, { RateLimiterDO } from "../../workers/rate-limiter";

interface MemoryStorage {
  get: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  setAlarm: ReturnType<typeof vi.fn>;
  deleteAll: ReturnType<typeof vi.fn>;
}

function createMemoryStorage(): MemoryStorage {
  const store = new Map<string, unknown>();

  return {
    get: vi.fn(async (keyOrKeys: string | string[]) => {
      if (Array.isArray(keyOrKeys)) {
        const result = new Map<string, unknown>();
        for (const key of keyOrKeys) {
          if (store.has(key)) result.set(key, store.get(key));
        }
        return result;
      }
      return store.get(keyOrKeys);
    }),
    put: vi.fn(async (keyOrEntries: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrEntries === "string") {
        store.set(keyOrEntries, value);
        return;
      }
      for (const [entryKey, entryValue] of Object.entries(keyOrEntries)) {
        store.set(entryKey, entryValue);
      }
    }),
    setAlarm: vi.fn(async () => {}),
    deleteAll: vi.fn(async () => {
      store.clear();
    }),
  };
}

function createKvNamespace() {
  const store = new Map<string, string>();

  return {
    store,
    namespace: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
    },
  };
}

function createDurableObjectNamespace() {
  const instances = new Map<string, RateLimiterDO>();

  return {
    idFromName: vi.fn((name: string) => name as never),
    get: vi.fn((id: string) => ({
      fetch: (input: RequestInfo, init?: RequestInit) => {
        let instance = instances.get(id);
        if (!instance) {
          instance = new RateLimiterDO({ storage: createMemoryStorage() } as never);
          instances.set(id, instance);
        }

        const request =
          input instanceof Request ? input : new Request(String(input), init ?? { method: "POST" });
        return instance.fetch(request);
      },
    })),
  };
}

function createWorkerEnv({ useDurableObject = true }: { useDurableObject?: boolean } = {}) {
  const kv = createKvNamespace();

  return {
    kvStore: kv.store,
    env: {
      WORKER_API_KEY: "worker-key",
      OTP_RATE_LIMITS: kv.namespace,
      RATE_LIMITER_DO: useDurableObject ? createDurableObjectNamespace() : undefined,
    },
  };
}

function createWorkerRequest(action: string, key: string): Request {
  return new Request("https://worker.example", {
    method: "POST",
    headers: {
      Authorization: "Bearer worker-key",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, key }),
  });
}

describe("rate-limiter worker", () => {
  it.each([true, false])(
    "applies the established owner upload/read policies (Durable Object: %s)",
    async (useDurableObject) => {
      const { env } = createWorkerEnv({ useDurableObject });
      for (const [action, limit] of [
        ["profile:avatar", 5],
        ["inbox:read", 60],
        ["inbox:update", 30],
        ["posts:action", 30],
      ] as const) {
        for (let n = 0; n < limit; n++)
          expect(
            (await rateLimiterWorker.fetch(createWorkerRequest(action, action), env as never))
              .status
          ).toBe(200);
        expect(
          (await rateLimiterWorker.fetch(createWorkerRequest(action, action), env as never)).status
        ).toBe(429);
      }
    }
  );
  it.each([true, false])(
    "limits governance mutations to ten per minute (Durable Object: %s)",
    async (useDurableObject) => {
      const { env } = createWorkerEnv({ useDurableObject });
      for (let attempt = 0; attempt < 10; attempt++) {
        expect(
          (
            await rateLimiterWorker.fetch(
              createWorkerRequest("admin:governance:decide", "synthetic-governor"),
              env as never
            )
          ).status
        ).toBe(200);
      }
      expect(
        (
          await rateLimiterWorker.fetch(
            createWorkerRequest("admin:governance:decide", "synthetic-governor"),
            env as never
          )
        ).status
      ).toBe(429);
    }
  );

  it("keeps the hourly governance limit and does not consume minute quota on refusal", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });
    kvStore.set("admin:governance:decide:synthetic-governor:3600", "60");
    expect(
      (
        await rateLimiterWorker.fetch(
          createWorkerRequest("admin:governance:decide", "synthetic-governor"),
          env as never
        )
      ).status
    ).toBe(429);
    expect(kvStore.get("admin:governance:decide:synthetic-governor:60")).toBeUndefined();
  });
  it("rejects invalid external worker payloads", async () => {
    const { env } = createWorkerEnv({ useDurableObject: false });
    const res = await rateLimiterWorker.fetch(
      new Request("https://worker.example", {
        method: "POST",
        headers: {
          Authorization: "Bearer worker-key",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "bad action" }),
      }),
      env as never
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "action contains invalid characters" });
  });

  it("rejects invalid durable-object checks payloads", async () => {
    const rateLimiterDo = new RateLimiterDO({
      storage: createMemoryStorage(),
    } as never);

    const res = await rateLimiterDo.fetch(
      new Request("https://do.internal/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checks: [] }),
      })
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "At least one rate limit check is required",
    });
  });

  it("allows exactly 50 auth:register requests before blocking the 51st", async () => {
    const { env } = createWorkerEnv();

    for (let attempt = 1; attempt <= 50; attempt += 1) {
      const res = await rateLimiterWorker.fetch(
        createWorkerRequest("auth:register", "198.51.100.10"),
        env as never
      );
      expect(res.status).toBe(200);
    }

    const limited = await rateLimiterWorker.fetch(
      createWorkerRequest("auth:register", "198.51.100.10"),
      env as never
    );

    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({
      error: "rate_limited",
      retryAfter: expect.any(Number),
    });
  });

  it("allows exactly 20 verification:session-start requests before blocking the 21st", async () => {
    const { env } = createWorkerEnv();

    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const res = await rateLimiterWorker.fetch(
        createWorkerRequest("verification:session-start", "user-123"),
        env as never
      );
      expect(res.status).toBe(200);
    }

    const limited = await rateLimiterWorker.fetch(
      createWorkerRequest("verification:session-start", "user-123"),
      env as never
    );

    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({
      error: "rate_limited",
      retryAfter: expect.any(Number),
    });
  });

  it("caps password setup emails at three an hour per account without blocking another account", async () => {
    const { env } = createWorkerEnv();
    const send = (key: string) =>
      rateLimiterWorker.fetch(createWorkerRequest("auth:password-setup", key), env as never);
    for (let attempt = 0; attempt < 3; attempt++)
      expect((await send("account:user-1")).status).toBe(200);
    expect((await send("account:user-1")).status).toBe(429);
    expect((await send("account:user-2")).status).toBe(200);
  });

  it("caps current-password checks at five an hour per account without blocking another account", async () => {
    const { env } = createWorkerEnv();
    const check = (key: string) =>
      rateLimiterWorker.fetch(
        createWorkerRequest("auth:change-password:verify", key),
        env as never
      );
    for (let attempt = 0; attempt < 5; attempt++)
      expect((await check("account:user-1")).status).toBe(200);
    expect((await check("account:user-1")).status).toBe(429);
    expect((await check("account:user-2")).status).toBe(200);
  });

  it.each(["auth:reset-password:address", "auth:change-password:address", "account:email-change"])(
    "lets twenty people behind one mobile network address through %s in an hour",
    async (action) => {
      const { env } = createWorkerEnv();
      for (let person = 0; person < 20; person++)
        expect(
          (await rateLimiterWorker.fetch(createWorkerRequest(action, "203.0.113.9"), env as never))
            .status
        ).toBe(200);
    }
  );

  it("keeps a platform-wide budget for password setup emails", async () => {
    const { env } = createWorkerEnv();
    for (let attempt = 0; attempt < 30; attempt++)
      expect(
        (
          await rateLimiterWorker.fetch(
            createWorkerRequest("auth:password-setup:global", "global"),
            env as never
          )
        ).status
      ).toBe(200);
    expect(
      (
        await rateLimiterWorker.fetch(
          createWorkerRequest("auth:password-setup:global", "global"),
          env as never
        )
      ).status
    ).toBe(429);
  });

  it.each([
    // One per 120 s per account: longer than Auth's own interval between emails.
    ["account:email-change:account", 1],
    ["account:email-change:recipient", 3],
    ["account:email-change:address", 10],
  ] as const)("caps %s at %i per key without blocking another key", async (action, allowed) => {
    const { env } = createWorkerEnv();
    const send = (key: string) =>
      rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never);
    for (let attempt = 0; attempt < allowed; attempt++)
      expect((await send("key-1")).status).toBe(200);
    const refused = await send("key-1");
    expect(refused.status).toBe(429);
    if (action === "account:email-change:account") {
      const { retryAfter } = (await refused.json()) as { retryAfter: number };
      expect(retryAfter).toBeGreaterThan(60);
      expect(retryAfter).toBeLessThanOrEqual(120);
    }
    expect((await send("key-2")).status).toBe(200);
  });

  it("keeps a platform-wide budget for email changes", async () => {
    const { env } = createWorkerEnv();
    const send = () =>
      rateLimiterWorker.fetch(
        createWorkerRequest("account:email-change:global", "global"),
        env as never
      );
    for (let attempt = 0; attempt < 30; attempt++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });

  it.each(["verification:manual-location", "verification:location-detect"])(
    "caps %s at ten attempts per key without blocking another key",
    async (action) => {
      const { env } = createWorkerEnv();
      for (let attempt = 0; attempt < 10; attempt++) {
        expect(
          (await rateLimiterWorker.fetch(createWorkerRequest(action, "user-1"), env as never))
            .status
        ).toBe(200);
      }
      expect(
        (await rateLimiterWorker.fetch(createWorkerRequest(action, "user-1"), env as never)).status
      ).toBe(429);
      expect(
        (await rateLimiterWorker.fetch(createWorkerRequest(action, "user-2"), env as never)).status
      ).toBe(200);
    }
  );

  // The limits as the routes use them: the shared address first, then the account.
  it("lets 50 members on one mobile network address verify in the same minute", async () => {
    const { env } = createWorkerEnv();
    const send = async (action: string, key: string) =>
      (await rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never)).status;
    for (let member = 0; member < 50; member++)
      for (const [action, times] of [
        ["verification:status", 6],
        ["verification:capture-token", 2],
        ["verification:upload", 2],
        ["verification:handoff", 1],
        ["verification:handoff-open", 1],
        ["verification:manual-location", 1],
      ] as const)
        for (let time = 0; time < times; time++) {
          expect(await send(`${action}:address`, "203.0.113.5"), action).toBe(200);
          expect(await send(action, `member-${member}`), action).toBe(200);
        }
  });

  it("still stops one member's photo flood, and a flood from one address", async () => {
    const { env } = createWorkerEnv();
    const send = async (action: string, key: string) =>
      (await rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never)).status;
    for (let time = 0; time < 10; time++)
      expect(await send("verification:upload", "member-1")).toBe(200);
    expect(await send("verification:upload", "member-1")).toBe(429);
    expect(await send("verification:upload", "member-2")).toBe(200);
    for (let time = 0; time < 120; time++)
      expect(await send("verification:upload:address", "203.0.113.5")).toBe(200);
    expect(await send("verification:upload:address", "203.0.113.5")).toBe(429);
  });

  it("lets 50 members on one address confirm their phone numbers in the same hour", async () => {
    const { env } = createWorkerEnv();
    const send = async (action: string, key: string) =>
      (await rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never)).status;
    for (let member = 0; member < 50; member++) {
      expect(await send("otp:send:ip", "203.0.113.5")).toBe(200);
      expect(await send("otp:send:user", `member-${member}`)).toBe(200);
      expect(await send("otp:verify", "203.0.113.5")).toBe(200);
      expect(await send("otp:verify:user", `member-${member}`)).toBe(200);
    }
  });

  it("still stops one member's code requests and guesses, and a flood from one address", async () => {
    const { env } = createWorkerEnv();
    const send = async (action: string, key: string) =>
      (await rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never)).status;
    for (const [action, key, allowed] of [
      ["otp:send:user", "member-1", 5],
      ["otp:verify:user", "member-1", 10],
      ["otp:send:ip", "203.0.113.5", 100],
      ["otp:verify", "203.0.113.5", 60],
    ] as const) {
      for (let time = 0; time < allowed; time++) expect(await send(action, key), action).toBe(200);
      expect(await send(action, key), action).toBe(429);
    }
  });

  it("counts location detection apart from manual location", async () => {
    const { env } = createWorkerEnv();
    for (let attempt = 0; attempt < 10; attempt++)
      await rateLimiterWorker.fetch(
        createWorkerRequest("verification:location-detect", "user-1"),
        env as never
      );
    expect(
      (
        await rateLimiterWorker.fetch(
          createWorkerRequest("verification:manual-location", "user-1"),
          env as never
        )
      ).status
    ).toBe(200);
  });

  it("lets 50 people on one address sign up and sign in, but stops wrong passwords", async () => {
    const { env } = createWorkerEnv();
    const send = async (action: string, key: string) =>
      (await rateLimiterWorker.fetch(createWorkerRequest(action, key), env as never)).status;
    for (let member = 0; member < 50; member++) {
      expect(await send("auth:register", "v4:203.0.113.5")).toBe(200);
      expect(await send("auth:login", "203.0.113.5")).toBe(200);
      expect(await send("auth:login:email", `network-email:${member}`)).toBe(200);
    }
    for (let attempt = 0; attempt < 10; attempt++)
      expect(await send("auth:login:email", "network-email:guessed")).toBe(200);
    expect(await send("auth:login:email", "network-email:guessed")).toBe(429);
  });

  it("stores generic fallback counters per tier instead of reusing one key", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });

    const res = await rateLimiterWorker.fetch(
      createWorkerRequest("auth:register", "203.0.113.5"),
      env as never
    );

    expect(res.status).toBe(200);
    expect(kvStore.get("auth:register:203.0.113.5:600")).toBe("1");
    expect(kvStore.get("auth:register:203.0.113.5:3600")).toBe("1");
    expect(kvStore.get("auth:register:203.0.113.5:86400")).toBe("1");
  });

  it("gives the IPv6 /48 sign-up bucket wider limits than one address", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });

    const res = await rateLimiterWorker.fetch(
      createWorkerRequest("auth:register:network", "v6:2001:db8:1::/48"),
      env as never
    );

    expect(res.status).toBe(200);
    expect(kvStore.get("auth:register:network:v6:2001:db8:1::/48:600")).toBe("1");
    expect(kvStore.get("auth:register:network:v6:2001:db8:1::/48:86400")).toBe("1");
  });

  it("applies the dedicated OTP tiers to the otp:send action", async () => {
    const { env } = createWorkerEnv();

    const first = await rateLimiterWorker.fetch(
      createWorkerRequest("otp:send", "user-1:+27821234567"),
      env as never
    );
    expect(first.status).toBe(200);

    // Second send inside 60 s must be blocked by the 1-per-60s tier —
    // before the fix, otp:send silently got the 30/minute default.
    const limited = await rateLimiterWorker.fetch(
      createWorkerRequest("otp:send", "user-1:+27821234567"),
      env as never
    );
    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({
      error: "rate_limited",
      retryAfter: expect.any(Number),
    });
  });

  it("stores otp:send fallback counters for all three OTP tiers", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });

    const res = await rateLimiterWorker.fetch(
      createWorkerRequest("otp:send", "user-2:+27821234567"),
      env as never
    );

    expect(res.status).toBe(200);
    expect(kvStore.get("otp:send:user-2:+27821234567:60")).toBe("1");
    expect(kvStore.get("otp:send:user-2:+27821234567:3600")).toBe("1");
    expect(kvStore.get("otp:send:user-2:+27821234567:86400")).toBe("1");
  });

  it("applies the underscore listing_create limits the app actually sends", async () => {
    const { env } = createWorkerEnv();

    // listing_create is 10 per minute — the 30/minute unknown-action default
    // would let the 11th request through, pinning the exact action string.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await rateLimiterWorker.fetch(
        createWorkerRequest("listing_create", "user-3"),
        env as never
      );
      expect(res.status).toBe(200);
    }

    const limited = await rateLimiterWorker.fetch(
      createWorkerRequest("listing_create", "user-3"),
      env as never
    );
    expect(limited.status).toBe(429);
  });

  it("does not consume earlier-tier quota when a later KV tier blocks", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });
    kvStore.set("auth:register:203.0.113.9:600", "9");
    kvStore.set("auth:register:203.0.113.9:3600", "150");

    const limited = await rateLimiterWorker.fetch(
      createWorkerRequest("auth:register", "203.0.113.9"),
      env as never
    );

    expect(limited.status).toBe(429);
    // The 600s tier passed its check but must NOT have been incremented.
    expect(kvStore.get("auth:register:203.0.113.9:600")).toBe("9");
    expect(kvStore.get("auth:register:203.0.113.9:3600")).toBe("150");
  });

  it("treats corrupted KV counters as zero for generic actions", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });
    kvStore.set("media:upload:user-4:60", "corrupted");

    const res = await rateLimiterWorker.fetch(
      createWorkerRequest("media:upload", "user-4"),
      env as never
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("119");
    expect(kvStore.get("media:upload:user-4:60")).toBe("1");
  });

  it("treats corrupted KV counters as zero on the legacy OTP path", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });
    kvStore.set("otp:send:+27821234567", "not-a-number");

    const res = await rateLimiterWorker.fetch(
      new Request("https://worker.example", {
        method: "POST",
        headers: {
          Authorization: "Bearer worker-key",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ key: "+27821234567" }),
      }),
      env as never
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-RateLimit-Remaining")).not.toBe("NaN");
  });

  it("rejects wrong API keys of any length with 401", async () => {
    const { env } = createWorkerEnv();

    for (const key of ["worker-key-extra", "w", ""]) {
      const res = await rateLimiterWorker.fetch(
        new Request("https://worker.example", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ action: "auth:login", key: "198.51.100.20" }),
        }),
        env as never
      );
      expect(res.status).toBe(401);
    }
  });

  it("rejects every caller with 401 when WORKER_API_KEY is unset", async () => {
    const { env } = createWorkerEnv();
    const unsetEnv = { ...env, WORKER_API_KEY: "" };

    for (const header of ["Bearer ", "Bearer undefined", ""]) {
      const res = await rateLimiterWorker.fetch(
        new Request("https://worker.example", {
          method: "POST",
          headers: { Authorization: header, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "auth:login", key: "198.51.100.20" }),
        }),
        unsetEnv as never
      );
      expect(res.status).toBe(401);
    }
  });

  it("accepts either credential during a bounded rotation without changing read-only counters", async () => {
    const { env, kvStore } = createWorkerEnv({ useDurableObject: false });
    const next = "rotation-fixture-".repeat(3);
    const rotating = {
      ...env,
      WORKER_API_KEY_NEXT: next,
      WORKER_API_KEY_NEXT_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
    };
    for (const key of [env.WORKER_API_KEY, next]) {
      const request = new Request("https://worker.example", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "auth:login", key: "rotation-probe", readOnly: true }),
      });
      expect((await rateLimiterWorker.fetch(request, rotating as never)).status).toBe(200);
    }
    expect(kvStore.size).toBe(0);
  });

  it("refuses unbounded, expired, malformed and incomplete rotation settings", async () => {
    const { env } = createWorkerEnv();
    const next = "rotation-fixture-".repeat(3);
    for (const settings of [
      {},
      { WORKER_API_KEY_NEXT_EXPIRES_AT: "not-a-date" },
      { WORKER_API_KEY_NEXT_EXPIRES_AT: new Date(Date.now() - 1).toISOString() },
      { WORKER_API_KEY_NEXT_EXPIRES_AT: new Date(Date.now() + 3 * 3_600_000).toISOString() },
      {
        WORKER_API_KEY: "",
        WORKER_API_KEY_NEXT_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        WORKER_API_KEY_NEXT: "short",
        WORKER_API_KEY_NEXT_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
      },
    ]) {
      const response = await rateLimiterWorker.fetch(
        new Request("https://worker.example", {
          method: "POST",
          headers: { Authorization: `Bearer ${settings.WORKER_API_KEY_NEXT ?? next}` },
          body: "{}",
        }),
        { ...env, WORKER_API_KEY_NEXT: next, ...settings } as never
      );
      expect(response.status).toBe(401);
    }
  });

  it("batches multi-tier counter reads and writes into single Durable Object storage calls", async () => {
    const storage = createMemoryStorage();
    const instance = new RateLimiterDO({ storage } as never);
    const res = await instance.fetch(
      new Request("https://do.internal/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checks: [
            { key: "auth:login:1.2.3.4:60", limit: 10, ttl: 60 },
            { key: "auth:login:1.2.3.4:3600", limit: 100, ttl: 3600 },
          ],
          readOnly: false,
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(storage.get).toHaveBeenCalledWith(["auth:login:1.2.3.4:60", "auth:login:1.2.3.4:3600"]);
    expect(storage.put).toHaveBeenCalledTimes(1);
    expect(storage.put).toHaveBeenCalledWith(
      expect.objectContaining({
        "auth:login:1.2.3.4:60": expect.objectContaining({ count: 1 }),
        "auth:login:1.2.3.4:3600": expect.objectContaining({ count: 1 }),
      })
    );
    expect(storage.setAlarm).toHaveBeenCalledTimes(1);

    // Subsequent increments within the scheduled alarm window skip redundant setAlarm writes.
    for (let i = 0; i < 4; i++) {
      const next = await instance.fetch(
        new Request("https://do.internal/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            checks: [
              { key: "auth:login:1.2.3.4:60", limit: 10, ttl: 60 },
              { key: "auth:login:1.2.3.4:3600", limit: 100, ttl: 3600 },
            ],
            readOnly: false,
          }),
        })
      );
      expect(next.status).toBe(200);
    }
    expect(storage.setAlarm).toHaveBeenCalledTimes(1);

    // After the alarm fires and clears counters, the next write schedules a fresh alarm.
    await instance.alarm();
    const afterAlarm = await instance.fetch(
      new Request("https://do.internal/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checks: [{ key: "auth:login:1.2.3.4:60", limit: 10, ttl: 60 }],
          readOnly: false,
        }),
      })
    );
    expect(afterAlarm.status).toBe(200);
    expect(storage.setAlarm).toHaveBeenCalledTimes(2);
  });
});
