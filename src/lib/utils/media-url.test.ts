import { afterEach, describe, it, expect, vi } from "vitest";
import {
  isTrustedPlatformMediaUrl,
  extractMediaStorageKey,
  normalizeMediaUrl,
  normalizeVideoUrl,
} from "./media-url";

describe("isTrustedPlatformMediaUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("trusts media.verifymzansi.com", () => {
    expect(isTrustedPlatformMediaUrl("https://media.verifymzansi.com/photos/abc.jpg")).toBe(true);
  });

  it("trusts only this project's R2 account", () => {
    vi.stubEnv("R2_ACCOUNT_ID", "xyz");
    expect(isTrustedPlatformMediaUrl("https://xyz.r2.cloudflarestorage.com/img.png")).toBe(true);
    expect(isTrustedPlatformMediaUrl("https://other.r2.cloudflarestorage.com/img.png")).toBe(false);
  });

  it("trusts only this project's Supabase host", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    expect(isTrustedPlatformMediaUrl("https://abc.supabase.co/storage/v1/img.jpg")).toBe(true);
    expect(isTrustedPlatformMediaUrl("https://attacker.supabase.co/storage/v1/img.jpg")).toBe(
      false
    );
  });

  it("rejects unknown hosts", () => {
    expect(isTrustedPlatformMediaUrl("https://evil.example.com/img.jpg")).toBe(false);
  });

  it("rejects invalid URLs", () => {
    expect(isTrustedPlatformMediaUrl("not-a-url")).toBe(false);
  });
});

describe("extractMediaStorageKey", () => {
  it("extracts key from raw storage key", () => {
    expect(extractMediaStorageKey("media/listing/abc.jpg")).toBe("media/listing/abc.jpg");
  });

  it("extracts key from proxy prefix", () => {
    expect(extractMediaStorageKey("/api/media/serve/photos/abc.jpg")).toBe("photos/abc.jpg");
  });

  it("extracts key from absolute app proxy URL", () => {
    expect(
      extractMediaStorageKey("https://verifymzansi.com/api/media/serve/media/listing/abc.jpg")
    ).toBe("media/listing/abc.jpg");
  });

  it("extracts key from media base URL", () => {
    expect(extractMediaStorageKey("https://media.verifymzansi.com/photos/abc.jpg")).toBe(
      "photos/abc.jpg"
    );
  });

  it("extracts key from staging media base URL", () => {
    expect(extractMediaStorageKey("https://media-staging.verifymzansi.com/photos/abc.jpg")).toBe(
      "photos/abc.jpg"
    );
  });

  it("extracts key from R2 URL", () => {
    expect(extractMediaStorageKey("https://xyz.r2.cloudflarestorage.com/photos/abc.jpg")).toBe(
      "photos/abc.jpg"
    );
  });

  it("returns null for unrecognized URL", () => {
    expect(extractMediaStorageKey("https://other.example.com/img.jpg")).toBeNull();
  });
});

describe("normalizeMediaUrl", () => {
  it("returns empty string for null/undefined", () => {
    expect(normalizeMediaUrl(null)).toBe("");
    expect(normalizeMediaUrl(undefined)).toBe("");
  });

  it("returns proxy route for image URLs", () => {
    const result = normalizeMediaUrl("https://media.verifymzansi.com/photos/abc.jpg");
    expect(result).toBe("/api/media/serve/photos/abc.jpg");
  });

  it("serves video URLs directly from the R2 custom domain", () => {
    const result = normalizeMediaUrl("https://media.verifymzansi.com/videos/clip.mp4");
    expect(result).toBe("https://media.verifymzansi.com/videos/clip.mp4");
  });

  it("returns original string for unrecognized URL", () => {
    expect(normalizeMediaUrl("https://other.example.com/img.jpg")).toBe(
      "https://other.example.com/img.jpg"
    );
  });

  it("serves webm videos directly from the R2 custom domain", () => {
    const result = normalizeMediaUrl("https://media.verifymzansi.com/videos/clip.webm");
    expect(result).toBe("https://media.verifymzansi.com/videos/clip.webm");
  });

  it("serves .mov videos directly from the R2 custom domain", () => {
    const result = normalizeMediaUrl("https://media.verifymzansi.com/videos/legacy.mov");
    expect(result).toBe("https://media.verifymzansi.com/videos/legacy.mov");
  });

  it("rewrites stored R2/S3 video URLs to the custom domain", () => {
    const result = normalizeMediaUrl(
      "https://verifymzansi-public.acct.r2.cloudflarestorage.com/media/listing/u/clip.mp4"
    );
    expect(result).toBe("https://media.verifymzansi.com/media/listing/u/clip.mp4");
  });
});

describe("normalizeVideoUrl", () => {
  it("returns empty string for null/undefined", () => {
    expect(normalizeVideoUrl(null)).toBe("");
    expect(normalizeVideoUrl(undefined)).toBe("");
  });

  it("serves mp4 videos directly from the R2 custom domain", () => {
    const result = normalizeVideoUrl("https://media.verifymzansi.com/videos/clip.mp4");
    expect(result).toBe("https://media.verifymzansi.com/videos/clip.mp4");
  });

  it("serves webm videos directly from the R2 custom domain", () => {
    const result = normalizeVideoUrl("https://media.verifymzansi.com/videos/clip.webm");
    expect(result).toBe("https://media.verifymzansi.com/videos/clip.webm");
  });

  it("serves .mov videos directly from the R2 custom domain", () => {
    const result = normalizeVideoUrl("https://media.verifymzansi.com/videos/legacy.mov");
    expect(result).toBe("https://media.verifymzansi.com/videos/legacy.mov");
  });

  it("returns original string for unrecognized URL", () => {
    expect(normalizeVideoUrl("https://other.example.com/vid.mp4")).toBe(
      "https://other.example.com/vid.mp4"
    );
  });

  it("serves extensionless foundation videos directly from R2 CDN and preserves #light across hosts", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(normalizeVideoUrl(`https://media.verifymzansi.com/media/${id}#light`)).toBe(
      `https://media.verifymzansi.com/media/${id}#light`
    );
    expect(normalizeVideoUrl(`/api/media/serve/media/${id}#light`)).toBe(
      `https://media.verifymzansi.com/media/${id}#light`
    );
    expect(extractMediaStorageKey(`https://media-staging.verifymzansi.com/media/${id}#light`)).toBe(
      `media/${id}#light`
    );
    expect(
      extractMediaStorageKey(`https://verifymzansi.com/api/media/serve/media/${id}#light`)
    ).toBe(`media/${id}#light`);
  });

  it("falls back to the local media proxy when NEXT_PUBLIC_MEDIA_URL is a local test host", () => {
    vi.stubEnv("NEXT_PUBLIC_MEDIA_URL", "http://127.0.0.1:3000/e2e-media");
    try {
      const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
      expect(normalizeVideoUrl(`http://127.0.0.1:3000/e2e-media/media/${id}#light`)).toBe(
        `/api/media/serve/media/${id}#light`
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
