import { TOURISM_CATEGORY_GROUPS, TOURISM_SUBCATEGORIES } from "@/lib/constants/categories";

/** The tourism categories in their groups: one list for the posting form and every filter. */
export function TourismCategoryOptions() {
  return TOURISM_CATEGORY_GROUPS.map(({ label, values }) => (
    <optgroup key={label} label={label}>
      {TOURISM_SUBCATEGORIES.filter(({ value }) => values.includes(value)).map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </optgroup>
  ));
}
