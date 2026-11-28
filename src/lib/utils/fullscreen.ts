/**
 * Leaves browser full screen, so a dialog opened on the page (rendered outside
 * the full-screen element) is visible.
 */
export function leaveFullscreen() {
  if (typeof document === "undefined" || !document.fullscreenElement) return;
  document.exitFullscreen?.().catch(() => {
    // Safe to ignore: it fails only when full screen has already ended.
  });
}
