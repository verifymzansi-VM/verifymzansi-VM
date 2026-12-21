"use client";

import { useState, useCallback } from "react";
import { businessNumber } from "@/lib/utils/phone";
import Link from "next/link";
import { maskLocalPhone } from "@/lib/utils/mask";
import { cn } from "@/lib/utils";

type Numbers = { phone: string; whatsapp: string };
export function usePostNumbers() {
  const [numbers, set] = useState<Numbers>({ phone: "", whatsapp: "" });
  const restore = useCallback((row: unknown) => {
    const value = (row as { postNumbers?: Partial<Numbers> })?.postNumbers;
    const restored = (input: unknown) => (typeof input === "string" ? input : "");
    set({ phone: restored(value?.phone), whatsapp: restored(value?.whatsapp) });
  }, []);
  function error(methods: readonly string[]) {
    if (methods.includes("call") && numbers.phone.trim() && !businessNumber(numbers.phone))
      return "Enter a valid South African phone number.";
    if (
      methods.includes("whatsapp") &&
      numbers.whatsapp.trim() &&
      businessNumber(numbers.whatsapp)?.kind !== "mobile"
    )
      return "Enter a South African mobile number for WhatsApp.";
  }
  return { numbers, set, restore, error };
}
export type NumberEditor = ReturnType<typeof usePostNumbers>;

export interface ContactSwitchOption {
  /** The form's own method id ("call", "whatsapp", "form", "in_app"). */
  id: string;
  label: string;
  /** Call and WhatsApp require account verification and allow a per-post number. */
  usesVerifiedNumber?: boolean;
  /** Always on (Market's private enquiry). */
  locked?: boolean;
  /** One short line under the label, for options without a number. */
  hint?: string;
}

/**
 * The one contact block every posting form uses: clear on/off switches, and
 * Call and WhatsApp default to the masked, verified number.
 */
export function ContactSwitches({
  id,
  legend = "How people contact you",
  options,
  selected,
  onChange,
  editor,
  verifiedPhone,
  error,
}: {
  id: string;
  legend?: string;
  options: readonly ContactSwitchOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  /** The account's verified number; null or empty when it has none. */
  editor?: NumberEditor;
  verifiedPhone: string | null | undefined;
  error?: string;
}) {
  const phone = verifiedPhone?.trim() || "";
  return (
    <fieldset id={id} tabIndex={-1} className="space-y-2 rounded-xl focus:outline-none">
      <legend className="text-sm font-semibold text-foreground">{legend} (Required)</legend>
      {phone && options.some((option) => option.usesVerifiedNumber) && (
        <p className="text-sm text-muted-foreground">
          Use a number you have permission to share. Leave a field blank to use your verified
          number.
        </p>
      )}
      <ul className="divide-y divide-border/70 rounded-2xl border border-border">
        {options.map((option) => {
          const needsPhone = option.usesVerifiedNumber && !phone;
          const on = option.locked || (!needsPhone && selected.includes(option.id));
          const detailId = `${id}-${option.id}-detail`;
          return (
            <li key={option.id} className="flex min-h-14 items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{option.label}</p>
                <p id={detailId} className="text-xs text-muted-foreground">
                  {option.usesVerifiedNumber ? (
                    phone ? (
                      <>
                        {editor?.numbers[option.id === "call" ? "phone" : "whatsapp"].trim() ? (
                          "Separate number for this post"
                        ) : (
                          <>Your verified number {maskLocalPhone(phone)}</>
                        )}
                      </>
                    ) : (
                      <>
                        <Link href="/dashboard/profile" className="underline">
                          Verify a number
                        </Link>{" "}
                        to switch this on
                      </>
                    )
                  ) : option.locked ? (
                    "Always on"
                  ) : (
                    option.hint
                  )}
                </p>
                {editor && on && option.usesVerifiedNumber && (
                  <label className="mt-2 block text-xs font-medium">
                    {option.id === "call" ? "Call number" : "WhatsApp number"}
                    <input
                      className="mt-1 block min-h-11 w-full rounded-xl border border-input bg-background px-3 text-base"
                      type="tel"
                      maxLength={32}
                      autoComplete="off"
                      placeholder={maskLocalPhone(phone)}
                      value={editor.numbers[option.id === "call" ? "phone" : "whatsapp"]}
                      onChange={(event) =>
                        editor.set({
                          ...editor.numbers,
                          [option.id === "call" ? "phone" : "whatsapp"]: event.target.value,
                        })
                      }
                    />
                  </label>
                )}
              </div>
              <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-2 has-[:disabled]:cursor-not-allowed">
                <span
                  aria-hidden="true"
                  className={cn(
                    "w-7 text-right text-xs font-semibold",
                    on ? "text-link" : "text-muted-foreground"
                  )}
                >
                  {on ? "On" : "Off"}
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={option.label}
                  aria-describedby={detailId}
                  checked={on}
                  disabled={option.locked || needsPhone}
                  onChange={(event) => {
                    if (!event.target.checked && editor && option.usesVerifiedNumber)
                      editor.set({
                        ...editor.numbers,
                        [option.id === "call" ? "phone" : "whatsapp"]: "",
                      });
                    onChange(
                      event.target.checked
                        ? [...selected.filter((value) => value !== option.id), option.id]
                        : selected.filter((value) => value !== option.id)
                    );
                  }}
                  // Covers the whole on/off control, so a tap anywhere on it works.
                  className="peer absolute inset-0 z-[1] m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed accent-brand-green-600"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:opacity-60",
                    "after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform motion-reduce:after:transition-none",
                    on
                      ? "bg-brand-green-600 after:translate-x-5 dark:bg-brand-green-500"
                      : "bg-muted-foreground/35"
                  )}
                />
              </label>
            </li>
          );
        })}
      </ul>
      {editor?.error(selected) && !error && (
        <p className="inline-form-error">{editor.error(selected)}</p>
      )}
      {error ? <p className="inline-form-error">{error}</p> : null}
    </fieldset>
  );
}
