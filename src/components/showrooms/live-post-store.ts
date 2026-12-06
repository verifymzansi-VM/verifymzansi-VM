"use client";

import { useSyncExternalStore } from "react";

/**
 * The post at the front of each area welcome's live deck, so the welcome's
 * "Explore profiles" button (in another part of the page) opens that post.
 */
const fronts = new Map<string, string>();
const listeners = new Set<() => void>();

export function setLiveFront(key: string, href: string | undefined) {
  if (href === undefined ? !fronts.has(key) : fronts.get(key) === href) return;
  if (href === undefined) fronts.delete(key);
  else fronts.set(key, href);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveFront(key: string): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => fronts.get(key),
    () => undefined
  );
}
