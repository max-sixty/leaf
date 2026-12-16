/* Safe echoed inline markup (`lib/inline.js`) and its upstream reading hubs
   (`readings/passages.js`, `readings/addressable-names.js`): normalization, truncation,
   extraction from DOM/HTML/Source/segments, and rendering into `.lf-phrasing` without
   leaking ids, interactive controls, or popovers. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Effect, Html, Layer, Schema, Scope } from "/vendor/effect-ui.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import {
  drawInline,
  excerptInline,
  FormulaDressing,
  inlineFromElement,
  inlineFromHtml,
  inlineFromSource,
  inlineText,
  joinInline,
  normalizeInline,
  quotedInline,
  sameInline,
} from "/runtime/lib/inline.js";
import {
  inlineOfSegments,
  namedInline,
  phrasing,
  saysInline,
  textNodesUnder,
} from "/runtime/readings/passages.js";
import { excerptWords } from "/runtime/lib/words.js";
import {
  addressableLabelWith,
  sectionLabelWith,
} from "/runtime/readings/addressable-names.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { titleWhereCut } from "/runtime/lib/tooltip.js";
import { walkSource } from "/runtime/readings/authored-tree.js";

const DrawBox = Html.component({
  name: "InlineDrawBox",
  props: Schema.Struct({ value: Schema.Unknown }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.children(drawInline(h, /** @type {any} */ (h.props.value))),
});

/** @param {import("/runtime/lib/inline.js").Inline} value @param {(el: Element) => Promise<void>} [dress] */
function renderInline(value, dress) {
  const host = document.createElement("div");
  const effect = mountRoot(DrawBox, { value }, host, { key: "inline-box" }).pipe(
    Scope.provide(Scope.makeUnsafe()),
  );
  Effect.runSync(
    dress ? effect.pipe(Effect.provide(Layer.succeed(FormulaDressing, dress))) : effect,
  );
  return host;
}

test("normalizeInline collapses whitespace, keeps plain runs as strings, and drops empty tags", () => {
  assert.equal(normalizeInline([]), "");
  assert.equal(normalizeInline(["   \n\t  "]), "");
  assert.equal(normalizeInline(["  hello   ", "   world  "]), "hello world");
  assert.equal(
    normalizeInline(["  ", { tag: "code", children: ["   "] }, "plain "]),
    "plain",
  );
  assert.deepEqual(
    normalizeInline(["  see ", { tag: "code", children: ["  --check  "] }, "  now  "]),
    ["see ", { tag: "code", children: ["--check "] }, "now"],
  );
  const a = inlineFromHtml("See <code>--render</code>");
  const b = inlineFromHtml("  See   <code>--render</code>  ");
  assert.equal(sameInline(a, b), true);
  assert.equal(sameInline(a, "See --render"), false);
  assert.equal(inlineText(a), "See --render");
});

test("joinInline and quotedInline preserve formatting and keep plain runs plain", () => {
  assert.equal(
    joinInline([null, "", "Alpha", undefined, "Beta", false], " · "),
    "Alpha · Beta",
  );
  const rich = inlineFromHtml("What <code>--render</code> shows");
  assert.deepEqual(joinInline(["§ ", rich], ""), [
    "§ What ",
    { tag: "code", children: ["--render"] },
    " shows",
  ]);
  assert.deepEqual(joinInline([rich, " · done"], ""), [
    "What ",
    { tag: "code", children: ["--render"] },
    " shows · done",
  ]);
  assert.deepEqual(quotedInline(rich), [
    "“What ",
    { tag: "code", children: ["--render"] },
    " shows”",
  ]);
  assert.equal(quotedInline("Plain title"), "“Plain title”");
  const joined = joinInline(["Figure", rich, null], " · ");
  assert.equal(inlineText(joined), "Figure · What --render shows");
  assert.equal(Array.isArray(joined), true);
});

test("inlineFromElement and inlineFromHtml keep safe phrasing and strip ids, attrs, controls, and popovers", () => {
  const html =
    '<a id="bad" href="#x" onclick="alert(1)">Link <code id="c1" class="extra" style="color:red" lang="en">page check --render</code></a>' +
    ' <button type="button"><em>Click</em></button>' +
    " <lf-gloss>term<span popover>hidden explanation</span></lf-gloss>" +
    ' <span data-lf-gen="1">generated</span>' +
    ' <span class="lf-tag">beta</span>' +
    " <script>evil()</script>" +
    " H<sub>2</sub>O and x<sup>2</sup> and <kbd>⌘K</kbd>";
  const value = inlineFromHtml(html);
  assert.equal(
    inlineText(value),
    "Link page check --render Click term beta H2O and x2 and ⌘K",
  );
  assert.deepEqual(value, [
    "Link ",
    { tag: "code", children: ["page check --render"], attrs: { lang: "en" } },
    " ",
    { tag: "em", children: ["Click"] },
    " term beta H",
    { tag: "sub", children: ["2"] },
    "O and x",
    { tag: "sup", children: ["2"] },
    " and ",
    { tag: "kbd", children: ["⌘K"] },
  ]);

  const el = document.createElement("div");
  el.innerHTML = 'Title <span class="lf-quiet">hidden</span> <img alt="Chart">';
  assert.equal(
    inlineFromElement(el, { skip: (node) => node.classList.contains("lf-quiet") }),
    "Title",
  );
  assert.equal(
    inlineFromElement(el, {
      skip: (node) => node.classList.contains("lf-quiet"),
      imageAlt: true,
    }),
    "Title Chart",
  );
  assert.equal(
    inlineFromHtml("<table><tr><td>alpha</td><td>beta</td></tr></table>"),
    "alpha beta",
  );
  assert.deepEqual(
    inlineFromHtml("<p>First <code>a</code></p><p>Second <em>b</em></p>"),
    [
      "First ",
      { tag: "code", children: ["a"] },
      " Second ",
      { tag: "em", children: ["b"] },
    ],
  );
});

test("inlineFromSource matches inlineFromElement for headings, glosses, tags, and math", () => {
  const host = document.createElement("div");
  host.innerHTML =
    '<h2>1280×720 (what <code>page check --render</code> shows — <code class="language-math">x^2</code>) <span class="lf-tag">new</span> <lf-gloss>gloss<span popover>hidden</span></lf-gloss></h2>';
  const [heading] = walkSource(host);
  const fromSource = inlineFromSource(heading, {
    named: true,
    isBlock: (node) => !phrasing(node),
  });
  const fromDom = namedInline(readAtom, host.firstElementChild);
  assert.equal(sameInline(fromSource, fromDom), true);
  assert.deepEqual(fromSource, [
    "1280×720 (what ",
    { tag: "code", children: ["page check --render"] },
    " shows — ",
    { tag: "code", children: ["x^2"], math: "x^2" },
    ") gloss",
  ]);
});

test("inlineOfSegments recovers inline markup across partial passage selections", () => {
  const host = document.createElement("p");
  host.innerHTML = "Run <code>page check --render</code> before <em>merging</em>.";
  const segments = textNodesUnder(host);
  const whole = inlineOfSegments(segments, host);
  assert.deepEqual(whole, [
    "Run ",
    { tag: "code", children: ["page check --render"] },
    " before ",
    { tag: "em", children: ["merging"] },
    ".",
  ]);
  // Slice covering part of the leading text and the inline code element.
  const partial = inlineOfSegments(
    [
      { node: segments[0].node, start: 0, end: 4 },
      { node: segments[1].node, start: 0, end: 10 },
    ],
    host,
  );
  assert.deepEqual(partial, ["Run ", { tag: "code", children: ["page check"] }]);
});

test("excerptInline truncates on word boundaries while keeping tags balanced and formulas intact", () => {
  const rich = inlineFromHtml(
    "Check <code>page check --render</code> and <em>other flags</em> carefully",
  );
  const cut = excerptInline(rich, 27);
  assert.equal(inlineText(cut), excerptWords(inlineText(rich), 27));
  assert.deepEqual(cut, [
    "Check ",
    { tag: "code", children: ["page check --render"] },
    "…",
  ]);
  const mid = excerptInline(rich, 26);
  assert.equal(inlineText(mid), excerptWords(inlineText(rich), 26));
  assert.deepEqual(mid, ["Check ", { tag: "code", children: ["page check"] }, "…"]);

  const math = inlineFromHtml(
    'Solve <code class="language-math">\\alpha + \\beta + \\gamma</code> quickly',
  );
  const cutMath = excerptInline(math, 14);
  // Formula does not fit cleanly after "Solve " — drops cleanly instead of slicing LaTeX.
  assert.equal(cutMath, "Solve…");
});

test("drawInline renders plain text unwrapped, formatted runs in .lf-phrasing, and calls FormulaDressing", () => {
  const plainHost = renderInline("Just plain text");
  assert.equal(plainHost.querySelector(".lf-phrasing"), null);
  assert.equal(plainHost.textContent, "Just plain text");

  /** @type {Element[]} */
  const dressed = [];
  const rich = inlineFromHtml(
    '1280×720 (what <code id="drop-me">page check --render</code> shows and <code class="language-math">E = mc^2</code>)',
  );
  const richHost = renderInline(rich, async (el) => {
    dressed.push(el);
  });
  const wrapper = richHost.querySelector(".lf-phrasing");
  assert.ok(wrapper, "formatted inline renders inside .lf-phrasing");
  const codes = [...wrapper.querySelectorAll("code")];
  assert.equal(codes.length, 2);
  assert.equal(codes[0].textContent, "page check --render");
  assert.equal(codes[0].hasAttribute("id"), false);
  assert.equal(codes[1].classList.contains("lf-formula"), true);
  assert.equal(codes[1].textContent, "E = mc^2");
  assert.equal(dressed.length, 1);
  assert.equal(dressed[0], codes[1]);
});

test("saysInline, addressableLabelWith, and sectionLabelWith preserve inline markup on sections", () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <section id="sec-render">
      <h2>What <code>page check --render</code> shows <span class="lf-tag">v2</span></h2>
      <p>Body text.</p>
    </section>
  `;
  document.body.append(host);
  try {
    const section = host.querySelector("#sec-render");
    assert.deepEqual(addressableLabelWith(readAtom, section), [
      "What ",
      { tag: "code", children: ["page check --render"] },
      " shows",
    ]);
    assert.deepEqual(sectionLabelWith(readAtom, section), [
      "section · What ",
      { tag: "code", children: ["page check --render"] },
      " shows",
    ]);
    assert.equal(
      inlineText(saysInline(section.querySelector("h2"))),
      "What page check --render shows v2",
    );
  } finally {
    host.remove();
  }
});

test("titleWhereCut separates sibling spans, preserves phrasing adjacency, and skips .lf-quiet", () => {
  const host = document.createElement("div");
  host.innerHTML =
    '<div id="multi">v1<span class="lf-fp-note">Initial draft</span><span class="lf-quiet"> hidden</span></div>' +
    '<div id="phrasing"><span class="lf-phrasing">Run <code>--render</code>(ok)</span></div>';
  document.body.append(host);
  try {
    const readCutTitle = (el) => {
      el.style.textOverflow = "ellipsis";
      el.checkVisibility = () => true;
      Object.defineProperty(el, "scrollWidth", { value: 200, configurable: true });
      Object.defineProperty(el, "clientWidth", { value: 80, configurable: true });
      titleWhereCut(el);
      el.dispatchEvent(new Event("pointerenter"));
      return el.getAttribute("title");
    };
    assert.equal(readCutTitle(host.querySelector("#multi")), "v1 Initial draft");
    assert.equal(readCutTitle(host.querySelector("#phrasing")), "Run --render(ok)");
  } finally {
    host.remove();
  }
});
