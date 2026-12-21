/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { FoundationSessionError } from "@/lib/foundation/request-api";

const { authenticate, rpc, detail, readObject } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  rpc: vi.fn(),
  detail: vi.fn(),
  readObject: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-route", () => ({
  createFoundationRouteContext: () => ({ authenticate, respond: (r: Response) => r }),
}));
vi.mock("@/lib/foundation/public-api", () => ({ createFoundationPublicApi: () => ({}) }));
vi.mock("@/lib/foundation/marketplace-read", () => ({ readRestoredPublicDetail: detail }));
vi.mock("@/lib/services/storage", () => ({ getR2ObjectStream: readObject }));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkLocalRateLimit: () => ({ limited: false }),
  getClientIp: () => "127.0.0.1",
}));

const post = "11111111-1111-4111-8111-111111111111";
const key = "media/22222222-2222-4222-8222-222222222222";
const approved = {
  post_id: post,
  title: "Village stay",
  kind: "business",
  area: "business",
  public_path: "/mzansi-business/" + post,
  shared_since: "2026-12-20T00:00:00Z",
};
function download(file = key, headers: Record<string, string> = {}) {
  return GET(
    new NextRequest(
      "https://verifymzansi.com/api/admin/social-sharing/download?post=" + post + "&file=" + file,
      { headers }
    )
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  authenticate.mockResolvedValue({ rpc });
  rpc.mockResolvedValue({ data: { shareable: [approved], withdrawn_recently: [] }, error: null });
  detail.mockResolvedValue({
    id: post,
    kind: "business",
    title: "Village stay",
    media: [{ kind: "video", object_key: key, has_light: true, position: 0 }],
  });
  readObject.mockImplementation(() => ({
    size: 4,
    contentType: "video/mp4",
    body: new Response("full").body,
  }));
});

describe("Social sharing downloads", () => {
  it("streams the approved full version unchanged with a private filename response", async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("full");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="village-stay-video-1.mp4"'
    );
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(readObject).toHaveBeenCalledWith(expect.any(String), key);
    expect(rpc).toHaveBeenCalledWith("list_shareable_posts", { p_limit: 500 }, { get: false });
  });
  it("checks permission again on the same URL after withdrawal", async () => {
    expect((await download()).status).toBe(200);
    rpc.mockResolvedValue({ data: { shareable: [], withdrawn_recently: [] }, error: null });
    expect((await download()).status).toBe(403);
    expect(readObject).toHaveBeenCalledTimes(1);
  });
  it("requires sign-in and the database admin capability with MFA", async () => {
    authenticate.mockRejectedValueOnce(new FoundationSessionError(401));
    expect((await download()).status).toBe(401);
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "forbidden" } });
    expect((await download()).status).toBe(403);
    expect(detail).not.toHaveBeenCalled();
    expect(readObject).not.toHaveBeenCalled();
  });
  it("rejects other posts' files, stale edits, lighter copies and off-site requests", async () => {
    expect((await download("media/" + post)).status).toBe(404);
    expect((await download(key + ".light.mp4")).status).toBe(404);
    expect((await download(key, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    detail.mockResolvedValue(null);
    expect((await download()).status).toBe(404);
    expect(readObject).not.toHaveBeenCalled();
  });
  it("fails closed if permission cannot be confirmed", async () => {
    rpc.mockRejectedValue(new Error("unavailable"));
    expect((await download()).status).toBe(503);
    expect(readObject).not.toHaveBeenCalled();
  });
});
