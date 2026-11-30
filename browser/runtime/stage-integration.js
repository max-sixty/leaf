/* Compiled from stage-integration.ts by build/typescript.mjs; edit that file. */ /* Leaf's augmentation of portable shadow stages. The widget owns its root and
   rendering; this owner adds the page's theme, shared marks and cross-root watches.
   The theme is one adopted sheet every stage shares, first among its adopted sheets,
   so the browser parses and holds the layer's shadow rules once for the page.
   Renderer-owned adopted sheets remain in place, between the theme and the marks, and
   re-adoption restores any shared sheets it replaced. */
import { installStageIntegration } from "./dom/shadow-stage.js";
import { shadowRules } from "./dom/shadow.js";
import { chromeSheet, marksSheet } from "./base/stylesheets.js";
import { watchCurrentLocationIn } from "./dom/focus.js";
import { installLayerStyleIntegration } from "./dom/keyboard/layer-stack.js";
import { watchPassageRoot } from "./readings/passages.js";

installLayerStyleIntegration((root) => {
  if (!root.adoptedStyleSheets.includes(chromeSheet))
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, chromeSheet];
});

const theme = new CSSStyleSheet();
let themeText = "";
installStageIntegration((root) => {
  if (themeText !== shadowRules) theme.replaceSync((themeText = shadowRules));
  const others = root.adoptedStyleSheets.filter(
    (sheet) => sheet !== theme && sheet !== marksSheet,
  );
  root.adoptedStyleSheets = [theme, ...others, marksSheet];
  watchCurrentLocationIn(root);
  watchPassageRoot(root);
});
