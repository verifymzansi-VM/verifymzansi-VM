"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TOURISM_SUBCATEGORIES } from "@/lib/constants/categories";
import { TOURISM_PRICE_MAX_RAND } from "@/lib/forms/business-category-details";
import {
  cleanDetailValue,
  detailFilterFields,
  type DetailFilterField,
  type DetailFilterValues,
  type DetailSection,
} from "@/lib/forms/tourism-event-filters";
import { cn } from "@/lib/utils";

interface DetailFieldProps {
  id: string;
  field: DetailFilterField;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  className: string;
}

/** Finished events are not public, so earlier days have nothing to show. */
const todayInSouthAfrica = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date());

/** A price or a day keeps what is being typed until it is complete. */
function TypedField({ id, field, value = "", onChange }: DetailFieldProps) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // Removed or changed elsewhere (a chip, "Clear all", the back button).
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  const apply = (text: string) => {
    const next = text ? cleanDetailValue(field, text) : "";
    if (next !== null && next !== value) onChange(next || undefined);
  };
  if (field.control === "date")
    return (
      <Input
        id={id}
        type="date"
        min={todayInSouthAfrica()}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          apply(event.target.value);
        }}
        // A day that was not applied must not look applied.
        onBlur={() => setDraft(value)}
      />
    );
  const applyPrice = () => {
    // Whole rand, rounded up so that the typed price itself is included.
    const rand = Math.min(Math.ceil(Number(draft)), TOURISM_PRICE_MAX_RAND);
    const next = rand > 0 ? String(rand) : "";
    setDraft(next);
    apply(next);
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <span aria-hidden="true">R</span>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={TOURISM_PRICE_MAX_RAND}
        placeholder="Any"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={applyPrice}
        onKeyDown={(event) => {
          if (event.key === "Enter") applyPrice();
        }}
      />
    </div>
  );
}

function DetailField(props: DetailFieldProps) {
  const { id, field, value, onChange, className } = props;
  if (field.control === "yes")
    return (
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium lg:min-h-9">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-input text-brand-green focus:ring-brand-green"
          checked={value === "true"}
          onChange={(event) => onChange(event.target.checked ? "true" : undefined)}
        />
        {field.label}
      </label>
    );
  if (field.control === "checklist") {
    const chosen = value ? value.split(",") : [];
    return (
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium leading-none">{field.label}</legend>
        <div className="flex flex-wrap gap-1.5 pt-1.5">
          {field.options?.map((option) => {
            const checked = chosen.includes(option.value);
            return (
              <label
                key={option.value}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-ring lg:min-h-8 lg:px-2.5",
                  checked
                    ? "border-primary/40 bg-primary/10 text-link dark:border-primary/60 dark:bg-muted"
                    : "border-border bg-card text-muted-foreground hover:border-foreground/25"
                )}
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 rounded border-input text-brand-green focus:ring-brand-green"
                  checked={checked}
                  onChange={() =>
                    onChange(
                      (checked
                        ? chosen.filter((item) => item !== option.value)
                        : [...chosen, option.value]
                      ).join(",") || undefined
                    )
                  }
                />
                {option.label}
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      {field.control === "select" ? (
        <select
          id={id}
          className={className}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value || undefined)}
        >
          <option value="">Any</option>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <TypedField {...props} />
      )}
    </div>
  );
}

/**
 * The details of the chosen section and category, as people fill them in when
 * they post. Tourism shows none before a category is chosen.
 */
export function TourismEventDetailFilters({
  section,
  category,
  values,
  onChange,
  idPrefix,
  className,
}: {
  section: DetailSection;
  category: string | undefined;
  values: DetailFilterValues;
  onChange: (key: string, value: string | undefined) => void;
  idPrefix: string;
  /** The class of the panel's own select boxes. */
  className: string;
}) {
  const fields = detailFilterFields(section, category, values.entry);
  if (fields.length === 0) return null;
  const title =
    section === "events"
      ? "Event details"
      : `${TOURISM_SUBCATEGORIES.find((item) => item.value === category)?.label} details`;
  return (
    <div
      role="group"
      aria-labelledby={`${idPrefix}-details`}
      className="space-y-4 rounded-xl border border-border/70 bg-muted/40 p-3 lg:rounded-none lg:border-x-0 lg:border-b-0 lg:bg-transparent lg:px-0 lg:pb-0 lg:pt-4"
    >
      <div className="space-y-1">
        <p id={`${idPrefix}-details`} className="text-sm font-semibold">
          {title}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          Posts that do not give a detail may be left out when you filter by it.
        </p>
      </div>
      {fields.map((field) => (
        <DetailField
          key={field.key}
          id={`${idPrefix}-${field.key}`}
          field={field}
          value={values[field.key]}
          onChange={(value) => onChange(field.key, value)}
          className={className}
        />
      ))}
    </div>
  );
}
