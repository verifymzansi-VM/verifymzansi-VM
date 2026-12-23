/**
 * Whether the person is part-way through something on the page: a dialog or
 * menu is open, or a field, tick box or list no longer holds what it did when
 * they went to it. New data can rebuild a form and clear all of these.
 *
 * Filters do not count, because a refresh keeps them and a filter left on
 * would stop a queue updating: search boxes, forms that only change the
 * address (method="get"), and anything marked data-refresh-keeps.
 */

const OPEN_LAYER = ["dialog", "alertdialog", "menu", "listbox"]
  .map((role) => `[role="${role}"][data-state="open"]`)
  .join(",");
const FIELD =
  'textarea:not([readonly]), select, input:not([type="search"], [type="hidden"], [readonly])';

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isTick = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio");
const held = (field: Field) => (isTick(field) ? String(field.checked) : field.value);

/** The fields an event is about: a label stands for its field, and one radio
 * button for its whole group, because choosing one clears another. */
function fieldsOf(event: Event): Field[] {
  const { target } = event;
  if (!(target instanceof Element)) return [];
  const field = target.closest("label")?.control ?? target;
  if (
    !field.matches(FIELD) ||
    field.closest("[data-refresh-keeps]") ||
    (field as Field).form?.getAttribute("method")?.toLowerCase() === "get"
  )
    return [];
  if (!isTick(field) || field.type !== "radio" || !field.name) return [field as Field];
  return [...field.ownerDocument.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(
    (other) => other.name === field.name && other.form === field.form
  );
}

export interface UnsavedWork {
  /** "open": a dialog or menu; "changed": a field holds a change. */
  now: () => "open" | "changed" | null;
  /** What the fields hold now no longer counts as a change. */
  accept: () => void;
  stop: () => void;
}

// beforeinput: a field may have had the focus before this started.
// pointerdown: a tick box does not take the focus in every browser.
const EVENTS = ["focusin", "pointerdown", "beforeinput"] as const;

export function watchUnsavedWork(doc: Document): UnsavedWork {
  /** Each field the person went to, and what it held then. */
  const before = new Map<Field, string>();
  const remember = (event: Event) => {
    for (const field of fieldsOf(event)) if (!before.has(field)) before.set(field, held(field));
  };
  // Capturing, so a component that stops the event does not hide it.
  for (const name of EVENTS) doc.addEventListener(name, remember, true);
  return {
    now() {
      if (doc.querySelector(OPEN_LAYER)) return "open";
      let changed = false;
      for (const [field, value] of before) {
        // Gone from the page (sent, closed, or another page): forget it.
        if (!field.isConnected) before.delete(field);
        else if (held(field) !== value) changed = true;
      }
      return changed ? "changed" : null;
    },
    accept: () => before.clear(),
    stop() {
      for (const name of EVENTS) doc.removeEventListener(name, remember, true);
    },
  };
}
