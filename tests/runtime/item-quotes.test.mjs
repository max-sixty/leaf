/* Which words a quote anchored in a widget's data is captured against and found again
   in: its datum's own (`pageText(datum)`), read alone with the datum's edges as the
   reading's ends. A page grows large through its widgets' data, so finding such a quote
   costs what its datum holds, and the edge of the datum is the edge of its context on
   both sides of the round trip.

   The datum is a block of a widget's projection (`data-lf-projection`, `data-lf-item`)
   standing between prose paragraphs, which share no fence with it. Its widget is
   `<lf-w>`, whose tag declares bound data, so the data it draws are its own. */

import assert from "node:assert/strict";
import { seatWidgets } from "./test-widgets.mjs";
import test from "node:test";
import { useBoot } from "./boot.mjs";

import {
  aimTargetAt,
  anchorForRange,
  captured,
  itemLabel,
  resolveAnchor,
  withShown,
} from "/runtime/readings/anchor-resolution.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { findQuote, pageText, readingParts } from "/runtime/readings/passages.js";
import { registry } from "/runtime/state/registry.js";
import { mountShadowRoot } from "/runtime/shadow-root.js";

useBoot();

Object.assign(registry, {
  "lf-w": { inputs: { text: { contract: "text-document", source: "source" } } },
});

/** @param {string} lines the datum's rows, as markup */
const page = (lines, prose = "<p>Words before the data</p>") => {
  document.body.innerHTML =
    `<main>${prose}<lf-w id="w"><div id="doc" data-lf-projection ` +
    `data-lf-item="doc">${lines}</div></lf-w><p>Words after the data</p></main>`;
  seatWidgets(document.querySelectorAll("lf-w"));
  return document.querySelector("#doc");
};

const selecting = (node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  return range;
};

// A line a document holds twice, at its top and at its foot, has nothing beside it on
// one side within the document. Read against the page's whole reading, that empty side
// met the prose around the document, so no copy confirmed it and the comment detached.
test("a line a datum holds twice is found at the copy the user selected", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-edges" } });
  const datum = page("<p>Repeated line</p><p>Middle line</p><p>Repeated line</p>");
  const [top, , foot] = [...datum.querySelectorAll("p")].map((p) => p.firstChild);
  for (const [copy, line] of [
    ["top", top],
    ["foot", foot],
  ]) {
    const anchor = anchorForRange(selecting(line));
    assert.equal(anchor?.detached, undefined, `the ${copy} copy keeps its place`);
    assert.equal(anchor?.item, "doc");
    const resolved = resolveAnchor(anchor);
    assert.equal(resolved?.kind, "passage");
    assert.equal(resolved.status, "exact");
    assert.deepEqual(
      resolved.segments.map(({ node, start, end }) => [node, start, end]),
      [[line, 0, line.data.length]],
      `the ${copy} copy is the one found`,
    );
  }
});

// The same line in the prose beside the datum, with the same neighbors, is no
// candidate: a datum's quote stands in its datum.
test("a datum's quote is never found outside its datum", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-within" } });
  const datum = page("<p>Shared line</p>", "<p>Shared line</p>");
  const resolved = resolveAnchor({
    element: "w",
    item: "doc",
    quote: "Shared line",
  });
  assert.equal(resolved?.kind, "passage");
  assert.equal(resolved.segments[0]?.node, datum.querySelector("p").firstChild);
});

// An agent's quote names words, not the datum that draws them: the one copy the
// section's data shows is its passage, an open copy over one a closed box hides, as a
// document's preview over its Source tab, and two open copies leave it on its section.
// A selection's quote, which keeps its neighbors, stands in the words around the data.
test("a quote naming no datum stands in the one datum its section shows", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-unnamed" } });
  document.body.innerHTML =
    '<main><p>Words before the data</p><lf-w id="w"><details><summary>Source</summary>' +
    '<div data-lf-projection data-lf-item="source"><p>Shared line</p></div>' +
    "</details></lf-w></main>";
  seatWidgets(document.querySelectorAll("lf-w"));
  const hidden = document.querySelector('[data-lf-item="source"]');
  const quote = { element: "w", quote: "Shared line" };
  const foundIn = (datum, copy) => {
    const resolved = resolveAnchor(quote);
    assert.equal(resolved?.kind, "passage", copy);
    assert.equal(resolved.datumElement, datum, copy);
    assert.equal(resolved.segments[0]?.node, datum.querySelector("p").firstChild, copy);
  };
  foundIn(hidden, "the only copy, behind a closed box");
  assert.equal(
    resolveAnchor({ ...quote, prefix: "Words before the data", suffix: "" })?.kind,
    "element",
    "a selection's quote is no datum's",
  );
  hidden
    .closest("details")
    .insertAdjacentHTML(
      "beforebegin",
      '<div data-lf-projection data-lf-item="preview"><p>Shared line</p></div>',
    );
  const open = document.querySelector('[data-lf-item="preview"]');
  foundIn(open, "an open copy beside the hidden one");
  open.insertAdjacentHTML(
    "afterend",
    '<div data-lf-projection data-lf-item="again"><p>Shared line</p></div>',
  );
  const twice = resolveAnchor(quote);
  assert.equal(twice?.kind, "element");
  assert.equal(twice.status, "fallback");
});

// A widget's generated view switcher (`[data-lf-gen][data-lf-views]`, as a Markdown
// document's Preview and Source tabs) draws one text twice. A quote naming no datum
// resolves in the holder's first view even when an outer tab hides the document or Source
// is open, falls back to the section for text only Source shows, and leaves an explicit
// `item: "source"` anchor intact.
test("a quote naming no datum in a generated view switcher stays on its first view", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-generated-views" } });
  document.body.innerHTML =
    '<main><lf-tabs id="parts" data-lf-views="">' +
    '<lf-tab id="part-essay" data-lf-view="" hidden="">' +
    '<lf-w id="essay-doc">' +
    '<lf-tabs id="lf-views-essay-doc" data-lf-gen="1" data-lf-views="" data-lf-view-members="lf-tab">' +
    '<div role="tablist"></div>' +
    '<lf-tab id="essay-doc--preview" data-lf-view="">' +
    '<div data-lf-projection data-lf-item="preview"><p>Shared line with code.</p></div>' +
    "</lf-tab>" +
    '<lf-tab id="essay-doc--source" data-lf-view="" hidden="">' +
    '<pre data-lf-projection data-lf-item="source">Shared line with `code`.\nShared line with code.</pre>' +
    "</lf-tab>" +
    "</lf-tabs></lf-w></lf-tab></lf-tabs></main>";
  seatWidgets(document.querySelectorAll("lf-w"));
  const preview = document.querySelector('[data-lf-item="preview"]');
  const source = document.querySelector('[data-lf-item="source"]');
  const previewTab = document.querySelector("#essay-doc--preview");
  const sourceTab = document.querySelector("#essay-doc--source");

  const resolved = resolveAnchor({
    element: "essay-doc",
    quote: "Shared line with code.",
  });
  assert.equal(
    resolved?.kind,
    "passage",
    "outer closed part still resolves to preview",
  );
  assert.equal(resolved.datumElement, preview);

  // Raw Markdown syntax that matches only Source must fall back to the section instead of
  // binding to Source and flipping the document out of Preview.
  const rawOnly = resolveAnchor({
    element: "essay-doc",
    quote: "Shared line with `code`.",
  });
  assert.equal(rawOnly?.kind, "element");
  assert.equal(rawOnly.status, "fallback");

  // Even when Source is currently open and Preview hidden, an unnamed quote still names
  // the primary reading rather than pinning to Source.
  previewTab.setAttribute("hidden", "");
  sourceTab.removeAttribute("hidden");
  const whileOnSource = resolveAnchor({
    element: "essay-doc",
    quote: "Shared line with code.",
  });
  assert.equal(whileOnSource?.kind, "passage");
  assert.equal(whileOnSource.datumElement, preview);

  // An anchor that explicitly names `item: "source"` still resolves to Source.
  const explicitSource = resolveAnchor({
    element: "essay-doc",
    item: "source",
    quote: "Shared line with `code`.",
  });
  assert.equal(explicitSource?.kind, "passage");
  assert.equal(explicitSource.datumElement, source);
});

// How many times `read` asks a text node outside `datum` for its words.
/** @param {Element} datum @param {() => void} read */
const readsOutside = (datum, read) => {
  let owner = Text.prototype;
  while (!Object.getOwnPropertyDescriptor(owner, "data"))
    owner = Object.getPrototypeOf(owner);
  const data = Object.getOwnPropertyDescriptor(owner, "data");
  let outside = 0;
  Object.defineProperty(owner, "data", {
    ...data,
    get() {
      if (!datum.contains(this)) outside += 1;
      return data.get.call(this);
    },
  });
  try {
    read();
  } finally {
    Object.defineProperty(owner, "data", data);
  }
  return outside;
};

// Resolution reads the datum's words and none of the page's others: four thousand
// paragraphs beside the datum leave their text unread.
test("finding a datum's quote reads no words outside the datum", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-reads" } });
  const prose = Array.from({ length: 4096 }, (_, i) => `<p>Paragraph ${i}</p>`);
  const datum = page("<p>Alpha</p><p>Beta</p>", prose.join(""));
  const outside = readsOutside(datum, () => {
    const resolved = resolveAnchor({
      element: "w",
      item: "doc",
      quote: "Beta",
    });
    assert.equal(resolved?.kind, "passage");
  });
  assert.equal(outside, 0, `${outside} text nodes outside the datum read`);
});

// Capturing a selection inside the datum, as a triple click on one of its lines makes,
// reads the datum's words alone too, once the page's words have been read.
test("capturing a selection inside a datum reads no words outside the datum", () => {
  Object.assign(registry, { $layer: { identity: "datum-capture-reads" } });
  const prose = Array.from({ length: 4096 }, (_, i) => `<p>Paragraph ${i}</p>`);
  const datum = page("<p>Alpha</p><p>Beta</p>", prose.join(""));
  const line = datum.querySelectorAll("p")[1].firstChild;
  pageText();
  const outside = readsOutside(datum, () => {
    assert.equal(anchorForRange(selecting(line))?.quote, "Beta");
  });
  assert.equal(outside, 0, `${outside} text nodes outside the datum read`);
});

// A drag from the end of the paragraph before a datum into its first line also holds the
// newline between them, which is neither's word: the passage is the line, on the datum.
test("a selection from the space before a datum into its line is captured on the datum", () => {
  Object.assign(registry, { $layer: { identity: "datum-capture-space" } });
  const datum = page(
    "<p>Alpha line</p><p>Beta line</p>",
    "<p>Words before the data</p>\n",
  );
  const space = datum.parentElement.previousSibling;
  assert.equal(space.data, "\n");
  const range = document.createRange();
  range.setStart(space, 0);
  range.setEnd(datum.querySelector("p").firstChild, 5);
  const anchor = anchorForRange(range);
  assert.equal(anchor?.item, "doc");
  assert.equal(anchor?.quote, "Alpha");
  assert.equal(resolveAnchor(anchor)?.status, "exact");
});

// A widget's data drawn as lines, each a datum of its own, as a diff draws its lines.
/** @param {string[]} lines */
const linesPage = (lines) => {
  document.body.innerHTML =
    '<main><p>Words before the data</p><lf-w id="w">' +
    lines
      .map(
        (line, at) => `<div data-lf-projection data-lf-item="${at + 1}">${line}</div>`,
      )
      .join("") +
    "</lf-w><p>Words after the data</p></main>";
  seatWidgets(document.querySelectorAll("lf-w"));
  return lines.map(
    (_, at) =>
      /** @type {Text} */ (
        document.querySelector(`[data-lf-item="${at + 1}"]`)?.firstChild
      ),
  );
};
/** @param {Text} from @param {number} start @param {Text} to @param {number} end */
const spanning = (from, start, to, end) => {
  const range = document.createRange();
  range.setStart(from, start);
  range.setEnd(to, end);
  return range;
};
/** @param {import("/runtime/readings/passages.js").Segment[] | undefined} segments */
const words = (segments) =>
  segments?.map(({ node, start, end }) => node.data.slice(start, end));

// A selection across two of a widget's data names both and is found again, and
// retains its shown.label once the second datum leaves the DOM.
test("a selection across two of a widget's data names both and is found again", () => {
  Object.assign(registry, { $layer: { identity: "datum-run" } });
  const [first, second] = linesPage([
    "Text must reach a reader who has only",
    "that text and the files it points to.",
  ]);
  const rows = [...document.querySelectorAll("[data-lf-item]")];
  rows[0].setAttribute("data-lf-item-label", "Service api");
  rows[1].setAttribute("data-lf-item-label", "Service worker");
  const range = spanning(
    first,
    first.data.indexOf("reach"),
    second,
    "that text".length,
  );
  const anchor = withShown(readAtom, anchorForRange(range));
  assert.equal(anchor?.detached, undefined);
  assert.equal(anchor?.item, "2");
  assert.equal(anchor?.from, "1");
  assert.equal(anchor?.quote, "reach a reader who has only that text");
  assert.equal(anchor?.shown?.label, "Service api – Service worker");
  const resolved = resolveAnchor(anchor);
  assert.equal(resolved?.kind, "passage");
  assert.equal(resolved.status, "exact");
  assert.deepEqual(words(resolved.segments), [
    "reach a reader who has only",
    "that text",
  ]);
  // Removing the second row preserves the captured two-row label via anchor.shown.label.
  rows[1].remove();
  assert.equal(itemLabel(readAtom, anchor), "Service api – Service worker");
});

// Words a line says once more after a copy of them that ends on the next line are told
// apart by the words around each copy, read across both lines.
test("a passage across data whose words repeat is found where it was selected", () => {
  Object.assign(registry, { $layer: { identity: "datum-run-repeats" } });
  const [first, second] = linesPage(["one two. one", "two. end"]);
  const anchor = anchorForRange(spanning(first, 9, second, 4));
  assert.equal(anchor?.detached, undefined);
  assert.equal(anchor?.quote, "one two.");
  const resolved = resolveAnchor(anchor);
  assert.equal(resolved?.kind, "passage");
  assert.deepEqual(
    resolved.segments.map(({ node, start, end }) => [node, start, end]),
    [
      [first, 9, 12],
      [second, 0, 4],
    ],
  );
});

// A widget marks the units a reader names in its datum (`data-lf-passage`), as a
// rendered document's paragraphs and tables. Pointing at a word of one names its words
// whole, as selecting them would: the copy pointed at, where the datum holds a paragraph
// twice, and a table whole from any of its cells, which its comment stands at rather
// than at its first cell. A marked picture, which has no words, leaves the pointer on
// the datum.
test("pointing in a datum names the passage its widget marks there, by its words", () => {
  Object.assign(registry, { $layer: { identity: "datum-passage-aim" } });
  const datum = page(
    "<p data-lf-passage>Repeated <b>line</b></p>" +
      "<table data-lf-passage><tr><td><b>Full</b> <i>name</i></td><td>Value</td></tr></table>" +
      '<p data-lf-passage>Repeated <b>line</b></p><img data-lf-passage alt="A chart">',
  );
  const [top, table, foot, picture] = datum.children;
  for (const [copy, paragraph] of [
    ["top", top],
    ["foot", foot],
  ]) {
    const target = captured(aimTargetAt(paragraph.querySelector("b").firstChild));
    assert.equal(target?.element, paragraph, `the ${copy} copy is the target`);
    assert.equal(target.anchor.item, "doc");
    assert.equal(target.anchor.quote, "Repeated line");
    const resolved = resolveAnchor(target.anchor);
    assert.equal(resolved?.status, "exact");
    assert.equal(resolved.segments[0]?.node, paragraph.firstChild, `the ${copy} copy`);
  }
  const cell = captured(aimTargetAt(table.querySelectorAll("td")[1].firstChild));
  assert.equal(cell?.element, table);
  assert.equal(cell.anchor.quote, "Full name Value");
  assert.equal(resolveAnchor(cell.anchor)?.place, table);
  const pictured = aimTargetAt(picture);
  assert.equal(pictured?.element, datum);
  assert.deepEqual(pictured.anchor, { element: "w", item: "doc" });
});

// Words on both sides of a datum's edge name no one passage anything finds again.
test("a selection across a datum's edge is captured detached", () => {
  Object.assign(registry, { $layer: { identity: "datum-capture-across" } });
  const datum = page("<p>Alpha line</p>");
  const range = document.createRange();
  range.setStart(document.querySelector("main > p").firstChild, 6);
  range.setEnd(datum.querySelector("p").firstChild, 5);
  const anchor = anchorForRange(range);
  assert.equal(anchor?.item, undefined);
  assert.equal(anchor?.detached, true);
  assert.match(anchor?.quote ?? "", /before the data.*Alpha/);
});

// A word a datum holds on every line is captured by the words beside the copy the user
// selected, and the other copies are told apart by the letter beside each, read from the
// datum's reading: no copy's neighboring words are read unless its letters match, and
// the selected copy's read the lines in the 4,096 characters around it. Read word by
// word, the 2,000 copies read every line of the datum. Reading the datum itself walks
// each of its lines once, as any reading of it does.
test("telling a word's copies in a datum apart reads the words beside only the copies that could match", () => {
  Object.assign(registry, { $layer: { identity: "datum-capture-copies" } });
  const lines = Array.from({ length: 2000 }, (_, i) => `<p>x${i} needle y${i}</p>`);
  const datum = page(lines.join(""));
  const line = datum.querySelectorAll("p")[1000].firstChild;
  const range = document.createRange();
  range.setStart(line, line.data.indexOf("needle"));
  range.setEnd(line, line.data.indexOf("needle") + "needle".length);
  const anchor = anchorForRange(range);
  assert.equal(anchor?.detached, undefined);
  assert.equal(anchor?.quote, "needle");
  assert.equal(resolveAnchor(anchor)?.segments[0]?.node, line);
  const reading = pageText(datum);
  const read = readsOutside(document.createElement("div"), () => {
    const [found] = findQuote(reading, "needle", anchor, datum);
    assert.equal(found?.node, line);
  });
  assert.ok(read < lines.length / 4, `${read} text nodes read for 2,000 copies`);
});

// A datum inside a widget's shadow tree reads the words its slot shows, which stand
// outside it, the host's own children. A copy of its quote there is no copy in the datum,
// so the datum's one copy is still the quote's.
test("a datum's quote counts no copy among the words its slot shows from outside it", () => {
  Object.assign(registry, {
    "lf-slotted-datum": {
      shadow: true,
    },
    $layer: { identity: "datum-quote-slot" },
  });
  document.body.innerHTML =
    '<main><lf-w id="w"><lf-slotted-datum><p>MARK two</p></lf-slotted-datum></lf-w></main>';
  seatWidgets(document.querySelectorAll("lf-w"));
  const host = /** @type {HTMLElement} */ (document.querySelector("lf-slotted-datum"));
  const tree = document.createElement("template");
  tree.innerHTML =
    '<div data-lf-projection data-lf-item="doc"><p>MARK one</p><slot></slot></div>';
  const light = host.innerHTML;
  mountShadowRoot(host, [...tree.content.childNodes]);
  host.innerHTML = light;
  const datum = /** @type {Element} */ (
    host.shadowRoot?.querySelector("[data-lf-item]")
  );
  assert.ok(readingParts().includes(datum));
  assert.match(pageText(datum).raw, /MARK one.*MARK two/s);
  const [first] = findQuote(pageText(datum), "MARK", {}, datum);
  assert.equal(first?.node, datum.querySelector("p")?.firstChild);
});

// A selection across data names its ends by their keys, so where one end's row has an
// empty key there is no range to name, and the words stand detached, whichever end it is.
test("a selection between a row with no key and a keyed row stands detached", () => {
  Object.assign(registry, { $layer: { identity: "datum-quote-unkeyed" } });
  const rows = {
    unkeyed: '<div data-lf-projection data-lf-item="">Unkeyed row</div>',
    keyed: '<div data-lf-projection data-lf-item="b">Keyed row</div>',
  };
  for (const order of [
    ["unkeyed", "keyed"],
    ["keyed", "unkeyed"],
  ]) {
    document.body.innerHTML =
      '<main><p>Words before the data</p><lf-w id="w">' +
      order.map((row) => rows[row]).join("") +
      "</lf-w><p>Words after the data</p></main>";
    seatWidgets(document.querySelectorAll("lf-w"));
    const [from, to] = document.querySelectorAll("[data-lf-item]");
    const range = document.createRange();
    range.setStart(from.firstChild, 0);
    range.setEnd(to.firstChild, to.firstChild.data.length);
    const anchor = anchorForRange(range);
    assert.deepEqual(
      [anchor?.detached, anchor?.item, anchor?.from],
      [true, undefined, undefined],
      order.join(" then "),
    );
  }
});

test("words on both sides of a datum are no one quote, whether or not it holds words", () => {
  for (const inner of ["", "Alpha"]) {
    const datum = page(inner);
    const across = () => findQuote(pageText(), "data Words after", {}).length;
    assert.equal(across(), 0, `a datum holding ${JSON.stringify(inner)}`);
    datum.remove();
    assert.equal(across(), 2, "the datum gone");
  }
});
