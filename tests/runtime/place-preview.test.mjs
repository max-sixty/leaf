/* What a place on the page previews (annotations/place-preview.js): its name over its first parts,
   each read from the place's words rather than copied from its nodes, a heading's
   section as the page's reading walks it, and which links name one at all. What the
   platform draws, a code block's lines as its whitespace draws them, the state a
   question and the conversations about a place add are the browser's to
   show, and the browser test that hovers a link holds them
   (`tests/e2e/browser/controls/previews.spec.ts`); which heading's part a conversation
   counts in is the outline's, held here. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Effect, Html, Schema, Scope } from "/vendor/effect-ui.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import {
  linkedPlace,
  placeFace,
  readPlace,
} from "/runtime/annotations/place-preview.js";
import {
  conversationsAbout,
  partOver,
  partTrail,
} from "/runtime/records/thread/placement.js";
import { addressableLabel } from "/runtime/readings/addressable-names.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { registry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { mountShadowRoot } from "/runtime/shadow-root.js";
import { pageText } from "/runtime/readings/passages.js";
import { servedState, servedThread } from "../served.mjs";

// What a place's card shows: its name, and the reading its lines are drawn from.
/** @param {Element} place */
const placePreview = (place) => {
  const read = readPlace(place);
  return read && { name: read.name, detail: read };
};
// The lines of detail as the card's face draws them, in one box.
const Face = Html.component({
  name: "Face",
  props: Schema.Struct({ place: Schema.Unknown }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.div.children(placeFace(h, h.props.place)),
});
/** @param {import("/runtime/annotations/place-preview.js").PlaceReading} place */
function drawLines(place) {
  const box = document.createElement("div");
  Effect.runSync(
    mountRoot(Face, { place }, box, { key: "face" }).pipe(
      Effect.provideContext(documentContextFor(document)),
      Scope.provide(Scope.makeUnsafe()),
    ),
  );
  const lines = document.createElement("div");
  for (const line of box.querySelectorAll(".lf-preview-detail"))
    lines.append(...line.childNodes);
  return lines;
}

// The preview's name and parts, each as [its class without the prefix, its words], of
// `#it` in `markup`: the page's, or with `message` the markup of a reply as the floating
// panel draws it, in Leaf's chrome beside the page, inside generated chrome around
// the message's body.
/** @param {string} markup @param {{message?: boolean}} [where] */
function previewed(markup, { message = false } = {}) {
  document.querySelector(".lf-chrome")?.remove();
  document.body.innerHTML = message
    ? "<main><p>The page.</p></main>"
    : `<main>${markup}</main>`;
  if (message) {
    const chrome = document.createElement("div");
    chrome.className = "lf-chrome";
    chrome.innerHTML = `<div class="lf-msg lf-ui" data-lf-gen="1"><div class="lf-msg-body">
      <div class="lf-msg-text"><p>The reply's words.</p></div>${markup}</div></div>`;
    document.body.append(chrome);
  }
  const preview = placePreview(document.getElementById("it"));
  if (!preview) return null;
  const tip = drawLines(preview.detail);
  return {
    parts: [
      ...(preview.name ? [["name", preview.name]] : []),
      ...[...tip.children].map((part) => [
        part.className.replace("lf-place-", ""),
        part.textContent.replace(/\s+/g, " ").trim(),
      ]),
    ],
    copied: tip.querySelectorAll("[id], a, button, input, [tabindex]").length,
  };
}

test("a section previews its heading and first lines, past an eyebrow above the heading", () => {
  assert.deepEqual(
    previewed(`<section id="it"><hgroup><p>mobile</p><h2>The stall</h2></hgroup>
      <p id="p1">One in <a href="#x">forty</a> stalls.</p><p>It recovers.</p>
      <p>Third.</p><p>Fourth.</p></section>`),
    {
      parts: [
        ["name", "The stall"],
        ["text", "One in forty stalls."],
        ["text", "It recovers."],
      ],
      copied: 0,
    },
  );
});

test("a heading previews the part it heads itself, up to the outline's next heading", () => {
  assert.deepEqual(
    previewed(`<h2 id="it">Support</h2><p>It covers the spinner.</p>
      <h3>Detail</h3><p>Detail's own.</p>`).parts,
    [
      ["name", "Support"],
      ["text", "It covers the spinner."],
    ],
  );
  // A block holding the next heading gives what stands before it, however deep.
  assert.deepEqual(
    previewed(`<h2 id="it">Support</h2><section><p>Inside.</p><h2>Next</h2>
      <p>Not this.</p></section>`).parts,
    [
      ["name", "Support"],
      ["text", "Inside."],
    ],
  );
  assert.deepEqual(
    previewed(`<h2 id="it">First</h2><div>Prefix <h2>Next section</h2>
      <p>Other section words</p></div>`).parts,
    [
      ["name", "First"],
      ["text", "Prefix"],
    ],
  );
  // A heading in a header heads what holds the header, from the words after it there.
  assert.deepEqual(
    previewed(`<section><header><h2 id="it">Risk</h2></header>
      <p>First lines.</p></section>`).parts,
    [
      ["name", "Risk"],
      ["text", "First lines."],
    ],
  );
  assert.deepEqual(
    previewed(`<section><header><h2 id="it">Risk</h2><p>Important standfirst.</p>
      </header><p>Later body.</p></section>`).parts,
    [
      ["name", "Risk"],
      ["text", "Important standfirst."],
      ["text", "Later body."],
    ],
  );
  // And through an hgroup in a header, as naming reads the title of what holds them.
  assert.deepEqual(
    previewed(`<section><header><hgroup><h2 id="it">Where?</h2></hgroup></header>
      <p>Important context.</p></section>`).parts,
    [
      ["name", "Where?"],
      ["text", "Important context."],
    ],
  );
});

test("a list shows its first items and how many more it holds", () => {
  assert.deepEqual(
    previewed(
      `<ol id="it"><li>One.</li><li>Two.</li><li>Three.</li><li>Four.</li></ol>`,
    ).parts,
    [["list", "One.Two.Three.1 more"]],
  );
  assert.deepEqual(
    previewed(
      `<dl id="it"><dt>Observed</dt><dd>1 in 40</dd><dt>Lost</dt><dd>none</dd></dl>`,
    ).parts,
    [["list", "Observed: 1 in 40Lost: none"]],
  );
});

test("a widget whose content is its members lists them, and other markup reads its children", () => {
  Object.assign(registry, {
    "lf-set": { content: "members" },
    "lf-item": { owners: ["lf-set"] },
    "lf-step": { owners: ["lf-set"] },
    "lf-chart": {},
    $layer: { identity: "place-preview-members" },
  });
  // One member, or members of different kinds, are still the widget's members.
  assert.deepEqual(
    previewed(`<lf-set id="it"><lf-item label="Only">Words.</lf-item></lf-set>`).parts,
    [
      ["name", "Set"],
      ["list", "Only"],
    ],
  );
  assert.deepEqual(
    previewed(`<lf-set id="it"><lf-item label="First">One.</lf-item>
      <lf-step label="Second">Two.</lf-step></lf-set>`).parts,
    [
      ["name", "Set"],
      ["list", "FirstSecond"],
    ],
  );
  // Two widgets of one kind in plain markup are no widget's members.
  assert.deepEqual(
    previewed(`<div id="it"><lf-chart><p>North.</p></lf-chart>
      <lf-chart><p>South.</p></lf-chart></div>`).parts,
    [
      ["text", "North."],
      ["text", "South."],
    ],
  );
});

test("a table shows its caption over its first rows, cell by cell", () => {
  const { parts } = previewed(`<table id="it"><caption>Budget</caption>
    <tr><th>Quarter</th><th>Spent</th></tr><tr><td>Q1</td><td>$38k</td></tr>
    <tr><td>Q2</td><td>$45k</td></tr><tr><td>Q3</td><td>$12k</td></tr></table>`);
  assert.deepEqual(parts, [
    ["name", "Budget"],
    ["table", "QuarterSpentQ1$38kQ2$45k1 more row"],
  ]);
});

test("a message's markup previews by its own document: its words, names and outline", () => {
  assert.deepEqual(
    previewed(
      `<section id="it"><h2>Message heading</h2><p>Message first lines.</p></section>`,
      { message: true },
    ).parts,
    [
      ["name", "Message heading"],
      ["text", "Message first lines."],
    ],
  );
  // A paragraph is named by the heading over it in the message.
  assert.deepEqual(
    previewed(`<h2>Risk</h2><p id="it">It may fail.</p>`, { message: true }).parts,
    [
      ["name", "Risk"],
      ["text", "It may fail."],
    ],
  );
  // Leaf's controls in a message's markup are no part of its outline.
  assert.deepEqual(
    previewed(
      `<h2>Actual subject</h2><h3 class="lf-ui" data-lf-gen="x">Generated</h3>
      <p id="it">It may fail.</p>`,
      { message: true },
    ).parts,
    [
      ["name", "Actual subject"],
      ["text", "It may fail."],
    ],
  );
  // A heading heads the message's part it opens, up to the message's next heading.
  assert.deepEqual(
    previewed(`<h2 id="it">Risk</h2><h2>Other section</h2><p>Other text</p>`, {
      message: true,
    }).parts,
    [["name", "Risk"]],
  );
});

test("a heading's section is walked through declared shadow trees and their slots", () => {
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    $layer: { identity: "place-preview-shadow" },
  });
  // Two sections a widget draws in its declared tree, in a reply's markup.
  document.querySelector(".lf-chrome")?.remove();
  document.body.innerHTML = "<main><p>The page.</p></main>";
  const chrome = document.createElement("div");
  chrome.className = "lf-chrome";
  chrome.innerHTML = `<div class="lf-msg lf-ui" data-lf-gen="1"><div class="lf-msg-body">
    <lf-staged id="widget"></lf-staged></div></div>`;
  document.body.append(chrome);
  const sections = document.createElement("template");
  sections.innerHTML = `<section><h2 id="it">First section</h2><p>First paragraph.</p>
    </section><section><h2>Second section</h2><p>Second paragraph.</p></section>`;
  mountShadowRoot(document.getElementById("widget"), [...sections.content.childNodes]);
  const staged = document.getElementById("widget").shadowRoot.getElementById("it");
  const read = placePreview(staged);
  const tip = drawLines(read.detail);
  assert.equal(read.name, "First section");
  assert.equal(tip.textContent.replace(/\s+/g, " ").trim(), "First paragraph.");
  // The widget redrawing its own tree, with no message drawn, moves the reply's outline.
  const words = staged.nextElementSibling;
  assert.equal(placePreview(words).name, "First section");
  const renamed = document.createElement("h2");
  renamed.textContent = "Renamed section";
  staged.replaceWith(renamed);
  assert.equal(placePreview(words).name, "Renamed section");
  // A label the widget declares in its own apparatus heads what follows it there.
  const apparatus = document.createElement("div");
  apparatus.className = "lf-ui";
  apparatus.innerHTML = `<p id="apparatus-words">Apparatus words.</p>`;
  words.after(apparatus);
  const inApparatus = apparatus.firstElementChild;
  assert.equal(placePreview(inApparatus).name, "Renamed section");
  const said = document.createElement("h2");
  said.setAttribute("data-lf-said", "");
  said.textContent = "Declared heading";
  inApparatus.before(said);
  assert.equal(placePreview(inApparatus).name, "Declared heading");
  // Slots order what they take as the tree draws them, whatever the light order.
  document.body.innerHTML = `<main><h2 id="it">Lead</h2><lf-staged id="slotted">
    </lf-staged><h2>Next</h2></main>`;
  const slots = document.createElement("template");
  slots.innerHTML = `<div><slot name="a"></slot><slot name="b"></slot></div>`;
  const host = document.getElementById("slotted");
  mountShadowRoot(host, [...slots.content.childNodes]);
  // The stage clears light children, so what the slots take arrives after it.
  host.innerHTML = `<p slot="b">Drawn second.</p><p slot="a">Drawn first.</p>`;
  const lead = placePreview(document.getElementById("it"));
  const lines = drawLines(lead.detail);
  assert.deepEqual(
    [...lines.querySelectorAll(".lf-place-text")].map((part) => part.textContent),
    ["Drawn first.", "Drawn second."],
  );
  // A heading assigned to a slot heads what is drawn after it there, inside the part
  // the tree around the slot heads.
  document.body.innerHTML = `<main><lf-staged id="slotted-topic"></lf-staged></main>`;
  const around = document.createElement("template");
  around.innerHTML = `<section><h2>Outer section</h2><slot></slot></section>`;
  const topic = document.getElementById("slotted-topic");
  mountShadowRoot(topic, [...around.content.childNodes]);
  topic.innerHTML = `<h3>Slotted topic</h3><p id="slotted-words">Its words.</p>`;
  assert.equal(
    partOver(readAtom, document.getElementById("slotted-words"))?.textContent,
    "Slotted topic",
  );
  assert.equal(
    placePreview(document.getElementById("slotted-words")).name,
    "Slotted topic",
  );
  // A host's label names it, and its body, assigned to a slot inside a wrapper of its
  // tree, previews as the tree draws it.
  document.body.innerHTML = `<main><lf-staged id="titled-host" label="Slotted title">
    </lf-staged></main>`;
  const wrapper = document.createElement("template");
  wrapper.innerHTML = `<div><slot></slot></div>`;
  const titled = document.getElementById("titled-host");
  mountShadowRoot(titled, [...wrapper.content.childNodes]);
  titled.innerHTML = `<p>Body words.</p>`;
  const card = placePreview(titled);
  const shown = drawLines(card.detail);
  assert.equal(card.name, "Slotted title");
  assert.equal(shown.textContent.replace(/\s+/g, " ").trim(), "Body words.");
  // A slot's fallback, replaced by what is assigned to it, is no part of the outline,
  // so its heading ends nothing.
  document.body.innerHTML = `<main><lf-staged id="fallback"></lf-staged></main>`;
  const fallback = document.createElement("template");
  fallback.innerHTML = `<h2 id="it">First</h2><slot><h3>Fallback heading</h3></slot>
    <h2>Next</h2><p>Next words.</p>`;
  const holder = document.getElementById("fallback");
  mountShadowRoot(holder, [...fallback.content.childNodes]);
  holder.innerHTML = "<p>Assigned body.</p>";
  const first = placePreview(holder.shadowRoot.getElementById("it"));
  const body = drawLines(first.detail);
  assert.equal(body.textContent.replace(/\s+/g, " ").trim(), "Assigned body.");
});

// A slot nothing is assigned to draws its own children, and the page's reading reads
// them there (readings/passages.js, `walk`), so a preview of what holds it shows the same words.
test("a preview reads an empty slot's fallback as the page's reading does", () => {
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    $layer: { identity: "place-preview-fallback" },
  });
  document.querySelector(".lf-chrome")?.remove();
  document.body.innerHTML = `<main><h2 id="it">Lead</h2><lf-staged id="unfilled">
    </lf-staged></main>`;
  const tree = document.createElement("template");
  tree.innerHTML = `<div><slot><p>Fallback words.</p></slot></div>`;
  mountShadowRoot(document.getElementById("unfilled"), [...tree.content.childNodes]);
  const lead = placePreview(document.getElementById("it"));
  const lines = drawLines(lead.detail);
  assert.deepEqual(
    [...lines.querySelectorAll(".lf-place-text")].map((part) => part.textContent),
    ["Fallback words."],
  );
  assert.match(pageText().raw, /Lead\W+Fallback words\./);
});

test("a node's trail names every part over it, outermost first", () => {
  // The headings a thread's head names over its words (thread-card.js), as it labels them.
  /** @param {string} markup */
  const trail = (markup) => {
    document.querySelector(".lf-chrome")?.remove();
    document.body.innerHTML = `<main>${markup}</main>`;
    return partTrail(readAtom, document.getElementById("it")).map(addressableLabel);
  };
  // A title in a header heads what holds the header, the header's own words included.
  assert.deepEqual(
    trail(`<header>Intro<h1>Title</h1><p id="it">Standfirst</p></header>`),
    ["Title"],
  );
  // Nested sections, each heading under the one of a higher rank over it.
  assert.deepEqual(
    trail(`<h1>Doc</h1><section><h2>Part</h2><section><h3>Sub</h3>
      <p id="it">Words.</p></section></section>`),
    ["Doc", "Part", "Sub"],
  );
  // A heading that arrives after the trail was read is in the next one.
  assert.deepEqual(trail(`<section><h2>First</h2><p id="it">Words.</p></section>`), [
    "First",
  ]);
  const later = document.createElement("h3");
  later.textContent = "Later";
  document.getElementById("it").before(later);
  assert.deepEqual(
    partTrail(readAtom, document.getElementById("it")).map(addressableLabel),
    ["First", "Later"],
  );
});

test("a place with no name of its own is named by the part it stands in, as Questions groups it", () => {
  // The name of each place below is the card's, and the part `partOver` gives, which
  // Questions' "By place" bands are titled by, is the element that name comes from.
  /** @param {string} markup @param {string} name @param {string} part */
  const named = (markup, name, part) => {
    assert.equal(previewed(markup).parts[0]?.join(":"), `name:${name}`);
    const over = partOver(readAtom, document.getElementById("it"));
    assert.equal(
      over?.matches("h1, h2, h3, h4, h5, h6") ? "heading" : over?.localName,
      part,
    );
  };
  // A region its author labelled.
  named(
    `<section aria-label="Deployment"><p id="it">It may fail.</p></section>`,
    "Deployment",
    "section",
  );
  // Words before a section's heading stand under the heading before the section,
  // since the section doesn't open with its heading.
  named(
    `<h2>Earlier</h2><section><p id="it">Context first.</p><h2>Later</h2>
    <p>After.</p></section>`,
    "Earlier",
    "heading",
  );
  // A sub-heading inside a titled section heads what follows it.
  named(
    `<section><h2>Section title</h2><p>Intro.</p><h3>Sub-heading</h3>
    <p id="it">Words under the sub-heading.</p></section>`,
    "Sub-heading",
    "heading",
  );
  // A figure's caption names what it holds.
  named(
    `<figure><figcaption>Stalls by week</figcaption><div><p id="it">A note on
    the chart.</p></div></figure>`,
    "Stalls by week",
    "figure",
  );
  // An aside's heading heads the aside alone.
  named(
    `<h2>Deployment</h2><aside><h3>Optional note</h3><p>Aside words.</p>
    </aside><p id="it">It ships on Monday.</p>`,
    "Deployment",
    "heading",
  );
  // A bold line in prose names nothing, whether words follow it on its line or blocks
  // stand under it, so the heading over it is the part.
  for (const markup of [
    `<p><span><strong>Replace.</strong> The meeting starts at <em id="it">ten</em>.</span></p>`,
    `<ul><li><strong>Group</strong><ul><li id="it">Member.</li></ul></li></ul>`,
    `<section><strong>Bold container</strong><p id="it">Text inside it.</p></section>`,
  ])
    named(`<h2>Outer</h2>${markup}`, "Outer", "heading");
  // A widget's leading <strong> names nothing, so the heading over it is the part, and
  // a widget its label names is the part, as a tab is.
  Object.assign(registry, {
    "lf-block": {},
    $layer: { identity: "place-preview-titled-widget" },
  });
  named(
    `<h2>Outer</h2><lf-block><strong>Bold</strong><p id="it">Asked.</p></lf-block>`,
    "Outer",
    "heading",
  );
  assert.equal(addressableLabel(document.querySelector("lf-block")), "");
  named(
    `<h2>Outer</h2><lf-block label="Titled"><p id="it">Asked.</p></lf-block>`,
    "Titled",
    "lf-block",
  );
  // What Leaf generates in the page names nothing, whatever it is labelled.
  named(
    `<h2>Real part</h2><div data-lf-gen="1" aria-label="Leaf's own"><p id="it">Words
    in it.</p></div>`,
    "Real part",
    "heading",
  );
});

test("a heading counts the conversations about what it titles, as about its own part", () => {
  // On a page of decisions, each a question titled by its own heading, a thread about a
  // whole decision counts under that decision's heading and the page's title over it,
  // and not under the decision before it. A section wrapping a question doesn't open
  // with the question's heading, so a thread about it counts under the page's title.
  applicationState.identify(1);
  document.body.innerHTML = `<main><h1>Plan</h1>
    <section id="first"><hgroup><p>Decision 1</p><h2>Which store?</h2>
      </hgroup><p>Two stores fit.</p></section>
    <section id="second"><hgroup><p>Decision 2</p><h2>Which region?</h2>
      </hgroup><p>One region fits.</p></section>
    <section id="third"><section><hgroup><p>Decision 3</p>
      <h2>Which size?</h2></hgroup><p>Two sizes fit.</p></section></section></main>`;
  const comment = {
    id: "c1",
    seq: 1,
    ts: "2026-11-14T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Why this region?",
    attention: true,
    content_version: "c1",
  };
  const thread = servedThread([comment], { anchor: { element: "second" } });
  // A thread about the section wrapping a question.
  const wrapped = servedThread([{ ...comment, id: "c2", content_version: "c2" }], {
    anchor: { element: "third" },
  });
  try {
    applicationState.adopt(
      servedState({
        browser: { views: { 1: { thread: { threads: [thread, wrapped] } } } },
      }),
    );
    assert.deepEqual(
      [...document.querySelectorAll("h1, h2")].map((heading) => [
        heading.textContent,
        conversationsAbout(readAtom, heading)?.threads ?? 0,
      ]),
      [
        ["Plan", 2],
        ["Which store?", 0],
        ["Which region?", 1],
        ["Which size?", 0],
      ],
    );
  } finally {
    applicationState.adopt(servedState());
  }
});

test("a slotted section reads its slot's run once, and only as far as its preview shows", () => {
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    $layer: { identity: "place-preview-run" },
  });
  document.querySelector(".lf-chrome")?.remove();
  document.body.innerHTML = `<main><lf-staged id="host"></lf-staged></main>`;
  const slot = document.createElement("template");
  slot.innerHTML = "<div><slot></slot></div>";
  const host = document.getElementById("host");
  mountShadowRoot(host, [...slot.content.childNodes]);
  host.innerHTML = `<h2 id="it">Long</h2>${Array.from(
    { length: 400 },
    (_, at) => `<p>Paragraph ${at}.</p>`,
  ).join("")}`;
  const counted = { assignedElements: 0, checkVisibility: 0 };
  const originals = Object.keys(counted).map((name) => {
    const owner =
      name === "assignedElements"
        ? document.createElement("slot").constructor
        : Element;
    const original = owner.prototype[name];
    owner.prototype[name] = function (...args) {
      counted[name] += 1;
      return original.apply(this, args);
    };
    return () => (owner.prototype[name] = original);
  });
  try {
    const read = placePreview(document.getElementById("it"));
    const tip = drawLines(read.detail);
    assert.deepEqual(
      [...tip.querySelectorAll(".lf-place-text")].map((part) => part.textContent),
      ["Paragraph 0.", "Paragraph 1."],
    );
  } finally {
    for (const restore of originals) restore();
  }
  assert.ok(
    counted.assignedElements <= 1,
    `slot read ${counted.assignedElements} times`,
  );
  assert.ok(counted.checkVisibility < 10, `${counted.checkVisibility} elements asked`);
});

test("a figure shows its picture under its caption, and a drawing its title", () => {
  const { parts } = previewed(`<figure id="it"><img src="/media/a.png" alt="A chart">
    <figcaption>Stalls by week</figcaption></figure>`);
  assert.deepEqual(parts, [
    ["name", "Stalls by week"],
    ["figure", ""],
  ]);
  assert.deepEqual(
    previewed(`<figure id="it"><svg role="img"><title>Three batches</title></svg>
      <figcaption>The queue</figcaption></figure>`).parts,
    [
      ["name", "The queue"],
      ["text", "Three batches"],
    ],
  );
});

test("a datum projected from bound data previews its words, as the page says them", () => {
  // A link to the part of a widget its key names lands on a datum, whose words are the
  // page's (`says`), though no author wrote them; words a widget drew in it still say
  // nothing.
  const datum = (attributes) =>
    previewed(`<h2>Slow queries</h2><div id="it" ${attributes}>
      <span data-lf-gen="1">Drawn by a widget</span>
      <span>09:13:31</span><span>s5 replica</span><span>31.0 s</span></div>`).parts;
  assert.deepEqual(datum(`data-lf-projection="" data-lf-datum="q-1990"`), [
    ["name", "Slow queries"],
    ["text", "09:13:31"],
    ["text", "s5 replica"],
  ]);
  // A section holding a datum reads it among its parts.
  assert.deepEqual(
    previewed(`<section id="it"><h2>Log</h2>
      <div data-lf-projection="" data-lf-datum="q"><p>The slowest query.</p></div>
      </section>`).parts,
    [
      ["name", "Log"],
      ["text", "The slowest query."],
    ],
  );
});

test("a link whose fragment names something on the page names a place", () => {
  document.body.innerHTML = `<main><p id="target">Here.</p>
    <a id="in" href="#target">in</a><a id="out" href="https://example.com/#target">out</a>
    <a id="gone" href="#missing">gone</a></main>`;
  const place = (id) => linkedPlace(document.getElementById(id))?.id ?? null;
  assert.equal(place("in"), "target");
  assert.equal(place("out"), null);
  assert.equal(place("gone"), null);
});

// A heading a live revision puts in over a passage, patched into the page in place with
// no presentation of its own, counts the conversations about the passage at the next
// read, as the page's watcher hears the heading arrive (readings/passages.js, `hear`).
test("a heading put in over a discussed passage counts its conversation at the next read", async () => {
  const { PAGE_PAINT_ATTRIBUTE } = await import("/runtime/base/page-paint.js");
  applicationState.identify(1);
  document.body.innerHTML = `<main><section id="sec-a"><h2 id="h-a">First</h2>
    <p id="p1">First paragraph.</p></section></main>`;
  document.body.setAttribute(PAGE_PAINT_ATTRIBUTE.presented, "");
  const comment = {
    id: "c1",
    seq: 1,
    ts: "2026-11-14T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Why this?",
    attention: true,
    content_version: "c1",
  };
  const thread = servedThread([comment], { anchor: { element: "p1" } });
  const count = (id) =>
    conversationsAbout(readAtom, document.getElementById(id))?.threads ?? 0;
  try {
    applicationState.adopt(
      servedState({ browser: { views: { 1: { thread: { threads: [thread] } } } } }),
    );
    assert.equal(count("h-a"), 1);
    const sub = Object.assign(document.createElement("h3"), {
      id: "h-sub",
      textContent: "New subheading",
    });
    document.getElementById("p1").before(sub);
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(count("h-sub"), 1);
  } finally {
    document.body.removeAttribute(PAGE_PAINT_ATTRIBUTE.presented);
    applicationState.adopt(servedState());
  }
});
