"use client";

import { useEffect } from "react";

/** The browser tab title on a missing post's page. */
const POST_NOT_FOUND_TITLE = "Post not found | VerifyMzansi";

/**
 * Keeps the browser tab title on a not-found page. Only the root not-found
 * file can export metadata, so when a post page calls notFound() the client
 * puts the nearest layout's title back ("Marketplace | VerifyMzansi" or the
 * site's default), even though the server sent the right <title>. This sets
 * the title once mounted and again whenever the head's title is replaced,
 * until the visitor leaves the page.
 */
export function NotFoundTitle({ title = POST_NOT_FOUND_TITLE }: { title?: string }) {
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
  return null;
}
