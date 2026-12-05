import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { fetchWithRetry } from "@/lib/utils/fetch-retry";
import { xhrFetch, type UploadProgressHandler } from "@/lib/utils/xhr-upload";
import { mediaUploadTimeoutMs } from "@/lib/media/upload-policy";
import {
  appendTraceId,
  getPayloadError,
  getPayloadTraceId,
  parseUploadJson,
  parseUploadResponse,
} from "@/app/post/_lib/media-upload-response";
import { normalizeCreatePostRuntimeError } from "@/app/post/_lib/create-post-errors";
import { videoReportHeaders, type VideoReport } from "@/lib/media/video-rule";
import type { UploadArea } from "@/types/enums";

export async function uploadMediaViaServer({
  files,
  area,
  expectedCount = files.length,
  fallbackMessage,
  preferPayloadError = false,
  timeoutMs,
  onProgress,
  videoReport,
}: {
  files: File[];
  area: UploadArea;
  expectedCount?: number;
  fallbackMessage: string;
  preferPayloadError?: boolean;
  timeoutMs?: number;
  /** Percent of the request body sent (0-100); switches the request to XHR. */
  onProgress?: UploadProgressHandler;
  /** How a single prepared video was made, stored with its facts. */
  videoReport?: VideoReport;
}): Promise<string[]> {
  // An MP4, or a MOV the phone could not convert (the server converts it).
  const video =
    files.length === 1 && (files[0].type === "video/mp4" || files[0].type === "video/quicktime")
      ? files[0]
      : null;
  let body: BodyInit;
  let headers: Headers;
  if (video) {
    // A video goes as the whole body: the server reads it once into one
    // buffer (no multipart copy), with its report in headers.
    body = video;
    headers = withCsrfHeaders({ "Content-Type": video.type, ...videoReportHeaders(videoReport) });
  } else {
    const uploadData = new FormData();
    uploadData.append("area", area);
    files.forEach((file) => uploadData.append("files", file));
    body = uploadData;
    headers = withCsrfHeaders();
  }

  const response = await fetchWithRetry(
    "/api/media/upload",
    { method: "POST", headers, body },
    undefined,
    timeoutMs ?? mediaUploadTimeoutMs(files.reduce((total, file) => total + file.size, 0)),
    onProgress ? (input, init) => xhrFetch(input, init, onProgress) : undefined
  );

  const payload = await parseUploadJson(response);
  const { urls, errors } = parseUploadResponse(payload);
  const uploadSucceeded = response.ok && errors.length === 0 && urls.length === expectedCount;

  if (!uploadSucceeded) {
    const traceId = getPayloadTraceId(payload, response);
    const payloadMessage = errors[0] ?? getPayloadError(payload);
    const message =
      preferPayloadError && payloadMessage
        ? normalizeCreatePostRuntimeError(new Error(payloadMessage), fallbackMessage)
        : fallbackMessage;
    throw new Error(appendTraceId(message, traceId));
  }

  return urls;
}

export async function uploadMediaFileViaServer({
  file,
  area,
  fallbackMessage,
  preferPayloadError,
  timeoutMs,
  onProgress,
  videoReport,
}: {
  file: File;
  area: UploadArea;
  fallbackMessage: string;
  preferPayloadError?: boolean;
  timeoutMs?: number;
  onProgress?: UploadProgressHandler;
  videoReport?: VideoReport;
}): Promise<string> {
  const urls = await uploadMediaViaServer({
    files: [file],
    area,
    expectedCount: 1,
    fallbackMessage,
    preferPayloadError,
    timeoutMs,
    onProgress,
    videoReport,
  });

  return urls[0] ?? "";
}
