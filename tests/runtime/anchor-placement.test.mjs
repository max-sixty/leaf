/* Placement against a fresh resolution, through seeded runs of the changes a page's
   scripts make: words written, taken out and put back, a second copy written, a fence
   made or taken away, ids swapped and renamed, text wrapped in a section of its own,
   moved to another or replaced by the same words, and a declared shadow stage replaced
   by another holding the same ids, filled in place or before it is put there. After
   each change, in the task that made it as well as after the walk tells it, on
   pages with threads and on pages holding only a draft, every thread's placement, the
   draft's and a saved draft's, stands
   where a resolution of its anchor read afresh puts it: placement hears each change as
   the walk tells it, and a reader in the task that made one drains the walk first
   (records/thread/anchor-placement.js, `hear`), and a reading that follows placement
   through `get` reads it again after the script that placed it again.
   A fresh resolution names the quote
   with a space before it, which the page's index of quotes doesn't keep, so it reads
   the page by a pass of its own (readings/quote-search.js, `copiesOf`). */
// Stages watched as the page's are, which the page's walk hears inside.
import "/runtime/stage-integration.js";
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";

import {
  AnchorPlacement,
  hearPlacements,
} from "/runtime/records/thread/anchor-placement.js";
import { Atom, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  resolveAnchor,
  setAnchoringReady,
} from "/runtime/readings/anchor-resolution.js";
import { pageText, spanIn } from "/runtime/readings/passages.js";
import { neighbourhood } from "/runtime/readings/segment-text.js";
import { registry } from "/runtime/state/registry.js";
import { shadowStage } from "/runtime/dom/shadow-stage.js";

import { random } from "./seeded.mjs";

const STAGED = '<p id="s4">Mu nu shared phrase xi.</p>';
const PAGE =
  '<main id="all"><section id="s1"><p>First alpha beta gamma. <span>The shared ' +
  'phrase here.</span></p></section><section id="s2"><p>Second shared phrase. ' +
  'Delta <span>epsilon zeta</span> eta.</p></section><section id="s3"><p>Theta alpha ' +
  `beta iota.</p><p>Kappa shared phrase lambda.</p></section><lf-staged>${STAGED}` +
  "</lf-staged></main>";
// The same page with a paragraph of words no quote holds opening and closing each
// section, so a change there or in the middle of a long block is judged by the words
// around it alone (readings/quote-search.js, `lands`), where on the page above nearly
// every change reads the whole page.
const FILLER =
  "<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod " +
  "tempor incididunt ut labore et dolore magna aliqua.</p>";
const PADDED = PAGE.replace(/(<section id="s\d">)/g, `$1${FILLER}`).replace(
  /<\/section>/g,
  `${FILLER}</section>`,
);
const WORDS = ["alpha", "beta", "shared", "phrase", "zeta", "x", " ", "."];
const IDS = ["s1", "s2", "s3", "s4", "all", "x"];

/** @param {{section: string, quote?: string, prefix?: string, suffix?: string}} anchor */
const fresh = (anchor) =>
  resolveAnchor(anchor.quote ? { ...anchor, quote: ` ${anchor.quote}` } : anchor);
/** @param {any} found */
const where = (found) =>
  found?.kind === "passage"
    ? found.segments.map(
        (
          /** @type {{node: Text, start: number, end: number}} */ { node, start, end },
        ) => [node, start, end],
      )
    : found?.kind === "element"
      ? found.element
      : null;
// The page, with its stage holding its words in a declared shadow tree.
const loadPage = (page = PAGE) => {
  document.body.innerHTML = page;
  stage(/** @type {Element} */ (document.querySelector("lf-staged")));
};
/** @param {Element} host */
const stage = (host) => shadowStage(host, [...host.childNodes]);
/** A placement of the test's own over the page's walk, as the page's is built
 *  (`AnchorPlacement`), what it tells to `hear`, and how to let it go.
 *  @param {(placed: any) => void} [hear] */
const placementOver = (hear = () => {}) => {
  const close = provideDocumentLayer(
    document,
    hearPlacements("test", hear).pipe(Layer.provideMerge(AnchorPlacement.layer)),
  );
  return { placement: getService(AnchorPlacement), close };
};

test("placement stands where a fresh resolution does, after every change", async () => {
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    $layer: { generation: "placement-seeded" },
  });
  // Seven runs on the page, and four on the padded page.
  for (let run = 1; run <= 11; run++) {
    const seed = run > 7 ? run - 7 : run;
    const page = run > 7 ? PADDED : PAGE;
    const load = () => loadPage(page);
    const next = random(seed);
    /** @template T @param {readonly T[]} list @returns {T} */
    const pick = (list) => /** @type {T} */ (list[Math.floor(next() * list.length)]);
    load();
    setAnchoringReady(true);
    // One anchor told from its other copy by its context, as a capture writes it.
    const reading = pageText();
    const second = [...reading.raw.matchAll(/alpha beta/g)][1]?.index ?? 0;
    const anchors = [
      { section: "s1", quote: "alpha beta" },
      { section: "s2", quote: "shared phrase" },
      {
        section: "all",
        quote: "alpha beta",
        prefix: neighbourhood(reading, second, 12, true),
        suffix: neighbourhood(reading, second + "alpha beta".length, 12, false),
      },
      { section: "s2", quote: "Delta epsilon zeta eta" },
      { section: "s3", quote: "shared phrase lambda" },
      { section: "all", quote: "gamma. The shared" },
      { section: "s4", quote: "shared phrase" },
      { section: "s4" },
    ];
    // The draft a user opened on a passage, which no thread names yet, and a comment
    // they saved and haven't sent.
    const drafted = { section: "s3", quote: "Theta alpha beta" };
    const saved = { section: "s2", quote: "Second shared phrase" };
    assert.ok(spanIn(reading, fresh(anchors[2]).segments)[0] > 0, "the second copy");
    // The last runs hold only the draft, as a page before its first thread does.
    const threads = (seed > 5 ? [] : anchors).map((anchor, at) => ({
      id: `t${at}`,
      key: `t${at}`,
      anchor,
      msgs: [],
      resolved: false,
      root: {},
    }));
    // It hears the walk as the page's placement does.
    const { placement, close: unheard } = placementOver();
    placement.read({
      threads,
      draft: { open: true, anchor: drafted, about: null, drawing: null },
      actionAnchor: null,
      saved: [{ context: "kept", anchor: saved }],
    });
    const texts = () => {
      const found = [];
      for (const root of [
        document.body,
        document.querySelector("lf-staged")?.shadowRoot,
      ])
        if (root) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let text = walker.nextNode(); text; text = walker.nextNode())
            found.push(text);
        }
      return /** @type {Text[]} */ (found);
    };
    const elements = () => [...document.querySelectorAll("main, section, p, span")];
    const changes = {
      write() {
        const text = pick(texts());
        text.insertData(Math.floor(next() * (text.data.length + 1)), pick(WORDS));
      },
      cut() {
        const text = pick(texts());
        const at = Math.floor(next() * text.data.length);
        text.deleteData(at, 1 + Math.floor(next() * 6));
      },
      again() {
        pick([...document.querySelectorAll("p")]).append(
          ` ${pick(anchors).quote ?? ""}`,
        );
      },
      restore() {
        if (next() < 0.5) load();
        else {
          const text = pick(texts());
          text.data = text.data.replace(/x/g, "");
        }
      },
      fence() {
        const span = document.querySelector("span");
        if (span?.isContentEditable) span.removeAttribute("contenteditable");
        else span?.setAttribute("contenteditable", "true");
      },
      swap() {
        const [a, b] = [pick(elements()), pick(elements())];
        const id = a.id;
        a.id = b.id;
        b.id = id;
      },
      rename() {
        pick(elements()).id = pick(IDS);
      },
      wrap() {
        const text = pick(texts());
        const span = Object.assign(document.createElement("span"), { id: pick(IDS) });
        text.replaceWith(span);
        span.append(text);
      },
      move() {
        pick([...document.querySelectorAll("p")]).append(pick(texts()));
      },
      replace() {
        const text = pick(texts());
        text.replaceWith(document.createTextNode(text.data));
      },
      restage() {
        const old = document.querySelector("lf-staged");
        const host = document.createElement("lf-staged");
        host.innerHTML = STAGED;
        // Filled before it is put in place, and read in between, or filled in place.
        const early = next() < 0.5;
        if (early) {
          stage(host);
          placement.pendingAt(readAtom);
        }
        if (old) old.replaceWith(host);
        else document.querySelector("main")?.append(host);
        if (!early) stage(host);
      },
    };
    const kinds = Object.keys(changes);
    const placedNow = (get = readAtom) => ({
      threads: threads.map((thread) => where(placement.placedAt(get, thread.id))),
      draft: where(placement.pendingAt(get)),
      saved: where(placement.savedAt(get, "kept")),
    });
    // A reading that follows placement through `get`, as a view drawing it does, which
    // hears placement settle after the script that settled it, a saved draft's placement
    // included.
    const followed = Atom.make(placedNow);
    const unfollow = documentRuntime.registry.subscribe(followed, () => {});
    for (let step = 0; step < 400; step++) {
      const kind = /** @type {keyof typeof changes} */ (pick(kinds));
      changes[kind]();
      // Read in the task that made the change, or after the walk told it.
      if (next() < 0.5) await new Promise((done) => setTimeout(done, 0));
      for (const [at, thread] of threads.entries())
        assert.deepEqual(
          where(placement.placedAt(readAtom, thread.id)),
          where(fresh(anchors[at] ?? thread.anchor)),
          `run ${run}, step ${step} (${kind}), thread ${at}`,
        );
      assert.deepEqual(
        where(placement.savedAt(readAtom, "kept")),
        where(fresh(saved)),
        `run ${run}, step ${step} (${kind}), the saved draft`,
      );
      assert.deepEqual(
        where(placement.pendingAt(readAtom)),
        where(fresh(drafted)),
        `run ${run}, step ${step} (${kind}), the draft`,
      );
      await Promise.resolve();
      assert.deepEqual(
        documentRuntime.registry.get(followed),
        placedNow(),
        `run ${run}, step ${step} (${kind}), a reading that follows placement`,
      );
    }
    unfollow();
    unheard();
  }
  document.body.replaceChildren();
});

test("placement keeps a range over a passage's words, a thread's and the draft's", () => {
  // The anchor paint marks a passage from its `ranges`, a thread's and the draft's
  // alike. A reading that moves nothing keeps the ranges it had, so the paint keeps
  // the highlights and the index it built of them. A browser also moves a live range
  // with words written ahead of it, which this document doesn't
  // (test_render_anchors.py holds that for a thread's mark).
  document.body.innerHTML =
    '<main><p id="a">The nightly export keeps one file per tenant.</p>' +
    '<p id="b">Both exports run side by side each morning.</p></main>';
  setAnchoringReady(true);
  const { placement, close: unheard } = placementOver();
  const thread = {
    id: "t",
    key: "t",
    anchor: { section: "a", quote: "one file per tenant" },
    msgs: [],
    resolved: false,
    root: {},
  };
  const read = () =>
    placement.read({
      threads: [thread],
      draft: {
        open: true,
        anchor: { section: "b", quote: "side by side" },
        about: null,
        drawing: null,
      },
      actionAnchor: null,
      saved: [],
    });
  read();
  const [placed] = placement.placedAt(readAtom, "t").ranges;
  const [drafted] = placement.pendingAt(readAtom).ranges;
  assert.equal(String(placed), "one file per tenant");
  assert.equal(String(drafted), "side by side");
  read();
  assert.equal(placement.placedAt(readAtom, "t").ranges[0], placed);
  assert.equal(placement.pendingAt(readAtom).ranges[0], drafted);
  // Words taken out of the passage itself leave the draft on what held them.
  const words = /** @type {Text} */ (document.getElementById("b")?.firstChild);
  words.data = "Both exports run.";
  assert.equal(placement.pendingAt(readAtom)?.status, "fallback");
  assert.equal(placement.pendingAt(readAtom)?.place, document.getElementById("b"));
  unheard();
  document.body.replaceChildren();
});

// A saved draft on a part of a picture stands on the picture while the picture draws
// no element for the part, and on the part at the first read after it draws one, as a
// widget's draw is followed by a presentation's read, and a reading that follows placement,
// as the draft's margin entry is drawn from one, reads it again.
test("a saved draft on a part the picture draws later stands on the part at the next read", () => {
  registry["lf-plot"] = { visual: { prefixes: ["point:"] } };
  document.body.innerHTML =
    '<main><lf-plot id="plot"><svg><circle id="p"></circle></svg></lf-plot></main>';
  setAnchoringReady(true);
  const plot = /** @type {Element} */ (document.getElementById("plot"));
  const point = /** @type {Element} */ (document.getElementById("p"));
  let drawn = false;
  plot.lfParts = {
    read: () => [],
    find: (id) =>
      drawn && id === "point:p" ? { id, element: point, label: "x 1" } : null,
    label: (id) => (id === "point:p" ? "x 1" : null),
  };
  const { placement, close } = placementOver();
  const read = () =>
    placement.read({
      threads: [],
      draft: { open: false, anchor: null, about: null, drawing: null },
      actionAnchor: null,
      saved: [{ context: "kept", anchor: { section: "plot", visual: "point:p" } }],
    });
  try {
    read();
    const followed = Atom.make((get) => placement.savedAt(get, "kept"));
    const unfollow = documentRuntime.registry.subscribe(followed, () => {});
    const savedPlace = () => documentRuntime.registry.get(followed);
    assert.equal(savedPlace()?.element, plot);
    assert.equal(savedPlace()?.label, "x 1");
    drawn = true;
    read();
    assert.equal(savedPlace()?.element, point);
    unfollow();
  } finally {
    close();
    delete registry["lf-plot"];
    document.body.replaceChildren();
  }
});

// Those who hear which threads placement placed again hear only threads: a saved draft
// placed again, which a later read no longer holds by the time they are told, is none.
test("placement's hearers never hear a saved draft as a thread", async () => {
  document.body.innerHTML =
    '<main><p id="a">The nightly export keeps one file per tenant.</p></main>';
  setAnchoringReady(true);
  /** @type {string[]} */
  const heard = [];
  const { placement, close: unheard } = placementOver((change) =>
    heard.push(...change.threads.keys()),
  );
  /** @param {{context: string, anchor: {section: string, quote: string}}[]} saved */
  const read = (saved) =>
    placement.read({
      threads: [],
      draft: { open: false, anchor: null, about: null, drawing: null },
      actionAnchor: null,
      saved,
    });
  try {
    read([{ context: "kept", anchor: { section: "a", quote: "one file per tenant" } }]);
    const words = /** @type {Text} */ (document.getElementById("a")?.firstChild);
    words.data = "The nightly export keeps nothing.";
    assert.equal(placement.savedAt(readAtom, "kept")?.status, "fallback");
    read([]);
    await new Promise((done) => setTimeout(done, 0));
    assert.deepEqual(heard, []);
  } finally {
    unheard();
    document.body.replaceChildren();
  }
});

// A thread stands where its words do. Words a suggestion's decision retired stand
// nowhere, and once the decision is undone they stand again: placement reads so in the
// task that decided, before the watcher has delivered anything, and a view reading
// where the thread stands through `get` follows it.
test("where a thread stands follows a suggestion's decision and its undoing", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { anchorPlacement } =
    await import("/runtime/records/thread/anchor-placement.js");
  const { resolveThreadPlace } = await import("/runtime/records/thread/placement.js");
  Object.assign(registry, {
    "lf-suggestion": { inline: true },
    $decisions: {
      "lf-suggestion": {
        verb: "decide",
        retires: { accept: ["lf-old"], reject: ["lf-new"] },
      },
    },
    $modules: { "lf-suggestion": "s.js" },
    $layer: { generation: "placement-follows-settlements" },
  });
  document.body.innerHTML =
    '<main><section id="part"><p id="said">Before <lf-suggestion id="s">' +
    "<lf-old>old-unique-phrase</lf-old><lf-new>new-words</lf-new></lf-suggestion>" +
    " after</p></section></main>";
  applicationState.identify(1);
  /** @param {string | null} outcome */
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
    });
  setAnchoringReady(true);
  const thread = {
    id: "on-old",
    key: "on-old",
    anchor: { section: "said", quote: "old-unique-phrase" },
    msgs: [],
    resolved: false,
    root: {},
  };
  anchorPlacement.read({
    threads: [thread],
    draft: { open: false, anchor: null, about: null, drawing: null },
    actionAnchor: null,
    saved: [],
  });
  const place = Atom.make((get) => resolveThreadPlace(get, thread));
  let latest;
  const stop = documentRuntime.registry.subscribe(place, (value) => (latest = value), {
    immediate: true,
  });
  const placed = () => where(anchorPlacement.placedAt(readAtom, thread.id));
  try {
    assert.equal(placed()?.[0]?.[0].data, "old-unique-phrase");
    decide("accept");
    assert.deepEqual(placed(), where(fresh(thread.anchor)));
    assert.equal(placed(), document.getElementById("said"));
    decide(null);
    assert.deepEqual(placed(), where(fresh(thread.anchor)));
    assert.equal(placed()?.[0]?.[0].data, "old-unique-phrase");
    assert.equal(latest?.id, "said");
  } finally {
    stop();
    anchorPlacement.read({
      threads: [],
      draft: { open: false, anchor: null, about: null, drawing: null },
      actionAnchor: null,
      saved: [],
    });
    delete registry["lf-suggestion"];
    delete registry.$decisions;
    applicationState.captureDocument({
      ...applicationState.peek().document,
      authored: new Map(),
    });
    document.body.replaceChildren();
  }
});

// Placement reads one widget's data at most once however many threads stand on its rows
// (readings/passages.js, `widgetData`), and a datum's words once a pass however many
// quotes stand in it, besides each quote's own line (readings/anchor-resolution.js,
// `readingPass`), so placing a thread on each of a widget's rows costs what the widget
// holds rather than its rows times its threads.
test("placing many threads on one widget reads its data and a datum's words once a pass", async () => {
  const { DATUM } = await import("/runtime/readings/passages.js");
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { generation: "placement-one-widget" },
  });
  const rows = 32;
  const datum = (key, inner) =>
    `<div data-lf-projection data-lf-datum="${key}">${inner}</div>`;
  /** The widget's data searches and reads of the document's words as placement places
   *  `n` threads on rows and `n` on lines of the document a second time.
   *  @param {number} n */
  const placing = (n) => {
    document.body.innerHTML =
      '<main><lf-w id="w">' +
      Array.from({ length: rows }, (_, i) => datum(`r${i}`, `Row ${i}`)).join("") +
      datum(
        "doc",
        Array.from({ length: rows }, (_, i) => `<p>Line ${i} of the notes</p>`).join(
          "",
        ),
      ) +
      "</lf-w></main>";
    setAnchoringReady(true);
    const doc = /** @type {Element} */ (
      document.querySelector('[data-lf-datum="doc"]')
    );
    const threads = [
      ...Array.from({ length: n }, (_, i) => ({ section: "w", datum: `r${i}` })),
      ...Array.from({ length: n }, (_, i) => ({
        section: "w",
        datum: "doc",
        quote: `Line ${i} of the notes`,
      })),
    ].map((anchor, at) => ({
      id: `t${at}`,
      key: `t${at}`,
      anchor,
      msgs: [],
      resolved: false,
      root: {},
    }));
    const { placement, close } = placementOver();
    const read = () =>
      placement.read({
        threads,
        draft: { open: false, anchor: null, about: null, drawing: null },
        actionAnchor: null,
        saved: [],
      });
    read();
    const { querySelectorAll } = Element.prototype;
    let owner = Text.prototype;
    while (!Object.getOwnPropertyDescriptor(owner, "data"))
      owner = Object.getPrototypeOf(owner);
    const data = /** @type {PropertyDescriptor} */ (
      Object.getOwnPropertyDescriptor(owner, "data")
    );
    let searches = 0;
    let words = 0;
    Element.prototype.querySelectorAll = function (/** @type {string} */ selector) {
      if (selector === DATUM) searches += 1;
      return querySelectorAll.call(this, selector);
    };
    Object.defineProperty(owner, "data", {
      ...data,
      get() {
        if (doc.contains(this)) words += 1;
        return data.get?.call(this);
      },
    });
    try {
      read();
    } finally {
      Element.prototype.querySelectorAll = querySelectorAll;
      Object.defineProperty(owner, "data", data);
    }
    for (const { id } of threads)
      assert.equal(placement.placedAt(readAtom, id)?.status, "exact", id);
    close();
    return { searches, words };
  };
  try {
    const [few, many] = [placing(8), placing(rows)];
    assert.ok(few.searches <= 1, `the widget's data searched ${few.searches} times`);
    assert.equal(many.searches, few.searches, "as often for 32 threads as for 8");
    assert.ok(
      many.words < 2 * few.words,
      `${few.words} reads of the document's lines for 8 quotes, ${many.words} for 32`,
    );
  } finally {
    delete registry["lf-w"];
    document.body.replaceChildren();
  }
});

// The index of quotes keeps a datum's reading only while a thread quotes it, so once the
// last thread on a document goes, placing the rest reads none of its words.
test("a datum no thread quotes any longer is read by no later placement", () => {
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { generation: "placement-forgets-a-datum" },
  });
  document.body.innerHTML =
    '<main><p id="prose">Prose the other thread names.</p><lf-w id="w">' +
    '<div data-lf-projection data-lf-datum="doc">' +
    Array.from({ length: 50 }, (_, i) => `<p>Paragraph ${i} of the notes</p>`).join(
      "",
    ) +
    "</div></lf-w></main>";
  setAnchoringReady(true);
  const doc = /** @type {Element} */ (document.querySelector('[data-lf-datum="doc"]'));
  const thread = (id, anchor) => ({
    id,
    key: id,
    anchor,
    msgs: [],
    resolved: false,
    root: {},
  });
  const onProse = thread("prose", { section: "prose", quote: "the other thread" });
  const onDoc = thread("doc", {
    section: "w",
    datum: "doc",
    quote: "Paragraph 7 of the notes",
  });
  const { placement, close } = placementOver();
  const read = (threads) =>
    placement.read({
      threads,
      draft: { open: false, anchor: null, about: null, drawing: null },
      actionAnchor: null,
      saved: [],
    });
  read([onProse, onDoc]);
  read([onProse]);
  let owner = Text.prototype;
  while (!Object.getOwnPropertyDescriptor(owner, "data"))
    owner = Object.getPrototypeOf(owner);
  const data = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(owner, "data")
  );
  let words = 0;
  Object.defineProperty(owner, "data", {
    ...data,
    get() {
      if (doc.contains(this)) words += 1;
      return data.get?.call(this);
    },
  });
  try {
    read([onProse]);
  } finally {
    Object.defineProperty(owner, "data", data);
  }
  assert.equal(words, 0, `${words} reads of the document no thread quotes`);
  close();
  delete registry["lf-w"];
  document.body.replaceChildren();
});

// A change to the page's words costs what it touches (readings/quote-search.js, `told`):
// one that lands away from every quote reads its block, carries no piece of the index
// and places nothing; one that moves a quote's copy carries the piece holding it alone
// and places again only the threads filed under that quote; and one in a block whose
// last letters begin a quote, which a copy could carry past it, with nothing between
// the block and the page itself, reads the page, though it moves nothing.
test("a change places again only the threads under the quote it moved, and reads around it alone", async () => {
  const { drainReading } = await import("/runtime/readings/passages.js");
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { generation: "placement-costs-its-change" },
  });
  const sections = Array.from(
    { length: 12 },
    (_, i) =>
      `<section id="s${i}"><p>Section ${i} opens with quote ${i} here, then more ` +
      "words that fill out a line of prose.</p>" +
      `<p id="c${i}">Its counter reads <span>0</span> beside words no thread ` +
      "quotes and more words after them.</p></section>",
  ).join("");
  document.body.innerHTML =
    `<p id="top">Top quote</p><main>${sections}<lf-w id="w">` +
    '<div data-lf-projection data-lf-datum="doc"><p>Line one of the notes</p>' +
    "<p>Line two of the notes</p></div></lf-w></main>";
  setAnchoringReady(true);
  const thread = (id, anchor) => ({
    id,
    key: id,
    anchor,
    msgs: [],
    resolved: false,
    root: {},
  });
  const threads = [
    thread("q1", { section: "s1", quote: "quote 1 here" }),
    thread("q2", { section: "s2", quote: "quote 2 here" }),
    thread("q3", { section: "s3", quote: "quote 3 here" }),
    thread("doc", { section: "w", datum: "doc", quote: "Line two of the notes" }),
  ];
  /** @type {string[][]} */
  const told = [];
  const { placement, close } = placementOver(({ threads: placed }) =>
    told.push([...placed.keys()]),
  );
  placement.read({
    threads,
    draft: { open: false, anchor: null, about: null, drawing: null },
    actionAnchor: null,
    saved: [],
  });
  const doc = /** @type {Element} */ (document.querySelector('[data-lf-datum="doc"]'));
  const placements = () => threads.map(({ id }) => placement.placedAt(readAtom, id));
  // The reads of text a change makes, inside `near` and elsewhere, once the walk has
  // told it and placement has told what it placed again.
  let owner = Text.prototype;
  while (!Object.getOwnPropertyDescriptor(owner, "data"))
    owner = Object.getPrototypeOf(owner);
  const data = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(owner, "data")
  );
  /** @param {() => void} change @param {Element} near */
  const reads = async (change, near) => {
    const counted = { near: 0, elsewhere: 0, doc: 0 };
    change();
    Object.defineProperty(owner, "data", {
      ...data,
      get() {
        if (near.contains(this)) counted.near += 1;
        else if (doc.contains(this)) counted.doc += 1;
        else counted.elsewhere += 1;
        return data.get?.call(this);
      },
    });
    try {
      drainReading();
    } finally {
      Object.defineProperty(owner, "data", data);
    }
    await Promise.resolve();
    return counted;
  };
  try {
    const [q1, q2, q3, onDoc] = placements();
    assert.ok(q1?.kind === "passage" && onDoc?.kind === "passage");
    told.length = 0;

    // A counter rewritten in the middle of the page touches no quote.
    const counter = /** @type {Text} */ (
      document.querySelector("#c6 span")?.firstChild
    );
    const away = await reads(
      () => (counter.data = "1"),
      /** @type {Element} */ (document.getElementById("s6")),
    );
    assert.ok(away.near > 0, "it reads the words around the counter");
    assert.equal(away.elsewhere, 0, `${away.elsewhere} reads of the rest of the page`);
    assert.equal(away.doc, 0, "nor the datum's");
    assert.deepEqual(told, []);
    assert.deepEqual(placements(), [q1, q2, q3, onDoc]);

    // A quoted word rewritten moves its thread alone, and leaves the datum unread.
    const quoted = /** @type {Text} */ (document.querySelector("#s1 p")?.firstChild);
    const moved = await reads(
      () => (quoted.data = quoted.data.replace("quote 1 here", "quote 1 gone")),
      /** @type {Element} */ (document.getElementById("s1")),
    );
    assert.equal(moved.doc, 0, `${moved.doc} reads of the datum`);
    assert.deepEqual(told, [["q1"]]);
    const after = placements();
    assert.notEqual(after[0], q1);
    assert.equal(after[0]?.status, "fallback");
    assert.deepEqual(after.slice(1), [q2, q3, onDoc]);
    told.length = 0;

    // A quoted line of the datum rewritten carries the datum's piece alone.
    const line = /** @type {Text} */ (doc.lastElementChild?.firstChild);
    const inDoc = await reads(() => (line.data = "Line two rewritten"), doc);
    assert.equal(inDoc.elsewhere, 0, `${inDoc.elsewhere} reads outside the datum`);
    assert.deepEqual(told, [["doc"]]);
    told.length = 0;

    // Words in a block standing straight in the page, whose last letters begin a quote,
    // are read with the page, though they move nothing.
    const top = /** @type {Text} */ (document.getElementById("top")?.firstChild);
    const edge = await reads(
      () => (top.data = "Top! quote"),
      /** @type {Element} */ (document.getElementById("top")),
    );
    assert.ok(edge.elsewhere > 0, "a climb to the page reads the page");
    assert.deepEqual(told, []);
  } finally {
    close();
    delete registry["lf-w"];
    document.body.replaceChildren();
  }
});
