"use client";

import { Input } from "@/components/ui/input";
import { PostLabel } from "@/components/post/post-label";
import {
  followLink,
  orderedActions,
  readOrder,
  AREA_ACTIONS,
  isAreaAction,
  mainActionAvailable,
  mainActionLabel,
  mainActionNeeds,
  shownMainAction,
  STORE_LINK_ERRORS,
  storeLink,
  type MainAction,
  type MainActionChannels,
  type PostArea,
} from "@/lib/business/main-action";
import { isValidUserEnteredUrl } from "@/lib/utils/external-url";
import { cn } from "@/lib/utils";

const CHOICE_CLASS =
  "flex min-h-11 cursor-pointer items-start gap-2 rounded-xl border border-input bg-card px-3 py-2.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5";

/** What each main button does, in one line, so the poster knows what they pick. */
const ACTION_HELP: Record<MainAction, string> = {
  whatsapp: "Opens a WhatsApp chat with you, with your post's name already typed.",
  call: "Phones you.",
  enquiry: "Sends you a private message in your VerifyMzansi inbox. Your number stays hidden.",
  website: "Opens your website.",
  booking: "Opens your booking page.",
  order: "Opens your online ordering page or menu.",
  app: "Opens your app in the App Store or Google Play, depending on the phone.",
  follow: "Opens your selected social page.",
  tickets: "Opens the page where people buy tickets.",
};

export type MainActionValues = {
  actionOrder?: (MainAction | null)[];
  followNetwork?: string;
  primaryAction: MainAction | null;
  /** Business only: the extra links some main buttons use. */
  appStoreUrl: string;
  playStoreUrl: string;
  orderUrl: string;
};

export function withoutTickets(value: MainActionValues): MainActionValues {
  return {
    ...value,
    primaryAction: value.primaryAction === "tickets" ? null : value.primaryAction,
    actionOrder: readOrder(value.actionOrder).map((action) =>
      action === "tickets" ? null : action
    ),
  };
}

export const EMPTY_MAIN_ACTION: MainActionValues = {
  primaryAction: null,
  appStoreUrl: "",
  playStoreUrl: "",
  orderUrl: "",
};

type FieldKey = "primary_action" | "app_store_url" | "play_store_url" | "order_url";
export type MainActionErrors = Partial<Record<FieldKey, string>>;
/** What the post offers now, without the links this section edits. */
export type FormChannels = { social?: Record<string, string>; paidEntry?: boolean } & Omit<
  MainActionChannels,
  "appStoreUrl" | "playStoreUrl" | "orderUrl"
>;

function withOwnLinks(value: MainActionValues, channels: FormChannels): MainActionChannels {
  return {
    ...channels,
    followUrl: channels.social
      ? followLink({ follow_network: value.followNetwork }, channels.social)
      : channels.followUrl,
    appStoreUrl: value.appStoreUrl,
    playStoreUrl: value.playStoreUrl,
    orderUrl: value.orderUrl,
  };
}

/**
 * "What should people do first?": the poster's main button on the phone's
 * bottom bar. Each area offers its own choices (Market: WhatsApp, Call, Send
 * an enquiry, Visit website; Business adds Book online, Order online and Get
 * the app; Tourism: Book now first; Events: Buy tickets first). "Choose for
 * me" names the category's usual button. A choice the post cannot use yet
 * says what is missing.
 */
export function MainActionFields({
  area,
  category,
  value,
  onChange,
  channels,
  errors = {},
}: {
  area: PostArea;
  category?: string | null;
  value: MainActionValues;
  onChange: (next: MainActionValues) => void;
  channels: FormChannels;
  errors?: MainActionErrors;
}) {
  const choices = AREA_ACTIONS[area].filter(
    (action) => action !== "tickets" || channels.paidEntry !== false
  );
  const chosen = isAreaAction(area, value.primaryAction) ? value.primaryAction : null;
  const missing =
    chosen && !mainActionAvailable(chosen, withOwnLinks(value, channels))
      ? mainActionNeeds(chosen)
      : null;
  const suggested = shownMainAction(area, category, null, withOwnLinks(value, channels));
  const business = area === "business";
  const enabled = choices.filter((a) => mainActionAvailable(a, withOwnLinks(value, channels)));
  const first = chosen ?? suggested;
  const ordered = orderedActions(first, value.actionOrder, enabled);
  const networks = Object.entries(channels.social ?? {}).filter(([network]) =>
    followLink({ follow_network: network }, channels.social)
  );

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" id="post-main-action">
        <legend className="text-sm font-medium text-foreground">
          What should people do first?
        </legend>
        <p className="text-xs text-muted-foreground">
          Choose your main button, then set the next two. Other contact options stay on your
          profile.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={CHOICE_CLASS}>
            <input
              type="radio"
              name="post-main-action"
              checked={chosen === null}
              onChange={() => onChange({ ...value, primaryAction: null })}
              aria-labelledby="post-main-action-auto"
              aria-describedby="post-main-action-auto-help"
              className="mt-0.5 h-4 w-4 shrink-0 accent-brand-green-600"
            />
            <span className="min-w-0">
              <span id="post-main-action-auto" className="block font-medium">
                {suggested
                  ? `Choose for me (${mainActionLabel(suggested, area)})`
                  : "Choose for me"}
              </span>
              <span id="post-main-action-auto-help" className="block text-xs text-muted-foreground">
                We use the usual button for your kind of post, and switch to another if you have not
                set it up.
              </span>
            </span>
          </label>
          {choices.map((action) => (
            <label key={action} className={CHOICE_CLASS}>
              <input
                type="radio"
                name="post-main-action"
                value={action}
                checked={chosen === action}
                onChange={() =>
                  onChange({
                    ...value,
                    primaryAction: action,
                    actionOrder: value.actionOrder?.map((a) => (a === action ? null : a)),
                  })
                }
                aria-labelledby={`post-main-action-${action}`}
                aria-describedby={`post-main-action-${action}-help`}
                className="mt-0.5 h-4 w-4 shrink-0 accent-brand-green-600"
              />
              <span className="min-w-0">
                <span id={`post-main-action-${action}`} className="block font-medium">
                  {mainActionLabel(action, area)}
                </span>
                <span
                  id={`post-main-action-${action}-help`}
                  className="block text-xs text-muted-foreground"
                >
                  {ACTION_HELP[action]}
                </span>
                {mainActionAvailable(action, withOwnLinks(value, channels)) ? null : (
                  <span className="block text-xs text-amber-700 dark:text-amber-400">
                    {mainActionNeeds(action)}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
        {errors.primary_action || missing ? (
          <p className={cn(errors.primary_action ? "inline-form-error" : "text-sm text-amber-700")}>
            {errors.primary_action ?? missing}
          </p>
        ) : null}
      </fieldset>
      {business && networks.length > 0 && (
        <label className="block text-sm font-medium">
          Page for Follow us
          <select
            className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3"
            value={value.followNetwork || ""}
            onChange={(e) => onChange({ ...value, followNetwork: e.target.value })}
          >
            <option value="">Select a social page</option>
            {networks.map(([k]) => (
              <option key={k} value={k}>
                {k === "twitter" ? "X" : k}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {["Second button", "Third button"].map((label, i) => {
          const picked = value.actionOrder?.[i];
          return (
            <label key={label} className="block min-w-0 text-sm font-medium">
              {label}
              <select
                className="mt-1 min-h-12 w-full rounded-xl border bg-background px-3"
                value={picked && enabled.includes(picked) && picked !== first ? picked : ""}
                onChange={(e) => {
                  const next = [value.actionOrder?.[0] ?? null, value.actionOrder?.[1] ?? null];
                  next[i] = isAreaAction(area, e.target.value) ? e.target.value : null;
                  if (next[1 - i] === next[i]) next[1 - i] = null;
                  onChange({ ...value, actionOrder: next });
                }}
              >
                <option value="">Automatic</option>
                {enabled
                  .filter((a) => a !== first)
                  .map((a) => (
                    <option key={a} value={a}>
                      {mainActionLabel(a, area)}
                    </option>
                  ))}
              </select>
            </label>
          );
        })}
      </div>
      <figure data-main-action-preview className="space-y-2">
        <figcaption className="text-sm">Button order</figcaption>
        <div className="flex flex-wrap gap-2">
          {ordered.length
            ? ordered.map((a, i) => (
                <span
                  key={a}
                  className={cn(
                    "rounded-full border px-3 py-2 text-sm",
                    i === 0 && "bg-primary text-primary-foreground"
                  )}
                >
                  {mainActionLabel(a, area)}
                </span>
              ))
            : "Add a way to reach you"}
        </div>
      </figure>
      {business ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Optional links. They show in the row of links under your name, and the order and app
            buttons above need them.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <LinkField
              id="post-order-url"
              label="Order link"
              placeholder="https://"
              value={value.orderUrl}
              error={errors.order_url}
              onChange={(orderUrl) => onChange({ ...value, orderUrl })}
            />
            <LinkField
              id="post-app-store-url"
              label="App Store link"
              placeholder="https://apps.apple.com/..."
              value={value.appStoreUrl}
              error={errors.app_store_url}
              onChange={(appStoreUrl) => onChange({ ...value, appStoreUrl })}
            />
            <LinkField
              id="post-play-store-url"
              label="Google Play link"
              placeholder="https://play.google.com/..."
              value={value.playStoreUrl}
              error={errors.play_store_url}
              onChange={(playStoreUrl) => onChange({ ...value, playStoreUrl })}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LinkField({
  id,
  label,
  placeholder,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <PostLabel htmlFor={id}>{label}</PostLabel>
      <Input
        id={id}
        type="url"
        inputMode="url"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={Boolean(error)}
      />
      {error ? <p className="inline-form-error">{error}</p> : null}
    </div>
  );
}

/** Form errors for the main-button fields, keyed as category_details keys. */
export function mainActionErrors(
  area: PostArea,
  value: MainActionValues,
  channels: FormChannels
): MainActionErrors {
  const errors: MainActionErrors = {};
  if (area === "business") {
    if (value.appStoreUrl.trim() && !storeLink("app_store_url", value.appStoreUrl))
      errors.app_store_url = STORE_LINK_ERRORS.app_store_url;
    if (value.playStoreUrl.trim() && !storeLink("play_store_url", value.playStoreUrl))
      errors.play_store_url = STORE_LINK_ERRORS.play_store_url;
    if (value.orderUrl.trim() && !isValidUserEnteredUrl(value.orderUrl))
      errors.order_url = "Enter a valid order link.";
  }
  const chosen = isAreaAction(area, value.primaryAction) ? value.primaryAction : null;
  if (chosen && !mainActionAvailable(chosen, withOwnLinks(value, channels)))
    errors.primary_action = mainActionNeeds(chosen);
  return errors;
}

/** The main-button fields as the form edits them, from a post's category_details. */
export function readMainActionValues(details: Record<string, unknown>): MainActionValues {
  const text = (key: string) => (typeof details[key] === "string" ? (details[key] as string) : "");
  return {
    actionOrder: readOrder(details.action_order),
    followNetwork: text("follow_network"),
    primaryAction: isAreaActionAny(details.primary_action),
    appStoreUrl: text("app_store_url"),
    playStoreUrl: text("play_store_url"),
    orderUrl: text("order_url"),
  };
}

function isAreaActionAny(value: unknown): MainAction | null {
  return (Object.keys(AREA_ACTIONS) as PostArea[]).some((area) => isAreaAction(area, value))
    ? (value as MainAction)
    : null;
}

/** category_details with the form's main-button fields written in (empty ones removed). */
export function writeMainActionValues(
  details: Record<string, unknown>,
  next: MainActionValues
): Record<string, unknown> {
  const {
    action_order: _orderActions,
    follow_network: _network,
    primary_action: _action,
    app_store_url: _appStore,
    play_store_url: _playStore,
    order_url: _order,
    ...rest
  } = details;
  return {
    ...rest,
    ...(next.actionOrder?.some(Boolean) ? { action_order: next.actionOrder } : {}),
    ...(next.followNetwork ? { follow_network: next.followNetwork } : {}),
    ...(next.primaryAction ? { primary_action: next.primaryAction } : {}),
    ...(next.appStoreUrl ? { app_store_url: next.appStoreUrl } : {}),
    ...(next.playStoreUrl ? { play_store_url: next.playStoreUrl } : {}),
    ...(next.orderUrl ? { order_url: next.orderUrl } : {}),
  };
}

/** The main-button keys to carry over when the poster switches category. */
export function keepMainActionDetails(details: Record<string, unknown>): Record<string, unknown> {
  return writeMainActionValues({}, readMainActionValues(details));
}
