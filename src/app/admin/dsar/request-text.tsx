"use client";

import { useState } from "react";

/** What the requester wrote: two lines at first, all of it on request. */
export function RequestText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 100 || text.split("\n").length > 2;
  return (
    <div className="text-xs text-muted-foreground">
      <p className={`whitespace-pre-line break-words ${long && !open ? "line-clamp-2" : ""}`}>
        {text}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-11 items-center font-medium text-link underline sm:min-h-0"
        >
          {open ? "Show less" : "Show the full request"}
        </button>
      )}
    </div>
  );
}
