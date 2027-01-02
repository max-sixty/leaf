/* Stateless LaTeX formula typesetting via Temml (`/vendor/temml.esm.js`): lazy loading,
   shared font-face and wrapping styles, shadow-hosted MathML rendering (`formulaElement`),
   and idempotent per-element typesetting (`typesetFormula`) shared by the page pass
   (`readings/formulas.js`), live editor previews (`field-editor-preview.js`), and echoed
   inline markup (`shared/inline.js`).

   The LaTeX source stays in light DOM while Temml's `<math>` stands in an open shadow
   root with no `<slot>`, so quotes, search, and copy-paste still read the source. Temml's
   sheet stands in each formula's shadow root while its `@font-face` rules go into the
   document (Chromium reads font faces only from the document). Temml loads lazily on the
   first formula, so pages with no math pay zero bytes. */
import { inBaseLayer } from "../lib/base-layer.js";
import { setAttrIfChanged } from "./dom-diff.js";
import { hasFormulaClass } from "./declared-fact.js";
import { WEBKIT } from "./webkit.js";
import type Temml from "/vendor/temml.esm.js";

// Runtime attribute painted onto a typeset formula's `<code>` (`inline` or `display`;
// registered in `base/page-paint.ts`, which stays import-free for Node build checks).
const FORMULA_PAINT = "data-lf-formula";

/** Whether `element` is a canonical LaTeX formula (`<code class="language-math">`). */
export const isFormula = (element: Element): boolean =>
  element.localName === "code" && hasFormulaClass(element.getAttribute("class"));

// A typeset formula's `<code>`, and a display formula's `<pre>`, only wrap its source, so
// they draw nothing of their own: a formula takes the size and ink of the words around
// it rather than code's face, and a display formula stands in no code block's frame,
// keeping the block's room and scrolling in it where it is too wide for the column. A
// formula can't wrap, so the block is a grid whose one column may shrink to nothing: it
// asks a table cell or flex row for the formula's width, and where there is less room the
// formula scrolls rather than widening what holds it.
// Copy stands over the end of a code block's first line, where a formula has its number,
// so the `<code>` ends in the room of Copy's seat (`.lf-code-copy`, integration.css). The
// `<pre>`, which holds the Tab stop, is the one scroller, and a wide formula would run over
// padding of its own, so the `<code>` is as wide as the formula and its room scrolls too.
// The span in it is a table because a numbered formula's own table, whose outer cells take
// half its width each to center the formula, has WebKit ask for endless width unless it
// stands in a table's cell. The `<code>` can't be that table: one in an author's table
// cell inherits `border-collapse`, which drops its padding.
const COPY_ROOM =
  "calc(var(--lf-block-control-inset) + var(--lf-code-copy-box) + var(--lf-clear))";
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
  padding-right: 0;
  white-space: normal;
  overflow-x: auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
code[${FORMULA_PAINT}="display"] {
  display: block;
  box-sizing: border-box;
  min-width: max-content;
  padding-right: ${COPY_ROOM};
}
code[${FORMULA_PAINT}="display"] > * {
  display: table;
  width: 100%;
}`;

// Temml sets a numbered formula as a table as wide as its block, with the number in the
// last cell of its row, and leaves the number at that cell's start. `-webkit-right` aligns
// a cell's MathML in Chromium and WebKit, where `right` aligns only its words. WebKit
// fills the block only with a block-level table. Temml counts a page's numbers from its
// `<body>`, which no shadow root holds, so each formula counts its own rows.
const NUMBERS = `
math {
  counter-reset: tmlEqnNo;
}
mtd:has(> .tml-tag, .tml-eqn) {
  text-align: right;
  text-align: -webkit-right;
}
math.tml-display > mtable:has(.tml-tag, .tml-eqn) {
  display: table;
}
.lf-echo :is(mtr ~ mtr:not(mtable mtable *), .tml-eqn) {
  display: none;
}`;

// A highlight on the LaTeX paints no formula, so the formula wears the colors of a
// commented passage itself (marks.css; annotations/comment-marks.ts, `drawnHosts`).
const MARKS = `
@media screen {
  :host([data-lf-marked-drawing]) math {
    background-color: var(--lf-mark);
    color: var(--lf-mark-ink-text);
  }
  :host([data-lf-marked-drawing="strong"]) math {
    background-color: var(--lf-mark-strong);
  }
}`;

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
  const ready = (temmlReady ??= import("/vendor/temml.esm.js")
    .then(({ default: renderer, styles }) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(styles + NUMBERS + MARKS);
      const faces = [...sheet.cssRules]
        .filter((rule) => rule instanceof window.CSSFontFaceRule)
        .map((rule) => rule.cssText);
      const page = new CSSStyleSheet();
      page.replaceSync(inBaseLayer([...faces, WRAPPING].join("\n")));
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, page];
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

// Leaf echoes a formula among words, as in the head of a thread about it. There it is
// drawn without its number, which LaTeX refuses among words, and one LaTeX sets only as a
// display is set as one, then loses a display's width and every row after its first.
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
    if (echo && !display) return formulaElement(latex, true, onError, echo);
    onError?.(err);
    return null;
  }
  // WebKit never breaks a line inside a `<math>`, so there each row Temml ends where TeX
  // would break stands in one of its own (browser-support.md, "A long formula in WebKit").
  // An echo's do in every browser, each in a box, so that a line clamp counts its rows.
  const [math] = into.children;
  if (echo && display) {
    math!.setAttribute("class", "lf-echo");
    math!.removeAttribute("display");
    for (const el of [math!, ...math!.children]) el.removeAttribute("style");
  }
  if ((WEBKIT || echo) && math && !display)
    for (const row of [...math.children].slice(1)) {
      const next = math.cloneNode() as Element;
      next.append(row);
      into.append(next);
    }
  if (echo)
    for (const row of [...into.children]) {
      const box = document.createElement("span");
      box.style.display = "inline-block";
      row.replaceWith(box);
      box.append(row);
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
