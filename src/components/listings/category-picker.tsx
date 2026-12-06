"use client";

import { useId, useState } from "react";
import {
  CATEGORIES,
  type CategoryDefinition,
  type AttributeField,
} from "@/lib/constants/categories";
import { getModelsForMake } from "@/lib/constants/sa-vehicles";
import type { ListingCategory } from "@/types/enums";
import { Input } from "@/components/ui/input";
import { PostLabel as Label } from "@/components/post/post-label";
import { FieldHelp } from "@/components/post/field-help";
import { POST_FIELD_GUIDANCE } from "@/lib/forms/post-guidance";
import { MEET_SAFELY_LINE } from "@/lib/domains/listings/market-extras";
import { cn } from "@/lib/utils";
import { Check, ChevronDown } from "lucide-react";

/* ─── Collapsible field groups by category ──────────────────────── */
const COLLAPSIBLE_GROUPS: Partial<Record<ListingCategory, { label: string; fields: string[] }[]>> =
  {
    property: [
      {
        label: "Security & Features",
        fields: ["security_features", "pool", "garden", "domestic_quarters", "garage"],
      },
      {
        label: "Utilities",
        fields: ["energy_features", "water_source", "fibre"],
      },
    ],
    vehicles: [
      {
        label: "Extras & Features",
        fields: ["extras"],
      },
      {
        label: "History & Ownership",
        fields: ["service_history", "number_of_owners", "accident_free"],
      },
    ],
  };

interface CategoryPickerProps {
  value: ListingCategory | "";
  onChange: (category: ListingCategory) => void;
  attributes: Record<string, string | boolean | string[]>;
  onAttributeChange: (name: string, value: string | boolean | string[]) => void;
  errors?: Record<string, string>;
}

export function CategoryPicker({
  value,
  onChange,
  attributes,
  onAttributeChange,
  errors = {},
}: CategoryPickerProps) {
  const [expanded, setExpanded] = useState<ListingCategory | "">(value);
  const [syncedValue, setSyncedValue] = useState(value);
  // Follow value set from outside (restored draft or a preselected category).
  if (value !== syncedValue) {
    setSyncedValue(value);
    setExpanded(value);
  }
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const categoryLabelId = `${useId()}-category-label`;
  const selectedCategory = CATEGORIES.find((c) => c.value === expanded);
  // Fields kept only for search and older posts are not asked here.
  const formFields = selectedCategory?.attributeFields.filter((f) => !f.formHidden) ?? [];

  function handleSelect(cat: CategoryDefinition) {
    setExpanded(cat.value);
    onChange(cat.value);

    // Auto-focus: after selecting a category, focus the first attribute field or fall back to the title input
    requestAnimationFrame(() => {
      if (cat.attributeFields.length > 0) {
        const firstFieldName = cat.attributeFields[0].name;
        const el = document.querySelector<HTMLElement>(
          `[data-listing-attribute="${firstFieldName}"]`
        );
        if (el) {
          el.focus();
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
      }
      const titleEl = document.getElementById("title");
      if (titleEl) {
        titleEl.focus();
        titleEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }

  function isConditionallyVisible(field: AttributeField) {
    if (!field.dependsOnValue || !field.dependsOn) {
      return true;
    }

    const parentValue = attributes[field.dependsOn];
    if (parentValue === undefined || parentValue === null || parentValue === "") {
      return false;
    }

    const allowedValues = Array.isArray(field.dependsOnValue)
      ? field.dependsOnValue
      : [field.dependsOnValue];
    return allowedValues.includes(String(parentValue));
  }

  return (
    <div className="space-y-4">
      <p id={categoryLabelId} className="text-sm font-medium leading-none">
        What are you listing? (Required)
      </p>
      {/* Category Grid */}
      <div
        role="group"
        aria-labelledby={categoryLabelId}
        className="grid grid-cols-2 sm:grid-cols-3 gap-3"
      >
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const isSelected = expanded === cat.value;

          return (
            <button
              key={cat.value}
              type="button"
              aria-label={cat.label}
              aria-pressed={isSelected}
              onClick={() => handleSelect(cat)}
              className={cn(
                "relative flex flex-col items-center gap-1.5 rounded-xl border-2 p-3 text-center transition-all duration-200",
                "hover:border-brand-green/60 hover:bg-brand-green/5 hover:shadow-sm",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                isSelected
                  ? "border-brand-green bg-brand-green/10 shadow-md"
                  : "border-muted bg-background"
              )}
            >
              <div
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                  isSelected ? "bg-brand-green text-white" : "bg-muted text-muted-foreground"
                )}
              >
                <Icon className="h-4 w-4" />
              </div>
              <span
                className={cn(
                  "text-xs font-medium leading-tight",
                  isSelected ? "text-brand-green" : "text-foreground"
                )}
              >
                {cat.label}
              </span>
              {isSelected && (
                <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand-green text-white">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
              {isSelected && (
                <span className="text-[11px] font-semibold text-brand-green">Selected</span>
              )}
            </button>
          );
        })}
      </div>

      {selectedCategory && (
        <p
          role="status"
          className="flex items-center gap-1.5 text-sm font-medium text-brand-green"
          data-selected-category
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          Category: {selectedCategory.label}
        </p>
      )}

      {/* Expanded Attribute Fields */}
      {selectedCategory && formFields.length > 0 && (
        <div className="rounded-xl border border-brand-green/30 bg-brand-green/5 p-3 space-y-3 animate-in fade-in-0 slide-in-from-top-2 duration-300">
          <p className="text-sm font-semibold text-brand-green flex items-center gap-1.5">
            <selectedCategory.icon className="h-4 w-4" />
            {selectedCategory.label} — Details
          </p>

          {/* Smart tip */}
          {selectedCategory.value === "property" && (
            <p className="text-xs text-muted-foreground bg-background/60 rounded-md px-2.5 py-1.5">
              Add levies, rates and security. Buyers ask about these first.
            </p>
          )}
          {selectedCategory.value === "vehicles" && (
            <p className="text-xs text-muted-foreground bg-background/60 rounded-md px-2.5 py-1.5">
              <span aria-hidden="true">💡</span> Buyers filter by service history — fill it in to
              appear in more searches.
            </p>
          )}
          {selectedCategory.value === "jobs_services" && (
            <p className="text-xs text-muted-foreground bg-background/60 rounded-md px-2.5 py-1.5">
              <span aria-hidden="true">💡</span> Include the pay or rate range.
            </p>
          )}

          {(() => {
            const groups = COLLAPSIBLE_GROUPS[selectedCategory.value as ListingCategory] ?? [];
            // Required questions are never hidden inside a collapsed group.
            const isRequiredField = (name: string) =>
              formFields.some((f) => f.name === name && f.required);
            const groupedFieldNames = new Set(
              groups.flatMap((g) => g.fields).filter((name) => !isRequiredField(name))
            );
            const mainFields = formFields.filter(
              (f) => !groupedFieldNames.has(f.name) && isConditionallyVisible(f)
            );

            function renderField(field: AttributeField) {
              const input = (
                <AttributeInput
                  key={field.name}
                  field={field}
                  value={
                    attributes[field.name] ??
                    (field.type === "boolean" ? false : field.type === "checklist" ? [] : "")
                  }
                  allAttributes={attributes}
                  onChange={(val) => {
                    onAttributeChange(field.name, val);
                    if (field.name === "make") {
                      onAttributeChange("model", "");
                    }
                  }}
                  error={errors[`attributes.${field.name}`]}
                />
              );
              if (field.name !== "delivery_methods") return input;
              return (
                <div key={field.name} className="space-y-2 sm:col-span-2">
                  {input}
                  <p className="text-xs text-muted-foreground" data-meet-safely>
                    {MEET_SAFELY_LINE}
                  </p>
                </div>
              );
            }

            return (
              <>
                {mainFields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {mainFields.map(renderField)}
                  </div>
                )}
                {groups.map((group) => {
                  const groupFields = group.fields
                    .map((name) => formFields.find((f) => f.name === name))
                    .filter(
                      (f): f is AttributeField => !!f && !f.required && isConditionallyVisible(f)
                    );
                  if (groupFields.length === 0) return null;
                  const isOpen =
                    expandedGroups.has(group.label) ||
                    groupFields.some((f) => Boolean(errors[`attributes.${f.name}`]));
                  return (
                    <div key={group.label} className="rounded-lg border border-border/60">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          setExpandedGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.label)) next.delete(group.label);
                            else next.add(group.label);
                            return next;
                          });
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span>{group.label}</span>
                        <ChevronDown
                          className={cn(
                            "h-4 w-4 transition-transform duration-200",
                            isOpen && "rotate-180"
                          )}
                        />
                      </button>
                      {isOpen && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-3 pb-3 animate-in fade-in-0 slide-in-from-top-1 duration-200">
                          {groupFields.map(renderField)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}

/* ─── Individual Attribute Field Renderer ────────────────────────── */

function AttributeInput({
  field,
  value,
  allAttributes,
  onChange,
  error,
}: {
  field: AttributeField;
  value: string | boolean | string[];
  allAttributes: Record<string, string | boolean | string[]>;
  onChange: (value: string | boolean | string[]) => void;
  error?: string;
}) {
  const selectClass =
    "flex h-11 w-full rounded-xl border border-input bg-muted px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-10 sm:text-sm text-foreground";
  // Stable ids: the create/edit forms focus `listing-attribute-<name>` on validation errors.
  const inputId = `listing-attribute-${field.name}`;
  const errorId = `${useId()}-error`;
  const describedBy = error ? errorId : undefined;
  const errorNode = error ? (
    <p id={errorId} className="inline-form-error">
      {error}
    </p>
  ) : null;

  switch (field.type) {
    case "select": {
      // Resolve options dynamically for cascading selects
      let options = field.options ?? [];
      if (field.dependsOn === "make") {
        const parentMake = allAttributes["make"] as string;
        options = parentMake ? [...getModelsForMake(parentMake), "Other"] : [];
      }

      const parentValue = field.dependsOn ? allAttributes[field.dependsOn] : undefined;
      const isDisabled = field.dependsOn && !parentValue;

      return (
        <div className="space-y-1.5">
          <Label htmlFor={inputId}>
            {field.label} {field.required && "*"}
          </Label>
          {POST_FIELD_GUIDANCE[field.name] && (
            <FieldHelp label={field.label}>{POST_FIELD_GUIDANCE[field.name]}</FieldHelp>
          )}
          {field.placeholder && (
            <p className="text-xs text-muted-foreground">{field.placeholder}</p>
          )}
          <select
            id={inputId}
            data-listing-attribute={field.name}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            value={value as string}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={!!isDisabled}
            className={cn(selectClass, error && "border-destructive")}
          >
            <option value="">
              {isDisabled
                ? `Select ${field.dependsOn} first`
                : `Select ${field.label.toLowerCase()}`}
            </option>
            {typeof value === "string" &&
              value &&
              !options.some(
                (option) => (typeof option === "string" ? option : option.value) === value
              ) && <option value={value}>{value.replace(/_/g, " ")} (previous selection)</option>}
            {options.map((opt) => {
              const optionValue = typeof opt === "string" ? opt : opt.value;
              const optionLabel = typeof opt === "string" ? opt : opt.label;

              return (
                <option key={optionValue} value={optionValue}>
                  {optionLabel}
                </option>
              );
            })}
          </select>
          {errorNode}
        </div>
      );
    }

    case "number":
      return (
        <div className="space-y-1.5">
          <Label htmlFor={inputId}>
            {field.label}
            {field.unit ? ` (${field.unit})` : ""}
            {field.required ? " *" : ""}
          </Label>
          {POST_FIELD_GUIDANCE[field.name] && (
            <FieldHelp label={field.label}>{POST_FIELD_GUIDANCE[field.name]}</FieldHelp>
          )}
          {field.placeholder && (
            <p className="text-xs text-muted-foreground">{field.placeholder}</p>
          )}
          <Input
            id={inputId}
            data-listing-attribute={field.name}
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            placeholder={field.placeholder}
            value={value as string}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(error && "border-destructive")}
          />
          {errorNode}
        </div>
      );

    case "date":
      return (
        <div className="space-y-1.5">
          <Label htmlFor={inputId}>
            {field.label} {field.required && "*"}
          </Label>
          <Input
            id={inputId}
            data-listing-attribute={field.name}
            type="date"
            value={value as string}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(error && "border-destructive")}
          />
          {errorNode}
        </div>
      );

    case "boolean":
      return (
        <div className="space-y-1">
          <label className="flex items-center gap-2 self-end pb-1">
            <input
              id={inputId}
              type="checkbox"
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy}
              data-listing-attribute={field.name}
              className={cn(
                "h-4 w-4 rounded border-input accent-brand-green-600 focus:ring-brand-green",
                error && "border-destructive"
              )}
              checked={value as boolean}
              onChange={(e) => onChange(e.target.checked)}
            />
            <span className="cursor-pointer text-sm font-normal">{field.label}</span>
          </label>
          {errorNode}
        </div>
      );

    case "text":
    default:
      return (
        <div className="space-y-1.5">
          <Label htmlFor={inputId}>
            {field.label} {field.required && "*"}
          </Label>
          {POST_FIELD_GUIDANCE[field.name] && (
            <FieldHelp label={field.label}>{POST_FIELD_GUIDANCE[field.name]}</FieldHelp>
          )}
          {field.placeholder && (
            <p className="text-xs text-muted-foreground">{field.placeholder}</p>
          )}
          <Input
            id={inputId}
            data-listing-attribute={field.name}
            placeholder={field.placeholder}
            maxLength={field.maxLength}
            value={value as string}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(error && "border-destructive")}
          />
          {errorNode}
        </div>
      );

    case "checklist": {
      const options = field.options ?? [];
      const selected = Array.isArray(value) ? value : [];

      function toggleItem(optionValue: string) {
        const next = selected.includes(optionValue)
          ? selected.filter((v) => v !== optionValue)
          : [...selected, optionValue];
        onChange(next);
      }

      return (
        <fieldset
          id={inputId}
          tabIndex={-1}
          aria-describedby={describedBy}
          className="space-y-1.5 sm:col-span-2"
        >
          <legend className="text-sm font-medium leading-none">
            {field.label} {field.required && "*"}
          </legend>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {options.map((opt) => {
              const optionValue = typeof opt === "string" ? opt : opt.value;
              const optionLabel = typeof opt === "string" ? opt.replace(/_/g, " ") : opt.label;
              const isChecked = selected.includes(optionValue);

              return (
                <label
                  key={optionValue}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all",
                    isChecked
                      ? "border-brand-green bg-brand-green/10 text-brand-green"
                      : "border-input text-muted-foreground hover:border-brand-green/40 hover:bg-muted/50"
                  )}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleItem(optionValue)}
                    className="h-3.5 w-3.5 rounded border-input accent-brand-green-600 focus:ring-brand-green"
                  />
                  <span className="capitalize">{optionLabel}</span>
                </label>
              );
            })}
          </div>
          {errorNode}
        </fieldset>
      );
    }
  }
}
