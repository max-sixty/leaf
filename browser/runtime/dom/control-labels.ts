import { keepFieldKeys } from "../base/field-keys.js";

/** Keep keys typed into a search field with Leaf (base/field-keys.js). */
export function asSearchField<T extends HTMLElement>(field: T): T {
  keepFieldKeys(field);
  return field;
}
