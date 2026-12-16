/* Safe echoed inline markup (`lib/inline.js`) and its upstream reading hubs
   (`readings/passages.js`, `readings/addressable-names.js`, `widget-api.js`,
   `effect-widget.js`): normalization, truncation, Source/DOM spacing parity,
   extraction from DOM/HTML/segments, and rendering into `.lf-phrasing` without
   leaking ids, interactive controls, or popovers. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Effect, Html, Schema, Scope } from "/vendor/effect-ui.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import {
  capitalizeInline,
  drawInline,
  excerptInline,
  inlineFromHtml,
  inlineFromNodes,
  inlineText,
  joinInline,
  normalizeInline,
  quotedInline,
  sameInline,
} from "/runtime/lib/inline.js";
import {
  excerptInlineOf,
  inlineOfSegments,
  named,
  saysInline,
  sourceInline,
  textNodesUnder,
} from "/runtime/readings/passages.js";
import { excerptWords } from "/runtime/lib/words.js";
import {
  addressableLabelWith,
  sectionLabelWith,
} from "/runtime/readings/addressable-names.js";
import { nameOf } from "/runtime/widget-api.js";
import { sourceInline as publicSourceInline } from "/runtime/effect-widget.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { titleWhereCut } from "/runtime/lib/tooltip.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  openingLine,
  prepareAuthoredMessage,
} from "/runtime/records/thread/messages.js";
import { widgetMetaAtom } from "/runtime/state/widget-output.js";
import { adoptRegistry } from "/runtime/state/registry.js";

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

/** @param {import("/runtime/lib/inline.js").Inline} value */
function renderInline(value) {
  const host = document.createElement("div");
  const effect = mountRoot(DrawBox, { value }, host, { key: "inline-box" }).pipe(
    Scope.provide(Scope.makeUnsafe()),
  );
  Effect.runSync(effect);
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

test("joinInline, quotedInline, and capitalizeInline preserve formatting and keep plain runs plain", () => {
  assert.equal(
    joinInline([null, "", "Alpha", undefined, "Beta", false], " · "),
    "Alpha · Beta",
  );
  const rich = inlineFromHtml("what <code>--render</code> shows");
  assert.deepEqual(joinInline(["§ ", rich], ""), [
    "§ what ",
    { tag: "code", children: ["--render"] },
    " shows",
  ]);
  assert.deepEqual(joinInline([rich, " · done"], ""), [
    "what ",
    { tag: "code", children: ["--render"] },
    " shows · done",
  ]);
  assert.deepEqual(quotedInline(rich), [
    "“what ",
    { tag: "code", children: ["--render"] },
    " shows”",
  ]);
  assert.equal(quotedInline("Plain title"), "“Plain title”");
  assert.deepEqual(capitalizeInline(rich), [
    "What ",
    { tag: "code", children: ["--render"] },
    " shows",
  ]);
  const codeFirst = inlineFromHtml("<code>build</code> now");
  assert.deepEqual(capitalizeInline(codeFirst), codeFirst);
  const joined = joinInline(["Figure", rich, null], " · ");
  assert.equal(inlineText(joined), "Figure · what --render shows");
  assert.equal(Array.isArray(joined), true);
});

test("inlineFromNodes and inlineFromHtml keep safe phrasing, separate blocks, and strip unsafe attrs", () => {
  const html =
    '<a id="bad" href="#x" onclick="alert(1)">Link <code id="c1" class="extra" style="color:red" lang="en">page check --render</code></a>' +
    ' <button type="button"><em>Click</em></button>' +
    " <lf-gloss>term<span popover>hidden explanation</span></lf-gloss>" +
    " <script>evil()</script>" +
    " H<sub>2</sub>O and x<sup>2</sup> and <kbd>⌘K</kbd>";
  const value = inlineFromHtml(html);
  assert.equal(
    inlineText(value),
    "Link page check --render Click term H2O and x2 and ⌘K",
  );
  assert.deepEqual(value, [
    "Link ",
    { tag: "code", children: ["page check --render"], attrs: { lang: "en" } },
    " ",
    { tag: "em", children: ["Click"] },
    " term H",
    { tag: "sub", children: ["2"] },
    "O and x",
    { tag: "sup", children: ["2"] },
    " and ",
    { tag: "kbd", children: ["⌘K"] },
  ]);

  assert.equal(inlineFromHtml("<div>a</div><div>b</div>"), "a b");
  assert.deepEqual(
    inlineFromHtml("<p>First <code>a</code></p><p>Second <em>b</em></p>"),
    [
      "First ",
      { tag: "code", children: ["a"] },
      " Second ",
      { tag: "em", children: ["b"] },
    ],
  );

  const el = document.createElement("div");
  el.innerHTML = 'Title <span class="lf-quiet">hidden</span> <img alt="Chart">';
  assert.equal(
    inlineFromNodes(el, { skip: (node) => node.classList.contains("lf-quiet") }),
    "Title",
  );
  assert.equal(
    inlineFromNodes(el, {
      skip: (node) => node.classList.contains("lf-quiet"),
      imageAlt: true,
    }),
    "Title Chart",
  );
});

test("named and sourceInline unify Source and DOM spacing, edge rules, and tag-chip exclusions", () => {
  assert.equal(publicSourceInline, sourceInline);
  const cases = [
    [
      '<h2>1280×720 (what <code>page check --render</code> shows — <code class="language-math">x^2</code>) <span class="lf-tag">new</span> <lf-gloss>gloss<span popover>hidden</span></lf-gloss></h2>',
      [
        "1280×720 (what ",
        { tag: "code", children: ["page check --render"] },
        " shows — ",
        { tag: "code", attrs: { class: "language-math" }, children: ["x^2"] },
        ") gloss",
      ],
    ],
    [
      "<lf-option><strong>Fast</strong><small>Default</small></lf-option>",
      [
        { tag: "strong", children: ["Fast"] },
        " ",
        { tag: "small", children: ["Default"] },
      ],
    ],
    ["<div><span>one</span><span>two</span></div>", "one two"],
    ["<div><b>A</b>(note)</div>", [{ tag: "b", children: ["A"] }, " (note)"]],
    ["<div>(<code>beta</code>)</div>", ["(", { tag: "code", children: ["beta"] }, ")"]],
    [
      "<div><strong>Leave it</strong>; the send</div>",
      [{ tag: "strong", children: ["Leave it"] }, "; the send"],
    ],
    [
      "<div><strong><code>a</code></strong><b>b</b></div>",
      [
        { tag: "strong", children: [{ tag: "code", children: ["a"] }] },
        " ",
        { tag: "b", children: ["b"] },
      ],
    ],
  ];
  const declarations = {
    "lf-option": undefined,
    "lf-gloss": undefined,
    "lf-options": undefined,
  };
  for (const [markup, expected] of cases) {
    const host = document.createElement("div");
    host.innerHTML = markup;
    const [source] = walkSource(host, { declarations });
    const fromSource = named(readAtom, source);
    const fromDom = named(readAtom, host.firstElementChild);
    assert.deepEqual(fromSource, expected, `Source named for ${markup}`);
    assert.deepEqual(fromDom, expected, `DOM named for ${markup}`);
  }

  // sourceInline preserves phrasing adjacency inside continuous prose while skipping popovers.
  const glossHost = document.createElement("div");
  glossHost.innerHTML =
    "<lf-gloss><code>npm</code>-based<span popover>H<sub>2</sub>O and <em>output</em></span></lf-gloss>";
  const [gloss] = walkSource(glossHost, { declarations });
  assert.deepEqual(sourceInline(gloss.children), [
    { tag: "code", children: ["npm"] },
    "-based",
  ]);
  assert.deepEqual(sourceInline(gloss.children[2]), [
    "H",
    { tag: "sub", children: ["2"] },
    "O and ",
    { tag: "em", children: ["output"] },
  ]);
});

test("inlineOfSegments recovers inline markup across partial passage selections and after-title exclusions", () => {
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
  const partial = inlineOfSegments(
    [
      { node: segments[0].node, start: 0, end: 4 },
      { node: segments[1].node, start: 0, end: 10 },
    ],
    host,
  );
  assert.deepEqual(partial, ["Run ", { tag: "code", children: ["page check"] }]);

  const titled = document.createElement("li");
  titled.innerHTML = "<strong>Title</strong> prose with <code>--flag</code>";
  document.body.append(titled);
  try {
    const afterTitle = excerptInlineOf(titled, {
      drawn: false,
      after: titled.querySelector("strong"),
    });
    assert.deepEqual(afterTitle.inline, [
      "prose with ",
      { tag: "code", children: ["--flag"] },
    ]);
  } finally {
    titled.remove();
  }

  // Partial slices of `<code class="language-math">` drop `language-math` so broken
  // LaTeX is never fed to Temml, and `excerptInlineOf` stops before a cut formula.
  const mathP = document.createElement("p");
  mathP.innerHTML =
    'Cost is <code class="language-math" data-lf-formula="inline">\\frac{unit}{total}</code> total.';
  const mathSegs = textNodesUnder(mathP);
  assert.deepEqual(inlineOfSegments(mathSegs, mathP), [
    "Cost is ",
    {
      tag: "code",
      attrs: { class: "language-math" },
      children: ["\\frac{unit}{total}"],
    },
    " total.",
  ]);
  assert.deepEqual(inlineOfSegments([mathSegs[0], { ...mathSegs[1], end: 7 }], mathP), [
    "Cost is ",
    { tag: "code", children: ["\\frac{u"] },
  ]);
  const cutMath = excerptInlineOf(mathP, { drawn: false, upTo: 12 });
  assert.equal(cutMath.cut, true);
  assert.equal(cutMath.inline, "Cost is");
});

test("excerptInline truncates on word boundaries while keeping tags balanced and formulas atomic", () => {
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

  // Formulas are atomic: never sliced mid-LaTeX, and an opening formula longer than `cap`
  // degrades to a plain truncated string rather than malformed `language-math`.
  const withMath = inlineFromHtml(
    'See <code class="language-math">\\frac{unit}{total}</code> next',
  );
  assert.equal(excerptInline(withMath, 12), "See…");
  assert.deepEqual(excerptInline(withMath, 24), [
    "See ",
    {
      tag: "code",
      attrs: { class: "language-math" },
      children: ["\\frac{unit}{total}"],
    },
    "…",
  ]);
  const onlyMath = inlineFromHtml(
    '<code class="language-math">\\frac{numerator_long}{denominator_long}</code>',
  );
  assert.equal(typeof excerptInline(onlyMath, 12), "string");

  // Internal newlines inside formulas (such as TeX `%` comments) survive normalization,
  // while non-formula classes and `data-lf-formula` are stripped.
  const commentMath = inlineFromHtml(
    '<code class="foo language-math" data-lf-formula="inline">a % note\n+ b</code>',
  );
  assert.deepEqual(commentMath, [
    { tag: "code", attrs: { class: "language-math" }, children: ["a % note\n+ b"] },
  ]);
});

test("drawInline renders plain text unwrapped and formatted runs in .lf-phrasing", () => {
  const plainHost = renderInline("Just plain text");
  assert.equal(plainHost.querySelector(".lf-phrasing"), null);
  assert.equal(plainHost.textContent, "Just plain text");

  const rich = inlineFromHtml(
    '1280×720 (what <code id="drop-me">page check --render</code> shows and <code class="language-math">E = mc^2</code>)',
  );
  const richHost = renderInline(rich);
  const wrapper = richHost.querySelector(".lf-phrasing");
  assert.ok(wrapper, "formatted inline renders inside .lf-phrasing");
  const codes = [...wrapper.querySelectorAll("code")];
  assert.equal(codes.length, 2);
  assert.equal(codes[0].textContent, "page check --render");
  assert.equal(codes[0].hasAttribute("id"), false);
  assert.equal(codes[1].textContent, "E = mc^2");
  assert.equal(codes[1].getAttribute("class"), "language-math");
});

test("nameOf, saysInline, addressableLabelWith, and sectionLabelWith return Inline on sections", () => {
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
    const expected = [
      "What ",
      { tag: "code", children: ["page check --render"] },
      " shows",
    ];
    assert.deepEqual(addressableLabelWith(readAtom, section), expected);
    assert.deepEqual(nameOf(readAtom, section), expected);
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

test("openingLine stops at breaks, list items, code fences, and wrapped paragraphs", () => {
  const line = (text) => openingLine({ id: `m:${text}`, text });
  assert.deepEqual(line("- First `a`\n- Second `b`"), [
    "First ",
    { tag: "code", children: ["a"] },
  ]);
  assert.deepEqual(line("```\nline1\nline2\n```"), [
    { tag: "code", children: ["line1"] },
  ]);
  assert.deepEqual(line("Line 1 with `x`\nLine 2"), [
    "Line 1 with ",
    { tag: "code", children: ["x"] },
  ]);
  assert.deepEqual(line("*First  \nsecond*"), [{ tag: "em", children: ["First"] }]);
  assert.equal(line("| Amount | $5 |\n| --- | --- |\n| Tax | $1 |"), "Amount $5");
  assert.deepEqual(line("```math\n\\frac{a}{\nb}\n```"), [
    { tag: "code", attrs: { class: "language-math" }, children: ["\\frac{a}{\nb}"] },
  ]);

  adoptRegistry({
    $layer: { generation: "inline-opening-line" },
    "lf-options": {},
    "lf-option": {},
  });
  const authoredLine = (id, text) => {
    const prepared = prepareAuthoredMessage({ id, text }, "t-authored");
    return openingLine({
      id,
      text,
      body: { kind: "authored", text: prepared.body.text },
    });
  };
  assert.equal(
    authoredLine(
      "m-opt",
      '<lf-options id="q-msg"><lf-option id="a">Ship now</lf-option><lf-option id="b">Wait</lf-option></lf-options>',
    ),
    "Ship now Wait",
  );
  assert.equal(
    authoredLine(
      "m-opt-wrap",
      '<div><lf-options id="q-wrap"><lf-option id="a">Ship\nnow</lf-option><lf-option id="b">Wait</lf-option></lf-options></div>',
    ),
    "Ship now Wait",
  );
  assert.equal(
    authoredLine("m-p-wrap", "<p>Line one\nwrapped continues</p>"),
    "Line one wrapped continues",
  );
  assert.equal(authoredLine("m-div", "<div>One</div><div>Two</div>"), "One");
  assert.equal(
    authoredLine("m-loose", "<div>Loose text<p>Para</p><p>Two</p></div>"),
    "Loose text",
  );
  assert.equal(authoredLine("m-pre", "<pre>line1\nline2</pre>"), "line1");
  assert.equal(
    authoredLine(
      "m-tbl",
      "<table><tr><td>Amount</td><td>$5</td></tr><tr><td>Tax</td><td>$1</td></tr></table>",
    ),
    "Amount $5",
  );
  assert.deepEqual(
    authoredLine("m-ta", "<textarea>secret</textarea><p>Visible <code>ok</code></p>"),
    ["Visible ", { tag: "code", children: ["ok"] }],
  );
});

test("lf-options answerWords preserves inline markup from picked options", async () => {
  await import("../../packages/default/widgets/lf-options.js");
  const host = document.createElement("div");
  host.innerHTML =
    '<lf-options id="q-build"><lf-option id="a">Run <code>build</code></lf-option></lf-options>';
  const [group] = walkSource(host, {
    declarations: { "lf-options": undefined, "lf-option": undefined },
  });
  const answer = readAtom(widgetMetaAtom("lf-options")).answerWords(
    ["a"],
    group,
    {},
    readAtom,
  );
  assert.deepEqual(answer, ["Run ", { tag: "code", children: ["build"] }]);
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
