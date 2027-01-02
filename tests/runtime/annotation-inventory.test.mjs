import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { answering } from "./acts.mjs";

const boot = useBoot();
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  createAnnotationInventory,
  makeItemActs,
  inventoryReading,
} from "/runtime/features/annotation-inventory.js";
import { registerContribution } from "/runtime/features/contributions.js";
import { marginMapGroups } from "/runtime/features/margin-map-model.js";
import { readingChoices, readingFace } from "/runtime/features/margin-model.js";
import { resolvedElement, resolvedPassage } from "/runtime/readings/resolved-target.js";
import { drainReading } from "/runtime/readings/passages.js";
import { resolveAnchor } from "/runtime/readings/anchor-resolution.js";
import {
  clearDraft,
  commentContext,
  replyContext,
  rewriteContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { statusSymbol } from "/runtime/shared/status-mark.js";
import { registry } from "/runtime/state/registry.js";
import { questionContexts } from "/runtime/state/work/source.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedReading, servedState, servedThread } from "../served.mjs";

const question = (id) => ({
  id,
  thread: null,
  message: null,
  source: { kind: "widget", id: "asked" },
  prompt: { target: "asked" },
});

// What a collection draws on in place of the page's own reading: `user` the questions
// on the user.
const readingWith = (user = []) => ({
  work: { all: user, user, contexts: questionContexts(user) },
});

// An inventory over the page's reading, with the fields a collection is handed in place
// of the page's own (`collect`), each collection a reading of its own. `still` reads the
// page's state once, so the collection follows only what it looks up of the page.
const inventoryOf = ({ still = false, ...options } = {}) => {
  const handed = Atom.make({});
  const state = still ? inventoryReading(readAtom) : null;
  const inventory = createAnnotationInventory({
    ...options,
    reading: (get) => ({ ...(state ?? inventoryReading(get)), ...get(handed) }),
  });
  return {
    ...inventory,
    collect: (fields = {}) => {
      documentRuntime.registry.set(handed, { ...fields });
      return readAtom(inventory.atom).entries;
    },
  };
};

const entryFor = (entries, id) => entries.find((entry) => entry.targetId === id);

test("an entry stays one object until what it is made from changes", () => {
  document.body.innerHTML =
    '<main><p id="asked">A question</p><p id="other">Other</p></main>';
  const asks = [question("first")];
  const inventory = inventoryOf();
  const registration = registerContribution({
    key: "probe",
    target: document.getElementById("other"),
    read: () => ({
      entries: [{ key: "go", label: "Go", symbol: "check" }],
    }),
    activate() {},
  });
  try {
    const first = inventory.collect(readingWith(asks));
    const second = inventory.collect(readingWith(asks));
    assert.notEqual(second, first, "each collection is a reading of its own");
    assert.equal(entryFor(second, "asked"), entryFor(first, "asked"));
    assert.equal(entryFor(second, "other"), entryFor(first, "other"));

    // A producer's publication is a change, whatever it says, since it can carry a
    // command the record's values don't show (features/contribution-controls.js).
    registration.update();
    const published = inventory.collect(readingWith(asks));
    assert.notEqual(entryFor(published, "other"), entryFor(second, "other"));
    assert.equal(entryFor(published, "asked"), entryFor(second, "asked"));

    // A word the entry says, read off the page.
    document.getElementById("asked").setAttribute("aria-label", "Another question");
    const named = inventory.collect(readingWith(asks));
    assert.notEqual(entryFor(named, "asked"), entryFor(published, "asked"));
    assert.equal(entryFor(named, "other"), entryFor(published, "other"));

    asks.push(question("second"));
    const grown = inventory.collect(readingWith(asks));
    assert.notEqual(entryFor(grown, "asked"), entryFor(named, "asked"));
    assert.equal(entryFor(grown, "asked").items.length, 2);
  } finally {
    registration.unregister();
    document.body.replaceChildren();
  }
});

// An entry is named by the words of the element it is about, which the collection
// follows through `get` (`addressableLabelWith`): words a script writes there rename
// the entry, though they move none of its threads and bring no revision.
test("words written into a target rename its entry", async () => {
  // The walk hears a change to the page and tells the readings that follow it after the
  // script (readings/passages.js, `tellReaders`).
  const heard = async () => {
    drainReading();
    await new Promise((resolve) => setTimeout(resolve));
  };
  document.body.innerHTML = '<main><p id="asked">A question</p></main>';
  await heard();
  const inventory = inventoryOf({ still: true });
  try {
    const [entry] = inventory.collect(readingWith([question("first")]));
    assert.match(entry.title, /A question$/);
    /** @type {Text} */ (document.getElementById("asked").firstChild).data =
      "Another question";
    await heard();
    const [renamed] = readAtom(inventory.atom).entries;
    assert.match(renamed.title, /Another question$/);
  } finally {
    document.body.replaceChildren();
  }
});

test("words a script writes under a target's name leave its entry alone", async () => {
  // A section is named by its heading, so a counter a script rewrites further down it,
  // as a widget redrawing one does each frame, names nothing and collects nothing
  // again; a change to the heading renames the entry.
  const heard = async () => {
    drainReading();
    await new Promise((resolve) => setTimeout(resolve));
  };
  document.body.innerHTML =
    '<main><section id="asked"><h2>A question</h2><p id="count">1 event</p></section></main>';
  await heard();
  const inventory = inventoryOf({ still: true });
  try {
    inventory.collect(readingWith([question("first")]));
    const collected = readAtom(inventory.atom);
    assert.match(collected.entries[0].title, /A question$/);
    /** @type {Text} */ (document.getElementById("count").firstChild).data = "2 events";
    await heard();
    assert.equal(readAtom(inventory.atom), collected);
    /** @type {Text} */ (document.querySelector("#asked h2").firstChild).data =
      "Another question";
    await heard();
    assert.match(readAtom(inventory.atom).entries[0].title, /Another question$/);
  } finally {
    document.body.replaceChildren();
  }
});

test("words a script gives a target its holder names rename its entry", async () => {
  // A result its section names until a script fills it: the words it then holds of
  // its own name it, as they would on a fresh reading.
  const heard = async () => {
    drainReading();
    await new Promise((resolve) => setTimeout(resolve));
  };
  document.body.innerHTML =
    '<main><section><h2>A question</h2><div id="asked"><span></span></div></section></main>';
  await heard();
  const inventory = inventoryOf({ still: true });
  try {
    const [entry] = inventory.collect(readingWith([question("first")]));
    assert.match(entry.title, /A question$/);
    document.getElementById("asked").append("Result is 42");
    await heard();
    assert.match(readAtom(inventory.atom).entries[0].title, /Result is 42$/);
  } finally {
    document.body.replaceChildren();
  }
});

// A press on a package's reading runs the reading of the contribution its entry holds,
// so two targets whose contributions share a key each run their own.
test("a press on a package's reading runs its own target's reading", () => {
  document.body.innerHTML = '<main><p id="a">First</p><p id="b">Second</p></main>';
  const ran = [];
  const offer = (id) =>
    registerContribution({
      key: "probe",
      target: document.getElementById(id),
      read: () => ({
        readings: [{ id: "look", text: "Look", activate: () => ran.push(id) }],
      }),
    });
  const registrations = [offer("a"), offer("b")];
  const inventory = inventoryOf();
  const act = answering(makeItemActs, {}, boot.context);
  try {
    const entry = entryFor(inventory.collect(), "b");
    act(entry.items[0], entry);
    assert.deepEqual(ran, ["b"]);
  } finally {
    for (const registration of registrations) registration.unregister();
    document.body.replaceChildren();
  }
});

// The comparison makes its changes afresh each time it is read
// (features/version-comparison.js, `changeRuns`), and its readers tell one change from
// another by the object: the open card, the bars and a change entry's relation. An
// entry the new reading leaves as it was keeps its item, which names its change by its
// place, so a press on it, and its outline, act on the change the comparison holds now.
test("a kept change entry acts on the change the comparison holds now", () => {
  document.body.innerHTML = '<main><p id="b">Beta reads another way.</p></main>';
  const block = document.getElementById("b");
  const hunk = () =>
    Object.freeze({
      blocks: Object.freeze([block]),
      removed: Object.freeze([]),
      at: block,
      gap: null,
    });
  const inventory = inventoryOf();
  try {
    const first = hunk();
    const [entry] = inventory.collect({ changes: [first] });
    const [item] = entry.items;
    assert.equal(inventory.changeFor(item), first);
    const again = hunk();
    const [kept] = inventory.collect({ changes: [again] });
    assert.equal(kept, entry, "the entry holds still");
    assert.equal(kept.items[0], item);
    assert.equal(inventory.changeFor(item), again);
  } finally {
    document.body.replaceChildren();
  }
});

// A passage's row is keyed from a reading of its target's words: which copy of its words
// it is, which a change to another part of the page leaves as it was, as a closed tab's
// document drawing does, and a change to the words it stands in moves.
test("a quoted passage is keyed by which copy of its target's words it is", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><p id="other">Other words</p><div id="doc" data-lf-projection ' +
    'data-lf-item="doc"><p>Alpha <b>beta</b> gamma <b>beta</b></p></div></main>';
  const doc = document.getElementById("doc");
  const second = doc.querySelectorAll("b")[1].firstChild;
  const comment = {
    id: "c1",
    seq: 1,
    ts: "2026-09-19T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Which beta?",
    attention: true,
    content_version: "c1",
  };
  const thread = servedThread([comment], {
    anchor: { element: "doc", item: "doc", quote: "beta" },
  });
  applicationState.adopt(
    servedState({ browser: { views: { 1: { thread: { threads: [thread] } } } } }),
  );
  const placement = {
    ...resolvedPassage({ place: doc, segments: [{ node: second, start: 0, end: 4 }] }),
    point: null,
  };
  const inventory = inventoryOf({
    placedAt: () => placement,
  });
  const collected = () =>
    inventory.collect(readingWith()).find((each) => each.targetId === "doc").key;
  try {
    const first = collected();
    assert.match(first, /\["beta",1\]$/, "the second copy of its words");
    document.getElementById("other").firstChild.data = "Other words edited";
    assert.equal(collected(), first);
    doc.querySelector("b").firstChild.data = "delta";
    assert.match(collected(), /\["beta",0\]$/, "now the first copy of its words");
  } finally {
    document.body.replaceChildren();
  }
});

const threadStart = (/** @type {string} */ id) => ({
  id,
  seq: 1,
  ts: "2026-11-17T12:00:00+00:00",
  author: "user",
  revision: 1,
  kind: "comment",
  text: "Why here?",
  attention: true,
  content_version: id,
});

// A thread on a part of a picture is at the picture only where focus there stands on
// that part, as a chart's keys stand on a point, and then it is the thread there,
// above one on the whole picture; a node inside another part is about that part alone,
// which no reading of the picture's parts decides. A thread on a part the picture
// doesn't draw now stands on the picture, and is about nothing drawn there. A part with no
// thread of its own has none, since the picture's is about the whole.
test("a part's thread is at its picture where focus there stands on the part", (t) => {
  registry["lf-plot"] = { visual: { prefixes: ["point:"] } };
  t.after(() => delete registry["lf-plot"]);
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><lf-plot id="plot"><svg><circle id="p"></circle>' +
    '<g id="q"><text id="inside-q">Q</text></g></svg></lf-plot></main>';
  const plot = /** @type {Element} */ (document.getElementById("plot"));
  const part = (/** @type {string} */ id) =>
    /** @type {Element} */ (document.getElementById(id));
  const anchors = {
    whole: { element: "plot" },
    "on-p": { element: "plot", part: "point:p" },
    "on-q": { element: "plot", part: "point:q" },
    undrawn: { element: "plot", part: "point:gone" },
  };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: Object.entries(anchors).map(([id, anchor]) =>
                servedThread([threadStart(id)], { anchor }),
              ),
            },
          },
        },
      },
    }),
  );
  const elements = {
    whole: plot,
    "on-p": part("p"),
    "on-q": part("q"),
    undrawn: plot,
  };
  /** @type {string | null} */
  let standsOn = null;
  let reads = 0;
  plot.lfParts = {
    read: () => {
      reads += 1;
      return [];
    },
    at: (node) =>
      node === plot && standsOn
        ? { id: standsOn, element: part("p"), label: "a point" }
        : null,
  };
  const inventory = inventoryOf({
    placedAt: (_get, /** @type {keyof typeof elements} */ id) => ({
      ...resolvedElement({ element: elements[id], place: plot }),
      ...(id === "undrawn" && { exact: false, status: "fallback" }),
      point: null,
    }),
  });
  try {
    assert.deepEqual(inventory.threadIdsAt(readAtom, plot), ["whole"]);
    standsOn = "point:p";
    assert.deepEqual(inventory.threadIdsAt(readAtom, plot), ["on-p"]);
    reads = 0;
    assert.deepEqual(inventory.threadIdsAt(readAtom, part("inside-q")), ["on-q"]);
    assert.equal(reads, 0, "no reading of the picture's parts");
    standsOn = "point:r";
    assert.deepEqual(inventory.threadIdsAt(readAtom, plot), []);
  } finally {
    document.body.replaceChildren();
  }
});

// Where the first row of a passage isn't drawn, its thread stands on the last, which it is
// about too. A thread standing on the widget for a row it hasn't drawn is at no row.
test("a passage's thread is at its drawn row while its first one isn't drawn", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><div id="diff" data-lf-projection><p id="b" data-lf-item="b">B</p></div></main>';
  const diff = /** @type {Element} */ (document.getElementById("diff"));
  const row = /** @type {Element} */ (document.getElementById("b"));
  const anchors = {
    run: { element: "diff", item: "b", from: "a", quote: "A B" },
    undrawn: { element: "diff", item: "a" },
  };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: Object.entries(anchors).map(([id, anchor]) =>
                servedThread([threadStart(id)], { anchor }),
              ),
            },
          },
        },
      },
    }),
  );
  const inventory = inventoryOf({
    placedAt: (_get, /** @type {string} */ id) => ({
      ...resolvedElement({ element: id === "run" ? row : diff }),
      datumElement: null,
      exact: false,
      status: "fallback",
      point: null,
    }),
  });
  try {
    assert.deepEqual(inventory.threadIdsAt(readAtom, row), ["run"]);
    assert.deepEqual(inventory.threadIdsAt(readAtom, diff), []);
    // The card whose thread is resolved moves on to it.
    assert.deepEqual(inventory.threadIdsAt(readAtom, diff, true), ["undrawn"]);
  } finally {
    document.body.replaceChildren();
  }
});

// A picture, `plot`, that draws a dot `p` and a group `q` whose shape `q-shape` is the
// surface it paints on, and names a datum `gone` it hasn't drawn, as a chart names a
// datum a narrower drawing leaves out; and a list beside it. It finds each part by its
// id, as a chart finds its points.
function partsPage() {
  registry["lf-plot"] = { visual: { prefixes: ["point:"] } };
  document.body.innerHTML =
    '<main><lf-plot id="plot" aria-label="Revenue"><svg><circle id="p"></circle>' +
    '<g id="q"><rect id="q-shape"></rect><text>Q</text></g></svg></lf-plot>' +
    '<ul id="list"><li>One</li><li id="two">Two</li></ul></main>';
  const element = (/** @type {string} */ id) =>
    /** @type {Element} */ (document.getElementById(id));
  /** @type {Record<string, string>} */
  const names = {
    "point:p": "x 1, y 2",
    "point:q": "x 3, y 4",
    "point:gone": "x 5, y 6",
  };
  /** @type {Record<string, {element: Element, surface?: Element}>} */
  const drawn = {
    "point:p": { element: element("p") },
    "point:q": { element: element("q"), surface: element("q-shape") },
  };
  element("plot").lfParts = {
    read: () => [],
    find: (id) => (drawn[id] ? { id, ...drawn[id], label: names[id] } : null),
    label: (id) => names[id] ?? null,
  };
  return { element };
}

const commentOn = (/** @type {string} */ id) => ({
  id,
  seq: 1,
  ts: "2026-11-18T12:00:00+00:00",
  author: "user",
  revision: 1,
  kind: "comment",
  text: "Why here?",
  attention: true,
  content_version: id,
});
// Where a thread's anchor resolves now, as anchor placement places it.
/** @param {import("../../browser/types/domain.js").Anchor} anchor */
const placed = (anchor) => ({
  ...resolveAnchor(anchor),
  point: null,
  pointRow: null,
  pointWords: null,
});

// Threads on two parts of one picture are about different things, so each part stands a
// margin entry of its own, named by the label its visual registers, as the comment box
// names it, and pointing at the entry marks the part (`entryPart`) on the surface its
// anchor resolved to, not the picture. A part the picture draws none of yet keeps its
// entry and name, and marks the picture. A pointed row also stands apart, but its
// comment is about its whole target, so it marks none of the target's rows.
// The threads at a node are read where the node stands now, so one moved while focus
// stays on it, as a revision moves an authored node it keeps, takes the threads of the
// place it moved into. Every reading shares one filing of the threads by where
// placement put each, which a reading files no thread for again.
test("the threads at a node are read where it stands now, from one filing", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><section id="a"><button id="moved">Go</button></section>' +
    '<section id="b"></section></main>';
  const element = (/** @type {string} */ id) =>
    /** @type {Element} */ (document.getElementById(id));
  const comment = (/** @type {string} */ id) => ({
    id,
    seq: 1,
    ts: "2026-11-17T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Why here?",
    attention: true,
    content_version: id,
  });
  const sections = { "on-a": "a", "on-b": "b" };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: Object.entries(sections).map(([id, section]) =>
                servedThread([comment(id)], { anchor: { element: section } }),
              ),
            },
          },
        },
      },
    }),
  );
  let placed = 0;
  const inventory = inventoryOf({
    placedAt: (_get, /** @type {keyof typeof sections} */ id) => {
      placed += 1;
      const at = element(sections[id]);
      return { ...resolvedElement({ element: at, place: at }), point: null };
    },
  });
  const button = element("moved");
  try {
    assert.deepEqual(inventory.threadIdsAt(readAtom, button), ["on-a"]);
    const filed = placed;
    assert.deepEqual(inventory.threadIdsAt(readAtom, button), ["on-a"]);
    assert.equal(placed, filed, "a second reading files no thread again");
    element("b").append(button);
    assert.deepEqual(inventory.threadIdsAt(readAtom, button), ["on-b"]);
  } finally {
    document.body.replaceChildren();
  }
});

test("threadIdsAt stops at a shared question group instead of climbing to an enclosing section", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><section id="outer">' +
    '<lf-group id="shared">' +
    '<lf-options id="pick-a"><lf-option id="opt-a"><b>A</b></lf-option></lf-options>' +
    '<lf-options id="pick-b"><lf-option id="opt-b"><b>B</b></lf-option></lf-options>' +
    "</lf-group>" +
    '<lf-group id="shared-quiet">' +
    '<lf-options id="pick-c"><lf-option id="opt-c"><b>C</b></lf-option></lf-options>' +
    '<lf-options id="pick-d"><lf-option id="opt-d"><b>D</b></lf-option></lf-options>' +
    "</lf-group>" +
    "</section></main>";
  const element = (/** @type {string} */ id) =>
    /** @type {Element} */ (document.getElementById(id));
  // Focus on an option is on the mark in it.
  const mark = (/** @type {string} */ id) => element(id).firstElementChild;
  const widgetQuestion = (/** @type {string} */ id, /** @type {string} */ target) => ({
    id: `widget:${id}`,
    source: { kind: "widget", id, tag: "lf-options" },
    thread: null,
    message: null,
    prompt: { text: id, target },
    answer: null,
    end: null,
    next_actor: "user",
    state: "waiting",
    reason: null,
    outcome: null,
  });
  const comment = (/** @type {string} */ id) => ({
    id,
    seq: 1,
    ts: "2026-12-28T06:00:00-08:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Note",
    attention: true,
    content_version: id,
  });
  const anchors = { "on-outer": "outer", "on-shared": "shared" };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            work_lists: { questions: [] },
            questions: [
              widgetQuestion("pick-a", "shared"),
              widgetQuestion("pick-b", "shared"),
              widgetQuestion("pick-c", "shared-quiet"),
              widgetQuestion("pick-d", "shared-quiet"),
            ],
            thread: {
              threads: Object.entries(anchors).map(([id, target]) =>
                servedThread([comment(id)], { anchor: { element: target } }),
              ),
            },
          },
        },
      },
    }),
  );
  const inventory = inventoryOf({
    placedAt: (_get, /** @type {keyof typeof anchors} */ id) => {
      const at = element(anchors[id]);
      return { ...resolvedElement({ element: at, place: at }), point: null };
    },
  });
  try {
    assert.deepEqual(inventory.threadIdsAt(readAtom, mark("opt-a")), ["on-shared"]);
    assert.deepEqual(inventory.threadIdsAt(readAtom, mark("opt-b")), ["on-shared"]);
    assert.deepEqual(inventory.threadIdsAt(readAtom, mark("opt-c")), []);
  } finally {
    document.body.replaceChildren();
  }
});

test("each part of a picture threads are about stands its own entry, named and marked by the part", () => {
  applicationState.identify(1);
  const { element } = partsPage();
  const anchors = {
    whole: { element: "plot" },
    "on-p": { element: "plot", part: "point:p" },
    "on-q": { element: "plot", part: "point:q" },
    "on-gone": { element: "plot", part: "point:gone" },
    pointed: { element: "list" },
  };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: Object.entries(anchors).map(([id, anchor]) =>
                servedThread([commentOn(id)], { anchor }),
              ),
            },
          },
        },
      },
    }),
  );
  const inventory = inventoryOf({
    placedAt: (_get, /** @type {keyof typeof anchors} */ id) =>
      id === "pointed"
        ? {
            ...resolvedElement({ element: element("list") }),
            point: element("two"),
            pointRow: "pointed",
            pointWords: "Two",
          }
        : placed(anchors[id]),
  });
  try {
    const entries = inventory.collect(readingWith());
    const about = (/** @type {string} */ id) =>
      entries.find((entry) => entry.items.some((item) => item.thread?.id === id));
    const [whole, onP, onQ, onGone, pointed] = Object.keys(anchors).map(about);
    assert.equal(new Set([whole, onP, onQ, onGone]).size, 4, "an entry for each");
    assert.equal(onP.title, `${whole.title} · x 1, y 2`);
    assert.equal(onQ.title, `${whole.title} · x 3, y 4`);
    assert.equal(onGone.title, `${whole.title} · x 5, y 6`);
    assert.deepEqual(inventory.entryPart(onP), {
      element: element("p"),
      surface: element("p"),
    });
    assert.deepEqual(inventory.entryPart(onQ), {
      element: element("q"),
      surface: element("q-shape"),
    });
    assert.equal(inventory.entryPlace(onQ), element("q"), "it stands by its part");
    assert.equal(inventory.entryPart(onGone), null);
    assert.equal(inventory.entryPart(whole), null);
    assert.equal(inventory.entryPoint(pointed), element("two"));
    assert.equal(inventory.entryPart(pointed), null);
  } finally {
    delete registry["lf-plot"];
    document.body.replaceChildren();
  }
});

// A comment the user saved on a part, which anchor placement places as it places a
// thread (`savedAt`), stands its own entry too, named and marked by the part.
test("a saved draft on a part stands its own entry, named and marked by the part", () => {
  applicationState.identify(1);
  applicationState.adopt(servedState());
  const { element } = partsPage();
  const context = commentContext("on-q");
  const anchor = { element: "plot", part: "point:q" };
  saveDraft(context, "Why here?", { anchor });
  const inventory = inventoryOf({
    savedAt: (_get, /** @type {string} */ saved) =>
      saved === context ? placed(anchor) : null,
  });
  try {
    const [entry] = inventory.collect(readingWith());
    assert.match(entry.title, / · x 3, y 4$/);
    assert.deepEqual(inventory.entryPart(entry), {
      element: element("q"),
      surface: element("q-shape"),
    });
  } finally {
    clearDraft(context);
    delete registry["lf-plot"];
    document.body.replaceChildren();
  }
});

// Reply and rewrite drafts mark their thread's entry (keeping a resolved thread standing
// on the page with its own entry), while a new comment draft on the same target keeps its
// own entry.
test("thread drafts mark their thread's item, keeping resolved threads standing", () => {
  applicationState.identify(1);
  document.body.innerHTML = '<main><p id="p1">Alpha beta gamma</p></main>';
  const p1 = document.getElementById("p1");
  const comment = {
    id: "c1",
    seq: 1,
    ts: "2026-09-19T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Check this phrasing",
    content_version: "c1",
  };
  const openThread = servedThread([comment], { anchor: { element: "p1" } });
  const resolvedThread = servedThread([comment], {
    anchor: { element: "p1" },
    resolved: { seq: 2, ts: "2026-09-19T12:05:00+00:00", author: "user" },
  });
  const adopt = (thread) =>
    applicationState.adopt(
      servedState({ browser: { views: { 1: { thread: { threads: [thread] } } } } }),
    );
  const placement = { ...resolvedElement({ place: p1, element: p1 }), point: null };
  const replyCtx = replyContext("c1");
  const rewriteCtx = rewriteContext("c1");
  const newCommentCtx = commentContext("on-p1");
  const inventory = inventoryOf({
    placedAt: () => placement,
    savedAt: (_get, ctx) => (ctx === newCommentCtx ? placement : null),
  });
  try {
    adopt(openThread);
    const [baseEntry] = inventory.collect(readingWith());
    assert.deepEqual(
      baseEntry.items.map((item) => item.kind),
      ["comment"],
    );
    assert.equal(baseEntry.items[0].drafted, undefined);

    // Reply and rewrite drafts mark the single thread item and produce one choice.
    saveDraft(replyCtx, "Draft reply");
    saveDraft(rewriteCtx, "Edited wording");
    const [draftedEntry] = inventory.collect(readingWith());
    assert.notEqual(draftedEntry, baseEntry);
    assert.deepEqual(
      draftedEntry.items.map((item) => item.kind),
      ["comment"],
    );
    assert.equal(draftedEntry.items[0].drafted, true);
    assert.equal(draftedEntry.choices.length, 1);
    assert.equal(draftedEntry.items[0].context?.text, "Draft");

    // A resolved thread holding an unsent reply or rewrite keeps its own thread item
    // and current-location lookup, both during an active reply session and after it ends.
    adopt(resolvedThread);
    const [activeResolved] = inventory.collect({ replies: new Set([replyCtx]) });
    assert.deepEqual(
      activeResolved.items.map((item) => [item.kind, item.drafted]),
      [["comment", true]],
    );

    const [settledResolved] = inventory.collect(readingWith());
    assert.deepEqual(
      settledResolved.items.map((item) => [item.kind, item.drafted]),
      [["comment", true]],
    );
    assert.deepEqual(settledResolved.items[0].context, [
      { text: "Resolved", voice: "leaf" },
      " · ",
      { text: "Draft", voice: "leaf" },
    ]);
    assert.deepEqual(inventory.threadIdsAt(readAtom, p1), ["c1"]);

    // Clearing the thread's drafts removes the resolved thread from margin and lookup.
    clearDraft(replyCtx);
    clearDraft(rewriteCtx);
    assert.deepEqual(inventory.collect(readingWith()), []);
    assert.deepEqual(inventory.threadIdsAt(readAtom, p1), []);

    // A new comment draft on the same target as an open thread stays its own draft item.
    adopt(openThread);
    saveDraft(newCommentCtx, "Separate new comment", { anchor: { element: "p1" } });
    const [withNewComment] = inventory.collect(readingWith());
    assert.deepEqual(
      withNewComment.items.map((item) => [item.kind, item.draft ?? null]),
      [
        ["comment", null],
        ["draft", newCommentCtx],
      ],
    );
  } finally {
    clearDraft(replyCtx);
    clearDraft(rewriteCtx);
    clearDraft(newCommentCtx);
    document.body.replaceChildren();
  }
});

// The symbol `activity` is the halo, which pulses (styles/components/controls.css).
test("a task's margin entry and Page Map row wear the halo only while the agent is at work on it", () => {
  document.body.innerHTML =
    '<main><p id="alone">On its own</p><p id="together">With others</p></main>';
  const [served] = servedReading("quiet start").browser.views[1].tasks;
  // An entry's readings stand in the order of their ids.
  const task = (on, { state, reason = null }, at = 0) => ({
    ...served,
    id: `${on}-${at}`,
    source: { ...served.source, subject: { kind: "element", id: on } },
    state,
    reason,
    start: state === "running" ? served.start : null,
  });
  const states = [
    { state: "later", mark: "later", word: "Later" },
    { state: "on_hold", mark: "on_hold", word: "On hold" },
    { state: "running", mark: "running", word: "On it" },
    // A dialog in the agent's own window holds the turn.
    {
      state: "running",
      reason: "awaiting_user",
      mark: "stalled",
      word: "Waiting for you in Claude",
    },
    { state: "stalled", reason: "quiet", mark: "stalled", word: "Claude went quiet" },
    { state: "waiting", mark: "waiting", word: "Still to do" },
  ];
  const inventory = inventoryOf();
  try {
    const all = [
      task("alone", { state: "on_hold" }),
      ...states.map((standing, at) => task("together", standing, at)),
    ];
    const entries = inventory.collect({
      work: { ...readingWith().work, all },
      revision: 1,
      agent: "Claude",
    });
    const faces = (id) =>
      readingChoices(entryFor(entries, id))
        .map(readingFace)
        .map(({ symbol, label }) => [symbol, label]);
    const rows = (id) =>
      marginMapGroups([entryFor(entries, id)], new Map())[0].actions.map(
        ({ symbol }) => symbol,
      );
    const onHold = statusSymbol("on_hold");
    assert.deepEqual(faces("alone"), [[onHold, "On hold"]]);
    assert.deepEqual(rows("alone"), [onHold]);

    const marks = states.map(({ mark }) => statusSymbol(mark));
    assert.equal(marks.filter((symbol) => symbol === "activity").length, 1);
    assert.deepEqual(
      faces("together"),
      states.map(({ word }, at) => [marks[at], word]),
    );
    assert.deepEqual(rows("together"), marks);
  } finally {
    document.body.replaceChildren();
  }
});
