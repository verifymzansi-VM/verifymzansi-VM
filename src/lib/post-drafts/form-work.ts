/**
 * What the poster put into a create form themselves, as opposed to what the
 * form opened with or filled in by itself (the profile's area, a category
 * picked on the way in). Autosave uses it to leave an untouched form unsaved,
 * and "Continue draft" uses it to keep what was typed before the question.
 */
export interface FormSnapshot<T> {
  /** The form as it opened. */
  blank: T;
  /** The form now. */
  data: T;
  /** Values the form may fill in by itself, per field. */
  autofilled: AutofilledFields<T>;
}

export type AutofilledFields<T> = { [K in keyof T]?: unknown[] };

/** Fields that only make sense together; the first one decides (see withFormWork). */
export type LinkedFields<T> = ReadonlyArray<ReadonlyArray<keyof T>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isTouched<T extends object>(form: FormSnapshot<T>, key: keyof T): boolean {
  const value = form.data[key];
  if (same(value, form.blank[key])) return false;
  return !(form.autofilled[key] ?? []).some((filled) => same(filled, value));
}

const fieldsOf = <T extends object>(data: T) => Object.keys(data) as Array<keyof T>;

/** True while the form holds nothing the poster entered. */
export function isUntouchedForm<T extends object>(form: FormSnapshot<T>): boolean {
  return !fieldsOf(form.data).some((key) => isTouched(form, key));
}

/** The answers inside one field (a category's details) that were filled in. */
function filledAnswers(value: Record<string, unknown>, blank: unknown) {
  const before = isRecord(blank) ? blank : {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, answer]) => answer !== "" && answer != null && !same(answer, before[key])
    )
  );
}

/**
 * The saved draft with the poster's own answers kept on top. When a linked
 * group was touched and its first field differs from the draft's (another
 * category, another price choice), the whole group comes from the form, so
 * answers of two different choices never mix.
 */
export function withFormWork<T extends object>(
  saved: T,
  form: FormSnapshot<T>,
  linked: LinkedFields<T> = []
): T {
  const merged = { ...saved };
  const settled = new Set<keyof T>();
  for (const group of linked) {
    const first = form.data[group[0]];
    if (!first || same(first, saved[group[0]])) continue;
    if (!group.some((key) => isTouched(form, key))) continue;
    for (const key of group) {
      merged[key] = form.data[key];
      settled.add(key);
    }
  }
  for (const key of fieldsOf(form.data)) {
    if (settled.has(key) || !isTouched(form, key)) continue;
    const value = form.data[key];
    const before = saved[key];
    merged[key] =
      isRecord(value) && isRecord(before)
        ? { ...before, ...filledAnswers(value, form.blank[key]) }
        : value;
  }
  return merged;
}
