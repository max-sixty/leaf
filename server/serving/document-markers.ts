/**
 * Canonical HTML markers and script-safe JSON serialization shared by server
 * document delivery (`delivery.ts`), published live shells (`worker/server/live-shell.ts`),
 * and edge document delivery (`worker/src/storage.ts`).
 *
 * Has no imports so the Cloudflare Worker edge bundle can load it directly.
 */

/** Opening tag of the inert `<template>` holding executable authored scripts until post-mount. */
export const SCRIPTS_TEMPLATE_OPEN = '<template id="lf-scripts">';

/** Closing tag ending the executable-scripts `<template>`. */
export const SCRIPTS_TEMPLATE_CLOSE = "</template>";

/** Opening tag of the head `<script>` carrying a document's first state answer. */
export const INITIAL_STATE_OPEN =
  '<script type="application/json" data-lf-initial-state data-lf-runtime>';

/** Opening tag of the head `<script>` carrying Effect UI `HtmlServer` hydration state. */
export const EUI_STATE_OPEN =
  '<script type="application/json" data-lf-eui-state data-lf-runtime>';

/** Serialize `value` as JSON safe to embed inside an HTML `<script>` element. */
export const jsonScript = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");
