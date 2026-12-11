import { keepFieldKeys } from "../base/field-keys.js";

/** Keep keys typed into a native search field with Leaf (base/field-keys.js), leaving a
 *  key the field's own view prevented with that view. */
export function asSearchField<T extends HTMLElement>(field: T): T {
  keepFieldKeys(field, { prevented: "stays" });
  return field;
}
