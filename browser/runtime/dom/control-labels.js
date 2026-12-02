/* Compiled from control-labels.ts by build/typescript.mjs; edit that file. */ import { keepFieldKeys } from "../base/field-keys.js";

/** Keep keys typed into a search field with Leaf (base/field-keys.js). */
export function asSearchField                       (field   )    {
  keepFieldKeys(field);
  return field;
}
