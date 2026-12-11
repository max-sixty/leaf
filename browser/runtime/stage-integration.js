/* Compiled from stage-integration.ts by build/typescript.mjs; edit that file. */ /* Leaf's augmentation of widgets' shadow stages (dom/shadow-stage.js). The widget owns
   its root and rendering; this owner adds the page's theme, shared marks and cross-root
   watches.
   The theme is a `<style data-lf-gen="1">` sibling rather than a shared adopted
   `CSSStyleSheet`: in Chromium, an adopted sheet's contents keep `HasOneClient()`, so
   active-style updates re-merge the whole shadow sheet once per shadow root
   (browser/browser-support.md). Identical `<style>` elements share parsed contents with
   multiple clients so Blink deduplicates them, and `<style>` cascades before
   `adoptedStyleSheets` so renderer-owned sheets still cascade after the theme.
   A theme node stays connected while its text is unchanged, and re-adoption restores
   the shared marks sheet after renderer-owned sheets without discarding them. */
import { installStageIntegration } from "./dom/shadow-stage.js";
import { shadowRules } from "./dom/shadow.js";
import { chromeSheet, marksSheet } from "./base/stylesheets.js";
import { watchCurrentLocationIn } from "./dom/focus.js";
import { installLayerStyleIntegration } from "./dom/layer-stack.js";
import { move } from "./dom/dom-move.js";
import { watchPassageRoot } from "./readings/passages.js";

installLayerStyleIntegration((root) => {
  if (!root.adoptedStyleSheets.includes(chromeSheet))
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, chromeSheet];
});

const styles = new WeakMap                              ();
installStageIntegration((root) => {
  if (root.adoptedStyleSheets.at(-1) !== marksSheet) {
    const others = root.adoptedStyleSheets.filter((sheet) => sheet !== marksSheet);
    root.adoptedStyleSheets = [...others, marksSheet];
  }
  watchCurrentLocationIn(root);
  let style = styles.get(root);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-lf-gen", "1");
    styles.set(root, style);
  }
  if (style.textContent !== shadowRules) style.textContent = shadowRules;
  if (style.parentNode !== root) move(root, style, root.firstChild);
  watchPassageRoot(root);
  return [style];
});
