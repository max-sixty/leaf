/* Lit templates of Leaf's icons (icon-paths.js, which also draws them as plain
   elements). */

import { html, unsafeSVG } from "/vendor/lit.js";

import { iconMarkup } from "./icon-paths.js";

/** A Lit icon template; a parent refresh keeps its SVG and rewrites only a changed icon.
 * @param {Parameters<typeof iconMarkup>[0]} icon */
export function iconTemplate(icon, className = "lf-margin-entry-icon") {
  return html`<svg
    viewBox="0 0 16 16"
    aria-hidden="true"
    class=${className}
    data-lf-icon=${icon}
  >
    ${unsafeSVG(iconMarkup(icon))}
  </svg>`;
}
