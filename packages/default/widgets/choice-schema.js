/* Compiled from choice-schema.ts by build/typescript.mjs; edit that file. */ /* Side-effect-free `Choice` schema, kept in its own module so importing it never loads
 * `lf-card.js` or calls `defineWidget("lf-card")`. */
import { Schema } from "/vendor/effect-ui.js";

/** A `choice` value, as the registry's `$data.contracts` declares it. */
export const Choice = Schema.Struct({
  value: Schema.String,
  options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  disabled: Schema.Boolean,
});
