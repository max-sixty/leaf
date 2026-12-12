/* Compiled from view-elements.ts by build/typescript.mjs; edit that file. */ /* Stable obligation-view chrome and selectors.
 *
 * These values are safe for composition and current location interpretation to import without
 * evaluating the obligation controller or any of its navigation and command dependencies.
 */

// Focusable offered chrome: native buttons carry their tab stop implicitly, while the
// selectable-control exception states one explicitly.
export const OBLIGATION_CONTROL =
  ":is(button[data-lf-offer], [data-lf-offer][tabindex])";
// An On card or line in the floating panel that shows an obligation, naming it in
// `data-lf-obligation-id`; every On item, an update's and a to-do's too, names its record
// by the same id in `data-lf-key`. A user on it is on that obligation
// (records/current-target.js, `currentLocationOrigin`), wherever it stands on the page, if
// anywhere.
export const ON_CARD = ".lf-fp-on-item[data-lf-obligation-id]";

/** The key scope of the question an obligation asks (`widget:<id>`), whose rows are its
 *  answers and whose keys, such as an option's digit, answer it wherever the user is in
 *  the question. The asking widget reports it always (effect-widget.ts, `withKeys`), and
 *  Leaf puts its name on the widget's host. Each other place that stands for the
 *  question adds the name to its own `data-lf-key-scope`: the thread view that asks it,
 *  On Me's card for it, the margin card showing it, and the group its author declares
 *  round the widget. */
export const questionScope = (obligation        ) => `question:${obligation}`;
