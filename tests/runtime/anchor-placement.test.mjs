/* Placement against a fresh resolution, through seeded runs of the changes a page's
   scripts make: words written, taken out and put back, a second copy written, a fence
   made or taken away, words taken out of the reading or put back with their nodes
   left standing, ids swapped and renamed, text wrapped in a section of its own,
   moved to another or replaced by the same words, an element emptied and made chrome,
   and a declared shadow stage replaced by another holding the same ids, filled in place
   or before it is put there. After each change, in the task that made it as well as after the walk tells it, on
   pages with threads and on pages holding only a draft, every thread's placement, the
   draft's and a saved draft's, stands
   where a resolution of its anchor read afresh puts it: placement hears each change as
   the walk tells it, and a reader in the task that made one drains the walk first
   (records/thread/anchor-placement.js, `hear`), and a reading that follows placement
   through `get` reads it again after the script that placed it again.
   A fresh resolution names the quote
   with a space before it, so the walk doesn't take it for a quote placement keeps. */
// Stages watched as the page's are, which the page's walk hears inside.
import assert from "node:assert/strict";
import { seatWidgets } from "./test-widgets.mjs";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { openLayer } from "./open-layer.mjs";
import { readAtom } from "/runtime/base/state-atom.js";

import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { resolveAnchor } from "/runtime/readings/anchor-resolution.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { drainReading, pageText, spanIn } from "/runtime/readings/passages.js";
import { neighborhood } from "/runtime/readings/segment-text.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { registry } from "/runtime/state/registry.js";
import { mountShadowRoot } from "/runtime/shadow-root.js";

import { random } from "./seeded.mjs";
import { settled as told } from "./timing.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";

const STAGED = '<p id="s4">Mu nu shared phrase xi.</p>';
const PAGE =
  '<main id="all"><section id="s1"><p>First alpha beta gamma. <span>The shared ' +
  'phrase here.</span></p></section><section id="s2"><p>Second shared phrase. ' +
  'Delta <span>epsilon zeta</span> eta.</p></section><section id="s3"><p>Theta alpha ' +
  `beta iota.</p><p>Kappa shared phrase lambda.</p></section><lf-staged>${STAGED}` +
  "</lf-staged></main>";
// The same page with a paragraph of words no quote holds opening and closing each
// section, so a change there or in the middle of a long block is judged by the words
// around it alone (readings/quote-search.js, `moved`), where on the page above nearly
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

/** @param {{element: string, quote?: string, prefix?: string, suffix?: string}} anchor */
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
const stage = (host) => mountShadowRoot(host, [...host.childNodes]);
const boot = useBoot();

/** A placement of the test's own over the page's walk, as the page's is built
 *  (`AnchorPlacement`), and how to let it go. */
const placementOver = (placed = () => {}) => {
  const scope = openLayer(
    AnchorPlacement.layer({
      pending: () => null,
      placed,
    }),
    boot.context,
  );
  return { placement: scope.get(AnchorPlacement), close: scope.close };
};
/** The ids of the threads `ids` names that a reading of each through `get` reads again
 *  as `placement` places it again (`placedAt`), in the order it hears them, and how to
 *  stop following them.
 *  @param {any} placement @param {string[]} ids */
const following = (placement, ids) => {
  /** @type {string[]} */
  const heard = [];
  const stops = ids.map((id) =>
    documentRuntime.registry.subscribe(
      Atom.make((get) => {
        placement.placedAt(get, id);
        return {};
      }),
      () => heard.push(id),
    ),
  );
  return { heard, stop: () => stops.forEach((stop) => stop()) };
};

test("placement stands where a fresh resolution does, after every change", async () => {
  Object.assign(registry, {
    "lf-staged": {
      shadow: true,
    },
    $layer: { identity: "placement-seeded" },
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
    // One anchor told from its other copy by its context, as a capture writes it.
    const reading = pageText();
    const second = [...reading.raw.matchAll(/alpha beta/g)][1]?.index ?? 0;
    const anchors = [
      { element: "s1", quote: "alpha beta" },
      { element: "s2", quote: "shared phrase" },
      {
        element: "all",
        quote: "alpha beta",
        prefix: neighborhood(reading, second, 12, true),
        suffix: neighborhood(reading, second + "alpha beta".length, 12, false),
      },
      { element: "s2", quote: "Delta epsilon zeta eta" },
      { element: "s3", quote: "shared phrase lambda" },
      { element: "all", quote: "gamma. The shared" },
      { element: "s4", quote: "shared phrase" },
      { element: "s4" },
    ];
    // The draft a user opened on a passage, which no thread names yet, and a comment
    // they saved and haven't sent.
    const drafted = { element: "s3", quote: "Theta alpha beta" };
    const saved = { element: "s2", quote: "Second shared phrase" };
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
      pending: drafted,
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
      // Words taken out of the reading, or put back, with their nodes left where they
      // stand: an authored popover's words stand apart until shown.
      hide() {
        const element = pick([...document.querySelectorAll("p, span")]);
        element.toggleAttribute("popover");
      },
      // An element emptied and made Leaf's own in one task, or given back to the page.
      empty() {
        const element = pick([...document.querySelectorAll("p, span")]);
        element.textContent = "";
        element.classList.toggle("lf-ui");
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
      // Read after the walk told the change, or in the task that made it, which takes
      // the walk's unheard changes first, as code there does (`drainReading`).
      if (next() < 0.5) await new Promise((done) => setTimeout(done, 0));
      else drainReading();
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
  // The comment marks mark a passage from its `ranges`, a thread's and the draft's
  // alike. A reading that moves nothing keeps the ranges it had, so the paint keeps
  // the highlights and the index it built of them. A browser also moves a live range
  // with words written ahead of it, which this document doesn't
  // (tests/e2e/browser/anchors/shadow-and-live-marks.spec.ts holds that for a thread's mark).
  document.body.innerHTML =
    '<main><p id="a">The nightly export keeps one file per tenant.</p>' +
    '<p id="b">Both exports run side by side each morning.</p></main>';
  pageScriptsRan.set(true);
  const { placement, close: unheard } = placementOver();
  const thread = {
    id: "t",
    key: "t",
    anchor: { element: "a", quote: "one file per tenant" },
    msgs: [],
    resolved: false,
    root: {},
  };
  const read = () =>
    placement.read({
      threads: [thread],
      pending: { element: "b", quote: "side by side" },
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
  drainReading();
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
  pageScriptsRan.set(true);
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
      pending: null,
      saved: [{ context: "kept", anchor: { element: "plot", part: "point:p" } }],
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

// A reading of where a thread stands, as the margin's reading of each thread is, hears
// the thread placed and placed again though it was made before placement read the
// thread, since the margin may read before placement places.
test("a reading of a thread's placement hears a thread placement read after it", async () => {
  document.body.innerHTML =
    '<main><p id="a">The nightly export keeps one file per tenant.</p></main>';
  pageScriptsRan.set(true);
  const { placement, close } = placementOver();
  const thread = {
    id: "t",
    key: "t",
    anchor: { element: "a", quote: "one file per tenant" },
    msgs: [],
    resolved: false,
    root: {},
  };
  /** @type {any} */
  let latest;
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => placement.placedAt(get, "t")),
    (value) => (latest = value),
    { immediate: true },
  );
  try {
    placement.read({
      threads: [thread],
      pending: null,
      saved: [],
    });
    const first = latest;
    assert.equal(String(first?.ranges[0]), "one file per tenant");
    // A script writes words ahead of the quote, which places the thread again.
    /** @type {Text} */ (
      /** @type {Element} */ (document.getElementById("a")).firstChild
    ).insertData(0, "Now ");
    await new Promise((done) => setTimeout(done, 0));
    assert.notEqual(latest, first);
    assert.equal(latest?.segments[0]?.start, first.segments[0].start + 4);
  } finally {
    stop();
    close();
    document.body.replaceChildren();
  }
});

// A reading that follows a saved draft reads it again as it is placed, and again as the
// page's words move it.
test("a reading of a saved draft follows a change to the words it is about", async () => {
  document.body.innerHTML =
    '<main><p id="a">The nightly export keeps one file per tenant.</p></main>';
  pageScriptsRan.set(true);
  const { placement, close: unheard } = placementOver();
  /** @type {(string | undefined)[]} */
  const heard = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => placement.savedAt(get, "kept")?.status),
    (status) => heard.push(status),
  );
  /** @param {{context: string, anchor: {element: string, quote: string}}[]} saved */
  const read = (saved) =>
    placement.read({
      threads: [],
      pending: null,
      saved,
    });
  try {
    read([{ context: "kept", anchor: { element: "a", quote: "one file per tenant" } }]);
    const words = /** @type {Text} */ (document.getElementById("a")?.firstChild);
    words.data = "The nightly export keeps nothing.";
    drainReading();
    assert.equal(placement.savedAt(readAtom, "kept")?.status, "fallback");
    await new Promise((done) => setTimeout(done, 0));
    assert.deepEqual(heard, ["exact", "fallback"]);
  } finally {
    stop();
    unheard();
    document.body.replaceChildren();
  }
});

// Placement tells a thread whose section moved, though it stands on the same element as
// before, since the parts of the page around it changed, and one whose section came
// while its words stand nowhere, since it falls back to the element: the readers that
// file threads by where they stand follow placement alone
// (records/thread/placement.js, `resolveThreadPlace`).
test("placement tells a thread whose section moves or comes, wherever it then stands", async () => {
  document.body.innerHTML =
    '<main><section id="first"><p id="a">The nightly export.</p></section>' +
    '<section id="second"></section></main>';
  pageScriptsRan.set(true);
  const { placement, close: unheard } = placementOver();
  const { heard, stop } = following(placement, ["on-a", "gone"]);
  const thread = (/** @type {string} */ id, /** @type {any} */ anchor) => ({
    id,
    key: id,
    anchor,
    msgs: [],
    root: {},
  });
  try {
    placement.read({
      threads: [
        thread("on-a", { element: "a" }),
        thread("gone", { element: "late", quote: "Words nowhere", detached: true }),
      ],
      pending: null,
      saved: [],
    });
    const a = /** @type {Element} */ (document.getElementById("a"));
    assert.equal(placement.placedAt(readAtom, "on-a")?.place, a);
    // A reading tells what it placed, as a change does.
    await told();
    assert.deepEqual(heard, ["on-a"]);
    heard.length = 0;
    document.getElementById("second")?.append(a);
    await told();
    assert.deepEqual(heard, ["on-a"]);
    assert.equal(placement.placedAt(readAtom, "on-a")?.place, a);
    heard.length = 0;
    const late = document.createElement("section");
    late.id = "late";
    document.querySelector("main")?.append(late);
    await told();
    assert.deepEqual(heard, ["gone"]);
  } finally {
    stop();
    unheard();
    pageScriptsRan.set(false);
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
  const { placedThread } = await import("/runtime/records/thread/anchor-placement.js");
  const { resolveThreadPlace } = await import("/runtime/records/thread/placement.js");
  Object.assign(registry, {
    "lf-suggestion": { inline: true },
    $modules: { "lf-suggestion": "s.js" },
    $layer: { identity: "placement-follows-settlements" },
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
  const thread = {
    id: "on-old",
    key: "on-old",
    anchor: { element: "said", quote: "old-unique-phrase" },
    msgs: [],
    resolved: false,
    root: {},
  };
  boot.placeThreads({
    threads: [thread],
    pending: null,
    saved: [],
  });
  const place = Atom.make((get) => resolveThreadPlace(get, thread));
  let latest;
  const stop = documentRuntime.registry.subscribe(place, (value) => (latest = value), {
    immediate: true,
  });
  const placed = () => where(placedThread(readAtom, thread.id));
  try {
    // The walk hears a decision move the settlements once the script that made it ends.
    const decided = async (/** @type {string | null} */ outcome) => {
      decide(outcome);
      await new Promise((done) => setTimeout(done, 0));
    };
    assert.equal(placed()?.[0]?.[0].data, "old-unique-phrase");
    await decided("accept");
    assert.deepEqual(placed(), where(fresh(thread.anchor)));
    assert.equal(placed(), document.getElementById("said"));
    await decided(null);
    assert.deepEqual(placed(), where(fresh(thread.anchor)));
    assert.equal(placed()?.[0]?.[0].data, "old-unique-phrase");
    assert.equal(latest?.id, "said");
  } finally {
    stop();
    boot.placeThreads({
      threads: [],
      pending: null,
      saved: [],
    });
    delete registry["lf-suggestion"];
    applicationState.captureDocument({
      ...applicationState.peek().document,
      authored: new Map(),
    });
    document.body.replaceChildren();
  }
});

test("parts of the page that say in one task that their layout changed are placed once, as it ends", async () => {
  loadPage();
  let placings = 0;
  const { close } = placementOver(() => placings++);
  for (const section of document.querySelectorAll("section")) layoutChanged(section);
  assert.equal(placings, 0);
  await Promise.resolve();
  assert.equal(placings, 1);
  layoutChanged(/** @type {Element} */ (document.querySelector("section")));
  await Promise.resolve();
  assert.equal(placings, 2);
  close();
});

// Placement reads one widget's data at most once however many threads stand on its rows
// (readings/passages.js, `widgetData`), and keeps a datum's words across passes until
// the page changes (readings/passages.js, `PageWalk`), besides each quote's own line
// (readings/anchor-resolution.js, `wholePassage`), so placing a thread on each of a
// widget's rows costs what the widget holds rather than its rows times its threads.
test("placing many threads on one widget reads its data and a datum's words once a pass", async () => {
  const { DATUM } = await import("/runtime/readings/passages.js");
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { identity: "placement-one-widget" },
  });
  const rows = 32;
  const datum = (key, inner) =>
    `<div data-lf-projection data-lf-item="${key}">${inner}</div>`;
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
    seatWidgets(document.querySelectorAll("lf-w"));
    pageScriptsRan.set(true);
    const doc = /** @type {Element} */ (document.querySelector('[data-lf-item="doc"]'));
    const threads = [
      ...Array.from({ length: n }, (_, i) => ({ element: "w", item: `r${i}` })),
      ...Array.from({ length: n }, (_, i) => ({
        element: "w",
        item: "doc",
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
        pending: null,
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
    const reads = new Map();
    Element.prototype.querySelectorAll = function (/** @type {string} */ selector) {
      if (selector === DATUM) searches += 1;
      return querySelectorAll.call(this, selector);
    };
    Object.defineProperty(owner, "data", {
      ...data,
      get() {
        if (doc.contains(this)) reads.set(this, (reads.get(this) ?? 0) + 1);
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
    const unquoted = [...doc.children]
      .slice(n)
      .reduce((sum, el) => sum + (reads.get(el.firstChild) ?? 0), 0);
    return { searches, max: Math.max(0, ...reads.values()), unquoted };
  };
  try {
    const [few, many] = [placing(8), placing(rows)];
    assert.ok(few.searches <= 1, `the widget's data searched ${few.searches} times`);
    assert.equal(many.searches, few.searches, "as often for 32 threads as for 8");
    assert.equal(few.unquoted, 0, "unquoted lines are not re-read on a repeat pass");
    assert.ok(
      many.max <= few.max,
      `a line was read up to ${few.max} times for 8 quotes, ${many.max} for 32`,
    );
  } finally {
    delete registry["lf-w"];
    document.body.replaceChildren();
  }
});

// A datum's words are read only while a thread quotes them, so once the last thread on a
// document goes, placing the rest reads none of its words.
test("a datum no thread quotes any longer is read by no later placement", () => {
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { identity: "placement-forgets-a-datum" },
  });
  document.body.innerHTML =
    '<main><p id="prose">Prose the other thread names.</p><lf-w id="w">' +
    '<div data-lf-projection data-lf-item="doc">' +
    Array.from({ length: 50 }, (_, i) => `<p>Paragraph ${i} of the notes</p>`).join(
      "",
    ) +
    "</div></lf-w></main>";
  seatWidgets(document.querySelectorAll("lf-w"));
  pageScriptsRan.set(true);
  const doc = /** @type {Element} */ (document.querySelector('[data-lf-item="doc"]'));
  const thread = (id, anchor) => ({
    id,
    key: id,
    anchor,
    msgs: [],
    resolved: false,
    root: {},
  });
  const onProse = thread("prose", { element: "prose", quote: "the other thread" });
  const onDoc = thread("doc", {
    element: "w",
    item: "doc",
    quote: "Paragraph 7 of the notes",
  });
  const { placement, close } = placementOver();
  const read = (threads) =>
    placement.read({
      threads,
      pending: null,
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

// A change to the page's words costs what it touches (readings/quote-search.js, `moved`):
// one that lands away from every quote reads the words beside it and places nothing; and
// one that moves a quote's copy reads again the words that copy is looked for in, and
// places again only the threads filed under that quote.
test("a change places again only the threads under the quote it moved, and reads around it alone", async () => {
  const { drainReading } = await import("/runtime/readings/passages.js");
  Object.assign(registry, {
    "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
    $layer: { identity: "placement-costs-its-change" },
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
    `<main>${sections}<lf-w id="w">` +
    '<div data-lf-projection data-lf-item="doc"><p>Line one of the notes</p>' +
    "<p>Line two of the notes</p></div></lf-w></main>";
  seatWidgets(document.querySelectorAll("lf-w"));
  pageScriptsRan.set(true);
  const thread = (id, anchor) => ({
    id,
    key: id,
    anchor,
    msgs: [],
    resolved: false,
    root: {},
  });
  const threads = [
    thread("q1", { element: "s1", quote: "quote 1 here" }),
    thread("q2", { element: "s2", quote: "quote 2 here" }),
    thread("q3", { element: "s3", quote: "quote 3 here" }),
    thread("doc", { element: "w", item: "doc", quote: "Line two of the notes" }),
  ];
  const { placement, close } = placementOver();
  const { heard: told, stop } = following(
    placement,
    threads.map(({ id }) => id),
  );
  placement.read({
    threads,
    pending: null,
    saved: [],
  });
  const doc = /** @type {Element} */ (document.querySelector('[data-lf-item="doc"]'));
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

    // A quoted word rewritten moves its thread alone.
    const quoted = /** @type {Text} */ (document.querySelector("#s1 p")?.firstChild);
    await reads(
      () => (quoted.data = quoted.data.replace("quote 1 here", "quote 1 gone")),
      /** @type {Element} */ (document.getElementById("s1")),
    );
    assert.deepEqual(told, ["q1"]);
    const after = placements();
    assert.notEqual(after[0], q1);
    assert.equal(after[0]?.status, "fallback");
    assert.deepEqual(after.slice(1), [q2, q3, onDoc]);
    told.length = 0;

    // A quoted line of the datum rewritten reads the datum's words alone.
    const line = /** @type {Text} */ (doc.lastElementChild?.firstChild);
    const inDoc = await reads(() => (line.data = "Line two rewritten"), doc);
    assert.equal(inDoc.elsewhere, 0, `${inDoc.elsewhere} reads outside the datum`);
    assert.deepEqual(told, ["doc"]);
    told.length = 0;
  } finally {
    stop();
    close();
    delete registry["lf-w"];
    document.body.replaceChildren();
  }
});

// A change that touches a copy of a quote only by where it lands, with none of the
// copy's words of its own, still moves it (readings/quote-search.js, `moved`): words put
// between a quote's words, words put into the context that tells two copies apart, a
// block emptied between a quote's halves, and words that make a second copy. Each is
// heard as the walk tells it, with no placement asked for after it.
for (const [what, markup, anchoring, change] of [
  [
    "words put between a quote's words",
    '<p id="a">start alpha <span id="gap"></span>beta end</p>',
    { element: "a", quote: "alpha beta" },
    () => document.getElementById("gap")?.append("middle "),
  ],
  [
    "words put between a datum's quoted words",
    '<lf-w id="w"><div data-lf-projection data-lf-item="d">start alpha ' +
      '<span id="gap"></span>beta end</div></lf-w>',
    { element: "w", item: "d", quote: "alpha beta" },
    () => document.getElementById("gap")?.append("middle "),
  ],
  [
    "words put into the context that tells two copies apart",
    '<div id="a"><p>one <span id="gap"></span>alpha beta two</p>' +
      "<p>three alpha beta four</p></div>",
    // The context a capture keeps of the first copy, read from the page as it is.
    () => {
      const reading = pageText();
      const at = reading.raw.indexOf("alpha beta");
      return {
        element: "a",
        quote: "alpha beta",
        prefix: neighborhood(reading, at, 12, true),
        suffix: neighborhood(reading, at + "alpha beta".length, 12, false),
      };
    },
    () => document.getElementById("gap")?.append("more "),
  ],
  [
    "a block emptied between a quote's halves",
    '<div id="a"><p>start alpha</p><p id="gap">middle</p><p>beta end</p></div>',
    { element: "a", quote: "alpha beta" },
    () => document.getElementById("gap")?.replaceChildren(),
  ],
  [
    "a datum put between a quote's halves",
    '<div id="a"><p>start alpha</p><p id="gap"></p><p>beta end</p></div>',
    { element: "a", quote: "alpha beta" },
    () => {
      const datum = document.createElement("p");
      datum.setAttribute("data-lf-projection", "");
      datum.dataset.lfItem = "d";
      datum.append("middle");
      document.getElementById("gap")?.replaceWith(datum);
    },
  ],
  [
    "a generated box's own words coming, past the box's far edge",
    '<div id="a"><div data-lf-gen="1"><i id="gap"></i><div data-lf-authored="">start ' +
      "alpha</div></div><p>beta alpha end</p></div>",
    { element: "a", quote: "alpha", prefix: "start", suffix: "" },
    () => document.getElementById("gap")?.append("label"),
  ],
  [
    "a generated box's own words going, past the box's far edge",
    '<div id="a"><div data-lf-gen="1"><i id="gap">label</i><div data-lf-authored="">' +
      "start alpha</div></div><p>beta alpha end</p></div>",
    { element: "a", quote: "alpha", prefix: "start", suffix: "" },
    () => document.getElementById("gap")?.replaceChildren(),
  ],
  [
    "words that make a second copy",
    '<div id="a"><p>red green blue</p><div><p>red</p><p id="gap">delta</p>' +
      "<p>blue</p></div></div>",
    { element: "a", quote: "red green blue" },
    () => {
      const text = /** @type {Text} */ (document.getElementById("gap")?.firstChild);
      text.data = "green";
    },
  ],
])
  test(`placement follows ${what}`, async () => {
    Object.assign(registry, {
      "lf-w": { inputs: { rows: { contract: "rows", source: "source" } } },
      $layer: { identity: `placement-lands-${what}` },
    });
    document.body.innerHTML = `<main>${markup}<p>Words after the rest.</p></main>`;
    seatWidgets(document.querySelectorAll("lf-w"));
    pageScriptsRan.set(true);
    const anchor = typeof anchoring === "function" ? anchoring() : anchoring;
    const { placement, close } = placementOver();
    const thread = { id: "t", key: "t", anchor, msgs: [], resolved: false, root: {} };
    try {
      placement.read({
        threads: [thread],
        pending: null,
        saved: [],
      });
      const status = placement.placedAt(readAtom, "t")?.status;
      change();
      await new Promise((done) => setTimeout(done, 0));
      assert.deepEqual(
        where(placement.placedAt(readAtom, "t")),
        where(fresh(anchor)),
        `${what}: placed where a fresh resolution places it`,
      );
      assert.notEqual(
        fresh(anchor)?.status,
        status,
        `${what}: the change moves the thread`,
      );
    } finally {
      close();
      delete registry["lf-w"];
      document.body.replaceChildren();
    }
  });

// What a change away from every quote reads is the words beside it, as far as the
// widest quote reaches, whatever its words begin or end with and however long the page:
// a counter rewritten at the start of one section of a page of 32, 64 or 128 reads as
// many of the page's other words at each size, the counter whose words start with a
// quote's last letter (`events`) as the one whose words don't (`total`).
test("a change away from every quote reads as much of the page whatever its size", async () => {
  const { drainReading } = await import("/runtime/readings/passages.js");
  let owner = Text.prototype;
  while (!Object.getOwnPropertyDescriptor(owner, "data"))
    owner = Object.getPrototypeOf(owner);
  const data = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(owner, "data")
  );
  /** @param {number} n @param {string} from @param {string} to */
  const readsAt = (n, from, to) => {
    document.body.innerHTML =
      "<main>" +
      Array.from(
        { length: n },
        (_, i) =>
          `<section id="s${i}"><p id="c${i}">${from}</p><h2>Part ${i}</h2>` +
          `<p>Unique phrase ${i} here, and more words.</p></section>`,
      ).join("") +
      "</main>";
    pageScriptsRan.set(true);
    const { placement, close } = placementOver();
    placement.read({
      threads: Array.from({ length: n }, (_, i) => ({
        id: `t${i}`,
        key: `t${i}`,
        anchor: { element: `s${i}`, quote: `Unique phrase ${i} here` },
        msgs: [],
        resolved: false,
        root: {},
      })),
      pending: null,
      saved: [],
    });
    const counter = /** @type {Text} */ (
      document.getElementById(`c${n >> 1}`)?.firstChild
    );
    const section = /** @type {Element} */ (document.getElementById(`s${n >> 1}`));
    let elsewhere = 0;
    counter.data = to;
    Object.defineProperty(owner, "data", {
      ...data,
      get() {
        if (!section.contains(this)) elsewhere += 1;
        return data.get?.call(this);
      },
    });
    try {
      drainReading();
    } finally {
      Object.defineProperty(owner, "data", data);
      close();
      document.body.replaceChildren();
    }
    return elsewhere;
  };
  for (const [from, to] of [
    ["events: 1", "events: 2"],
    ["total: 3", "total: 4"],
  ]) {
    const [few, some, many] = [32, 64, 128].map((n) => readsAt(n, from, to));
    assert.ok(
      few === some && some === many,
      `${from} → ${to}: ${few}, ${some} and ${many} reads of other sections`,
    );
  }
});

// A widget that rewrites or sorts its rows in one task changes many places side by side,
// and reading beside them costs the rows once, not once for each.
test("a batch of changes side by side reads as many words for each change whatever their number", async () => {
  let owner = Text.prototype;
  while (!Object.getOwnPropertyDescriptor(owner, "data"))
    owner = Object.getPrototypeOf(owner);
  const data = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(owner, "data")
  );
  /** @param {number} n @param {(rows: Element[]) => void} change */
  const readsFor = (n, change) => {
    const rows = Array.from({ length: n }, (_, i) => `<li><b>${i}</b></li>`).join("");
    document.body.innerHTML = `<main><p id="a">Unique phrase here</p><ul>${rows}</ul></main>`;
    pageScriptsRan.set(true);
    const { placement, close } = placementOver();
    const anchor = { element: "a", quote: "Unique phrase here" };
    placement.read({
      threads: [{ id: "t", key: "t", anchor, msgs: [], resolved: false, root: {} }],
      pending: null,
      saved: [],
    });
    change([...document.querySelectorAll("li")]);
    let reads = 0;
    Object.defineProperty(owner, "data", {
      ...data,
      get() {
        reads += 1;
        return data.get?.call(this);
      },
    });
    try {
      drainReading();
    } finally {
      Object.defineProperty(owner, "data", data);
      close();
      document.body.replaceChildren();
    }
    return reads / n;
  };
  /** @type {Record<string, (rows: Element[]) => void>} */
  const changes = {
    rewritten: (rows) => {
      for (const row of rows) row.firstChild?.replaceChildren("new");
    },
    "emptied and refilled": (rows) => {
      for (const { firstChild } of rows) {
        firstChild?.firstChild?.remove();
        firstChild?.appendChild(document.createTextNode("new"));
      }
    },
    sorted: (rows) => {
      for (const row of rows.toReversed()) row.parentElement?.append(row);
    },
  };
  for (const [what, change] of Object.entries(changes)) {
    const [few, many] = [50, 400].map((n) => readsFor(n, change));
    assert.ok(many <= few * 1.5, `${what}: ${few} then ${many} reads a row`);
  }
});

// Words a declared shadow tree shows through a slot stand in the reading where the slot
// does: taken out of the host, or sent to another slot, they leave that place, and a
// quote whose halves stood either side of them now stands there. A slot drawn or taken
// out moves them with nothing changed in the host.
for (const [what, change] of [
  ["taken out of the host", (/** @type {Element} */ span) => span.remove()],
  [
    "sent to another slot",
    (/** @type {Element} */ span) => span.setAttribute("slot", "a"),
  ],
  [
    "left without their slot",
    (/** @type {Element} */ span) => {
      const stage = /** @type {ShadowRoot} */ (span.parentElement?.shadowRoot);
      stage.querySelector('slot[name="b"]')?.remove();
    },
  ],
])
  test(`placement follows words a slot showed ${what}`, async () => {
    Object.assign(registry, {
      "lf-staged": { shadow: true },
      $layer: { identity: `placement-slots-${what}` },
    });
    document.body.innerHTML =
      '<main id="all"><p>Words before.</p><lf-staged></lf-staged></main>';
    const host = /** @type {Element} */ (document.querySelector("lf-staged"));
    const staged = document.createElement("p");
    staged.id = "s4";
    staged.innerHTML =
      'Zero <slot name="a"></slot>alpha <slot name="b"></slot>beta end.';
    mountShadowRoot(host, [staged]);
    // The stage clears the host's light children, so what a slot shows arrives after.
    host.insertAdjacentHTML("beforeend", '<span slot="b">gamma </span>');
    pageScriptsRan.set(true);
    const anchor = { element: "all", quote: "alpha beta" };
    const { placement, close } = placementOver();
    try {
      placement.read({
        threads: [{ id: "t", key: "t", anchor, msgs: [], resolved: false, root: {} }],
        pending: null,
        saved: [],
      });
      assert.equal(placement.placedAt(readAtom, "t")?.kind, "element");
      change(/** @type {Element} */ (host.querySelector("span")));
      await new Promise((done) => setTimeout(done, 0));
      assert.equal(
        fresh(anchor)?.kind,
        "passage",
        "a fresh resolution finds the words",
      );
      assert.deepEqual(
        where(placement.placedAt(readAtom, "t")),
        where(fresh(anchor)),
        `${what}: placed where a fresh resolution places it`,
      );
    } finally {
      close();
      document.body.replaceChildren();
    }
  });

test("placedThread, savedDraftPlace, pendingPlacement, and placesThread isolate separate AtomRegistry instances without stale reads", async () => {
  const { AtomRegistry, Context } = await import("/vendor/effect-ui.js");
  const { pendingPlacement, placedThread, placesThread, savedDraftPlace } =
    await import("/runtime/records/thread/anchor-placement.js");
  const { PageWalk } = await import("/runtime/readings/passages.js");
  loadPage();
  const regA = AtomRegistry.make();
  const regB = AtomRegistry.make();
  const walk = boot.get(PageWalk);
  const baseFor = (reg) =>
    Context.make(AtomRegistry.AtomRegistry, reg).pipe(Context.add(PageWalk, walk));

  const pendingA = Atom.make({ element: "s1", quote: "First alpha" });
  const pendingB = Atom.make({ element: "s2", quote: "Delta" });
  const scopeA = openLayer(
    AnchorPlacement.layer({ pending: (get) => get(pendingA), placed: () => {} }),
    baseFor(regA),
  );
  const scopeB = openLayer(
    AnchorPlacement.layer({ pending: (get) => get(pendingB), placed: () => {} }),
    baseFor(regB),
  );

  const threadA = {
    id: "t-a",
    key: "t-a",
    anchor: { element: "s1", quote: "alpha beta" },
    msgs: [],
    resolved: false,
    root: {},
  };
  const threadB = {
    id: "t-b",
    key: "t-b",
    anchor: { element: "s2", quote: "epsilon zeta" },
    msgs: [],
    resolved: false,
    root: {},
  };

  let aReads = 0;
  let bReads = 0;
  const viewA = Atom.make((get) => {
    aReads += 1;
    return {
      a: placedThread(get, "t-a")?.kind ?? null,
      b: placedThread(get, "t-b")?.kind ?? null,
      hasA: placesThread(get, "t-a"),
      saved: savedDraftPlace(get, "draft-a")?.kind ?? null,
      pending: pendingPlacement(get)?.kind ?? null,
    };
  });
  const viewB = Atom.make((get) => {
    bReads += 1;
    return {
      a: placedThread(get, "t-a")?.kind ?? null,
      b: placedThread(get, "t-b")?.kind ?? null,
      hasB: placesThread(get, "t-b"),
      saved: savedDraftPlace(get, "draft-a")?.kind ?? null,
      pending: pendingPlacement(get)?.kind ?? null,
    };
  });
  const stopA = regA.mount(viewA);
  const stopB = regB.mount(viewB);

  try {
    scopeA.get(AnchorPlacement).read({
      threads: [threadA],
      pending: { element: "s1", quote: "First alpha" },
      saved: [{ context: "draft-a", anchor: { element: "s1" } }],
    });
    scopeB.get(AnchorPlacement).read({
      threads: [threadB],
      pending: { element: "s2", quote: "Delta" },
      saved: [],
    });

    assert.deepEqual(regA.get(viewA), {
      a: "passage",
      b: null,
      hasA: true,
      saved: "element",
      pending: "passage",
    });
    assert.deepEqual(regB.get(viewB), {
      a: null,
      b: "passage",
      hasB: true,
      saved: null,
      pending: "passage",
    });

    // Updating A's placement does not invalidate B.
    const bBefore = bReads;
    scopeA.get(AnchorPlacement).read({
      threads: [],
      pending: null,
      saved: [],
    });
    assert.equal(regA.get(viewA).a, null);
    assert.equal(regA.get(viewA).hasA, false);
    assert.equal(bReads, bBefore);
    assert.equal(regB.get(viewB).b, "passage");

    // Closing A clears regA's placement reactively without touching regB.
    await scopeA.close();
    assert.equal(regA.get(viewA).pending, null);
    assert.equal(regB.get(viewB).b, "passage");
    assert.equal(regB.get(viewB).pending, "passage");
    assert.ok(aReads >= 2);
  } finally {
    stopA();
    stopB();
    await scopeA.close();
    await scopeB.close();
    regA.reset();
    regB.reset();
    document.body.replaceChildren();
  }
});
