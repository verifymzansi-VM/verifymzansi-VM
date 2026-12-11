"use client";

import { Input } from "@/components/ui/input";
import { PostLabel } from "@/components/post/post-label";
import {
  MAIN_ACTION_OPTIONS,
  isMainAction,
  mainActionAvailable,
  STORE_LINK_ERRORS,
  storeLink,
  type MainAction,
  type MainActionChannels,
} from "@/lib/business/main-action";
import { cn } from "@/lib/utils";

const CHOICE_CLASS =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-input bg-card px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5";

export type MainActionValues = {
  primaryAction: MainAction | null;
  appStoreUrl: string;
  playStoreUrl: string;
};

/**
 * "What should people do first?": the poster's main button on the mobile
 * bottom bar, and their app store links. A choice the post cannot use yet
 * (its contact option is off, or its link is empty) says what is missing.
 */
export function BusinessMainActionFields({
  value,
  onChange,
  channels,
  errors = {},
}: {
  value: MainActionValues;
  onChange: (next: MainActionValues) => void;
  /** What the post offers now; the app links come from `value`. */
  channels: Omit<MainActionChannels, "appStoreUrl" | "playStoreUrl">;
  errors?: Partial<Record<"primary_action" | "app_store_url" | "play_store_url", string>>;
}) {
  const chosen = MAIN_ACTION_OPTIONS.find((option) => option.value === value.primaryAction);
  const missing =
    chosen &&
    !mainActionAvailable(chosen.value, {
      ...channels,
      appStoreUrl: value.appStoreUrl,
      playStoreUrl: value.playStoreUrl,
    })
      ? chosen.needs
      : null;

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" id="business-main-action">
        <legend className="text-sm font-medium text-foreground">
          What should people do first?
        </legend>
        <p className="text-xs text-muted-foreground">
          This is the main button at the bottom of your post on a phone.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={CHOICE_CLASS}>
            <input
              type="radio"
              name="business-main-action"
              checked={value.primaryAction === null}
              onChange={() => onChange({ ...value, primaryAction: null })}
              className="h-4 w-4 accent-brand-green-600"
            />
            Choose for me
          </label>
          {MAIN_ACTION_OPTIONS.map((option) => (
            <label key={option.value} className={CHOICE_CLASS}>
              <input
                type="radio"
                name="business-main-action"
                value={option.value}
                checked={value.primaryAction === option.value}
                onChange={() => onChange({ ...value, primaryAction: option.value })}
                className="h-4 w-4 accent-brand-green-600"
              />
              {option.label}
            </label>
          ))}
        </div>
        {errors.primary_action || missing ? (
          <p className={cn(errors.primary_action ? "inline-form-error" : "text-sm text-amber-700")}>
            {errors.primary_action ?? missing}
          </p>
        ) : null}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <PostLabel htmlFor="business-app-store-url">App Store link</PostLabel>
          <Input
            id="business-app-store-url"
            type="url"
            inputMode="url"
            value={value.appStoreUrl}
            onChange={(event) => onChange({ ...value, appStoreUrl: event.target.value })}
            placeholder="https://apps.apple.com/..."
            aria-invalid={Boolean(errors.app_store_url)}
          />
          {errors.app_store_url ? (
            <p className="inline-form-error">{errors.app_store_url}</p>
          ) : null}
        </div>
        <div className="space-y-2">
          <PostLabel htmlFor="business-play-store-url">Google Play link</PostLabel>
          <Input
            id="business-play-store-url"
            type="url"
            inputMode="url"
            value={value.playStoreUrl}
            onChange={(event) => onChange({ ...value, playStoreUrl: event.target.value })}
            placeholder="https://play.google.com/..."
            aria-invalid={Boolean(errors.play_store_url)}
          />
          {errors.play_store_url ? (
            <p className="inline-form-error">{errors.play_store_url}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Form errors for the main-button fields, keyed as the forms report them. */
export function mainActionErrors(
  value: MainActionValues,
  channels: Omit<MainActionChannels, "appStoreUrl" | "playStoreUrl">
): Partial<Record<"primary_action" | "app_store_url" | "play_store_url", string>> {
  const errors: Partial<Record<"primary_action" | "app_store_url" | "play_store_url", string>> = {};
  if (value.appStoreUrl.trim() && !storeLink("app_store_url", value.appStoreUrl))
    errors.app_store_url = STORE_LINK_ERRORS.app_store_url;
  if (value.playStoreUrl.trim() && !storeLink("play_store_url", value.playStoreUrl))
    errors.play_store_url = STORE_LINK_ERRORS.play_store_url;
  const chosen = MAIN_ACTION_OPTIONS.find((option) => option.value === value.primaryAction);
  if (
    chosen &&
    !mainActionAvailable(chosen.value, {
      ...channels,
      appStoreUrl: value.appStoreUrl,
      playStoreUrl: value.playStoreUrl,
    })
  )
    errors.primary_action = chosen.needs;
  return errors;
}

/** The main-button fields as the form edits them, from a post's category_details. */
export function readMainActionValues(details: Record<string, unknown>): MainActionValues {
  return {
    primaryAction: isMainAction(details.primary_action) ? details.primary_action : null,
    appStoreUrl: typeof details.app_store_url === "string" ? details.app_store_url : "",
    playStoreUrl: typeof details.play_store_url === "string" ? details.play_store_url : "",
  };
}

/** category_details with the form's main-button fields written in (empty ones removed). */
export function writeMainActionValues(
  details: Record<string, unknown>,
  next: MainActionValues
): Record<string, unknown> {
  const {
    primary_action: _action,
    app_store_url: _appStore,
    play_store_url: _playStore,
    ...rest
  } = details;
  return {
    ...rest,
    ...(next.primaryAction ? { primary_action: next.primaryAction } : {}),
    ...(next.appStoreUrl ? { app_store_url: next.appStoreUrl } : {}),
    ...(next.playStoreUrl ? { play_store_url: next.playStoreUrl } : {}),
  };
}

/** The main-button keys to carry over when the poster switches category. */
export function keepMainActionDetails(details: Record<string, unknown>): Record<string, unknown> {
  return writeMainActionValues({}, readMainActionValues(details));
}

export const EMPTY_MAIN_ACTION: MainActionValues = {
  primaryAction: null,
  appStoreUrl: "",
  playStoreUrl: "",
};
