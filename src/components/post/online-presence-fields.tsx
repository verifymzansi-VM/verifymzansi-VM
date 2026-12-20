"use client";

import { type ComponentType, type SVGProps, Fragment, useState, useEffect, useRef } from "react";
import { isValidUserEnteredUrl, normalizeUserEnteredUrl } from "@/lib/utils/external-url";

import { Globe, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  FacebookBrandIcon,
  InstagramBrandIcon,
  TikTokBrandIcon,
  XBrandIcon,
  YouTubeBrandIcon,
} from "@/components/icons/social-brand-icons";
import { cn } from "@/lib/utils";

export type OnlinePresenceField =
  | "website"
  | "mapDirections"
  | "socialFacebook"
  | "socialInstagram"
  | "socialTwitter"
  | "socialTiktok"
  | "socialYoutube";

export type OnlinePresenceValues = Record<OnlinePresenceField, string>;

type FieldConfig = {
  field: OnlinePresenceField;
  /** Key used in the form's fieldErrors map */
  errorKey: string;
  label: string;
  placeholder: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  iconClass?: string;
};

const LINK_FIELDS: FieldConfig[] = [
  {
    field: "website",
    errorKey: "website",
    label: "Website",
    placeholder: "https://www.yourbusiness.co.za",
    icon: Globe,
    iconClass: "bg-muted text-foreground",
  },
  {
    field: "mapDirections",
    errorKey: "map_directions",
    label: "Location pin (Google Maps link)",
    placeholder: "https://maps.app.goo.gl/…",
    icon: MapPin,
    iconClass: "bg-brand-red-50 text-destructive dark:bg-brand-red-950/40",
  },
  {
    field: "socialFacebook",
    errorKey: "socialFacebook",
    label: "Facebook",
    placeholder: "https://facebook.com/yourpage",
    icon: FacebookBrandIcon,
  },
  {
    field: "socialInstagram",
    errorKey: "socialInstagram",
    label: "Instagram",
    placeholder: "https://instagram.com/yourname",
    icon: InstagramBrandIcon,
  },
  {
    field: "socialTwitter",
    errorKey: "socialTwitter",
    label: "X (Twitter)",
    placeholder: "https://x.com/yourname",
    icon: XBrandIcon,
  },
  {
    field: "socialTiktok",
    errorKey: "socialTiktok",
    label: "TikTok",
    placeholder: "https://tiktok.com/@yourname",
    icon: TikTokBrandIcon,
  },
  {
    field: "socialYoutube",
    errorKey: "socialYoutube",
    label: "YouTube",
    placeholder: "https://youtube.com/@yourchannel",
    icon: YouTubeBrandIcon,
  },
];

/**
 * Always-visible website, map pin and social media inputs, shared by every
 * posting form so customers can find the poster online and on the map.
 */
export function OnlinePresenceFields({
  values,
  onChange,
  errors = {},
  showMapPin = true,
  mapPinUnavailableReason,
  mapPinHint = "Open Google Maps, drop a pin on your spot, tap Share and paste the link here.",
  title = "Location and website",
  description = "Optional, but customers trust profiles they can check online and find on a map.",
}: {
  values: OnlinePresenceValues;
  onChange: (field: OnlinePresenceField, value: string) => void;
  errors?: Record<string, string | undefined>;
  showMapPin?: boolean;
  /** Shown in place of the map pin input when the pin cannot be published */
  mapPinUnavailableReason?: string;
  mapPinHint?: string;
  title?: string;
  description?: string;
}) {
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState("");
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current++;
    },
    []
  );
  function locate() {
    const current = ++revision.current;
    const fail = () => {
      if (current === revision.current) {
        setLocating(false);
        setNotice("Location unavailable. Open Maps and paste a shared pin below.");
      }
    };
    if (!navigator.geolocation) return fail();
    setLocating(true);
    setNotice("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (current !== revision.current) return;
        setLocating(false);
        onChange(
          "mapDirections",
          "https://www.google.com/maps/search/?api=1&query=" +
            encodeURIComponent(coords.latitude.toFixed(6) + "," + coords.longitude.toFixed(6))
        );
        setNotice(
          "Pin added. Estimated accuracy " +
            Math.ceil(coords.accuracy) +
            " m. Check it before posting."
        );
      },
      fail,
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }
  const mapPinUsable = showMapPin && !mapPinUnavailableReason;
  const fields = LINK_FIELDS.filter((config) => mapPinUsable || config.field !== "mapDirections");

  return (
    <section
      aria-labelledby="online-presence-title"
      className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="space-y-1">
        <h3 id="online-presence-title" className="text-base font-semibold text-foreground">
          {title}
        </h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map(({ field, errorKey, label, placeholder, icon: Icon, iconClass }) => {
          const error = errors[errorKey] ?? errors[field];
          const hintId = field === "mapDirections" ? `${field}-hint` : undefined;
          return (
            <Fragment key={field}>
              {field === "socialFacebook" && (
                <h3 className="font-semibold text-base sm:col-span-2">Social media</h3>
              )}
              <div
                className={cn(
                  "space-y-1.5",
                  (field === "mapDirections" || field === "website") && "sm:col-span-2",
                  field === "mapDirections" && "-order-1"
                )}
              >
                {field === "mapDirections" && (
                  <div className="mb-3 space-y-2">
                    <p className="text-sm">
                      A saved pin is public, even if your street address is private. Only use your
                      current location when you are at the venue.
                    </p>
                    <div className="flex flex-wrap gap-2 text-sm font-semibold">
                      <button
                        type="button"
                        disabled={locating}
                        className="min-h-11 rounded-full bg-primary px-4 text-primary-foreground"
                        onClick={locate}
                      >
                        {locating ? "Finding location…" : "Use my location"}
                      </button>
                      <a
                        className="inline-flex min-h-11 items-center rounded-full border px-4"
                        href="https://www.google.com/maps"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open Maps
                      </a>
                      {values.mapDirections && isValidUserEnteredUrl(values.mapDirections) && (
                        <a
                          className="inline-flex min-h-11 items-center text-link underline"
                          href={normalizeUserEnteredUrl(values.mapDirections)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Check pin
                        </a>
                      )}
                      {values.mapDirections && (
                        <button
                          type="button"
                          className="min-h-11 text-destructive"
                          onClick={() => {
                            revision.current++;
                            setLocating(false);
                            setNotice("");
                            onChange("mapDirections", "");
                          }}
                        >
                          Remove pin
                        </button>
                      )}
                    </div>
                    <p role="status" className="text-sm text-muted-foreground">
                      {notice}
                    </p>
                  </div>
                )}
                <Label htmlFor={field} className="flex items-center gap-2">
                  {iconClass ? (
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                        iconClass
                      )}
                      aria-hidden="true"
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                  ) : (
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  )}
                  {label}{" "}
                  <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                </Label>
                <Input
                  id={field}
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  value={values[field]}
                  onChange={(event) => {
                    if (field === "mapDirections") {
                      revision.current++;
                      setLocating(false);
                      setNotice("");
                    }
                    onChange(field, event.target.value);
                  }}
                  placeholder={placeholder}
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={
                    [hintId, error ? `${field}-error` : null].filter(Boolean).join(" ") || undefined
                  }
                  className={cn(error && "border-destructive")}
                />
                {hintId && (
                  <p id={hintId} className="text-xs text-muted-foreground">
                    {mapPinHint}
                  </p>
                )}
                {error && (
                  <p id={`${field}-error`} className="inline-form-error">
                    {error}
                  </p>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
      {showMapPin && mapPinUnavailableReason && (
        <p className="flex items-start gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {mapPinUnavailableReason}
        </p>
      )}
    </section>
  );
}
