/* Compiled from filter-share.ts by build/typescript.mjs; edit that file. */ /* Side-effect-free `FilterShare` contract shared by `lf-filter`, `lf-options`, and
 * custom filter widgets. Kept in its own module so loading `lf-options` on a page
 * without `<lf-filter>` never evaluates `lf-filter.js` or calls `defineWidget("lf-filter")`. */
import { Component, Schema } from "/vendor/effect-ui.js";

export const FilterItem = Schema.Struct({
  key: Schema.String,
  selected: Schema.optional(Schema.Boolean),
  attrs: Schema.Record(Schema.String, Schema.String),
  text: Schema.String,
});


export const FilterReport = Schema.Array(FilterItem);


/** Shared key between a filter host (`lf-filter` or a runtime widget) and filterable
 *  descendant widgets such as `lf-options`. The shared value is `null` when unfiltered,
 *  or an array of item `key`s to keep visible. */
export const FilterShare = Component.sharedKey({
  name: "Filter",
  schema: Schema.NullOr(Schema.Array(Schema.String)),
  reports: FilterReport,
});
