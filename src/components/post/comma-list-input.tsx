"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";

function parseCommaList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

interface CommaListInputProps {
  id: string;
  value: string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
}

/**
 * Comma-separated list input that preserves trailing commas and spaces while typing
 * instead of rewriting the field value on every keystroke.
 */
export function CommaListInput({ id, value, onChange, placeholder }: CommaListInputProps) {
  const serialized = value.join("\0");
  const [text, setText] = useState(() => value.join(", "));
  const [lastSynced, setLastSynced] = useState(serialized);

  if (serialized !== lastSynced) {
    setLastSynced(serialized);
    if (parseCommaList(text).join("\0") !== serialized) {
      setText(value.join(", "));
    }
  }

  return (
    <Input
      id={id}
      value={text}
      onChange={(event) => {
        const nextText = event.target.value;
        setText(nextText);
        onChange(parseCommaList(nextText));
      }}
      onBlur={() => {
        setText(parseCommaList(text).join(", "));
      }}
      placeholder={placeholder}
    />
  );
}
