import path from "node:path";

export type RouteBundle = {
  route: string;
  sizeBytes: number;
  files: string[];
};

function toPosixPath(value: string): string {
  return value.replace(/\\/g, "/");
}

function stripAppRouteGroup(segment: string): boolean {
  return segment.startsWith("(") && segment.endsWith(")");
}

export function routeFromAppChunk(appChunksDir: string, filePath: string): string | null {
  const relativePath = toPosixPath(path.relative(appChunksDir, filePath));
  if (
    relativePath.startsWith("../") ||
    path.isAbsolute(relativePath) ||
    !relativePath.endsWith(".js")
  ) {
    return null;
  }

  const segments = relativePath.split("/").filter(Boolean);
  const fileName = segments.pop();
  if (!fileName) {
    return null;
  }

  const chunkName = fileName.replace(/-[a-f0-9]+\.js$/i, "").replace(/\.js$/i, "");
  const routeSegments = segments.filter((segment) => !stripAppRouteGroup(segment));

  if (chunkName !== "page") {
    routeSegments.push(chunkName);
  }

  return routeSegments.length > 0 ? `/${routeSegments.join("/")}` : "/";
}

export function collectAppRouteBundles(
  appChunkFiles: string[],
  appChunksDir: string,
  getFileSize: (filePath: string) => number
): RouteBundle[] {
  const byRoute = new Map<string, RouteBundle>();

  for (const filePath of appChunkFiles) {
    const route = routeFromAppChunk(appChunksDir, filePath);
    if (!route) {
      continue;
    }

    const existing = byRoute.get(route);
    if (existing) {
      existing.sizeBytes += getFileSize(filePath);
      existing.files.push(filePath);
      continue;
    }

    byRoute.set(route, {
      route,
      sizeBytes: getFileSize(filePath),
      files: [filePath],
    });
  }

  return [...byRoute.values()];
}

/** The part of a route's client reference manifest the budget reads. */
export type ClientReferenceManifest = {
  clientModules?: Record<string, { chunks?: unknown[] }>;
  entryCSSFiles?: Record<string, Array<{ path?: unknown }>>;
};

/**
 * Every JavaScript file a route's client components can load at start: the
 * chunk paths named by its client reference manifest (`chunks` alternates
 * chunk ids and URL-encoded paths), as file paths relative to `.next/`. Code loaded later with
 * `import()` is not listed there, which is the point: it is not part of the
 * page's first download.
 */
export function routeClientChunkFiles(manifest: ClientReferenceManifest): string[] {
  const files = new Set<string>();
  for (const entry of Object.values(manifest.clientModules ?? {})) {
    for (const chunk of entry?.chunks ?? []) {
      if (typeof chunk !== "string" || !chunk.endsWith(".js")) continue;
      // Paths are URL-encoded (`app/listing/%5Bid%5D/...`); the files on disk are not.
      files.add(decodeURIComponent(chunk.replace(/^\/?_next\//, "").replace(/^\//, "")));
    }
  }
  return [...files].sort();
}

/**
 * Returns the suffix keys in `entryCSSFiles` that actually render for `route`:
 * the root layout, every intermediate ancestor layout along `route`, and the
 * route's own page entry. Excludes sibling pages/layouts (`src/app/page`,
 * `src/app/(auth)/layout`, etc.) that Next.js includes in the shared manifest map.
 */
function routeCssManifestSuffixes(route: string): Set<string> {
  const normalized = toPosixPath(route).replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  const suffixes = new Set<string>(["/app/layout", `/app/${normalized}`]);
  // Ancestor directories between `app/` and the final `page` segment.
  for (let i = 1; i < parts.length; i += 1) {
    suffixes.add(`/app/${parts.slice(0, i).join("/")}/layout`);
  }
  return suffixes;
}

/**
 * Every render-blocking CSS file a route loads at start, as paths relative to
 * `.next/`. Route-only stylesheets split out of `globals.css` only count on the
 * routes whose layout chain or page entry actually imports them.
 */
export function routeEntryCssFiles(manifest: ClientReferenceManifest, route?: string): string[] {
  const allowedSuffixes = route ? routeCssManifestSuffixes(route) : null;
  const files = new Set<string>();
  for (const [key, entries] of Object.entries(manifest.entryCSSFiles ?? {})) {
    if (!Array.isArray(entries)) continue;
    if (allowedSuffixes) {
      const normalizedKey = toPosixPath(key);
      let matches = false;
      for (const suffix of allowedSuffixes) {
        if (normalizedKey.endsWith(suffix)) {
          matches = true;
          break;
        }
      }
      if (!matches) continue;
    }
    for (const entry of entries) {
      const cssPath = entry?.path;
      if (typeof cssPath !== "string" || !cssPath.endsWith(".css")) continue;
      files.add(decodeURIComponent(cssPath.replace(/^\/?_next\//, "").replace(/^\//, "")));
    }
  }
  return [...files].sort();
}
