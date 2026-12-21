import { eventEndIso, eventTimeToIso } from "./event-time";

export interface PromotionFormValues {
  priceZar: string;
  startDate: string;
  endDate: string;
  contactMethods: string[];
}

function hasValidMoneyPrecision(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 0.001;
}

export function validatePromotionForm(values: PromotionFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  if (values.contactMethods.length === 0) {
    errors.contact_methods = "Choose at least one contact method.";
  }

  if (values.priceZar.trim()) {
    const numericPrice = Number(values.priceZar);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      errors.price_zar = "Enter a valid price.";
    } else if (!hasValidMoneyPrecision(numericPrice)) {
      errors.price_zar = "Price can have at most 2 decimal places.";
    }
  }

  if (values.startDate && Number.isNaN(new Date(values.startDate).getTime())) {
    errors.start_date = "Enter a valid start date.";
  }

  if (values.endDate && Number.isNaN(new Date(values.endDate).getTime())) {
    errors.end_date = "Enter a valid end date.";
  }

  if (values.startDate && values.endDate) {
    const start = new Date(eventTimeToIso(values.startDate));
    const end = new Date(eventEndIso(values.startDate, values.endDate));
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end <= start) {
      errors.end_date = values.endDate.includes("T")
        ? "The event must end after it starts."
        : "End date must be on or after the start date.";
    }
  }

  return errors;
}

export function ticketTierProblem(tiers: { name: string; price_cents: number | null }[]) {
  if (tiers.some((t) => !t.name.trim() || t.name.trim().length > 80))
    return "Give each ticket tier a name of up to 80 characters or remove it.";
  if (
    tiers.some(
      (t) => t.price_cents != null && (!Number.isSafeInteger(t.price_cents) || t.price_cents < 0)
    )
  )
    return "Enter a valid ticket tier price of R0 or more.";
}
