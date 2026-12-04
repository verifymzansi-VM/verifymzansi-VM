"use client";

import { useEffect } from "react";
import {
  ACQUISITION_COOKIE,
  ACQUISITION_MAX_AGE_SECONDS,
  buildAcquisitionTouch,
  nextAcquisitionTouch,
  parseAcquisitionCookie,
} from "@/lib/analytics/acquisition";

/**
 * Stores the first referral/UTM touch in a short-lived cookie so it can be
 * attributed when the visitor creates an account. First touch wins, but a
 * partner link opened later adds its partner code (nextAcquisitionTouch).
 */
export function AcquisitionCapture() {
  useEffect(() => {
    const existing = document.cookie
      .split("; ")
      .find((c) => c.startsWith(`${ACQUISITION_COOKIE}=`))
      ?.slice(ACQUISITION_COOKIE.length + 1);
    const touch = nextAcquisitionTouch(
      existing === undefined ? null : (parseAcquisitionCookie(existing) ?? {}),
      buildAcquisitionTouch(window.location.search, window.location.pathname, document.referrer)
    );
    if (!touch) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${ACQUISITION_COOKIE}=${encodeURIComponent(JSON.stringify(touch))}; Max-Age=${ACQUISITION_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
  }, []);
  return null;
}
