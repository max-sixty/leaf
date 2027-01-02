/* The page's words as the walk keeps them (readings/passages.js, `PageWalk`): its prose,
   which is its words outside its parts with a fence where each part's stand, and what
   readings make of them. What the walk keeps must say what a fresh walk of the page says
   of its words, so each kind of change, inside a part or a widget a module draws
   included, forgets them. */

import assert from "node:assert/strict";
import test from "node:test";

import { useBoot } from "./boot.mjs";
import { settled as heard } from "./timing.mjs";
import { registry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { ownName } from "/runtime/readings/addressable-names.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  drainReading,
  documentOutline,
  elementByIdWith,
  findQuote,
  headingBefore,
  holder,
  PageWalk,
  pageRuns,
  pageText,
  quoteFrom,
  readingElements,
  readingParts,
  says,
  passageText,
  segmentsIn,
} from "/runtime/readings/passages.js";
import { partOver } from "/runtime/records/thread/placement.js";
import { mountShadowRoot } from "/runtime/shadow-root.js";
import { heardQuotes } from "./heard-quotes.mjs";

const boot = useBoot();
const { hearQuotes, trackQuotes } = heardQuotes(boot);

let layers = 0;
// A vocabulary no reading has been read against, which forgets what the walk keeps. With
// `drawn`, a module draws `lf-w`, `lf-staged` and the inline `lf-inline`.
const freshVocabulary = (drawn = false) =>
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    "lf-inline": { inline: true, shadow: true },
    $modules: drawn
      ? Object.fromEntries(
          ["lf-w", "lf-staged", "lf-inline"].map((tag) => [tag, `widgets/${tag}.js`]),
        )
      : {},
    $layer: { identity: `reading-pieces-${(layers += 1)}` },
  });

const datum = (id, inner) =>
  `<div id="${id}" data-lf-projection="w" data-lf-item="${id}">${inner}</div>`;

// Prose, three parts, a datum standing inside a line (which reads with the line), and a
// declared tree holding two parts whose slots show the host's light children, one of
// them a heading, and a slot outside them that shows a part among those children. With
// `drawn`, a module draws the host.
const page = (drawn = false) => {
  freshVocabulary(drawn);
  document.body.innerHTML =
    '<main><h1>Title</h1><p id="intro">Intro words before the data</p>' +
    '<section id="s1"><h2>First section</h2>' +
    datum("a", '<p>Alpha one</p><p id="a2">Alpha two</p><br>') +
    '<p id="between" data-lf-projection="w">Between<br></p>' +
    datum(
      "b",
      '<h3>Inside heading</h3><p>Beta one</p><figure aria-label="Figure">' +
        '<figcaption>Caption</figcaption><p id="b2">Beta two</p></figure>',
    ) +
    '<p>Words <span data-lf-projection="w" data-lf-item="i">inline datum</span> after</p>' +
    datum("c", "<ul><li>Gamma one</li><li>Gamma two</li></ul>") +
    '</section><lf-staged id="host"></lf-staged><p id="outro">Outro</p></main>';
  const host = document.querySelector("#host");
  const staged = document.createElement("template");
  staged.innerHTML =
    datum("s", '<p>Staged <slot name="x"></slot></p><slot name="h"></slot>') +
    datum("t", "<p><slot></slot></p>") +
    '<section id="w"><slot name="p"></slot></section>';
  mountShadowRoot(host, [...staged.content.childNodes]);
  // The stage clears light children, so what its slots take arrives after it.
  host.innerHTML =
    '<b id="slotted" slot="x">Slotted words</b><h4 slot="h">Slotted heading</h4>' +
    '<i id="other">Other</i>' +
    datum("u", '<p id="u1">Shown words</p>').replace("<div ", '<div slot="p" ');
  return host;
};

const FACTS = ["node", "start", "end", "block", "textBlock", "words", "gen"];
// Whether a node stands under a root as the page's words do: a node a slot shows stands
// where the slot does.
const standsUnder = (node, root) => {
  for (let at = node; at; at = at.assignedSlot ?? at.parentNode ?? at.host ?? null)
    if (at === root) return true;
  return false;
};
/** @param {{segments: object[]}} reading */
const facts = (segments) => segments.map((segment) => FACTS.map((key) => segment[key]));
// The prose kept holds the words outside the parts that a fresh walk of the page reads,
// with a fence where each part stands, and each datum its words under it.
const assertPieces = (what) => {
  const prose = pageText();
  const parts = readingParts();
  registry.$layer = { identity: `reading-pieces-${(layers += 1)}` };
  const whole = pageText(document.body);
  const inPart = ({ node }) => parts.some((root) => standsUnder(node, root));
  assert.deepEqual(
    facts(prose.segments),
    facts(whole.segments.filter((segment) => !inPart(segment))),
    `${what}: the prose`,
  );
  for (const root of elements().filter((element) => element.matches("[data-lf-item]")))
    assert.deepEqual(
      facts(pageText(root).segments),
      facts(whole.segments.filter(({ node }) => standsUnder(node, root))),
      `${what}: the words of datum ${root.id}`,
    );
  for (const root of parts) {
    const before = prose.segments.findIndex(
      ({ node }) => root.compareDocumentPosition(node) & 4,
    );
    const at = before < 0 ? prose.raw.length : prose.segments[before].rawStart - 1;
    if (before !== 0)
      assert.ok(
        prose.fences.includes(at),
        `${what}: a fence where part ${root.id} stands`,
      );
  }
  // Every element of the page with one of the tags, outside chrome, each once, the
  // parts' among them. By identity: two elements alike are deeply equal.
  const all = elements();
  const found = readingElements(TAGS.join(", "));
  assert.equal(new Set(found).size, found.length, `${what}: each element once`);
  assert.ok(
    found.every((element) => all.includes(element)),
    `${what}: no element outside the page`,
  );
  assert.deepEqual(
    all.map((element) => found.includes(element)),
    all.map(
      (element) => TAGS.includes(element.localName) && !element.closest(".lf-ui"),
    ),
    `${what}: the elements with those tags`,
  );
};
// What `readingElements` is asked for: elements in the prose and in parts, those a
// slot shows, and the parts' own roots.
const TAGS = ["p", "b", "em", "figure", "h1", "h2", "h3", "h4", "div"];

// Every element the outline can be asked about, in the light tree and in declared ones,
// those declared inside another included.
const elements = (root = document.body) =>
  [...root.querySelectorAll("*")].flatMap((element) =>
    element.shadowRoot && registry[element.localName]?.shadow
      ? [element, ...elements(element.shadowRoot)]
      : [element],
  );
// What the outline says of every element, the chain of what stands over it included.
const outlineOf = () => {
  const outline = documentOutline(document.body);
  const read = elements();
  return {
    headings: outline.headings,
    at: outline.headings.map((heading) => outline.at.get(heading)),
    over: read.map((element) => standsOver(outline, element)),
    above: read.map((element) => outline.above.get(element)),
  };
};
// Each container over `element` up to the page's body, with the heading over it there.
const standsOver = (outline, element) => {
  const chain = [];
  for (let at = holder(element); at; at = at === document.body ? null : holder(at))
    chain.push([at, headingBefore(outline, at, element)]);
  return chain;
};
// The outline kept must say what one walk of the page read afresh says, with no module
// drawing. Reading afresh forgets what was kept, so the next change finds none of it.
const assertOutline = (what, drawn = false) => {
  const kept = outlineOf();
  freshVocabulary();
  const walked = outlineOf();
  freshVocabulary(drawn);
  assert.deepEqual(kept, walked, `${what}: the outline`);
};
// Everything read and kept, so a change has something to drop.
const readEverything = () => {
  for (const root of readingParts()) pageText(root);
  for (const element of elements()) ownName(element);
  outlineOf();
  readingElements(TAGS.join(", "));
  pageText();
  pageRuns();
};

const by = (id) => document.getElementById(id);

// Each kind of change, in turn on one page.
/** @param {HTMLElement} host */
const changes = (host) => {
  const fresh = (markup) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return template.content;
  };
  return [
    ["words edited inside a part", () => (by("a2").firstChild.data = "Alpha edited")],
    ["a break put at a part's end", () => by("c").append(document.createElement("br"))],
    [
      "a heading put in a part",
      () =>
        by("c").prepend(
          Object.assign(document.createElement("h3"), { textContent: "New" }),
        ),
    ],
    [
      "a part replaced",
      () => by("b").replaceWith(fresh(datum("b", "<p>Beta again</p>"))),
    ],
    ["a part added", () => by("s1").append(fresh(datum("d", "<p>Delta</p>")))],
    ["a part removed", () => by("a").remove()],
    ["prose edited", () => (by("intro").firstChild.data = "Intro rewritten")],
    ["a part's own marker taken off", () => by("c").removeAttribute("data-lf-item")],
    ["prose made a part", () => by("between").setAttribute("data-lf-item", "between")],
    [
      "words edited in the part it became",
      () => (by("between").firstChild.data = "Edited"),
    ],
    [
      "a part comes to stand inside a new part",
      () => {
        by("s1").setAttribute("data-lf-projection", "w");
        by("s1").setAttribute("data-lf-item", "s1");
      },
    ],
    [
      "words edited in the part that stands inside it",
      () => (by("b").firstChild.firstChild.data = "Beta inside"),
    ],
    [
      "the outer part's marker taken off",
      () => by("s1").removeAttribute("data-lf-item"),
    ],
    [
      "words a part's slot shows edited",
      () => (by("slotted").firstChild.data = "Slotted"),
    ],
    [
      "a child given to the host whose part's slot shows it",
      () =>
        host.append(
          Object.assign(document.createElement("em"), { textContent: "Late" }),
        ),
    ],
    [
      "a child moved to a slot in another part",
      () => by("other").setAttribute("slot", "x"),
    ],
    [
      "a part moved under chrome",
      () => {
        const chrome = Object.assign(document.createElement("div"), {
          className: "lf-ui",
        });
        by("s1").append(chrome);
        chrome.append(by("b"));
      },
    ],
    [
      "a slot that shows a part made a part",
      () => {
        const shows = host.shadowRoot.querySelector("#w");
        shows.setAttribute("data-lf-projection", "w");
        shows.setAttribute("data-lf-item", "w");
      },
    ],
    ["words edited in the part it shows", () => (by("u1").firstChild.data = "Shown")],
    ["chrome put over parts", () => by("s1").classList.add("lf-ui")],
    ["chrome taken off them", () => by("s1").classList.remove("lf-ui")],
  ];
};

test("the prose holds the page's words outside its parts, and each part its own", () => {
  page();
  assertPieces("as first read");
  // The outline one walk of `main` records, past which the page's goes on to the body.
  const main = document.querySelector("main");
  const walked = documentOutline(main);
  const { headings: outline } = documentOutline(document.body);
  assert.deepEqual(outline, walked.headings);
  assert.ok(outline.some((heading) => heading.textContent === "Slotted heading"));
  // The elements that match, in the order the page reads them, as its outline is.
  const headings = readingElements("h1, h2, h3, h4");
  assert.equal(headings.length, outline.length);
  assert.ok(headings.every((heading, at) => heading === outline[at]));
});

// The walk reads a declared tree in place of its host's light children, and those its
// slots show where the slots stand, so a part's elements come in that order, and a
// child no slot shows is none of them.
test("a part's elements are those the walk reaches, in its order", () => {
  freshVocabulary();
  document.body.innerHTML =
    "<main>" +
    datum("a", '<lf-staged id="inner"></lf-staged><p id="after">After</p>') +
    "</main>";
  const inner = document.getElementById("inner");
  const staged = document.createElement("template");
  staged.innerHTML = '<p id="drawn">Drawn <slot></slot></p>';
  mountShadowRoot(inner, [...staged.content.childNodes]);
  inner.innerHTML = '<b id="shown">Shown</b><b id="unshown" slot="nowhere">Unshown</b>';
  assert.deepEqual(
    readingElements("p, b").map((element) => element.id),
    ["drawn", "shown", "after"],
  );
});

// A part's slot shows its host's light children where the slot stands, so a declared tree
// held by a child a slot shows is the part's too.
test("a part reads the declared tree of a host one of its slots shows", () => {
  freshVocabulary();
  document.body.innerHTML = '<main><lf-staged id="outer"></lf-staged></main>';
  const stage = (host, markup) => {
    const staged = document.createElement("template");
    staged.innerHTML = markup;
    mountShadowRoot(host, [...staged.content.childNodes]);
  };
  const outer = document.getElementById("outer");
  stage(outer, datum("a", '<p id="own">Own <slot></slot></p>'));
  outer.innerHTML = '<lf-staged id="shown"></lf-staged>';
  stage(document.getElementById("shown"), '<p id="deep">Deep</p>');
  assert.deepEqual(
    readingElements("p").map((element) => element.id),
    ["own", "deep"],
  );
});

// A widget may hold its stage in a closed root and hand that root out as its
// `shadowRoot`, which is where the stage is built, so the page reads the stage there.
test("a part reads a closed stage its host hands out", () => {
  freshVocabulary();
  document.body.innerHTML = '<main><lf-staged id="closed"></lf-staged></main>';
  const host = document.getElementById("closed");
  const root = host.attachShadow({ mode: "closed" });
  Object.defineProperty(host, "shadowRoot", { get: () => root });
  const staged = document.createElement("template");
  staged.innerHTML = datum("a", '<p id="held">Held</p>');
  mountShadowRoot(host, [...staged.content.childNodes]);
  assert.deepEqual(
    readingElements("p").map((element) => element.id),
    ["held"],
  );
});

test("a part's headings join the outline where no heading comes before them", () => {
  freshVocabulary();
  document.body.innerHTML =
    "<main>" + datum("a", "<h2>Only heading</h2><p>Alpha</p>") + "<p>After</p></main>";
  const { headings, at } = documentOutline(document.body);
  const heading = document.querySelector("h2");
  assert.deepEqual(headings, [heading]);
  assert.equal(at.get(heading), 0);
});

for (const drawn of [false, true]) {
  const where = drawn ? ", a module drawing the host" : "";
  test(`each change forgets the reading whose words or context it moved${where}`, () => {
    for (const [what, change] of changes(page(drawn))) {
      readEverything();
      change();
      assertPieces(what);
    }
  });

  test(`each change forgets the outline it moved${where}`, () => {
    for (const [what, change] of changes(page(drawn))) {
      readEverything();
      change();
      assertOutline(what, drawn);
    }
  });
}

// Prose and widgets a module draws: one holding a datum, a heading and a widget of its
// own, an inline one standing in a line, one after a break that waits for its words,
// one holding nothing but a break between two runs of one line's words, one inside a
// datum, a staged one whose slot shows its light children, an inline widget and a widget
// among them; and widgets whose silent chrome holds words the walk reads, as package
// authors may draw them: staged widgets, one with a status line beside it, a declared
// label, a staged host whose slot shows a staged child, stages whose chrome holds the
// slots that show their words, one of them bare text, a stage that wears chrome itself,
// chrome another widget is put in, and chrome between two runs of a line's words; and
// chrome in the page itself holding a declared label, a staged widget and a datum.
const drawnPage = () => {
  freshVocabulary(true);
  document.body.innerHTML =
    '<main><h1>Title</h1><p id="intro">Intro words</p>' +
    '<lf-w id="w1"><p id="w1a">Widget words</p><br>' +
    datum("d1", '<p id="d1a">Datum in a widget</p>') +
    '<h2 id="w1h">Widget heading</h2><p id="w1b">Under it</p>' +
    '<lf-w id="w2"><p id="w2a">Nested words</p></lf-w><br></lf-w>' +
    '<p id="line">Before <lf-inline id="i1">inline</lf-inline> after</p>' +
    '<div id="row">Lead<br><lf-w id="w3">Three</lf-w>Tail</div>' +
    '<div id="row2">Lead two<lf-w id="w4"><br></lf-w>Tail two</div>' +
    datum("p1", '<lf-w id="w5"><p id="w5a">Widget in a datum</p></lf-w>') +
    '<section id="s2"><h2>Second</h2><lf-staged id="host"></lf-staged></section>' +
    '<lf-w id="w8"><div class="lf-ui"><div id="edit"><lf-staged id="inner">' +
    "</lf-staged></div></div></lf-w>" +
    '<lf-w id="w9"><div id="dest" class="lf-ui"></div><div id="plain"></div></lf-w>' +
    '<lf-w id="w10"><div class="lf-ui"><section id="wrap">' +
    '<span id="said" data-lf-said="">Said words</span></section></div></lf-w>' +
    '<lf-w id="w11"><div id="dest2" class="lf-ui"></div></lf-w>' +
    '<lf-w id="w12"><div class="lf-ui"><lf-staged id="host2"></lf-staged></div></lf-w>' +
    '<lf-staged id="host3"></lf-staged><lf-staged id="host4"></lf-staged>' +
    '<lf-staged id="host5"></lf-staged><lf-staged id="host6"></lf-staged>' +
    '<lf-staged id="worn" class="lf-ui"></lf-staged>' +
    '<lf-w id="w13"><p id="w13p">Status</p><div class="lf-ui"><div id="edit2">' +
    '<lf-staged id="inner2"></lf-staged></div></div></lf-w>' +
    '<lf-w id="w14"><div id="dest3" class="lf-ui"></div></lf-w>' +
    '<lf-w id="w17"><div id="cw" class="lf-ui"><span id="said2" data-lf-said="">' +
    "Wrapped label</span></div></lf-w>" +
    '<lf-w id="w18"><div id="dest4" class="lf-ui"></div></lf-w>' +
    '<lf-w id="w15"><div id="fb">foo<span class="lf-ui"><div id="mid"></div></span>bar' +
    "</div></lf-w>" +
    '<div id="fw" class="lf-ui"><span id="said3" data-lf-said="">Frame caption</span>' +
    '</div><lf-w id="w19"></lf-w>' +
    '<p>Alpha</p><div class="lf-ui">' +
    datum("fd", "Frame datum") +
    '<div id="fedit"><lf-staged id="fstage"></lf-staged></div><div id="fdest"></div>' +
    "</div><p>Beta</p>" +
    '<div id="mwrap"><lf-w id="mw"><p id="mwa">Moving words</p></lf-w></div>' +
    datum("md", "") +
    '<div id="mwrap2"><lf-w id="mw2"><p id="mw2a">Words for a message</p></lf-w></div>' +
    '<lf-staged id="caphost"></lf-staged>' +
    '<div id="dwrap">' +
    datum("dd", '<p id="ddp">Demoted words</p>') +
    "</div>" +
    '<div id="dwrap2">' +
    datum("dd2", '<p id="dd2p">Leaving words</p>') +
    "</div>" +
    '<lf-staged id="promo"></lf-staged>' +
    '<p id="outro">Outro</p></main>' +
    '<div data-lf-runtime><div class="lf-msg-body" id="message"></div></div>';
  const host = document.querySelector("#host");
  const staged = document.createElement("template");
  staged.innerHTML = '<p id="drawn">Drawn <slot></slot></p><h3>Staged heading</h3>';
  mountShadowRoot(host, [...staged.content.childNodes]);
  host.innerHTML =
    '<b id="slotted">Slotted</b><lf-inline id="i2"></lf-inline>' +
    '<lf-w id="w6"><h4>Slotted widget</h4><p id="w6a">Its words</p></lf-w>';
  const inline = document.createElement("template");
  inline.innerHTML = '<span>, slotted inline</span><slot id="wrap"></slot>';
  mountShadowRoot(by("i2"), [...inline.content.childNodes]);
  const inner = document.createElement("template");
  inner.innerHTML = '<h2 id="staged">Stage words</h2><p>Stage paragraph</p>';
  mountShadowRoot(by("inner"), [...inner.content.childNodes]);
  const stage = (id, markup) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    mountShadowRoot(by(id), [...template.content.childNodes]);
  };
  stage("host2", '<p>Live <slot name="live"></slot></p>');
  by("host2").innerHTML = '<lf-staged id="kid" slot="live"></lf-staged>';
  stage("kid", "<b>Marked words</b>");
  stage("host3", '<div class="lf-ui"><slot id="view" name="a"></slot></div>');
  by("host3").innerHTML = '<p slot="a">First view</p><p slot="b">Second view</p>';
  stage("host4", '<div class="lf-ui"><slot id="empty" name="none"></slot></div>');
  by("host4").innerHTML = '<span slot="caption">Caption words</span>';
  stage("host5", '<div class="lf-ui"><slot id="bare"></slot></div>');
  by("host5").append("Bare words");
  stage("host6", '<div class="lf-ui"><slot id="shown"></slot></div>');
  by("host6").append("Shown words");
  stage("worn", "<b>Worn words</b>");
  stage("inner2", "<p>Second stage</p>");
  stage("fstage", "<p>Frame stage</p>");
  stage(
    "caphost",
    datum("cd", '<slot name="words"></slot>') + '<slot name="other"></slot>',
  );
  stage(
    "promo",
    '<div id="pwrap" data-lf-projection="w"><slot name="source"></slot></div><hr id="phr">',
  );
  by("promo").innerHTML = datum(
    "plight",
    '<span id="plights">Shown by a slot</span>',
  ).replace("<div ", '<div slot="source" ');
  by("caphost").innerHTML =
    '<figcaption id="cap1" slot="words">First caption</figcaption>' +
    '<figcaption id="cap2" slot="other">Next caption</figcaption>';
};
/** @param {string} markup */
const fresh = (markup) => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return template.content;
};
const drawnChanges = () => [
  ["words edited in a widget", () => (by("w1a").firstChild.data = "Widget edited")],
  ["words edited in an inline widget", () => (by("i1").firstChild.data = "in line")],
  [
    "words edited in an inline widget a slot shows",
    () => (by("i2").shadowRoot.querySelector("span").firstChild.data = ", edited"),
  ],
  [
    "chrome put on an empty slot of an inline widget a slot shows",
    () => by("i2").shadowRoot.getElementById("wrap").classList.add("lf-ui"),
  ],
  [
    "an element over a staged widget in chrome made editable",
    () => by("edit").setAttribute("contenteditable", "true"),
  ],
  [
    "words edited in that stage",
    () => (by("inner").shadowRoot.querySelector("p").firstChild.data = "Stage wording"),
  ],
  [
    "a staged widget moved from one widget's chrome to another's",
    () => by("dest").append(by("inner")),
  ],
  ["the staged widget moved out of chrome", () => by("plain").append(by("inner"))],
  [
    "a declared label moved to another widget's chrome as its wrapper goes",
    () => {
      const label = by("said");
      by("wrap").remove();
      by("dest2").append(label);
    },
  ],
  [
    "a staged child of a host in chrome given another slot",
    () => (by("kid").slot = "none"),
  ],
  [
    "the slot in a stage's chrome renamed",
    () => (by("host3").shadowRoot.getElementById("view").name = "b"),
  ],
  [
    "an empty slot in a stage's chrome renamed to show a caption",
    () => (by("host4").shadowRoot.getElementById("empty").name = "caption"),
  ],
  [
    "a slot in a stage's chrome renamed away from the bare words it showed",
    () => (by("host5").shadowRoot.getElementById("bare").name = "elsewhere"),
  ],
  [
    "a slot in a stage's chrome showing bare words taken out",
    () => by("host6").shadowRoot.getElementById("shown").remove(),
  ],
  ["a stage that wears chrome taken out", () => by("worn").remove()],
  [
    "words edited beside a stage in chrome and an element over it made editable",
    () => {
      by("w13p").firstChild.data = "Editing";
      by("edit2").setAttribute("contenteditable", "true");
    },
  ],
  [
    "an empty widget put in another widget's chrome, read, then given a declared label",
    () => {
      by("dest3").append(Object.assign(document.createElement("lf-w"), { id: "w16" }));
      readEverything();
      const label = Object.assign(document.createElement("span"), {
        textContent: "Late label",
      });
      label.setAttribute("data-lf-said", "");
      by("w16").append(label);
    },
  ],
  [
    "chrome holding a declared label taken out, the label moved to another widget's",
    () => {
      const label = by("said2");
      by("cw").remove();
      by("dest4").append(label);
    },
  ],
  [
    "an element in chrome between two runs of a line's words stamped a datum",
    () => {
      by("mid").setAttribute("data-lf-projection", "w");
      by("mid").setAttribute("data-lf-item", "mid");
    },
  ],
  [
    "a declared label leaves the page's chrome for a widget as its wrapper goes, unmarked",
    () => {
      const label = by("said3");
      by("fw").remove();
      by("w19").append(label);
      label.removeAttribute("data-lf-said");
    },
  ],
  [
    "a datum in the page's chrome unmarked",
    () => by("fd").removeAttribute("data-lf-item"),
  ],
  [
    "an element over a staged widget in the page's chrome made editable",
    () => by("fedit").setAttribute("contenteditable", "true"),
  ],
  [
    "a staged widget put in the page's chrome",
    () => {
      const host = Object.assign(document.createElement("lf-staged"), { id: "fnew" });
      const template = document.createElement("template");
      template.innerHTML = "<p>New stage</p>";
      mountShadowRoot(host, [...template.content.childNodes]);
      by("fdest").append(host);
    },
  ],
  [
    "words edited in a widget inside one",
    () => (by("w2a").firstChild.data = "Nested edited"),
  ],
  [
    "a break put at a widget's end",
    () => by("w3").append(document.createElement("br")),
  ],
  ["the break before a widget taken out", () => by("row").querySelector("br").remove()],
  ["words put in the widget that held only a break", () => by("w4").append("Four")],
  [
    "a heading put in a widget inside one",
    () =>
      by("w2").prepend(
        Object.assign(document.createElement("h3"), { textContent: "Nested heading" }),
      ),
  ],
  [
    "a widget's words made a datum",
    () => {
      by("w1b").setAttribute("data-lf-projection", "w");
      by("w1b").setAttribute("data-lf-item", "w1b");
    },
  ],
  [
    "words edited in a datum a widget holds",
    () => (by("d1a").firstChild.data = "Edited"),
  ],
  ["a datum's marker taken off", () => by("d1").removeAttribute("data-lf-item")],
  [
    "a widget replaced",
    () => by("w3").replaceWith(fresh('<lf-w id="w3">Again</lf-w>')),
  ],
  ["a widget added", () => by("s2").append(fresh('<lf-w id="w7"><p>Seven</p></lf-w>'))],
  ["a widget moved into another", () => by("w1").append(by("w3"))],
  ["a widget inside one removed", () => by("w2").remove()],
  ["chrome put over a widget", () => by("w1").classList.add("lf-ui")],
  ["chrome taken off it", () => by("w1").classList.remove("lf-ui")],
  ["chrome put over a line holding a widget", () => by("row2").classList.add("lf-ui")],
  [
    "words edited in a widget a slot shows",
    () => (by("w6a").firstChild.data = "Slotted edited"),
  ],
  ["a widget a slot showed shown by none", () => by("w6").setAttribute("slot", "none")],
  [
    "words edited in a widget inside a datum",
    () => (by("w5a").firstChild.data = "In a datum"),
  ],
  [
    "the datum around a widget unmarked",
    () => by("p1").removeAttribute("data-lf-item"),
  ],
  ["words edited in the widget it held", () => (by("w5a").firstChild.data = "Freed")],
  [
    "a widget moved into a datum as its wrapper goes, read there, then edited",
    () => {
      const moving = by("mw");
      by("mwrap").remove();
      by("md").append(moving);
      readEverything();
      by("mwa").firstChild.data = "Moved words";
    },
  ],
  [
    "a widget carried into a message as its wrapper goes, read there, then edited",
    () => {
      const moving = by("mw2");
      by("mwrap2").remove();
      by("message").append(moving);
      readEverything();
      by("mw2a").firstChild.data = "Edited in a message";
    },
  ],
  [
    "a datum unmarked as chrome goes over it, then its words edited",
    () => {
      by("dwrap").classList.add("lf-ui");
      by("dd").removeAttribute("data-lf-item");
      by("ddp").firstChild.data = "Edited";
    },
  ],
  [
    "a datum unmarked as its wrapper is carried into a message, then its words edited",
    () => {
      by("dd2").removeAttribute("data-lf-item");
      by("message").append(by("dwrap2"));
      by("dd2p").firstChild.data = "Edited in a message";
    },
  ],
  [
    "a slot's wrapper made a datum as another child of its tree takes a slot name, then the words it shows edited",
    () => {
      const root = /** @type {ShadowRoot} */ (by("promo").shadowRoot);
      /** @type {HTMLElement} */ (root.getElementById("pwrap")).dataset.lfItem =
        "pwrap";
      /** @type {HTMLElement} */ (root.getElementById("phr")).slot = "unused";
      readEverything();
      by("plights").firstChild.data = "Edited where a slot shows it";
    },
  ],
  [
    "the caption a declared host's datum shows made chrome",
    () => by("cap1").classList.add("lf-ui"),
  ],
];
// What every reading of the page says of what the walk keeps.
const readings = () => {
  const prose = pageText();
  const all = document.createRange();
  all.selectNodeContents(document.body);
  return {
    raw: prose.raw,
    fences: prose.fences,
    segments: prose.segments.map((segment) => [
      ...FACTS.map((key) => segment[key]),
      segment.breakBefore,
      segment.rawStart,
    ]),
    parts: readingParts(),
    elements: readingElements(TAGS.join(", ")),
    outline: outlineOf(),
    runs: pageRuns().map(({ block, segments }) => [
      block,
      segments.map(({ node }) => node),
    ]),
    selected: facts(segmentsIn(all)),
    names: elements().map((element) => ownName(element)),
  };
};

// What the walk of a page modules draw keeps through a change is what a walk of it read
// afresh with no module drawing says.
test("a page modules draw reads as a fresh walk of it, through each change", () => {
  drawnPage();
  const assertOneWalk = (what) => {
    const kept = readings();
    freshVocabulary();
    const walked = readings();
    freshVocabulary(true);
    assert.deepEqual(kept, walked, `${what}: the readings`);
  };
  assertOneWalk("as first read");
  for (const [what, change] of drawnChanges()) {
    readEverything();
    change();
    assertOneWalk(what);
  }
});

// How many times the reading asks an element whether it matches a selector, as the walk
// does of each element it reaches, while `run` runs, counting the elements `counts` names.
/** @param {(element: Element) => boolean} counts @param {() => void} run */
const asks = (counts, run) => {
  const { matches } = Element.prototype;
  let asked = 0;
  Element.prototype.matches = function (selector) {
    if (counts(this)) asked += 1;
    return matches.call(this, selector);
  };
  try {
    run();
  } finally {
    Element.prototype.matches = matches;
  }
  return asked;
};

// The walk carries each element's context down, so widgets nested twice as deep cost
// twice as many questions to read and to place, not four times as many.
test("widgets nested twice as deep cost a reading twice as much", () => {
  /** @param {number} depth */
  const asked = (depth) => {
    freshVocabulary(true);
    document.body.innerHTML = `<main>${"<lf-w>".repeat(depth)}<p>Words</p>${"</lf-w>".repeat(depth)}</main>`;
    drainReading();
    const words = document.querySelector("p");
    return asks(
      () => true,
      () => {
        readingElements("p");
        standsOver(documentOutline(document.body), words);
      },
    );
  };
  const [small, large] = [asked(32), asked(64)];
  assert.ok(large < small * 3, `${small} questions at 32 deep, ${large} at 64`);
});

// A slot shows what another slot passes on to it, so a change to what holds the first
// reaches the parts among the children of the second's host.
test("a change over a slot reaches the parts another slot passes on to it", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><p>Prose</p><lf-staged id="outer"></lf-staged></main>';
  const nodes = (markup) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return [...template.content.childNodes];
  };
  const outer = document.getElementById("outer");
  mountShadowRoot(outer, nodes('<lf-staged id="inner"></lf-staged>'));
  const inner = outer.shadowRoot.getElementById("inner");
  mountShadowRoot(inner, nodes('<div id="holder"><slot></slot></div>'));
  inner.append(document.createElement("slot"));
  outer.innerHTML = datum("x", '<p id="x1">Passed on</p>');
  assert.deepEqual(readingParts(), [by("x")]);
  const holder = inner.shadowRoot.getElementById("holder");
  const steps = [
    ["what holds the slot made a part", () => holder.setAttribute("data-lf-item", "h")],
    ["words edited in the part passed on", () => (by("x1").firstChild.data = "Edited")],
  ];
  holder.setAttribute("data-lf-projection", "w");
  for (const [what, change] of steps) {
    readEverything();
    change();
    assertPieces(what);
  }
});

// A quote is kept with the text under its copies in each reading asked for it, the
// prose's and each part's, so a line rewritten in a document changes the quotes on that
// line alone, and none in prose or in another part.
test("a line rewritten in a part changes only the quotes standing on it", () => {
  freshVocabulary();
  const lines = Array.from({ length: 40 }, (_, i) => `<p>Line ${i} of the notes</p>`);
  document.body.innerHTML =
    "<main><p>The prose before the notes</p>" +
    datum("n", lines.join("")) +
    datum("m", "<p>Other notes here</p>") +
    "</main>";
  const notes = document.getElementById("n");
  const quotes = [
    ...lines.map((_, i) => `Line ${i} of`),
    "Other notes",
    "prose before",
  ];
  trackQuotes(quotes);
  drainReading();
  for (const quote of quotes.slice(0, 40))
    assert.ok(findQuote(pageText(notes), quote, {}).length);
  findQuote(pageText(document.getElementById("m")), "Other notes", {});
  findQuote(pageText(), "prose before", {});
  const told = hearQuotes();
  notes.children[7].firstChild.data = "Line 7 rewritten";
  assert.deepEqual(told.take(), ["Line 7 of"]);
  told.close();
});

// A script that redraws an SVG each frame costs the readings nothing, while a label, a name
// or an id it writes there is the page's.
test("shapes put in an SVG leave the page's reading alone", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><p>Prose before</p><svg><g id="join"></g></svg></main>';
  const join = document.getElementById("join");
  const draw = (markup) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = markup;
    join.replaceChildren(...svg.childNodes);
    drainReading();
  };
  const read = pageText();
  draw('<circle r="4"/> <path d="M0 0"/>');
  draw('<circle r="5"/>');
  assert.equal(pageText(), read);
  draw("<text>Twelve</text>");
  assert.ok(findQuote(pageText(), "Twelve", {}).length);
});

test("a line break put in HTML inside an SVG is read", () => {
  freshVocabulary();
  document.body.innerHTML =
    "<main><svg><foreignObject><p>foo<b>bar</b></p></foreignObject></svg></main>";
  const read = pageText();
  document.querySelector("b").before(document.createElement("br"));
  drainReading();
  assert.notEqual(pageText(), read);
});

// Anchor placement finds a datum's quote in that datum's own words, whether the datum is
// a part or stands in one or in a line, so a change to those words changes the quote.
for (const [what, markup] of [
  [
    "inside a part",
    datum("outer", "<p>Outer words</p>" + datum("d", "alpha beta gamma")),
  ],
  [
    "standing in a line",
    '<p>Words <span id="d" data-lf-projection="w" data-lf-item="d">alpha beta gamma</span></p>',
  ],
  [
    "that is a heading",
    '<h2 id="d" data-lf-projection="w" data-lf-item="d">alpha beta gamma</h2>',
  ],
])
  test(`a quote in a datum ${what} changes when its words move`, () => {
    freshVocabulary();
    document.body.innerHTML = `<main><p>Prose before</p>${markup}</main>`;
    const own = document.getElementById("d");
    trackQuotes(["beta gamma"]);
    assert.ok(findQuote(pageText(own), "beta gamma", {}).length);
    const told = hearQuotes();
    own.firstChild.data = "words first alpha beta gamma";
    assert.deepEqual(told.take(), ["beta gamma"]);
    told.close();
  });

// A page of `n` datum rows between two paragraphs, every one read.
/** @param {number} n */
const rowsPage = (n) => {
  freshVocabulary();
  const rows = Array.from({ length: n }, (_, i) =>
    datum(`r${i}`, `line ${i} of the rows`),
  );
  document.body.innerHTML =
    '<main><p id="intro">Intro words before the rows</p><section>' +
    rows.join("") +
    '</section><p id="outro">Outro words</p></main>';
  for (const root of readingParts()) pageText(root);
  return document.querySelector("section").children;
};
// How many times the walk asks a node which slot shows it, as each step up the reading's
// tree does, while `run` runs.
/** @param {() => void} run */
const stepsUp = (run) => {
  let steps = 0;
  const kinds = [Element, Text].map(({ prototype }) => [
    prototype,
    Object.getOwnPropertyDescriptor(prototype, "assignedSlot"),
  ]);
  for (const [prototype, slot] of kinds)
    Object.defineProperty(prototype, "assignedSlot", {
      ...slot,
      get() {
        steps += 1;
        return slot.get.call(this);
      },
    });
  try {
    run();
  } finally {
    for (const [prototype, slot] of kinds)
      Object.defineProperty(prototype, "assignedSlot", slot);
  }
  return steps;
};

// The page's segments are in reading order, so where a selection stands among the parts is
// a binary search: one in prose, or across the edge between two parts, compares about as
// many places on a page of a thousand parts as on one of a hundred.
test("a selection compares a few parts' places however many the page holds", () => {
  /** @param {number} n */
  const steps = (n) => {
    const rows = rowsPage(n);
    const range = (from, start, to, end) => {
      const made = document.createRange();
      made.setStart(from, start);
      made.setEnd(to, end);
      return made;
    };
    const intro = document.getElementById("intro").firstChild;
    const inProse = range(intro, 4, intro, 20);
    const next = rows[n / 2 + 1].firstChild;
    const across = range(rows[n / 2].firstChild, 5, next, next.data.indexOf(" of"));
    assert.equal(quoteFrom(segmentsIn(inProse)), "o words before t");
    assert.equal(
      quoteFrom(segmentsIn(across)),
      `${n / 2} of the rows line ${n / 2 + 1}`,
    );
    return [stepsUp(() => segmentsIn(inProse)), stepsUp(() => segmentsIn(across))];
  };
  const [small, large] = [steps(100), steps(1000)];
  for (const [k, what] of ["in prose", "across two parts"].entries())
    assert.ok(
      large[k] < small[k] * 2,
      `${what}: ${small[k]} steps beside 100 parts, ${large[k]} beside 1000`,
    );
});

// A selection across parts holds the prose and each part's words in reading order.
test("a selection across parts reads the prose and theirs in order", () => {
  const rows = rowsPage(3);
  const range = document.createRange();
  range.setStart(document.getElementById("intro").firstChild, 6);
  range.setEnd(document.getElementById("outro").firstChild, 3);
  assert.equal(
    quoteFrom(segmentsIn(range)),
    "words before the rows line 0 of the rows line 1 of the rows line 2 of the rows Out",
  );
  range.setStart(rows[1].firstChild, 7);
  assert.equal(quoteFrom(segmentsIn(range)), "of the rows line 2 of the rows Out");
});

// A paragraph put in the prose costs as much beside a thousand parts as beside a
// hundred.
test("hearing a paragraph put in the prose costs the same however many parts there are", () => {
  /** @param {number} n */
  const steps = (n) => {
    rowsPage(n);
    return stepsUp(() => {
      const added = Object.assign(document.createElement("p"), { textContent: "More" });
      document.getElementById("outro").before(added);
      drainReading();
    });
  };
  const [small, large] = [steps(100), steps(1000)];
  assert.equal(large, small, `${small} steps beside 100 parts, ${large} beside 1000`);
});

// A decision on a suggestion retires its slots wherever an element bears its holder's
// id, on the page and in a declared tree, and the readings of the words around each
// follow it, as they do when the holder takes another id as the decision is undone.
test("a decision retires its slots in every holder bearing its id", () => {
  Object.assign(registry, {
    "lf-suggestion": { inline: true },
    "lf-staged": { shadow: true },
    $modules: { "lf-suggestion": "s.js", "lf-staged": "h.js" },
    $layer: { identity: `reading-pieces-${(layers += 1)}` },
  });
  const suggestion =
    '<section><p>Before <lf-suggestion id="s"><lf-old>old</lf-old><lf-new>new</lf-new>' +
    "</lf-suggestion> after</p></section>";
  document.body.innerHTML = `<main>${suggestion}<lf-staged id="copy"></lf-staged></main>`;
  mountShadowRoot(by("copy"), [...fresh(suggestion).childNodes]);
  applicationState.identify(1);
  /** @param {Map<string, object>} authored */
  const capture = (authored) =>
    applicationState.captureDocument({
      ...applicationState.peek().document,
      registry: {},
      descriptors: new Map(),
      authored,
    });
  /** @param {string | null} outcome */
  const decide = (outcome) =>
    capture(
      new Map([
        [
          "s",
          {
            tag: "lf-suggestion",
            specs: new Map(),
            positions: {},
            state: {
              decide: {
                action: "decide",
                value: null,
                detail: outcome ? { outcome } : {},
              },
            },
          },
        ],
      ]),
    );
  for (const outcome of [null, "accept", "reject", null, "accept"]) {
    readEverything();
    decide(outcome);
  }
  readEverything();
  by("s").id = "renamed";
  capture(new Map());
});

// Nodes put one inside another in a datum, in one batch, are looked under from the
// highest of them, so hearing them costs what they hold rather than its square: four
// times the nodes list about four times as many, where their square would list sixteen.
test("hearing a batch of nodes nested in a datum costs what the batch holds", () => {
  /** @param {number} n */
  const listed = (n) => {
    rowsPage(4);
    const { querySelectorAll } = Element.prototype;
    let count = 0;
    Element.prototype.querySelectorAll = function (selector) {
      const found = querySelectorAll.call(this, selector);
      count += found.length;
      return found;
    };
    try {
      let at = by("r1");
      for (let k = 0; k < n; k++) at = at.appendChild(document.createElement("span"));
      drainReading();
    } finally {
      Element.prototype.querySelectorAll = querySelectorAll;
    }
    return count;
  };
  const [small, large] = [listed(32), listed(128)];
  assert.ok(large <= 5 * small, `${small} listed for 32 nested, ${large} for 128`);
});

// A declared tree's slot can show what a slot of an undeclared tree shows, which no walk
// of the page reads, so the words of an element standing in such a tree are read afresh.
test("words a slot forwards from an undeclared stage follow a change there", () => {
  freshVocabulary(true);
  document.body.innerHTML = '<main><lf-w id="shell"></lf-w></main>';
  const inner = document.createElement("lf-staged");
  mountShadowRoot(by("shell"), [inner]);
  mountShadowRoot(inner, [
    ...fresh('<h2><slot name="forwarded"></slot></h2>').childNodes,
  ]);
  inner.append(...fresh('<slot name="a" slot="forwarded">fallback</slot>').childNodes);
  by("shell").append(
    ...fresh('<p id="first" slot="a">first</p><p slot="b">second</p>').childNodes,
  );
  const heading = /** @type {Element} */ (inner.shadowRoot?.querySelector("h2"));
  assert.equal(says(heading), "first");
  by("first").slot = "b";
  assert.equal(says(heading), "fallback", "a light child given another slot");
  const relay = /** @type {HTMLSlotElement} */ (inner.querySelector("slot"));
  relay.name = "b";
  assert.equal(says(heading), "first second", "the forwarding slot renamed");
});

// A declared stage read on the page, then carried into an undeclared stage whose slot
// its own slot now forwards from, reads its words afresh there.
test("a stage carried into an undeclared stage reads what that stage's slot forwards", () => {
  freshVocabulary(true);
  document.body.innerHTML =
    '<main><div id="carry"><lf-staged id="inner"></lf-staged></div><lf-w id="shell"></lf-w></main>';
  const outer = mountShadowRoot(by("shell"), []);
  mountShadowRoot(by("inner"), [
    ...fresh('<h2><slot name="show"></slot></h2>').childNodes,
  ]);
  by("inner").append(...fresh('<slot name="a" slot="show">fallback</slot>').childNodes);
  by("shell").append(...fresh('<span slot="a">assigned</span>').childNodes);
  const heading = /** @type {Element} */ (by("inner").shadowRoot?.querySelector("h2"));
  assert.equal(says(heading), "fallback");
  outer.append(by("carry"));
  assert.equal(says(heading), "assigned");
});

// A stage refused for bare text stops being a tree the walk enters, so what was kept of
// it goes: words read in it are read afresh, and the page's elements no longer list it.
test("a stage refused for bare text keeps nothing read in it", (t) => {
  t.mock.method(console, "error", () => {});
  freshVocabulary(true);
  document.body.innerHTML = `<main>${datum("held", '<lf-staged id="outer"></lf-staged>')}</main>`;
  const inner = document.createElement("lf-staged");
  const top = mountShadowRoot(by("outer"), [
    inner,
    ...fresh('<b id="staged">In the stage</b>').childNodes,
  ]);
  mountShadowRoot(inner, [
    ...fresh("<section><h2><slot></slot></h2></section>").childNodes,
  ]);
  inner.append(...fresh('<slot name="a">fallback</slot>').childNodes);
  by("outer").append(
    ...fresh(
      '<span id="first" slot="a">first</span><span slot="b">second</span>' +
        '<b id="light">Its own words</b>',
    ).childNodes,
  );
  const heading = /** @type {Element} */ (inner.shadowRoot?.querySelector("h2"));
  const bold = () => readingElements("b").map(({ id }) => id);
  assert.equal(says(heading), "first");
  assert.deepEqual(bold(), ["staged"]);
  top.append("bare");
  // Read before any walk meets the text, then by one that does.
  bold();
  says(by("outer"));
  by("first").slot = "b";
  assert.equal(says(heading), "fallback", "words read in the refused stage");
  assert.deepEqual(bold(), ["light"], "the page's elements");
});

// A change anywhere in a message forgets its reading, in its chrome
// too, and while the card holding it is out of the chrome.
test("a message's reading follows a change anywhere in it", () => {
  freshVocabulary(true);
  document.body.innerHTML =
    '<main><p>Page</p></main><div class="lf-chrome"><div id="card" data-lf-runtime>' +
    '<div class="lf-msg-body"><h2>Message</h2><div class="lf-ui"><lf-staged id="a">' +
    '</lf-staged></div><lf-staged id="b"></lf-staged></div></div></div>';
  const card = by("card");
  const message = card.querySelector(".lf-msg-body");
  const heading = (text) =>
    Object.assign(document.createElement("h3"), { textContent: text });
  mountShadowRoot(by("a"), [heading("In chrome")]);
  const stage = mountShadowRoot(by("b"), [heading("Before")]);
  const names = () => documentOutline(message).headings.map((h) => h.textContent);
  assert.deepEqual(names(), ["Message", "In chrome", "Before"]);
  by("a").remove();
  assert.deepEqual(names(), ["Message", "Before"], "a stage taken out of its chrome");
  card.remove();
  stage.replaceChildren(heading("After"));
  drainReading();
  document.querySelector(".lf-chrome").append(card);
  assert.deepEqual(
    names(),
    ["Message", "After"],
    "a stage redrawn while its card was out",
  );
});

// Text no reading reads, such as a key badge's digit in a widget's chrome, can change on
// every keystroke, so rewriting it keeps every reading of the page, and with it every
// reading derived from the page, such as Questions' places. A label the chrome declares
// as the page's words is read, so rewriting it still moves the page's reading.
test("rewriting text no reading reads leaves the page's reading standing", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><p>Option <span id="badge" class="lf-ui">1</span></p>' +
    '<p class="lf-ui">Chrome <span id="label" data-lf-said>Label</span></p></main>';
  const before = pageText();
  by("badge").textContent = "2";
  by("badge").firstChild.data = "3";
  assert.equal(pageText(), before, "a badge's digit rewritten");
  by("label").textContent = "Renamed";
  assert.notEqual(pageText(), before, "a declared label rewritten");
  assert.match(pageText().raw, /Renamed/);
});

// A box's placeholder fills its chrome with words and a key as the box takes focus,
// and empties it as the box leaves, so a Tab between a question's stops keeps every
// reading of the page. A declared label is read in chrome, and a paragraph taken out of
// the page's words is read where it stood, so putting either in chrome still moves the
// page's reading.
test("putting nodes in or taking them out of chrome no reading reads leaves the page's reading standing", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><p id="words">Words <em>here</em></p>' +
    '<div class="lf-ui" id="field"><span id="hint"></span></div></main>';
  const before = pageText();
  const hint = by("hint");
  hint.setAttribute("slot", "placeholder");
  const words = Object.assign(document.createElement("span"), {
    textContent: "Something else…",
  });
  hint.append(
    words,
    Object.assign(document.createElement("kbd"), { textContent: "⏎" }),
  );
  assert.equal(pageText(), before, "a placeholder filled");
  hint.removeAttribute("slot");
  hint.replaceChildren();
  assert.equal(pageText(), before, "a placeholder emptied");
  const label = Object.assign(document.createElement("span"), { textContent: "Label" });
  label.setAttribute("data-lf-said", "");
  hint.append(label);
  const labeled = pageText();
  assert.notEqual(labeled, before, "a declared label put in chrome");
  assert.match(labeled.raw, /Label/);
  const paragraph = by("words");
  paragraph.replaceChildren();
  hint.append(paragraph);
  assert.notEqual(pageText(), labeled, "a paragraph emptied into chrome");
  assert.doesNotMatch(pageText().raw, /Words/);
});

// A diff opens a comment box under a line in a section of its own chrome. A declared label
// in such chrome is read, and it may be emptied before the chrome goes.
test("chrome put among the page's words leaves its reading standing", () => {
  freshVocabulary();
  document.body.innerHTML = '<main id="page"><p>Words</p><p>here</p></main>';
  const before = pageText();
  const put = (/** @type {string} */ html) => {
    const chrome = document.createElement("section");
    chrome.className = "lf-ui";
    chrome.innerHTML = html;
    by("page").firstChild?.after(chrome);
    return chrome;
  };
  put("<button>Send</button>");
  assert.equal(pageText(), before, "chrome put between two paragraphs");
  const named = put("<span data-lf-said>Label</span>");
  assert.match(pageText().raw, /Label/);
  named.replaceChildren();
  named.remove();
  assert.doesNotMatch(pageText().raw, /Label/);
});

// A thread a widget seats beside its lines is a Leaf surface (`data-lf-runtime`), which
// no reading reads, so seating one or taking it out keeps the page's reading: a page
// whose widgets seat many threads walks its words once, not once for each seat.
test("a Leaf surface seated in the page or taken out leaves the page's reading standing", () => {
  freshVocabulary();
  document.body.innerHTML = '<main><p>Words</p><lf-w id="w"><p>Line</p></lf-w></main>';
  const reading = pageText();
  const card = Object.assign(document.createElement("div"), {
    textContent: "A thread",
  });
  card.setAttribute("data-lf-runtime", "");
  by("w").append(card);
  assert.equal(pageText(), reading, "a surface seated");
  card.remove();
  assert.equal(pageText(), reading, "a surface taken out");
  by("w").append(Object.assign(document.createElement("p"), { textContent: "More" }));
  assert.notEqual(pageText(), reading, "the page's own words still move it");
});

// The document's <head> holds no words of the page: a tab's title, the page's status
// icon and the scripts Leaf runs are written there as the page works.
test("a write to the document's head leaves the page's reading standing", () => {
  freshVocabulary();
  document.body.innerHTML = "<main><p>Words</p></main>";
  const reading = pageText();
  document.title = "A new title";
  document.head.append(document.createElement("meta"));
  assert.equal(pageText(), reading);
  document.head.querySelector("meta:last-of-type")?.remove();
});

// Text added among a declared host's children takes the place of a slot's fallback, so the
// page's words change though the text itself is chrome no reading reads.
test("unread text assigned over a slot's fallback moves the page's reading", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><lf-staged id="host" class="lf-ui"></lf-staged></main>';
  const staged = document.createElement("template");
  staged.innerHTML = "<p><slot>Fallback words</slot></p>";
  mountShadowRoot(by("host"), [...staged.content.childNodes]);
  assert.match(pageText().raw, /Fallback words/);
  by("host").append("Unread");
  assert.doesNotMatch(says(document.body), /Fallback words/);
  assert.doesNotMatch(pageText().raw, /Fallback words/);
});

// The latest value of a reading through `get`, kept as it reads again.
const following = async (/** @type {(get: any) => unknown} */ read) => {
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { Atom } = await import("/vendor/effect-ui.js");
  const seen = { latest: /** @type {unknown} */ (undefined), stop: () => {} };
  seen.stop = documentRuntime.registry.subscribe(
    Atom.make(read),
    (value) => (seen.latest = value),
    { immediate: true },
  );
  return seen;
};
// Words a shadow stage holds join the reading of what holds the stage as the stage fills,
// once the page has presented and the walk watches the stage only from then, however
// many stages fill in one script.
test("a reading of the words around shadow stages follows the stages as they fill", async () => {
  const { PAGE_PAINT_ATTRIBUTE } = await import("/runtime/base/page-paint.js");
  freshVocabulary();
  document.body.innerHTML = "<main></main>";
  document.body.setAttribute(PAGE_PAINT_ATTRIBUTE.presented, "");
  const main = /** @type {Element} */ (document.querySelector("main"));
  const words = await following((get) => passageText(get, main));
  const filling = async (/** @type {number} */ count) => {
    const hosts = Array.from({ length: count }, () =>
      document.createElement("lf-staged"),
    );
    main.append(...hosts);
    for (const host of hosts) {
      const staged = document.createElement("p");
      staged.textContent = "Staged words";
      mountShadowRoot(host, [staged]);
    }
    await heard();
    return String(words.latest).match(/Staged words/g)?.length ?? 0;
  };
  try {
    assert.equal(await filling(4), 4);
    assert.equal(await filling(32), 36);
  } finally {
    words.stop();
    document.body.removeAttribute(PAGE_PAINT_ATTRIBUTE.presented);
    document.body.innerHTML = "";
  }
});

// A popover's words count from below the element read, and so do those a slot shows in it.
test("a popover read alone says what its widget's slot shows", () => {
  freshVocabulary();
  document.body.innerHTML =
    '<main><div id="pop" popover>Own <lf-staged id="host"></lf-staged></div></main>';
  mountShadowRoot(by("host"), [...fresh("<p><slot></slot></p>").childNodes]);
  by("host").append(...fresh("<b>slotted</b>").childNodes);
  assert.equal(says(by("pop")), "Own slotted");
});

// The part a reading names over a node follows what the page's filings read: a heading
// put before it, an id an element comes with, a name given to a container, and a
// heading a widget draws among what it draws. What Leaf generates in the page names no
// part.
test("the part over a node follows the headings, ids and names a script or a widget puts on the page", async () => {
  const { partOver } = await import("/runtime/records/thread/placement.js");
  freshVocabulary();
  registry["lf-drawing"] = { content: "empty" };
  document.body.innerHTML = `<main><section id="s"><h2>Head</h2><p id="p">Words.</p>
    <lf-drawing id="d"><div id="row">A row</div></lf-drawing></section></main>`;
  const section = /** @type {Element} */ (document.getElementById("s"));
  const p = /** @type {Element} */ (document.getElementById("p"));
  const drawing = /** @type {Element} */ (document.getElementById("d"));
  const row = /** @type {Element} */ (document.getElementById("row"));
  const name = (/** @type {Element | null} */ part) =>
    part
      ? `${part.localName}:${part.getAttribute("aria-label") ?? part.textContent?.trim()}`
      : null;
  const overP = await following((get) => name(partOver(get, p)));
  const overRow = await following((get) => name(partOver(get, row)));
  try {
    await heard();
    assert.equal(overP.latest, "h2:Head");
    // Leaf's own generated words, with an id of Leaf's, head nothing.
    const generated = Object.assign(document.createElement("h3"), {
      className: "lf-ui",
      id: "lf-generated",
      textContent: "Leaf's",
    });
    section.insertBefore(generated, p);
    await heard();
    assert.equal(overP.latest, "h2:Head");
    generated.remove();
    // A heading a script puts before the paragraph heads it.
    const sub = Object.assign(document.createElement("h3"), { textContent: "Sub" });
    section.insertBefore(sub, p);
    await heard();
    assert.equal(overP.latest, "h3:Sub");
    // A heading the widget draws before its row heads the row.
    const drawn = Object.assign(document.createElement("h4"), { textContent: "Drawn" });
    drawing.prepend(drawn);
    await heard();
    assert.equal(overRow.latest, "h4:Drawn");
    // A container the paragraph moves into, given a name, is the part that holds it.
    const box = document.createElement("div");
    box.id = "box";
    section.append(box);
    box.append(p);
    box.setAttribute("aria-label", "Inner box");
    await heard();
    assert.equal(overP.latest, "div:Inner box");
  } finally {
    overP.stop();
    overRow.stop();
    delete registry["lf-drawing"];
    document.body.innerHTML = "";
  }
});

// A thread's view draws a message's widget in one of Leaf's surfaces, where the walk
// tells no ids, and the widget's place draws its `<tag>` anew as it switches views. A
// reading that looks the widget up by id within the thread follows the element the
// thread holds now, through what the walk tells of the message's body, and nothing that
// keeps a record of the page's words hears the swap.
test("a lookup within a thread's view follows an element bearing its id swapped in", async () => {
  const { Effect, Layer, Stream } = await import("/vendor/effect-ui.js");
  freshVocabulary();
  document.body.innerHTML =
    '<main><p id="p">Words</p></main>' +
    '<div class="lf-chrome"><section id="thread" class="lf-page-thread">' +
    '<div class="lf-msg-body"><p>Who should run it?</p>' +
    '<lf-w id="ask">Loading</lf-w></div></section></div>';
  const thread = /** @type {Element} */ (by("thread"));
  /** @type {unknown[]} */
  const told = [];
  const { openLayer } = await import("./open-layer.mjs");
  const { close } = openLayer(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const walk = yield* PageWalk;
        yield* Stream.runForEach(walk.changes, (change) =>
          Effect.sync(() => told.push(change)),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
      }),
    ),
    boot.context,
  );
  const reading = pageText();
  const asked = await following((get) => elementByIdWith(get, "ask", thread));
  try {
    await heard();
    const loading = by("ask");
    assert.equal(asked.latest, loading);
    told.length = 0;
    const drawn = Object.assign(document.createElement("lf-w"), {
      id: "ask",
      textContent: "Drawn",
    });
    /** @type {Element} */ (loading).replaceWith(drawn);
    await heard();
    assert.equal(asked.latest, drawn, "the lookup still names the element swapped out");
    assert.deepEqual(told, [], "a record of the page's words heard the swap");
    assert.equal(pageText(), reading);
  } finally {
    asked.stop();
    close();
    document.body.innerHTML = "";
  }
});

// Questions asks what stands over each item it lists, on each presentation.
test("asking what stands over many lines of one part reads none of its words again", () => {
  freshVocabulary();
  const lines = Array.from({ length: 64 }, (_, i) => `<p id="l${i}">Line ${i}</p>`);
  document.body.innerHTML =
    "<main><h1>Title</h1>" + datum("doc", "<h2>Part</h2>" + lines.join("")) + "</main>";
  const heading = document.querySelector("h2");
  documentOutline(document.body);
  let read = 0;
  const getter = Object.getOwnPropertyDescriptor(CharacterData.prototype, "data");
  assert.ok(getter?.get);
  Object.defineProperty(CharacterData.prototype, "data", {
    ...getter,
    get() {
      read += 1;
      return getter.get?.call(this);
    },
  });
  try {
    for (const i of lines.keys())
      assert.equal(partOver(readAtom, by(`l${i}`)), heading, `line ${i}`);
  } finally {
    Object.defineProperty(CharacterData.prototype, "data", getter);
  }
  assert.equal(read, 0);
});
