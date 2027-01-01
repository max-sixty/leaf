/* What names an element: the one reading of the name the authoring contract gives it.

   A section or article is named by the heading it opens with, a disclosure by its
   summary, and a registered widget that takes a `label` by that attribute. Anything else, a bold line
   in prose included, has no name, and the caller decides what stands in for one. The
   words come through the passage reader, so generated chrome inside an element names
   nothing.

   The chrome's label (`addressableLabel`) reads that name first and an element's words
   only where they are its own.

   The words are the ones the author wrote, so the server names a question's element
   by the same rule off the document, and a widget names one by it off the authored
   Source before the page draws it; `tests/name_cases.json` holds all three to one set
   of cases. Each case states its vocabulary rather than loading it, so the
   attribute route is caused by that declaration and by nothing a page might have
   vendored. */

import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { readFileSync } from "node:fs";

import {
  addressableLabelWith,
  addressableName,
  sectionLabelWith,
  titledElement,
  titlingHeading,
} from "/runtime/readings/addressable-names.js";
import { addressableWord } from "/runtime/lib/element-label.js";
import { registry } from "/runtime/state/registry.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { pageSourceAtom } from "/runtime/state/page-source.js";
import { registerWidgetMeta, sourceNodeById } from "/runtime/state/widget-output.js";
import { says } from "../../browser/widgets/lf-suggestion.js";

useBoot();

registerWidgetMeta("lf-suggestion", { says });

// The cases the server's `passages.element_name` answers too.
const CASES = JSON.parse(
  readFileSync(new URL("../name_cases.json", import.meta.url), "utf8"),
);

const declare = (vocabulary = {}) => {
  for (const tag of Object.keys(registry)) delete registry[tag];
  Object.assign(registry, vocabulary);
};

// The element `#it` as the page draws it, and as its author's Source holds it.
const both = (markup) => {
  document.body.innerHTML = `<main>${markup}</main>`;
  documentRuntime.registry.set(pageSourceAtom, walkSource(document.body));
  return [document.querySelector("#it"), sourceNodeById(readAtom, "it")];
};
// What `read` answers for `#it` in either shape, which must agree.
const alike = (markup, read) => {
  const [drawn, source] = both(markup).map(read);
  assert.deepEqual(source, drawn, "the Source and the drawn page name it differently");
  return drawn;
};
const named = (markup) => alike(markup, addressableName);

for (const { id, registry: vocabulary, markup, name } of CASES)
  test(`name: ${id}`, () => {
    declare(vocabulary);
    assert.equal(named(markup), name);
    declare();
  });

test("no element has no name", () => {
  assert.equal(addressableName(null), "");
});

// Leaf draws its chrome on the page, so no Source holds it.
const drawnName = (markup) => addressableName(both(markup)[0]);

test("generated chrome names nothing, and does not hide the title behind it", () => {
  assert.equal(
    drawnName(
      '<section id="it"><h2>Title<span class="lf-ui"> · 3 open</span></h2></section>',
    ),
    "Title",
  );
  assert.equal(
    drawnName(
      '<section id="it"><strong class="lf-ui">6 · 🎯</strong><h2>Real title</h2></section>',
    ),
    "Real title",
  );
});

const labeled = (markup) =>
  alike(markup, (node) => addressableLabelWith(readAtom, node));

test("the chrome names an element by its name before its words", () => {
  // A question is its heading, not its heading run into its options and their chips.
  assert.equal(
    labeled(
      '<section id="it"><h4>How should it page?</h4><lf-options><lf-option label="Require three"><small class="lf-tag">last week: 0</small>probes.</lf-option></lf-options></section>',
    ),
    "How should it page?",
  );
  assert.equal(
    labeled(
      '<figure id="it"><img alt=""><figcaption>Pages by hour</figcaption></figure>',
    ),
    "Pages by hour",
  );
  assert.equal(
    labeled(
      '<section><h2>Alerts</h2><fieldset id="it"><legend>Threshold</legend><label><input type="radio">0.5%</label></fieldset></section>',
    ),
    "Threshold",
  );
  assert.equal(
    labeled('<div id="it" aria-label="Latency"><p>12 ms</p></div>'),
    "Latency",
  );
});

test("a caption or label names its element without a gloss's explanation", () => {
  // A popover's words stand apart until shown, so they name nothing.
  const gloss = '<lf-gloss>p99<span popover="hint">the slowest 1%</span></lf-gloss>';
  const figure = `<figure id="it"><img alt=""><figcaption>${gloss} by hour</figcaption></figure>`;
  assert.equal(labeled(figure), "p99 by hour");
  // A control is named by its <label>, the one whose `for` names it or the one around
  // it, alike as the page draws it and in the Source a thread's place reads.
  assert.equal(
    labeled(`<label for="it">${gloss} budget</label><input id="it">`),
    "p99 budget",
  );
  assert.equal(labeled(`<label><input id="it" type="radio"> after</label>`), "after");
});

test("a drawing's part is a figure, named by its aria-label", () => {
  // SVG's element names, such as `g`, mean nothing to the reader, drawn or in the Source
  // a thread's place reads.
  const labels = both(
    '<figure id="fig"><svg viewBox="0 0 10 10"><g id="it" aria-label="Bar for K"><path d="M0 0L5 0"/></g></svg><figcaption>Sensitivity</figcaption></figure>',
  ).map((node) => sectionLabelWith(readAtom, node));
  assert.deepEqual(labels, ["figure · Bar for K", "figure · Bar for K"]);
});

test("an element whose words are its own is named by them, cut short", () => {
  assert.deepEqual(labeled('<p id="it">Some <em>plain</em> words.</p>'), [
    "Some ",
    { tag: "em", children: ["plain"] },
    " words.",
  ]);
  assert.equal(labeled('<pre id="it">cart:{user_id}\n</pre>'), "cart:{user_id}");
  assert.equal(
    labeled(
      '<section><h2>Limits</h2><table><tbody><tr id="it"><th scope="row">Free</th><td>60/min</td></tr></tbody></table></section>',
    ),
    "Free 60/min",
  );
  const label = labeled(`<li id="it">${"word ".repeat(40)}</li>`);
  assert.ok(label.length <= 60 && label.endsWith("…"), label);
});

test("an element whose words are its members' takes the nearest enclosing name", () => {
  // Options have no title of their own; the question holding them names them.
  assert.equal(
    labeled(
      '<section><h4>Which rollout?</h4><lf-options id="it"><lf-option label="Now"></lf-option></lf-options></section>',
    ),
    "Which rollout?",
  );
  assert.equal(
    labeled('<section><h3>Export lag</h3><div id="it"><svg></svg></div></section>'),
    "Export lag",
  );
  assert.equal(
    labeled(
      '<section><h2>Captures</h2><table><tbody><tr id="it"><td><img alt=""></td></tr></tbody></table></section>',
    ),
    "Captures",
  );
  assert.equal(addressableLabelWith(readAtom, null), "");
});

test("past every name, plain markup is its words and a widget is its word", () => {
  // The column is not a name for what it holds. A registered widget then says its
  // word, which the caller has; plain markup has none worth saying, so its words.
  for (const tag of Object.keys(registry)) delete registry[tag];
  Object.assign(registry, { "lf-board": {} });
  const members = "<lf-column><lf-card>Card words</lf-card></lf-column>";
  assert.equal(labeled(`<lf-board id="it">${members}</lf-board>`), "");
  assert.equal(labeled(`<div id="it">${members}</div>`), "Card words");
  // The page's title leads the column; it still names nothing the column holds.
  assert.equal(
    labeled(`<h1>Page title</h1><div id="it">${members}</div>`),
    "Card words",
  );
  for (const tag of Object.keys(registry)) delete registry[tag];
});

test("a heading titles the section or article it opens, and otherwise itself", () => {
  declare({ "lf-tab": {} });
  document.body.innerHTML = `<main><h1 id="title">Plan</h1>
    <section id="costs"><h2 id="costs-heading">Costs</h2><p>Words.</p>
      <h3 id="sub">Sub-heading</h3></section>
    <article id="notes"><hgroup><p>Stage 2</p><h2 id="notes-heading">Notes</h2></hgroup>
      </article>
    <section id="tools"><p>Developer tools</p><h2 id="inspect">Inspect</h2></section>
    <div id="wrapper"><h2 id="wrapped">Wrapped</h2></div>
    <aside id="aside"><h2 id="aside-heading">Aside</h2></aside>
    <lf-tab id="tab" label="First route"><h3 id="step">Prepare</h3></lf-tab>
    <details id="more"><summary>More</summary><h4 id="inside">Inside</h4></details>
    <div><hgroup id="pair"><h2 id="first">First title</h2><p>Subtitle</p></hgroup></div>
    <section id="outer"><section id="inner"><h2 id="inner-heading">Inner</h2></section>
      </section>
    <section id="chrome"><hgroup><h2 class="lf-ui" id="drawn">Drawn</h2>
      <h2 id="authored">Authored</h2></hgroup></section>
  </main>`;
  const titled = (/** @type {string} */ id) =>
    titledElement(/** @type {Element} */ (document.getElementById(id))).id;
  assert.equal(titled("costs-heading"), "costs");
  assert.equal(titled("notes-heading"), "notes");
  // A heading after other content titles only itself, in a section or anywhere else.
  assert.equal(titled("sub"), "sub");
  assert.equal(titled("inspect"), "inspect");
  assert.equal(titled("wrapped"), "wrapped");
  assert.equal(titled("aside-heading"), "aside-heading");
  assert.equal(titled("step"), "step");
  assert.equal(titled("inside"), "inside");
  assert.equal(titled("title"), "title");
  // An hgroup is its heading's, and a section only the one it opens.
  assert.equal(titled("first"), "pair");
  assert.equal(titled("inner-heading"), "inner");
  // Chrome in an hgroup titles nothing, and leaves the authored heading its section.
  assert.equal(titled("authored"), "chrome");
  declare();
});

test("a heading inside a non-group widget titles only itself, while a group's opening heading titles the group", () => {
  // Non-group widgets take their name from `label` only; `reading-role: group` falls back
  // to its opening heading, which titles the group as a section's opening heading does.
  declare({ "lf-card": {}, "lf-group": { "reading-role": "group" } });
  document.body.innerHTML = `<main><h2>Earlier</h2>
    <lf-card id="card"><header><h3 id="ship">Ship</h3></header><p>Words.</p></lf-card>
    <lf-group id="cache-q"><h3 id="cache-h">Which cache?</h3><p>Details.</p></lf-group>
    <lf-group id="late-q"><p>Context.</p><h3 id="late-h">Later</h3></lf-group>
  </main>`;
  const ship = /** @type {Element} */ (document.getElementById("ship"));
  const card = /** @type {Element} */ (document.getElementById("card"));
  const cacheH = /** @type {Element} */ (document.getElementById("cache-h"));
  const cacheQ = /** @type {Element} */ (document.getElementById("cache-q"));
  const lateH = /** @type {Element} */ (document.getElementById("late-h"));
  const lateQ = /** @type {Element} */ (document.getElementById("late-q"));
  assert.equal(titledElement(ship), ship);
  assert.equal(titlingHeading(card), null);
  assert.equal(titledElement(cacheH), cacheQ);
  assert.equal(titlingHeading(cacheQ), cacheH);
  assert.equal(titledElement(lateH), lateH);
  assert.equal(titlingHeading(lateQ), null);
  declare();
});

test("a heading put first in a section takes it from the one it displaces", () => {
  declare();
  document.body.innerHTML = `<main><section id="part"><h2 id="first">First</h2>
    <p>Words.</p></section></main>`;
  const first = /** @type {Element} */ (document.getElementById("first"));
  assert.equal(titledElement(first).id, "part");
  const earlier = document.createElement("h2");
  earlier.textContent = "Earlier";
  first.before(earlier);
  assert.equal(titledElement(first), first);
  assert.equal(titledElement(earlier).id, "part");
  earlier.remove();
  assert.equal(titledElement(first).id, "part");
});

// A name is read from the element's words, as what it says is, so a reader that takes
// `get` follows a decision that takes words off the page: an element's name, and an
// anchor's label on it, move with the suggestion inside it.
test("a reader of a name and an anchor's label follows a suggestion's decision", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { anchorLabel, nameOf } = await import("/runtime/leaf.js");
  declare({
    "lf-suggestion": { inline: true },
    $modules: { "lf-suggestion": "s.js" },
    $layer: { identity: "names-follow-settlements" },
  });
  document.body.innerHTML =
    '<main><p id="p">Para <lf-suggestion id="s"><lf-old>A</lf-old>' +
    "<lf-new>B</lf-new></lf-suggestion></p></main>";
  applicationState.identify(1);
  /** @param {string} outcome */
  const decide = (outcome) =>
    applicationState.captureDocument({
      ...applicationState.peek().document,
      registry: {},
      descriptors: new Map(),
      authored: new Map([
        [
          "s",
          {
            tag: "lf-suggestion",
            specs: new Map(),
            positions: {},
            state: { decide: { action: "decide", value: null, detail: { outcome } } },
          },
        ],
      ]),
    });
  decide("reject");
  const p = /** @type {Element} */ (document.getElementById("p"));
  const names = Atom.make((get) => [
    nameOf(get, p),
    anchorLabel(get, { element: "p" }),
  ]);
  /** @type {string[] | undefined} */
  let latest;
  const stop = documentRuntime.registry.subscribe(names, (value) => (latest = value), {
    immediate: true,
  });
  try {
    assert.deepEqual(latest, ["Para A", "§ paragraph · Para A"]);
    decide("accept");
    assert.deepEqual(latest, ["Para B", "§ paragraph · Para B"]);
  } finally {
    stop();
    declare();
    applicationState.captureDocument({
      ...applicationState.peek().document,
      authored: new Map(),
    });
    document.body.replaceChildren();
  }
});

// A suggestion's kind (`kindWord`) and the change it suggests (`says`, exported by its
// widget module) are what its Source settles, so a revision that rewords the change
// renames the thread on it and its Questions row as the Source changes, with no reading
// of the drawn page.
test("a revision that rewords a suggestion renames its thread and its Questions row from the Source", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { anchorLabel } = await import("/runtime/leaf.js");
  const { workListTitleWith } = await import("/runtime/panel/work-list-title.js");
  const { EMPTY_SOURCE } = await import("/runtime/state/page-source.js");
  declare({
    "lf-suggestion": { inline: true },
    $modules: { "lf-suggestion": "s.js" },
    $layer: { identity: "names-follow-the-source" },
  });
  // The page's Source as a revision delivers it; the page draws nothing of it.
  const revise = (/** @type {string} */ proposed) => {
    const template = document.createElement("template");
    template.innerHTML =
      '<main><p id="p">The wall is <lf-suggestion id="swap"><lf-old>red</lf-old>' +
      `<lf-new>${proposed}</lf-new></lf-suggestion> now.</p></main>`;
    documentRuntime.registry.set(pageSourceAtom, walkSource(template.content));
  };
  revise("blue");
  const record = {
    id: "widget:swap",
    source: { kind: "widget", id: "swap", tag: "lf-suggestion" },
    thread: null,
    message: null,
    prompt: { text: null, target: "swap" },
  };
  const names = Atom.make((get) => [
    anchorLabel(get, { element: "swap" }),
    workListTitleWith(get, /** @type {any} */ (record)),
  ]);
  /** @type {string[] | undefined} */
  let latest;
  const stop = documentRuntime.registry.subscribe(names, (value) => (latest = value), {
    immediate: true,
  });
  try {
    assert.deepEqual(latest, ["§ rewrite · red → blue", "red → blue"]);
    revise("green");
    assert.deepEqual(latest, ["§ rewrite · red → green", "red → green"]);
  } finally {
    stop();
    declare();
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
  }
});

// What no Source holds, a thread's place reads as the page draws it, and follows what
// the walk tells of the page as a script redraws it, with no presentation of the page.
/** @param {(get: any) => string} read @param {string} before @param {string} markup */
const followsThePage = async (read, before, markup) => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { EMPTY_SOURCE } = await import("/runtime/state/page-source.js");
  documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
  document.body.innerHTML = `<main>${before}</main>`;
  /** @type {string | undefined} */
  let latest;
  let heard = () => {};
  const stop = documentRuntime.registry.subscribe(
    Atom.make(read),
    (value) => {
      latest = value;
      heard();
    },
    { immediate: true },
  );
  try {
    const first = latest;
    const redrawn = new Promise((resolve) => (heard = () => resolve(undefined)));
    /** @type {Element} */ (document.querySelector("main")).innerHTML = markup;
    await redrawn;
    return [first, latest];
  } finally {
    stop();
    document.body.replaceChildren();
  }
};

test("a design comment's place follows its subject as the page redraws it", async () => {
  const { anchorLabel } = await import("/runtime/leaf.js");
  assert.deepEqual(
    await followsThePage(
      (get) => anchorLabel(get, { element: "x" }, "design"),
      '<p id="x">Words</p>',
      '<section id="x"><h2>Redrawn</h2></section>',
    ),
    ["design · paragraph · x", "design · section · x"],
  );
});

test("a thread's place on a section no Source holds follows the page as it draws it", async () => {
  const { anchorLabel } = await import("/runtime/leaf.js");
  assert.deepEqual(
    await followsThePage(
      (get) => anchorLabel(get, { element: "y" }),
      "<p>Before</p>",
      '<p id="y">Drawn later</p>',
    ),
    ["§ y", "§ paragraph · Drawn later"],
  );
});

test("addressableWord names a widget's kind by its tag alone", () => {
  assert.equal(addressableWord({ tag: "lf-suggestion", attrs: {} }), "suggestion");
  assert.equal(
    addressableWord({ tag: "lf-text-document", attrs: {} }),
    "text document",
  );
  assert.equal(addressableWord({ tag: "a", attrs: {} }), "link");
});

test("addressableWord calls an atomic code <pre> code alike in DOM and Source", () => {
  assert.equal(
    alike('<pre id="it"><code>const x = 1;</code></pre>', addressableWord),
    "code",
  );
  assert.equal(alike('<pre id="it">plain block</pre>', addressableWord), "block");
});
