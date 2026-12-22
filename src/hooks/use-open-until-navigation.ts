"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Open state for a menu in a header that stays mounted between pages: any
 * move to another page (a link, or the browser's Back button) closes it.
 */
export function useOpenUntilNavigation(): [boolean, (open: boolean) => void] {
  const pathname = usePathname();
  const [state, setState] = useState({ open: false, pathname });

  // Adjusted while rendering, so the new page is never shown with it open.
  if (state.pathname !== pathname) setState({ open: false, pathname });

  return [state.open && state.pathname === pathname, (open) => setState({ open, pathname })];
}
