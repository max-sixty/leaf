/* Compiled from shadow-stage.ts by build/typescript.mjs; edit that file. */ /* A widget's shadow stage: the open shadow root a `shadow` widget's Mount has a
   third-party library draw into (`shadowStage`), which Leaf dresses and watches as one
   of its own. Retained nodes stay connected; authored light children are removed after
   the renderer has read them. WebKit unloads shadow iframes on replaceChildren(), so
   children leave individually. Each stage hears the native layers that open in it, whose
   toggle events stay there (dom/layer-stack.js, `hearLayers`), for as long as it stands.

   Leaf dresses each stage with the page's theme, shared marks and cross-root watches:
   focus and passage watches belong to the host, not to a widget's staging lifecycle.
   Dressing a stage again restores the shared adopted sheets without discarding a
   renderer's own, and returns the theme node, which staging keeps beside the rendering.
   The theme is a `<style data-lf-gen="1">` sibling rather than a shared adopted
   `CSSStyleSheet`: in Chromium, an adopted sheet's contents keep `HasOneClient()`, so
   active-style updates re-merge the whole shadow sheet once per shadow root
   (browser/browser-support.md). Identical `<style>` elements share parsed contents with
   multiple clients so Blink deduplicates them, and `<style>` cascades before
   `adoptedStyleSheets` so renderer-owned sheets still cascade after the theme. A theme
   node stays connected while its text is unchanged. */
import { marksSheet } from "./base/stylesheets.js";
import { watchArrivalsIn } from "./dom/arrivals.js";
import { setChildren } from "./dom/dom-children.js";
import { move } from "./dom/dom-move.js";
import { watchCurrentLocationIn } from "./dom/focus.js";
import { hearLayers } from "./dom/layer-stack.js";
import { shadowRules } from "./dom/shadow.js";
import { stagesFailure } from "./lib/failure.js";
import { watchPassageRoot } from "./readings/passages.js";

const styles = new WeakMap                              ();
// The page's theme, shared marks and watches on `root`, and the nodes they keep there.
function dress(root            ) {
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
}

export function shadowStage(host         , nodes                ) {
  const root = host.shadowRoot ?? stageFor(host);
  watchArrivalsIn(root);
  // Keep retained nodes connected, preserving their focus and widget lifecycle.
  setChildren(root, [...dress(root), ...nodes]);
  for (const child of [...host.childNodes]) child.remove();
  host.removeAttribute("data-lf-failed");
  return root;
}

// A `shadow` widget shows only what its stage holds, so its failure box stands there,
// and the widget's next stage replaces it. Page layout can't see into the stage, so
// `data-lf-failed` says on the host that the stage holds a failure, as a light child
// `.lf-error` says it for every other widget.
function stageFor(host         ) {
  stagesFailure(host, (box) => {
    shadowStage(host, [box]);
    host.setAttribute("data-lf-failed", "");
    return true;
  });
  const root = host.attachShadow({ mode: "open" });
  hearLayers(root);
  return root;
}
