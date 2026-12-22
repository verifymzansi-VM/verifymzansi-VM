"use client";

import { useState } from "react";
import { MAX_LIST_ITEMS } from "@/lib/forms/business-category-details";

/** What is saved for a tick, and the name shown beside the box. */
export interface TickBoxOption {
  value: string;
  label: string;
}

const keyOf = (answer: string) => answer.trim().toLowerCase();

interface TickBoxListProps {
  id: string;
  label: string;
  hint?: string;
  options: readonly TickBoxOption[];
  value: string[];
  onChange: (answers: string[]) => void;
}

/**
 * Tick boxes for a saved list of answers. An answer ticks its option in any
 * letter case. Answers that are not on the list stay, each with its own ticked
 * box, until the owner unticks them; an unticked one can still be ticked again.
 */
export function TickBoxList({ id, label, hint, options, value, onChange }: TickBoxListProps) {
  // The saved answers and any own answer unticked since: their boxes stay.
  const [earlierAnswers, setEarlierAnswers] = useState(value);
  const ticked = new Set(value.map(keyOf));
  const listed = new Set(options.map((option) => keyOf(option.value)));
  const ownAnswers = new Map<string, TickBoxOption>();
  for (const answer of [...earlierAnswers, ...value]) {
    const key = keyOf(answer);
    if (key && !listed.has(key) && !ownAnswers.has(key))
      ownAnswers.set(key, { value: answer.trim(), label: answer.trim() });
  }
  // Saving keeps this many answers, so a further tick would be lost.
  const full = value.length >= MAX_LIST_ITEMS;

  function toggle(answer: string) {
    const key = keyOf(answer);
    if (!ticked.has(key)) return onChange([...value, answer]);
    if (!listed.has(key)) setEarlierAnswers((earlier) => [...earlier, answer]);
    onChange(value.filter((saved) => keyOf(saved) !== key));
  }

  function boxes(choices: Iterable<TickBoxOption>) {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[...choices].map((choice) => {
          const key = keyOf(choice.value);
          const isTicked = ticked.has(key);
          return (
            <label key={key} className="flex min-w-0 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isTicked}
                disabled={full && !isTicked}
                onChange={() => toggle(choice.value)}
                className="shrink-0 rounded border-input accent-brand-green-600"
              />
              <span className="min-w-0 break-words">{choice.label}</span>
            </label>
          );
        })}
      </div>
    );
  }

  return (
    <fieldset id={id} className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {boxes(options)}
      {ownAnswers.size > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            Your other answers. Untick any you no longer want.
          </p>
          {boxes(ownAnswers.values())}
        </>
      )}
      {full && (
        <p className="text-xs text-muted-foreground">
          You can save up to {MAX_LIST_ITEMS} answers here. Untick one to choose another.
        </p>
      )}
    </fieldset>
  );
}
