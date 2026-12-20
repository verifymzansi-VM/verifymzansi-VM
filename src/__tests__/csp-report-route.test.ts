import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockWarn, mockCheckLocalRateLimit } = vi.hoisted(() => ({
  mockWarn: vi.fn(),
  mockCheckLocalRateLimit: vi.fn(() => ({ limited: false })),
}));

vi.mock("@/lib/utils/logger", () => ({
  createLogger: () => ({ warn: mockWarn }),
}));

vi.mock("@/lib/utils/rate-limit", () => ({
  checkLocalRateLimit: mockCheckLocalRateLimit,
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

import { POST } from "@/app/api/csp-report/route";

describe("POST /api/csp-report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckLocalRateLimit.mockReturnValue({ limited: false });
  });

  it("rejects empty CSP payloads", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }) as never
    );

    expect(res.status).toBe(400);
  });

  it("logs only validated CSP fields", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          "csp-report": {
            "blocked-uri": " https://evil.example/script.js ",
            "violated-directive": "script-src",
            "line-number": 42,
            ignored: "value",
          },
        }),
      }) as never
    );

    expect(res.status).toBe(204);
    expect(mockWarn).toHaveBeenCalledWith(
      "CSP violation",
      expect.objectContaining({
        blockedUri: "https://evil.example/script.js",
        violatedDirective: "script-src",
        lineNumber: 42,
      })
    );
  });

  it("removes credentials, query strings, fragments and inline payloads from report URLs", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          "csp-report": {
            "document-uri":
              "https://user:password@example.com/auth/callback?code=recovery-secret#email=private",
            "source-file": "https://example.com/script.js?token=private",
            "blocked-uri": "data:text/html,private-data",
          },
        }),
      }) as never
    );
    expect(res.status).toBe(204);
    expect(mockWarn).toHaveBeenCalledWith(
      "CSP violation",
      expect.objectContaining({
        documentUri: "https://example.com/auth/callback",
        sourceFile: "https://example.com/script.js",
        blockedUri: "data:",
      })
    );
    expect(JSON.stringify(mockWarn.mock.calls)).not.toContain("private");
    expect(JSON.stringify(mockWarn.mock.calls)).not.toContain("password");
  });

  it("returns 400 when reading the report body fails", async () => {
    const res = await POST({
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => {
        throw new Error("Disconnected");
      },
    } as never);
    expect(res.status).toBe(400);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it("rejects a multibyte report exceeding the byte limit", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ignored: "é".repeat(6_000) }),
      }) as never
    );
    expect(res.status).toBe(413);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it("accepts standard browser application/csp-report content-type", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body: JSON.stringify({
          "csp-report": {
            "blocked-uri": "https://blocked.example/a.js",
            "violated-directive": "script-src",
          },
        }),
      }) as never
    );

    expect(res.status).toBe(204);
    expect(mockWarn).toHaveBeenCalledWith(
      "CSP violation",
      expect.objectContaining({
        blockedUri: "https://blocked.example/a.js",
        violatedDirective: "script-src",
      })
    );
  });

  it("accepts W3C Reporting API v1 camelCase arrays with application/reports+json", async () => {
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/reports+json" },
        body: JSON.stringify([
          {
            type: "csp-violation",
            url: "https://verifymzansi.com/login",
            body: {
              blockedURL: "https://blocked.example/webkit.js?secret=1",
              effectiveDirective: "script-src-elem",
              documentURL: "https://verifymzansi.com/login?token=abc",
              sourceFile: "https://verifymzansi.com/app.js",
              lineNumber: 12,
            },
          },
        ]),
      }) as never
    );

    expect(res.status).toBe(204);
    expect(mockWarn).toHaveBeenCalledWith(
      "CSP violation",
      expect.objectContaining({
        blockedUri: "https://blocked.example/webkit.js",
        effectiveDirective: "script-src-elem",
        violatedDirective: "script-src-elem",
        documentUri: "https://verifymzansi.com/login",
        sourceFile: "https://verifymzansi.com/app.js",
        lineNumber: 12,
      })
    );
  });

  it("accepts Safari/WebKit reports with null optional fields and full-length directives", async () => {
    const longDirective = `script-src 'self' 'nonce-abc123' https://challenges.cloudflare.com https://media.verifymzansi.com ${"'strict-dynamic' ".repeat(10)}`;
    const res = await POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/reports+json" },
        body: JSON.stringify([
          {
            type: "csp-violation",
            url: "https://verifymzansi.com/login",
            body: {
              blockedURL: "inline",
              "violated-directive": longDirective,
              effectiveDirective: "script-src",
              documentURL: "https://verifymzansi.com/login",
              sourceFile: null,
              lineNumber: null,
            },
          },
        ]),
      }) as never
    );

    expect(res.status).toBe(204);
    expect(mockWarn).toHaveBeenCalledWith(
      "CSP violation",
      expect.objectContaining({
        blockedUri: "inline",
        effectiveDirective: "script-src",
        sourceFile: undefined,
        lineNumber: undefined,
      })
    );
  });
});
