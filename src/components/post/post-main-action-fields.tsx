"use client";

import { MessageSquare, Phone } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { Input } from "@/components/ui/input";
import { PostLabel } from "@/components/post/post-label";
import {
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
  tickets: "Opens the page where people buy tickets.",
};

export type MainActionValues = {
  primaryAction: MainAction | null;
  /** Business only: the extra links some main buttons use. */
  appStoreUrl: string;
  playStoreUrl: string;
  orderUrl: string;
};

export const EMPTY_MAIN_ACTION: MainActionValues = {
  primaryAction: null,
  appStoreUrl: "",
  playStoreUrl: "",
  orderUrl: "",
};

type FieldKey = "primary_action" | "app_store_url" | "play_store_url" | "order_url";
export type MainActionErrors = Partial<Record<FieldKey, string>>;
/** What the post offers now, without the links this section edits. */
export type FormChannels = Omit<MainActionChannels, "appStoreUrl" | "playStoreUrl" | "orderUrl">;

function withOwnLinks(value: MainActionValues, channels: FormChannels): MainActionChannels {
  return {
    ...channels,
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
  const choices = AREA_ACTIONS[area];
  const chosen = isAreaAction(area, value.primaryAction) ? value.primaryAction : null;
  const missing =
    chosen && !mainActionAvailable(chosen, withOwnLinks(value, channels))
      ? mainActionNeeds(chosen)
      : null;
  const suggested = shownMainAction(area, category, null, withOwnLinks(value, channels));
  const business = area === "business";

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" id="post-main-action">
        <legend className="text-sm font-medium text-foreground">
          What should people do first? (choose one)
        </legend>
        <p className="text-xs text-muted-foreground">
          This becomes the big button at the bottom of your post on a phone and in video mode. Pick
          the one thing you most want people to do. Your other contact options still show beside it
          and on your post.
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
                onChange={() => onChange({ ...value, primaryAction: action })}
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
      <MainActionPreview
        area={area}
        category={category}
        chosen={chosen}
        channels={withOwnLinks(value, channels)}
      />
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

/**
 * A live preview of the bottom bar while the poster chooses: the main button
 * wide (their choice, else the usual one, else the first way to reach them,
 * as video mode shows it), then WhatsApp, Call and Enquire as round icons
 * when the post has them and they are not already the main button. It
 * updates as the form changes.
 */
function MainActionPreview({
  area,
  category,
  chosen,
  channels,
}: {
  area: PostArea;
  category?: string | null;
  chosen: MainAction | null;
  channels: MainActionChannels;
}) {
  const main = shownMainAction(area, category, chosen, channels);
  const whatsapp = channels.contactMethods.includes("whatsapp") && main !== "whatsapp";
  const call = channels.contactMethods.includes("call") && main !== "call";
  const enquiry =
    (channels.contactMethods.includes("form") || channels.contactMethods.includes("in_app")) &&
    main !== "enquiry";
  return (
    <figure className="space-y-2" data-main-action-preview>
      <figcaption className="text-xs font-medium text-muted-foreground">
        Preview: the bottom of your post on a phone
      </figcaption>
      <div className="flex max-w-sm items-center gap-2 rounded-2xl border border-border bg-muted/40 p-2">
        {main ? (
          <span className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-full bg-brand-green-700 px-4 text-sm font-semibold text-white">
            <span className="truncate">{mainActionLabel(main, area)}</span>
          </span>
        ) : (
          <span className="flex h-10 min-w-0 flex-1 items-center rounded-full border border-dashed border-border px-4 text-xs text-muted-foreground">
            Add a way to reach you
          </span>
        )}
        {whatsapp ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-[#25D366] shadow-sm ring-1 ring-black/10">
            <WhatsAppIcon className="h-[22px] w-[22px]" aria-hidden="true" />
            <span className="sr-only">WhatsApp</span>
          </span>
        ) : null}
        {call ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-brand-green-700 shadow-sm ring-1 ring-black/10">
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">Call</span>
          </span>
        ) : null}
        {enquiry ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-brand-green-700 shadow-sm ring-1 ring-black/10">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">Send an enquiry</span>
          </span>
        ) : null}
      </div>
    </figure>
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
    primary_action: _action,
    app_store_url: _appStore,
    play_store_url: _playStore,
    order_url: _order,
    ...rest
  } = details;
  return {
    ...rest,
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
