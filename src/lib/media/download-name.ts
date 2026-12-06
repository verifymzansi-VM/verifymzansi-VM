/**
 * The media route's opt-in download name (`/api/media/serve/<key>?download=<name>`,
 * used by the staff social sharing tool): the file is sent as an attachment
 * named `<name>.<extension of its real type>`. Without a valid name the route
 * answers exactly as before.
 */
const DOWNLOAD_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOWNLOAD_NAME_MAX = 80;

/** The file type's own extension, for the photo and video types served inline. */
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/ogg": "ogv",
  "video/quicktime": "mov",
};

/** The requested download name when it is safe (lower-case letters, digits
 * and single hyphens, at most 80 characters); otherwise null. */
export function requestedDownloadName(value: string | null | undefined): string | null {
  if (!value || value.length > DOWNLOAD_NAME_MAX || !DOWNLOAD_NAME.test(value)) return null;
  return value;
}

/** `attachment; filename="<name>.<ext>"` for a photo or video type, or null for
 * any other type (its own disposition stays). */
export function downloadDisposition(name: string, contentType: string | null): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  const extension = Object.hasOwn(EXTENSIONS, type) ? EXTENSIONS[type] : null;
  return extension ? `attachment; filename="${name}.${extension}"` : null;
}
