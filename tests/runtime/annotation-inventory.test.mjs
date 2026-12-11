import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  createAnnotationInventory,
  inventoryReading,
} from "/runtime/features/annotation-inventory.js";
import { contributionEntry } from "/runtime/features/contribution-controls.js";
import { registerContribution } from "/runtime/features/contributions.js";
import { resolvedElement, resolvedPassage } from "/runtime/readings/resolved-target.js";
import { resolveAnchor } from "/runtime/readings/anchor-resolution.js";
import {
  clearDraft,
  commentContext,
  replyContext,
  rewriteContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { registry } from "/runtime/state/registry.js";
import { obligationContexts } from "/runtime/state/obligations/source.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";

const obligation = (id) => ({
  id,
  thread: null,
  message: null,
  source: { kind: "widget", id: "asked" },
  prompt: { target: "asked" },
});

// What a collection draws on: the page's reading, with `user` the obligations the user
// owes.
const readingWith = (user = []) => ({
  ...inventoryReading(readAtom),
  obligations: { all: user, user, contexts: obligationContexts(user) },
});

const inventoryOf = () =>
  createAnnotationInventory({
    openThread() {},
    goToObligation() {},
  });

const entryFor = (entries, id) => entries.find((entry) => entry.targetId === id);

test("an entry stays one object until what it is made from changes", () => {
  document.body.innerHTML =
    '<main><p id="asked">A question</p><p id="other">Other</p></main>';
  const asks = [obligation("first")];
  const inventory = inventoryOf();
  const registration = registerContribution({
    key: "probe",
    target: document.getElementById("other"),
    read: () => ({
      entries: [contributionEntry({ key: "go", label: "Go", icon: "check" })],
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

    asks.push(obligation("second"));
    const grown = inventory.collect(readingWith(asks));
    assert.notEqual(entryFor(grown, "asked"), entryFor(named, "asked"));
    assert.equal(entryFor(grown, "asked").items.length, 2);
  } finally {
    registration.unregister();
    document.body.replaceChildren();
  }
});

test("a kept item acts through the capabilities of the latest reading", () => {
  document.body.innerHTML = '<main><p id="asked">A question</p></main>';
  const asks = [obligation("first")];
  const inventory = inventoryOf();
  try {
    const [entry] = inventory.collect(readingWith(asks));
    const [item] = entry.items;
    const held = inventory.sourceItem(item);
    const [kept] = inventory.collect(readingWith(asks));
    assert.equal(kept, entry);
    assert.notEqual(inventory.sourceItem(item), held);
  } finally {
    document.body.replaceChildren();
  }
});

// A passage's row is keyed from a reading of its target's words, which a change to
// another part of the page leaves as they were, as a closed tab's document drawing does:
// the collection that follows reads none of the target's elements.
test("a quoted passage is keyed once while its target's words are unchanged", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><p id="other">Other words</p><div id="doc" data-lf-projection="w" ' +
    'data-lf-datum="doc"><p>Alpha <b>beta</b> gamma <b>beta</b></p></div></main>';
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
    anchor: { section: "doc", datum: "doc", quote: "beta" },
  });
  applicationState.adopt(
    servedState({ browser: { views: { 1: { thread: { threads: [thread] } } } } }),
  );
  const placement = {
    ...resolvedPassage({ place: doc, segments: [{ node: second, start: 0, end: 4 }] }),
    point: null,
  };
  const inventory = createAnnotationInventory({
    placedAt: () => placement,
    openThread() {},
    goToObligation() {},
  });
  const { matches } = Element.prototype;
  let asked = 0;
  Element.prototype.matches = function (selector) {
    if (doc.contains(this) && this !== doc) asked += 1;
    return matches.call(this, selector);
  };
  const collected = () => {
    asked = 0;
    const entry = inventory
      .collect(readingWith())
      .find((each) => each.targetId === "doc");
    return { asked, key: entry.key };
  };
  try {
    const first = collected();
    assert.match(first.key, /\["beta",1\]$/, "the second copy of its words");
    document.getElementById("other").firstChild.data = "Other words edited";
    assert.deepEqual(collected(), { asked: 0, key: first.key });
    // A change to the words it stands in reads them again.
    doc.querySelector("b").firstChild.data = "delta";
    const moved = collected();
    assert.ok(moved.asked > 0);
    assert.match(moved.key, /\["beta",0\]$/, "now the first copy of its words");
  } finally {
    Element.prototype.matches = matches;
    document.body.replaceChildren();
  }
});

// A thread on a part of a picture is at the picture only where focus there stands on
// that part, as a chart's keys stand on a point, and then it is the thread there,
// above one on the whole picture; a node inside another part is about that part alone,
// which no reading of the picture's parts decides.
test("a part's thread is at its picture where focus there stands on the part", () => {
  applicationState.identify(1);
  document.body.innerHTML =
    '<main><lf-plot id="plot"><svg><circle id="p"></circle>' +
    '<g id="q"><text id="inside-q">Q</text></g></svg></lf-plot></main>';
  const plot = /** @type {Element} */ (document.getElementById("plot"));
  const part = (/** @type {string} */ id) =>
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
  const anchors = {
    whole: { section: "plot" },
    "on-p": { section: "plot", visual: "point:p" },
    "on-q": { section: "plot", visual: "point:q" },
  };
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: Object.entries(anchors).map(([id, anchor]) =>
                servedThread([comment(id)], { anchor }),
              ),
            },
          },
        },
      },
    }),
  );
  const elements = { whole: plot, "on-p": part("p"), "on-q": part("q") };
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
  const inventory = createAnnotationInventory({
    placedAt: (_get, /** @type {keyof typeof elements} */ id) => ({
      ...resolvedElement({ element: elements[id], place: plot }),
      point: null,
    }),
    openThread() {},
    goToObligation() {},
  });
  try {
    assert.deepEqual(inventory.threadIdsAt(readAtom, plot), ["whole"]);
    standsOn = "point:p";
    assert.deepEqual(inventory.threadIdsAt(readAtom, plot), ["on-p"]);
    reads = 0;
    assert.deepEqual(inventory.threadIdsAt(readAtom, part("inside-q")), ["on-q"]);
    assert.equal(reads, 0, "no reading of the picture's parts");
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
                servedThread([comment(id)], { anchor: { section } }),
              ),
            },
          },
        },
      },
    }),
  );
  let placed = 0;
  const inventory = createAnnotationInventory({
    placedAt: (_get, /** @type {keyof typeof sections} */ id) => {
      placed += 1;
      const at = element(sections[id]);
      return { ...resolvedElement({ element: at, place: at }), point: null };
    },
    openThread() {},
    goToObligation() {},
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

test("each part of a picture threads are about stands its own entry, named and marked by the part", () => {
  applicationState.identify(1);
  const { element } = partsPage();
  const anchors = {
    whole: { section: "plot" },
    "on-p": { section: "plot", visual: "point:p" },
    "on-q": { section: "plot", visual: "point:q" },
    "on-gone": { section: "plot", visual: "point:gone" },
    pointed: { section: "list" },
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
  const inventory = createAnnotationInventory({
    placedAt: (_get, /** @type {keyof typeof anchors} */ id) =>
      id === "pointed"
        ? {
            ...resolvedElement({ element: element("list") }),
            point: element("two"),
            pointRow: "pointed",
            pointWords: "Two",
          }
        : placed(anchors[id]),
    openThread() {},
    goToObligation() {},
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
  const anchor = { section: "plot", visual: "point:q" };
  saveDraft(context, "Why here?", { anchor });
  const inventory = createAnnotationInventory({
    savedAt: (_get, /** @type {string} */ saved) =>
      saved === context ? placed(anchor) : null,
    openThread() {},
    goToObligation() {},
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

// A to-do's row says how long ago its start last checked in by a line its item's
// preview words as it reads it (`says`), so no tick moves the reading the margin
// follows or the item, and the line says the age at the preview's own clock.
test("a row's age is worded as its preview reads it, and no tick moves the reading", async (t) => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { sameFields } = await import("/runtime/base/snapshot.js");
  const { Presence } = await import("/runtime/state/presence.js");
  const { getService } = await import("/runtime/base/document-context.js");
  const presence = getService(Presence);
  const { wordsText } = await import("/runtime/base/voice.js");
  const base = Date.parse("2026-11-16T12:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: base });
  const ts = new Date(base - 10_000).toISOString();
  document.body.innerHTML = '<main><p id="task">The parser</p></main>';
  const todo = {
    id: "todo:t1",
    thread: null,
    message: null,
    source: { kind: "todo", id: "t1", subject: { kind: "element", id: "task" } },
    prompt: { text: "Fix the parser" },
    start: { ts, text: "Reading the grammar" },
    agent: "Claude",
    state: "running",
    reason: null,
    revision: inventoryReading(readAtom).revision,
  };
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await presence.tickClock((reason) => {
      throw reason;
    });
  };
  let readings = 0;
  const stop = documentRuntime.registry.subscribe(
    Atom.make(inventoryReading).pipe(Atom.withEquality(sameFields)),
    () => readings++,
    { immediate: true },
  );
  const inventory = inventoryOf();
  try {
    const reading = {
      ...inventoryReading(readAtom),
      obligations: { all: [todo], user: [] },
    };
    const [item] = entryFor(inventory.collect(reading), "task").items;
    const line = () => wordsText(inventory.sourceItem(item).says(presence.clockNow()));
    assert.equal(line(), "Checked in just now · Fix the parser");
    await tick(60_000);
    assert.equal(line(), "Checked in 1m ago · Fix the parser");
    assert.equal(readings, 1, "a tick moves no reading of the margin's");
    assert.equal(
      entryFor(inventory.collect(reading), "task").items[0],
      item,
      "a tick moves no item",
    );
    // The start checking in again with the same words is the same item, whose line
    // says the new start's age.
    const restarted = {
      ...todo,
      start: { ...todo.start, ts: new Date(base + 60_000).toISOString() },
    };
    const again = inventory.collect({
      ...reading,
      obligations: { all: [restarted], user: [] },
    });
    assert.equal(entryFor(again, "task").items[0], item);
    assert.equal(line(), "Checked in just now · Fix the parser");
  } finally {
    stop();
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
  const openThread = servedThread([comment], { anchor: { section: "p1" } });
  const resolvedThread = servedThread([comment], {
    anchor: { section: "p1" },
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
  const inventory = createAnnotationInventory({
    placedAt: () => placement,
    savedAt: (_get, ctx) => (ctx === newCommentCtx ? placement : null),
    openThread() {},
    goToObligation() {},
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
    const [activeResolved] = inventory.collect({
      ...readingWith(),
      replies: new Set([replyCtx]),
    });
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
    saveDraft(newCommentCtx, "Separate new comment", { anchor: { section: "p1" } });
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
