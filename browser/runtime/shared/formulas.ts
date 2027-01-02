/* Stateless LaTeX formula typesetting via Temml (`/vendor/temml.esm.js`): lazy loading,
   shared font-face and wrapping styles, shadow-hosted MathML rendering (`formulaElement`),
   and idempotent per-element typesetting (`typesetFormula`) shared by the page pass
   (`readings/formulas.js`), live editor previews (`field-editor-preview.js`), and echoed
   inline markup (`shared/inline.js`).

   The LaTeX source stays in light DOM while Temml's `<math>` stands in an open shadow
   root with no `<slot>`, so quotes, search, and copy-paste still read the source. Temml's
   sheet stands in each formula's shadow root while its `@font-face` rules go into the
   document (Chromium reads font faces only from the document). Temml loads lazily on the
   first formula, so pages with no math pay zero bytes.

   A browser can stretch a bracket, a brace or a root only with a maths font. A computer
   without one downloads Leaf's with Temml, and a formula stays as its source until both
   are in, so it changes its look and size once. */
import { resourceAddress } from "./runtime-resource.js";
import { inBaseLayer } from "../lib/base-layer.js";
import { setAttrIfChanged } from "./dom-diff.js";
import { WEBKIT } from "./webkit.js";
import type Temml from "/vendor/temml.esm.js";

/** HTML class token marking a `<code>` whose text is LaTeX (`page-authoring.md`). */
export const FORMULA_CLASS = "language-math";
// Runtime attribute painted onto a typeset formula's `<code>` (`inline` or `display`;
// registered in `base/page-paint.ts`, which stays import-free for Node build checks).
const FORMULA_PAINT = "data-lf-formula";

/** Whether `className` carries the `language-math` token. */
export const hasFormulaClass = (className: string | null | undefined): boolean =>
  Boolean(className && className.split(/\s+/).includes(FORMULA_CLASS));

/** Whether `element` is a canonical LaTeX formula (`<code class="language-math">`). */
export const isFormula = (element: Element): boolean =>
  element.localName === "code" && hasFormulaClass(element.getAttribute("class"));

// A typeset formula's `<code>`, and a display formula's `<pre>`, only wrap its source, so
// they draw nothing of their own: a formula takes the size and ink of the words around
// it rather than code's face, and a display formula stands in no code block's frame,
// keeping the block's room and scrolling in it where it is too wide for the column. A
// formula can't wrap, so the block is contained: it asks what holds it for no width,
// and a wide formula scrolls rather than widening a flex item or a grid track.
const WRAPPING = `
code[${FORMULA_PAINT}] {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
}
pre:has(> code[${FORMULA_PAINT}="display"]) {
  font: inherit;
  color: inherit;
  background: none;
  border-color: transparent;
  white-space: normal;
  overflow-x: auto;
  contain: inline-size;
}
code[${FORMULA_PAINT}="display"],
code[${FORMULA_PAINT}="display"] > * {
  display: block;
}`;

// Temml sets a numbered formula as a table as wide as its block, with the number in the
// last cell of its row, and leaves the number at that cell's start. `-webkit-right` aligns
// a cell's MathML in Chromium and WebKit, where `right` aligns only its words. The
// percentages that center the formula in the table also have Chromium and WebKit ask for
// all the room a block may take (`layouts.css`), so the formula asks for what its cells
// need, which WebKit doesn't heed.
const NUMBERS = `
mtd:has(> .tml-tag, .tml-eqn) {
  text-align: right;
  text-align: -webkit-right;
}
math.tml-display:has(> mtable :is(.tml-tag, .tml-eqn)) {
  width: min-content;
  min-width: 100%;
}`;

// Every formula's font: Windows' maths font, a Mac's or TeX's, where the computer has
// one, and otherwise Leaf's. Each goes by the names `local()` takes, which are its full
// and PostScript names and, in WebKit on Linux, its family. Noto Sans Math is left out
// because the copies Linux ships can lack what stretches a bracket. The installed fonts
// are sources of the face rather than names in `font-family`, where Firefox downloads a
// later face to stretch a bracket even with an earlier font installed. `math` follows
// for a download that failed.
const MATH_FACE = "LeafMath";
const INSTALLED = [
  "Cambria Math",
  "STIX Two Math",
  "STIXTwoMath-Regular",
  "Latin Modern Math",
  "LatinModernMath-Regular",
];

const adoptOnPage = (rules: string) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(inBaseLayer(rules));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
};

/** Resolves once formulas have their font, or its download has failed. */
const mathFontReady = async () => {
  const sources = INSTALLED.map((name) => `local("${name}")`);
  // An interactive export leaves the font out where its page holds no formula.
  const address = resourceAddress(document)("/vendor/stix-two-math.woff2");
  if (address) sources.push(`url("${address}") format("woff2")`);
  adoptOnPage(`@font-face { font-family: ${MATH_FACE}; src: ${sources.join(", ")}; }`);
  await document.fonts.load(`1em ${MATH_FACE}`).catch(() => {});
};

let loadedTemml: {
  renderer: typeof Temml;
  sheet: CSSStyleSheet;
} | null = null;
let temmlReady: Promise<boolean> | undefined;
let loadFailure: { error: unknown; reported: boolean } | null = null;

/** Whether Temml has loaded and `formulaElement` / `typesetFormula` can run synchronously. */
export const formulasReady = () => loadedTemml !== null;

/** Load Temml once if not already loaded. Never rejects (resolves `false` on failure);
 *  if `onLoadError` is supplied, reports the load failure at most once. */
export const loadFormulas = (
  onLoadError?: (err: unknown) => void,
): Promise<boolean> => {
  const ready = (temmlReady ??= Promise.all([
    import("/vendor/temml.esm.js"),
    mathFontReady(),
  ])
    .then(([{ default: renderer, styles }]) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`${styles}${NUMBERS}math { font-family: ${MATH_FACE}, math; }`);
      const faces = [...sheet.cssRules]
        .filter((rule) => rule instanceof window.CSSFontFaceRule)
        .map((rule) => rule.cssText);
      adoptOnPage([...faces, WRAPPING].join("\n"));
      loadedTemml = { renderer, sheet };
      return true;
    })
    .catch((err) => {
      loadFailure = { error: err, reported: false };
      return false;
    }));
  if (!onLoadError) return ready;
  return ready.then((ok) => {
    if (!ok && loadFailure && !loadFailure.reported) {
      loadFailure.reported = true;
      onLoadError(loadFailure.error);
    }
    return ok;
  });
};

// LaTeX refuses a number on a formula among words, which is where Leaf echoes a numbered
// one, as in the head of a thread about it, so an echo is drawn without.
const unnumbered = () => ({ "\\tag@literal": { tokens: [], numArgs: 1 } });

/** Typeset `latex` into a shadow-hosted `<span>` using the loaded Temml bundle.
 *  Returns `null` before Temml has loaded or when Temml refuses the source. */
export function formulaElement(
  latex: string,
  display: boolean,
  onError?: (err: unknown) => void,
  echo = false,
): HTMLSpanElement | null {
  if (!loadedTemml) return null;
  const { renderer, sheet } = loadedTemml;
  // Temml renders into an element, which a shadow root isn't.
  const into = document.createElement("span");
  try {
    renderer.render(latex, into, {
      displayMode: display,
      wrap: "tex",
      throwOnError: true,
      macros: echo ? unnumbered() : {},
    });
  } catch (err) {
    onError?.(err);
    return null;
  }
  // WebKit never breaks a line inside a `<math>`, so there each row Temml ends where TeX
  // would break stands in one of its own (browser-support.md, "A long formula in WebKit").
  const [math] = into.children;
  if (WEBKIT && math && !display)
    for (const row of [...math.children].slice(1)) {
      const next = math.cloneNode() as Element;
      next.append(row);
      into.append(next);
    }
  const host = document.createElement("span");
  const stage = host.attachShadow({ mode: "open" });
  stage.adoptedStyleSheets = [sheet];
  stage.append(...into.childNodes);
  return host;
}

// The source each host was typeset from. A formula is current while its host is all
// it holds, holds that source still, and was set in the mode its place asks for: a live
// revision that rewrites the source replaces the host or its words, one that adds words
// beside a display formula makes it inline, and the pass typesets it again.
const typeset = new WeakMap<Node, string>();

/** Whether `code` already holds a current typeset host for its LaTeX and `display` mode. */
export const isFormulaCurrent = (code: Element, display: boolean): boolean =>
  code.childNodes.length === 1 &&
  typeset.get(code.firstChild as Node) === code.textContent &&
  code.getAttribute(FORMULA_PAINT) === (display ? "display" : "inline");

// A formula's words, out of the host an earlier pass typeset them into.
const formulaWords = (code: Element) =>
  [...code.childNodes].flatMap((node) =>
    typeset.has(node) ? [...node.childNodes] : [node],
  );

/** Typeset `code`'s LaTeX in place into a shadow-hosted MathML span, keeping the raw
 *  source in light DOM and painting `data-lf-formula`. Restores raw source on refusal.
 *  An `echo` repeats a formula the page writes elsewhere. */
export function typesetFormula(
  code: Element,
  display: boolean,
  onError?: (err: unknown) => void,
  echo = false,
): void {
  if (isFormulaCurrent(code, display)) return;
  const host = formulaElement(code.textContent ?? "", display, onError, echo);
  if (!host) {
    if (code.hasAttribute(FORMULA_PAINT)) {
      code.replaceChildren(...formulaWords(code));
      setAttrIfChanged(code, FORMULA_PAINT, null);
    }
    return;
  }
  host.append(...formulaWords(code));
  code.replaceChildren(host);
  typeset.set(host, host.textContent ?? "");
  setAttrIfChanged(code, FORMULA_PAINT, display ? "display" : "inline");
}
