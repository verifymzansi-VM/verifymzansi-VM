"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Building2,
  CalendarDays,
  Loader2,
  MapPin,
  ShoppingBag,
  SlidersHorizontal,
  TreePalm,
} from "lucide-react";
import { BrandShield } from "@/components/shared/brand-shield";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { getProvinceNames } from "@/lib/constants/sa-provinces";
import {
  activeFilterCount,
  AREA_LABELS,
  areaBrowse,
  areaOfBrowse,
  browseAreaLabel,
  browseOptions,
  cleanBrowseQuery,
  clearedBrowse,
  EVENT_TYPE_OPTIONS,
  type BrowseSort,
  type FeedArea,
  type FeedBrowse,
  type TourismKind,
} from "@/lib/feed/browse";
import { AREA_SHORT_LABELS } from "@/lib/feed/rollover";
import { TourismCategoryOptions } from "@/components/shared/tourism-category-options";
import { SHOWROOM_PROVINCE_ALL } from "@/lib/showroom/province-cookie";
import { cn } from "@/lib/utils";

const SECTIONS: { area: FeedArea; icon: typeof ShoppingBag }[] = [
  { area: "market", icon: ShoppingBag },
  { area: "business", icon: Building2 },
  { area: "tourism", icon: TreePalm },
  { area: "events", icon: CalendarDays },
];
const CONTROL =
  "viewer-tool flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[color:var(--viewer-border)] bg-[var(--viewer-surface)] text-[color:var(--viewer-foreground)] transition-colors hover:bg-[var(--viewer-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--viewer-accent)] disabled:opacity-60";
function ToolSlot({ children }: { children: ReactNode }) {
  return <div className="viewer-tool-slot">{children}</div>;
}
function ToolLabel({ children }: { children: ReactNode }) {
  return (
    <span className="viewer-tool-label" aria-hidden="true">
      {children}
    </span>
  );
}

const FIELD =
  "h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function FilterSheet({
  open,
  onOpenChange,
  browse,
  onApply,
  side = "right",
  withProvince = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  browse: FeedBrowse;
  onApply: (browse: FeedBrowse) => void;
  /** Phones: a bottom sheet that also holds the province choice. */
  side?: "right" | "bottom";
  withProvince?: boolean;
}) {
  const [draft, setDraft] = useState(browse);
  const ids = {
    q: useId(),
    province: useId(),
    category: useId(),
    condition: useId(),
    event: useId(),
    sort: useId(),
  };
  const options = browseOptions(draft.vertical);
  // Tourism and events mixed: ask which one first, then offer its own categories.
  const mixed = areaOfBrowse(browse) === null;
  const draftArea = areaOfBrowse(draft);
  const set = (patch: Partial<FeedBrowse>) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(browse);
        onOpenChange(next);
      }}
    >
      <SheetContent
        side={side}
        className={cn(
          "flex w-full flex-col gap-0 p-0",
          side === "bottom" ? "max-h-[85dvh] rounded-t-3xl pb-safe" : "sm:max-w-md"
        )}
      >
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>Filter {browseAreaLabel(draft)}</SheetTitle>
          <SheetDescription>
            {withProvince
              ? "Choose where and what to show."
              : `${draft.province ? `Posts in ${draft.province}.` : "Posts from all of South Africa."} Change the province using the location icon on the left.`}
          </SheetDescription>
        </SheetHeader>

        <form
          className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
          onSubmit={(event) => {
            event.preventDefault();
            onApply({ ...draft, query: cleanBrowseQuery(draft.query) });
          }}
          id="immersive-filters"
        >
          <div className="space-y-1.5">
            <label htmlFor={ids.q} className="text-sm font-medium">
              Search
            </label>
            <input
              id={ids.q}
              type="search"
              className={FIELD}
              value={draft.query ?? ""}
              maxLength={60}
              placeholder="e.g. BMW, braids, guest house"
              onChange={(event) => set({ query: event.target.value })}
            />
          </div>

          {withProvince ? (
            <div className="space-y-1.5">
              <label htmlFor={ids.province} className="text-sm font-medium">
                Province
              </label>
              <select
                id={ids.province}
                className={FIELD}
                value={draft.province ?? SHOWROOM_PROVINCE_ALL}
                onChange={(event) =>
                  set({
                    province:
                      event.target.value === SHOWROOM_PROVINCE_ALL ? null : event.target.value,
                  })
                }
              >
                <option value={SHOWROOM_PROVINCE_ALL}>All of South Africa</option>
                {getProvinceNames().map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {mixed ? (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">What are you looking for?</legend>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["stays", "Tourism"],
                    ["events", "Events"],
                  ] as [TourismKind, string][]
                ).map(([value, label]) => (
                  <label
                    key={value}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-2 text-sm font-semibold transition-colors focus-within:ring-2 focus-within:ring-ring",
                      draft.kind === value
                        ? "border-primary/40 bg-primary/10 text-link"
                        : "border-input hover:bg-muted"
                    )}
                  >
                    <input
                      type="radio"
                      name="kind"
                      value={value}
                      checked={draft.kind === value}
                      onChange={() => set({ kind: value, category: null, eventType: null })}
                      className="sr-only"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          {draftArea === "events" ? (
            <div className="space-y-1.5">
              <label htmlFor={ids.event} className="text-sm font-medium">
                Event category
              </label>
              <select
                id={ids.event}
                className={FIELD}
                value={draft.eventType ?? ""}
                onChange={(event) => set({ eventType: event.target.value || null, kind: "events" })}
              >
                <option value="">All categories</option>
                {EVENT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor={ids.category} className="text-sm font-medium">
                {draftArea === "tourism" ? "Tourism category" : "Category"}
              </label>
              <select
                id={ids.category}
                className={cn(FIELD, "disabled:cursor-not-allowed disabled:opacity-60")}
                value={draft.category ?? ""}
                disabled={!draftArea}
                onChange={(event) =>
                  set({
                    category: event.target.value || null,
                    ...(draftArea === "tourism" ? { kind: "stays" as const } : {}),
                  })
                }
              >
                <option value="">
                  {draftArea ? "All categories" : "Choose Tourism or Events first"}
                </option>
                {draftArea === "tourism" ? (
                  <TourismCategoryOptions />
                ) : (
                  options.categories.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {options.conditions.length > 0 ? (
            <div className="space-y-1.5">
              <label htmlFor={ids.condition} className="text-sm font-medium">
                Condition
              </label>
              <select
                id={ids.condition}
                className={FIELD}
                value={draft.condition ?? ""}
                onChange={(event) => set({ condition: event.target.value || null })}
              >
                <option value="">Any condition</option>
                {options.conditions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor={ids.sort} className="text-sm font-medium">
              Order
            </label>
            <select
              id={ids.sort}
              className={FIELD}
              value={draft.sort}
              onChange={(event) => set({ sort: event.target.value as BrowseSort })}
            >
              {options.sorts.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </form>

        <SheetFooter className="flex-row gap-3 border-t px-6 py-4">
          <button
            type="button"
            className="h-11 flex-1 rounded-full border px-4 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onApply({ ...clearedBrowse(browse), province: draft.province })}
          >
            Clear filters
          </button>
          <button
            type="submit"
            form="immersive-filters"
            className="h-11 flex-1 rounded-full bg-brand-green-700 px-4 text-sm font-semibold text-white hover:bg-brand-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Show posts
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/**
 * The viewer's compact side toolbar: the four sections, one province or the whole
 * country, and the section's filters. Every choice reloads the posts here,
 * in the viewer; nothing navigates away.
 */
export function ImmersiveTopBar({
  browse,
  activeArea,
  sourceLabel,
  busy,
  error,
  notice,
  onBrowse,
}: {
  /** The current browse, or null while following a list from another page. */
  browse: FeedBrowse | null;
  /** Section of the post on screen (used when not browsing one section). */
  activeArea: FeedArea;
  sourceLabel: string;
  busy: "section" | "province" | "filters" | null;
  error: boolean;
  notice: string | null;
  onBrowse: (browse: FeedBrowse, cause: "section" | "province" | "filters") => void;
}) {
  const provinceId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const current = browse ?? areaBrowse(activeArea);
  const currentArea = areaOfBrowse(current) ?? activeArea;
  const filterCount = browse ? activeFilterCount(browse) : 0;
  const provinces = getProvinceNames();

  return (
    <aside
      aria-label="Profile browsing tools"
      className="absolute inset-y-0 left-0 z-10 w-16 border-r border-[color:var(--viewer-border)] bg-[var(--viewer-background)]"
    >
      <div className="flex h-full flex-col items-center viewer-toolbar-items gap-3 py-3">
        <ToolSlot>
          <Link href="/" aria-label="VerifyMzansi home" className={CONTROL}>
            <span className="viewer-tool-icon">
              <BrandShield className="h-8 w-8" aria-hidden="true" />
            </span>
            <ToolLabel>VerifyMzansi home</ToolLabel>
          </Link>
        </ToolSlot>
        {!browse && sourceLabel ? <p className="sr-only">From {sourceLabel}</p> : null}
        {notice ? (
          <p className="sr-only" role="status">
            {notice}
          </p>
        ) : null}
        <nav
          aria-label="Sections"
          className="flex flex-col items-center gap-2 rounded-full border border-[color:var(--viewer-border)] bg-[var(--viewer-surface)] py-1"
        >
          {SECTIONS.map(({ area, icon: Icon }) => {
            const selected = currentArea === area;
            return (
              <ToolSlot key={area}>
                <button
                  type="button"
                  aria-label={AREA_SHORT_LABELS[area]}
                  aria-pressed={selected}
                  disabled={busy !== null}
                  onClick={() => onBrowse(areaBrowse(area, current.province), "section")}
                  className={cn(
                    CONTROL,
                    "border-transparent",
                    selected &&
                      "bg-[var(--viewer-selected)] text-[color:var(--viewer-selected-text)] hover:bg-[var(--viewer-selected)]"
                  )}
                >
                  <span className="viewer-tool-icon">
                    {busy === "section" && selected ? (
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>
                  <ToolLabel>{AREA_LABELS[area]}</ToolLabel>
                </button>
              </ToolSlot>
            );
          })}
        </nav>
        <ToolSlot>
          <div
            className={cn(
              CONTROL,
              "relative focus-within:ring-2 focus-within:ring-[color:var(--viewer-accent)]"
            )}
          >
            <span className="viewer-tool-icon">
              {busy === "province" ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : (
                <MapPin className="h-5 w-5 text-[color:var(--viewer-accent)]" aria-hidden="true" />
              )}
            </span>
            <ToolLabel>{current.province ?? "All of South Africa"}</ToolLabel>
            <label htmlFor={provinceId} className="sr-only">
              Show posts from
            </label>
            <select
              id={provinceId}
              className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0"
              value={current.province ?? SHOWROOM_PROVINCE_ALL}
              disabled={busy !== null}
              onChange={(event) => {
                const province =
                  event.target.value === SHOWROOM_PROVINCE_ALL ? null : event.target.value;
                onBrowse({ ...current, province }, "province");
              }}
            >
              <option value={SHOWROOM_PROVINCE_ALL}>All of South Africa</option>
              {provinces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            {current.province ? (
              <span className="pointer-events-none absolute right-0 top-0 h-2 w-2 rounded-full bg-brand-gold-300" />
            ) : null}
          </div>
        </ToolSlot>
        <ToolSlot>
          <button
            type="button"
            className={cn(CONTROL, "relative")}
            onClick={() => setFiltersOpen(true)}
            disabled={busy !== null}
            aria-label={filterCount > 0 ? `Filters, ${filterCount} on` : "Filters"}
          >
            <span className="viewer-tool-icon">
              {busy === "filters" ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <ToolLabel>Filters</ToolLabel>
            {filterCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-gold-300 px-1 text-[11px] font-bold text-brand-gold-950">
                {filterCount}
              </span>
            ) : null}
          </button>
        </ToolSlot>
      </div>
      {error ? (
        <p
          className="absolute left-[72px] top-2 z-20 w-64 rounded-xl bg-[var(--viewer-surface)] px-4 py-3 text-xs text-[color:var(--viewer-accent)] shadow-lg"
          role="alert"
        >
          Posts could not load. Try again.
        </p>
      ) : null}
      {filtersOpen ? (
        <FilterSheet
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          browse={current}
          onApply={(next) => {
            setFiltersOpen(false);
            onBrowse(next, "filters");
          }}
        />
      ) : null}
    </aside>
  );
}
