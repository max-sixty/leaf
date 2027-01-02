/**
 * Canonical HTML markers and script-safe JSON serialization shared by server
 * document delivery (`delivery.ts`), published live shells (`worker/server/live-shell.ts`),
 * and edge document delivery (`worker/src/storage.ts`).
 *
 * Has no imports so the Cloudflare Worker edge bundle can load it directly.
 */

/** The `<template>` holding the page's authored body until the runtime draws it. */
export const SOURCE_TEMPLATE_TAG = '<template id="lf-source">';

/**
 * Styles that say why a page is blank, for a browser whose first script hasn't run after
 * a few seconds. That script removes them (`browser/runtime/prepaint.ts`, or an export's
 * `browser/runtime/base/offline-delivery.ts`). An extension or a policy can block every
 * script in a browser that runs them, and that browser still reads `<noscript>` as text,
 * so nothing takes the body out of its template. Some extensions then draw `<noscript>`
 * themselves, so these hide the note inside it.
 */
export const UNSTARTED_CSS = `@media (scripting: enabled) {
  html::before {
    content: "This page is blank because its scripts didn’t run. An extension or a company’s settings may be blocking them. Allow scripts for this page, or ask for a copy that needs none.";
    display: block;
    padding: 1rem;
    font: 1rem/1.5 system-ui, sans-serif;
    visibility: hidden;
    animation: lf-unstarted 0s 3s forwards;
  }
  p[data-lf-unscripted] { display: none; }
}
@keyframes lf-unstarted { to { visibility: visible; } }`;

/**
 * Ends a `<noscript>`'s own content, and turns off every control and editable box that
 * follows on the page, since without scripts nothing they take is kept. The disabled
 * fieldset stays open to the end of the page, because the parser ignores a `</noscript>`
 * inside it. A browser that runs scripts reads all of this as text.
 */
export const UNSCRIPTED_LOCK =
  "<style>noscript {display:contents} " +
  ":is(button, input, select, textarea):disabled " +
  "{opacity:.7 !important; filter:grayscale(1) !important; cursor:not-allowed !important} " +
  // Firefox has no `user-modify`, so there Tab still reaches an editable box.
  "[contenteditable] {pointer-events:none; -webkit-user-modify:read-only !important}</style>" +
  '<fieldset disabled style="display:contents">';

/**
 * Opens that `<template>` in a browser that runs scripts. In one that doesn't, where
 * nothing could take the body out of it, opens no template and leaves the body on the
 * page, under a note, with its controls off.
 *
 * A browser that runs scripts reads `<noscript>` as text up to its end tag, so the
 * template opens, and the rest is an empty comment inside it. One that doesn't reads
 * `<noscript>` as markup, where the `<!--` takes the template's tag into a comment. So
 * does a script's own parse of a served page, which `authoredDocument`
 * (`browser/runtime/features/version.ts`) undoes.
 */
export const SOURCE_TEMPLATE_OPEN =
  '<noscript><p class="lf-chrome" dir="ltr" data-lf-runtime data-lf-unscripted ' +
  'role="note" style="padding:1rem">This browser is blocking the page’s scripts. You ' +
  "can read the page, but its controls are off, you can’t comment or answer on it, and " +
  "anything its scripts draw is missing. Ask for an exported copy, which shows what " +
  `they draw.</p>${UNSCRIPTED_LOCK}<!--</noscript>${SOURCE_TEMPLATE_TAG}<!----></noscript>`;

/** Closing tag ending the authored-body `<template>`. */
export const SOURCE_TEMPLATE_CLOSE = "</template>";

/** Opening tag of the head `<script>` carrying a document's first state answer. */
export const INITIAL_STATE_OPEN =
  '<script type="application/json" data-lf-initial-state data-lf-runtime>';

/** Serialize `value` as JSON safe to embed inside an HTML `<script>` element. */
export const jsonScript = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");
