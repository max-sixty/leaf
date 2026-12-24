/* Compiled from view-elements.ts by build/typescript.mjs; edit that file. */ /* Stable question-view chrome and selectors.
 *
 * These values are safe for composition and current location interpretation to import without
 * evaluating the question controller or any of its navigation and command dependencies.
 */

// Focusable offered chrome: native buttons carry their tab stop implicitly, while the
// selectable-control exception states one explicitly.
export const QUESTION_CONTROL = ":is(button[data-lf-offer], [data-lf-offer][tabindex])";
// A work-list card or line in the floating panel that shows a question, naming it in
// `data-lf-question-id`; every work-list item, an update's and a task's too, names its
// record by the same id in `data-lf-key`. A user on it is on that question
// (records/current-target.js, `currentLocationOrigin`), wherever it stands on the page,
// if anywhere.
export const QUESTION_CARD = ".lf-fp-work-item[data-lf-question-id]";
