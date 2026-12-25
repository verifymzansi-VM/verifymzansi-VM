"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  BUSINESS_CATEGORIES,
  ALL_BUSINESS_CATEGORIES,
  businessCategoryMatches,
} from "@/lib/constants/categories";
import type { BusinessCategory } from "@/types/enums";
import { Button } from "@/components/ui/button";
import { FieldHelp } from "./field-help";

export function BusinessCategoryPicker({
  value,
  onChange,
  collapsible = false,
}: {
  value: string;
  onChange: (value: BusinessCategory) => void;
  /** Editing: show only the chosen category, with a Change button for the list. */
  collapsible?: boolean;
}) {
  const [listOpen, setListOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const movedFocus = useRef(false);
  const [query, setQuery] = useState("");
  const id = useId();
  const choices = BUSINESS_CATEGORIES.filter((c) => businessCategoryMatches(c, query));
  const selected = ALL_BUSINESS_CATEGORIES.find((c) => c.value === value);
  const collapsed = collapsible && !listOpen && selected !== undefined;

  // Change opens the list on its search box; choosing returns to the button.
  useEffect(() => {
    if (!movedFocus.current) return;
    movedFocus.current = false;
    (listOpen ? searchRef : changeRef).current?.focus();
  }, [listOpen]);
  const showList = (open: boolean) => {
    movedFocus.current = true;
    setListOpen(open);
  };

  if (collapsed)
    return (
      <fieldset id="business-category-group" tabIndex={-1} className="space-y-2">
        <legend className="text-sm font-medium">
          What does your business mainly do? (Required)
        </legend>
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 py-1 pl-3 pr-1">
          <span className="text-sm font-semibold">{selected.label}</span>
          <Button
            ref={changeRef}
            type="button"
            variant="ghost"
            className="h-11 shrink-0 rounded-xl"
            aria-label="Change category"
            onClick={() => showList(true)}
          >
            Change
          </Button>
        </div>
      </fieldset>
    );

  return (
    <fieldset id="business-category-group" tabIndex={-1} className="space-y-2">
      <legend className="text-sm font-medium">What does your business mainly do? (Required)</legend>
      <FieldHelp label="business category">
        Choose what customers come to you for. A hair salon belongs under Beauty &amp; Personal Care
        even if you work from home. Use Products and services for other things you offer.
      </FieldHelp>
      <label htmlFor={id} className="text-sm">
        Find a category
      </label>
      <input
        ref={searchRef}
        id={id}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="For example: braids, plumber or spaza"
        className="h-11 w-full rounded-xl border border-input bg-background px-3"
      />
      {selected && (
        <p className="text-sm">
          Selected: <strong>{selected.label}</strong>
          {!BUSINESS_CATEGORIES.some((c) => c.value === value) &&
            " — previous category; choose a more specific category when you are ready."}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-pressed={value === c.value}
            onClick={() => {
              onChange(c.value);
              if (collapsible) {
                setQuery("");
                showList(false);
              }
            }}
            className={`min-h-11 rounded-xl border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${value === c.value ? "border-primary bg-primary/10" : "border-input"}`}
          >
            <span className="block text-sm font-semibold">{c.label}</span>
          </button>
        ))}
      </div>
      {!choices.length && (
        <p role="status" className="text-sm">
          No matching category. Try another word or clear your search to see all categories.
        </p>
      )}
    </fieldset>
  );
}
