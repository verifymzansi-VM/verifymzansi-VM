"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { postStaffCommand } from "@/lib/admin/post-staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import {
  SOCIAL_PLATFORMS,
  postedLine,
  socialPlatformLabel,
  type PostingMark,
  type SocialPlatform,
} from "@/lib/admin/social-sharing";

const PATH = "/admin/social-sharing";
const ENDPOINT = "/api/admin/social-sharing";
const UNCONFIRMED = "This could not be confirmed. Reload the page before trying again.";
/** At least 44 px tall: every button on this page is a touch target. */
const TOUCH = "min-h-11";

/** Writes text to the clipboard; false when the browser refuses. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A button that copies `text` and says so for a moment. The live region sits
 * beside the button, so screen readers hear the result once. */
export function CopyButton({
  text,
  label,
  accessibleLabel,
}: {
  text: string;
  label: string;
  accessibleLabel: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <span className="inline-flex">
      <Button
        type="button"
        variant="outline"
        className={TOUCH}
        aria-label={
          state === "copied"
            ? `Copied: ${accessibleLabel}`
            : state === "failed"
              ? `Copy failed: ${accessibleLabel}`
              : accessibleLabel
        }
        onClick={async () => {
          setState((await copyText(text)) ? "copied" : "failed");
          window.setTimeout(() => setState("idle"), 2500);
        }}
      >
        {state === "copied" ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Copy className="h-4 w-4" aria-hidden="true" />
        )}
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label}
      </Button>
      <span className="sr-only" role="status" aria-live="polite">
        {state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Copy failed; select and copy it"
            : ""}
      </span>
    </span>
  );
}

/** The ready caption, with the account its link counts visits for. */
export function CaptionBox({
  title,
  captions,
}: {
  title: string;
  captions: Record<SocialPlatform, string>;
}) {
  const [platform, setPlatform] = useState<SocialPlatform>("facebook");
  const id = useId();
  const caption = captions[platform];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="text-sm">
          <Label htmlFor={`${id}-platform`} className="font-medium">
            Caption link for
          </Label>
          <select
            id={`${id}-platform`}
            data-refresh-keeps
            value={platform}
            onChange={(event) => setPlatform(event.target.value as SocialPlatform)}
            className="mt-1.5 flex h-11 rounded-lg border border-input bg-muted px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {SOCIAL_PLATFORMS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <CopyButton
          text={caption}
          label="Copy caption"
          accessibleLabel={`Copy caption for ${title} (${socialPlatformLabel(platform)} link)`}
        />
      </div>
      <label htmlFor={`${id}-caption`} className="sr-only">
        Caption for {title}
      </label>
      <textarea
        id={`${id}-caption`}
        readOnly
        value={caption}
        rows={3}
        className="w-full resize-none rounded-lg border border-input bg-card p-3 text-sm text-foreground"
      />
    </div>
  );
}

/**
 * Mark-as-posted buttons, one per account (`mode` "share"), or only the
 * accounts a post is still on, to record that it came down ("take-down"; a
 * second click confirms, since a post that may no longer be shared cannot be
 * marked again).
 */
export function PostingButtons({
  postId,
  title,
  marks,
  mode,
}: {
  postId: string;
  title: string;
  marks: Partial<Record<SocialPlatform, PostingMark>>;
  mode: "share" | "take-down";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<SocialPlatform | null>(null);
  const [confirming, setConfirming] = useState<SocialPlatform | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [refreshing, startTransition] = useTransition();
  const platforms = SOCIAL_PLATFORMS.filter((item) => mode === "share" || marks[item.id]);
  const disabled = busy !== null || refreshing;

  async function change(platform: SocialPlatform, action: "mark" | "clear") {
    setBusy(platform);
    setConfirming(null);
    setNotice(null);
    const answer = await postStaffCommand(ENDPOINT, { action, postId, platform }, UNCONFIRMED);
    if (!answer.ok) {
      setBusy(null);
      if (answer.verifyUrl) {
        router.push(staffVerifyHref(answer.verifyUrl, PATH));
        return;
      }
      setNotice({ error: true, message: answer.message });
      return;
    }
    const label = socialPlatformLabel(platform);
    setNotice({
      error: false,
      message: action === "mark" ? `Marked as posted on ${label}.` : `Removed from ${label}.`,
    });
    // The buttons stay disabled until the page shows the change.
    startTransition(() => {
      setBusy(null);
      router.refresh();
    });
  }

  if (!platforms.length) return null;
  return (
    <div className="space-y-2">
      <ul className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {platforms.map(({ id, label }) => {
          const mark = marks[id];
          if (mode === "take-down" && confirming === id)
            return (
              <li key={id} className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className={TOUCH}
                  disabled={disabled}
                  aria-label={`Cancel: ${title} is still on ${label}`}
                  onClick={() => setConfirming(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="tinted"
                  className={TOUCH}
                  disabled={disabled}
                  aria-label={`Confirm removed from ${label}: ${title}`}
                  onClick={() => change(id, "clear")}
                >
                  Confirm removed from {label}
                </Button>
              </li>
            );
          return (
            <li key={id} className="flex flex-col gap-1">
              {mark && mode === "share" && (
                <span className="text-xs text-muted-foreground">{postedLine(id, mark)}</span>
              )}
              <Button
                type="button"
                variant={mark ? "outline" : "tinted"}
                className={TOUCH}
                disabled={disabled}
                aria-label={
                  mark ? `Removed from ${label}: ${title}` : `Mark as posted on ${label}: ${title}`
                }
                onClick={() =>
                  mark && mode === "take-down"
                    ? setConfirming(id)
                    : change(id, mark ? "clear" : "mark")
                }
              >
                {busy === id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {mark ? `Removed from ${label}` : `Mark as posted on ${label}`}
              </Button>
            </li>
          );
        })}
      </ul>
      <p
        role={notice?.error ? "alert" : "status"}
        className={notice?.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
      >
        {notice?.message ?? ""}
      </p>
    </div>
  );
}
