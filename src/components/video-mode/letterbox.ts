/** Height the title (at most 2 lines) and price take, with the gap above them. */
const CAPTION_PX = 88;
/** Space kept clear above the action bar. */
const CLEARANCE_PX = 8;
/** The close, More and sound buttons along the top (below the phone's safe area). */
export const TOP_BUTTONS_PX = 64;

/**
 * How far below the top of the screen a picture starts. Pictures sit at the
 * top, so the spare space collects at the bottom for the title and the action
 * bar; a wide picture starts just below the top buttons when there is room.
 */
export function mediaTop(
  stageWidth: number,
  stageHeight: number,
  mediaWidth: number,
  mediaHeight: number
): number {
  if (!(stageWidth > 0 && stageHeight > 0 && mediaWidth > 0 && mediaHeight > 0)) return 0;
  const shown = mediaHeight * Math.min(stageWidth / mediaWidth, stageHeight / mediaHeight);
  const spare = stageHeight - shown;
  return mediaWidth > mediaHeight && spare >= TOP_BUTTONS_PX * 2 ? TOP_BUTTONS_PX : 0;
}

/**
 * Where the title and price go when a video does not fill the screen: just
 * below the picture, in px from the top. `floor` is the top of the action bar
 * (it already counts the phone's bottom safe area), so the title never
 * overlaps it. Null when the space is too small or the video's size is not
 * known yet; the title then sits at the bottom, over the video.
 */
export function captionTop(
  stageWidth: number,
  stageHeight: number,
  videoWidth: number,
  videoHeight: number,
  floor: number
): number | null {
  if (!(stageWidth > 0 && stageHeight > 0 && videoWidth > 0 && videoHeight > 0)) return null;
  const shown = videoHeight * Math.min(stageWidth / videoWidth, stageHeight / videoHeight);
  const pictureBottom = mediaTop(stageWidth, stageHeight, videoWidth, videoHeight) + shown;
  if (pictureBottom + CAPTION_PX + CLEARANCE_PX > floor) return null;
  return Math.round(pictureBottom + 12);
}

/**
 * Over the video, the title and price sit just above the action bar,
 * measured from its real top. In px from the bottom.
 */
export function captionBottom(stageHeight: number, detailsTop: number): number {
  return Math.max(0, Math.round(stageHeight - detailsTop + 12));
}
