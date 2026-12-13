"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useToast } from "@/hooks/use-toast";

const ToasterRenderer = dynamic(
  () => import("./toaster-renderer").then((mod) => mod.ToasterRenderer),
  { ssr: false }
);

/**
 * Keeps `@radix-ui/react-toast` and its primitives out of every page's initial
 * JS bundle. Once any toast is dispatched, the Radix renderer chunk mounts and
 * stays mounted so dismiss animations complete smoothly.
 */
export function Toaster() {
  const { toasts } = useToast();
  const [activated, setActivated] = useState(false);

  useEffect(() => {
    if (toasts.length > 0 && !activated) {
      queueMicrotask(() => setActivated(true));
    }
  }, [toasts.length, activated]);

  if (!activated && toasts.length === 0) return null;
  return <ToasterRenderer />;
}
