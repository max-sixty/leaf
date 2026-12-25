import assert from "node:assert/strict";
import test from "node:test";
import { placeThreads } from "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { questionPlace, readWork, subjectPlace } from "/runtime/records/work/place.js";
import {
  pendingPlacement,
  placedThread,
  readThreads,
  savedDraftPlace,
} from "/runtime/records/thread/placement.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { questionAt, questionHolding } from "/runtime/records/current-target.js";
import { QUESTION_WALK } from "/runtime/panel/question-walk.js";
import { locationAt } from "/runtime/records/walks.js";
import { drainReading } from "/runtime/readings/passages.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { threadStateAtom as threadsAtom } from "/runtime/records/thread/state.js";
import {
  isTask,
  questionContexts,
  questionPlaceNames,
} from "/runtime/state/work/source.js";
import { servedWorkListRow, servedState, servedThread } from "../served.mjs";

// A list of questions with the indexes the page's inventory publishes.
const indexed = (items) => ({
  all: items,
  placeNames: questionPlaceNames(items),
  contexts: questionContexts(items),
});

// Resolves once placement tells the thread `id` a change to the page placed again
// (records/thread/placement.js, `placedThread`).
const placedAgain = (/** @type {string} */ id) =>
  new Promise((resolve) => {
    const stop = documentRuntime.registry.subscribe(
      Atom.make((get) => placedThread(get, id)),
      () => {
        stop();
        resolve(undefined);
      },
    );
  });

test("shared context keeps placement and containment specific to each question", () => {
  document.body.innerHTML =
    '<section id="context"><div id="first"><button>One</button></div><div id="second"><button>Two</button></div></section>';
  const item = (id) => ({
    id: `widget:${id}`,
    thread: null,
    message: null,
    source: { kind: "widget", id },
    prompt: { target: "context" },
  });
  const first = item("first");
  const second = item("second");
  const items = indexed([first, second]);
  try {
    assert.equal(questionPlace(first, indexed([first])).node.id, "context");
    for (const record of [first, second]) {
      const place = questionPlace(record, items);
      assert.equal(place.source.id, record.source.id);
      assert.equal(place.node, place.source);
      assert.equal(place.context.id, "context");
      assert.equal(questionHolding(items, place.source.firstElementChild), record);
    }
    assert.equal(questionHolding(items, document.getElementById("context")), null);
  } finally {
    document.body.replaceChildren();
  }
});

test("the innermost question holding a node is where the user stands", () => {
  // A question inside a proposal's new text: the proposal's source holds the section
  // framing the question, where arrival puts the user on the question. Nothing frames
  // the proposal, so it stands at its own source.
  document.body.innerHTML =
    '<div id="change"><p id="text">Walk outside.</p><section id="ask"><h4>Which route?</h4><div id="route"><button>Garden</button></div></section></div>';
  const item = (source, target) => ({
    id: `widget:${source}`,
    thread: null,
    message: null,
    source: { kind: "widget", id: source },
    prompt: { target },
  });
  const change = item("change", "change");
  const route = item("route", "ask");
  const at = (id) => document.getElementById(id);
  try {
    for (const items of [indexed([change, route]), indexed([route, change])]) {
      assert.equal(questionHolding(items, at("ask")), route);
      assert.equal(questionHolding(items, at("ask").firstElementChild), route);
      assert.equal(questionHolding(items, at("route").firstElementChild), route);
      assert.equal(questionHolding(items, at("text")), change);
      assert.equal(questionPlace(change, items).node, at("change"));
    }
  } finally {
    document.body.replaceChildren();
  }
});

test("the question at a node costs as much on a page of 64 questions as of 8", () => {
  // A keystroke asks where the user stands many times over, so once the page's
  // inventory is published, a lookup in it reads only the places named at the node's
  // ancestors. Its work is counted in the map entries it writes.
  applicationState.identify(1);
  applicationState.captureDocument({
    ...applicationState.peek().document,
    registry: { $states: {} },
    authored: new Map(),
    descriptors: new Map(),
  });
  /** @param {number} n */
  const writes = (n) => {
    const ids = Array.from({ length: n }, (_, k) => `w${k}`);
    document.body.innerHTML = ids
      .map((id) => `<section id="${id}"><button>${id}</button></section>`)
      .join("");
    const questions = ids.map((id) => ({
      id: `widget:${id}`,
      source: { kind: "widget", id },
      thread: null,
      message: null,
      prompt: { text: `Choose ${id}.`, target: id },
      answer: null,
      end: null,
      next_actor: "user",
      state: "waiting",
      reason: null,
      outcome: null,
    }));
    applicationState.adopt(servedState({ browser: { views: { 1: { questions } } } }));
    const button = document.querySelector("#w3 button");
    assert.equal(questionAt(readAtom, button)?.id, "widget:w3");
    const set = Map.prototype.set;
    let count = 0;
    Map.prototype.set = function (...entry) {
      count++;
      return set.apply(this, entry);
    };
    try {
      assert.equal(questionAt(readAtom, button)?.id, "widget:w3");
    } finally {
      Map.prototype.set = set;
    }
    return count;
  };
  try {
    assert.equal(writes(64), writes(8));
  } finally {
    document.body.replaceChildren();
  }
});

// The side a record stands on, which its work list row names.
const side = (item) => (isTask(item) ? "task" : "question");
// The page's published questions and tasks (and optional threads / Questions rows),
// as the server serves them. When `onUser` is omitted, each live `next_actor === "user"`
// record gets its own queue row.
/** @param {readonly any[]} records @param {readonly object[]} [threads] @param {readonly object[]} [onUser] */
function publish(records, threads = [], onUser) {
  const rows =
    onUser ??
    records
      .filter((item) => item.next_actor === "user" && item.outcome !== "dropped")
      .map((item) =>
        servedWorkListRow(item, {
          kind: side(item),
          owner: "user",
          subject:
            item.source.kind === "update"
              ? item.source.subject
              : item.thread
                ? { kind: "thread", id: item.thread }
                : { kind: "widget", id: item.source.id },
        }),
      );
  applicationState.identify(1);
  assert.ok(
    applicationState.adopt(
      servedState({
        browser: {
          views: {
            1: {
              questions: records.filter((item) => !isTask(item)),
              tasks: records.filter(isTask),
              work_lists: { questions: rows },
              thread: { threads },
            },
          },
        },
      }),
      {
        ...applicationState.peek().document,
        registry: { $states: {} },
        authored: new Map(),
        descriptors: new Map(),
      },
    ),
  );
}
// A served widget question waiting on `next_actor`, in a message's markup where
// `thread` names one.
const served = (
  id,
  {
    thread = null,
    next_actor = "user",
    state = "waiting",
    outcome = state === "ended" ? "done" : null,
  } = {},
) => ({
  id: `widget:${id}`,
  source: { kind: "widget", id, tag: "lf-probe" },
  thread,
  message: thread && "m-1",
  prompt: { text: `Choose ${id}.`, target: id },
  answer: null,
  end: null,
  next_actor,
  state,
  reason: null,
  outcome,
});

test("a region's reading is the page's, holding what the region holds in the page's order", () => {
  // A message's widget can stand in a region too, as a thread drawn in a page's reader
  // does, and keeps its place in the inventory's order among the page's own. A
  // withdrawn one, which the page's reading still lists, stands in no region.
  document.body.innerHTML =
    '<section id="queue"><div id="a"></div><div id="sent"></div><div id="gone"></div>' +
    '<div id="c"></div></section><div id="outside"></div>';
  publish([
    served("a"),
    served("sent", { thread: "t-1" }),
    served("outside"),
    served("gone", { next_actor: null, state: "ended", outcome: "dropped" }),
    served("c", { next_actor: null, state: "ended" }),
  ]);
  try {
    const page = readWork(readAtom);
    const queue = readWork(readAtom, document.getElementById("queue"));
    const ids = (/** @type {readonly {id: string}[]} */ items) =>
      items.map((item) => item.id);
    assert.equal(queue.phase, page.phase);
    assert.ok(ids(page.all).includes("widget:gone"));
    assert.deepEqual(ids(queue.all), ["widget:a", "widget:sent", "widget:c"]);
    assert.deepEqual(ids(queue.user), ["widget:a", "widget:sent"]);
    assert.deepEqual(ids(queue.unanswered), ["widget:a", "widget:sent"]);
    // Each list holds the page's list's members that the region holds, in its order.
    for (const list of /** @type {const} */ (["all", "user", "unanswered"]))
      assert.deepEqual(
        ids(queue[list]),
        ids(page[list].filter((item) => queue.all.includes(item))),
      );
    assert.deepEqual(ids(readWork(readAtom, document.getElementById("sent")).all), [
      "widget:sent",
    ]);
  } finally {
    document.body.replaceChildren();
  }
});

test("a region no Source drew is read where the page stands it", () => {
  // A node Leaf drew from no Source, as the page's body or what a widget draws, holds
  // what stands under it on the page now, so a widget a script moves is held where it
  // went.
  document.body.innerHTML =
    '<section id="first"><div><div id="ask"></div></div></section><section id="second"></section>';
  publish([served("ask")]);
  const held = (/** @type {string} */ region) =>
    readWork(readAtom, document.getElementById(region)).all.map((item) => item.id);
  try {
    assert.deepEqual([held("first"), held("second")], [["widget:ask"], []]);
    document
      .getElementById("second")
      .append(document.getElementById("ask").parentElement);
    assert.deepEqual([held("first"), held("second")], [[], ["widget:ask"]]);
  } finally {
    document.body.replaceChildren();
  }
});

test("a region's reading through get follows a revision that moves a widget to another region", async () => {
  // Which part of the page holds a widget is what the author's Source settles, so a
  // widget's `inputs` reading a region of the Source follows the Source as a revision
  // replaces it, and reads nothing back from the page.
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { EMPTY_SOURCE, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  const { sourceNodeById } = await import("/runtime/state/widget-output.js");
  /** @param {string} markup */
  const source = (markup) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return walkSource(template.content);
  };
  documentRuntime.registry.set(
    pageSourceAtom,
    source(
      '<section id="first"><div><div id="ask"></div></div></section><section id="second"></section>',
    ),
  );
  publish([served("ask")]);
  const held = Atom.make((get) =>
    readWork(get, sourceNodeById(get, "first")).all.map((item) => item.id),
  );
  let latest = null;
  const stop = documentRuntime.registry.subscribe(held, (value) => (latest = value), {
    immediate: true,
  });
  try {
    assert.deepEqual(latest, ["widget:ask"]);
    documentRuntime.registry.set(
      pageSourceAtom,
      source(
        '<section id="first"></section><section id="second"><div><div id="ask"></div></div></section>',
      ),
    );
    assert.deepEqual(latest, []);
  } finally {
    stop();
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
  }
});

test("a live DOM element's region reading follows revisions before lfDrawn updates and stays inside its scope", async () => {
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { reviseSource } = await import("/runtime/records/source-revision.js");
  const { EMPTY_SOURCE, indexSourceById, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  const { dropSourceIndex, setSourceIndex } =
    await import("/runtime/state/widget-output.js");
  const { declareContainerScope, keyLocation } =
    await import("/runtime/dom/keyboard/key-location.js");
  const { questionScope } = await import("/runtime/state/work/source.js");
  const { registry } = documentRuntime;
  const roots = { held: null, arriving: null };
  const parse = (/** @type {string} */ markup, scope) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return walkSource(template.content, scope ? { scope } : undefined);
  };
  const scopesOf = (loc) =>
    loc.around.flatMap((entry) => ("scope" in entry ? [entry.scope] : []));
  const v1 = parse(
    '<section id="panel"><p>v1</p><div id="q1"></div></section>' +
      '<section><p>a1</p><div id="anon-q"></div></section>',
  );
  const tab = document.createElement("button");
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-selected", "true");
  const panel = document.createElement("section");
  panel.id = "panel";
  panel.lfDrawn = { source: v1[0] };
  const anon = document.createElement("section");
  anon.lfDrawn = { source: v1[1] };
  tab.ariaControlsElements = [panel];
  const msgScope = { kind: "message", thread: "t-1", message: "m-1" };
  const msgV1 = parse('<section id="panel"><p>old</p></section>', msgScope);
  const msgPanel = document.createElement("section");
  msgPanel.id = "panel";
  msgPanel.lfDrawn = { source: msgV1[0] };
  document.body.append(tab, panel, anon, msgPanel);
  registry.set(pageSourceAtom, v1);
  publish([served("q1"), served("anon-q")]);
  declareContainerScope((get, container) => {
    const held = readWork(get, container).all;
    return held.length === 1 ? questionScope(held[0].id) : null;
  });
  let latest = [];
  const stop = registry.subscribe(
    keyLocation,
    (loc) => {
      latest = scopesOf(loc);
    },
    { immediate: true },
  );
  const expectScope = (/** @type {string | null} */ expected) => {
    const want = expected ? [expected, "document"] : ["document"];
    assert.deepEqual(latest, want);
    assert.deepEqual(scopesOf(registry.get(keyLocation)), want);
  };
  let msgToken;
  try {
    tab.focus();
    expectScope("question:widget:q1");

    // Prose revision keeping the panel's Seat key: new SourceElement arrives before lfDrawn.
    const v2 = reviseSource(
      v1,
      parse(
        '<section id="panel"><p>v2</p><div id="q1"></div></section>' +
          '<section><p>a2</p><div id="anon-q"></div></section>',
      ),
      roots,
    );
    registry.set(pageSourceAtom, v2);
    expectScope("question:widget:q1");
    assert.deepEqual(
      readWork(readAtom, anon).all.map((item) => item.id),
      ["widget:anon-q"],
    );
    panel.lfDrawn = { source: v2[0] };
    expectScope("question:widget:q1");

    // 1 -> 2 -> 1 without moving focus or waiting for lfDrawn to flush.
    const v3 = reviseSource(
      v2,
      parse('<section id="panel"><div id="q1"></div><div id="q2"></div></section>'),
      roots,
    );
    publish([served("q1"), served("q2")]);
    registry.set(pageSourceAtom, v3);
    expectScope(null);
    const v4 = reviseSource(
      v3,
      parse('<section id="panel"><div id="q1"></div></section>'),
      roots,
    );
    publish([served("q1")]);
    registry.set(pageSourceAtom, v4);
    expectScope("question:widget:q1");
    panel.lfDrawn = { source: v4[0] };
    expectScope("question:widget:q1");

    // Fresh Seat key (as when drawn anew) still resolves by id before lfDrawn updates.
    const v5 = parse('<section id="panel"><div id="q2"></div></section>');
    publish([served("q2"), served("q-msg", { thread: "t-1" })]);
    registry.set(pageSourceAtom, v5);
    expectScope("question:widget:q2");
    panel.lfDrawn = { source: v5[0] };
    expectScope("question:widget:q2");

    // A message-scoped panel never falls back to a page element with the same id.
    const msgHeld = () => readWork(readAtom, msgPanel).all.map((item) => item.id);
    assert.deepEqual(msgHeld(), []);
    const msgV2 = reviseSource(
      msgV1,
      parse('<section id="panel"><div id="q-msg"></div></section>', msgScope),
      roots,
    );
    msgToken = setSourceIndex(msgScope, indexSourceById(msgV2));
    assert.deepEqual(msgHeld(), ["widget:q-msg"]);
    dropSourceIndex(msgScope, msgToken);
    msgToken = undefined;
    assert.deepEqual(msgHeld(), []);

    // Removing the panel clears the scope.
    registry.set(pageSourceAtom, parse("<section></section>"));
    expectScope(null);
  } finally {
    if (msgToken) dropSourceIndex(msgScope, msgToken);
    stop();
    declareContainerScope(() => null);
    registry.set(pageSourceAtom, EMPTY_SOURCE);
    publish([]);
    document.body.replaceChildren();
  }
});

test("a region of the Source holds a message's widget where the widget seating its thread stands", async () => {
  // Which surface draws an agent's message is state (records/thread/outlets.js): a widget
  // whose outlet seats the thread draws its messages, so a region over that widget holds
  // the widgets they hold, from the Source and the outlets alone, and lets them go as
  // the outlet does.
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { EMPTY_SOURCE, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  const { sourceNodeById } = await import("/runtime/state/widget-output.js");
  const { widgetOutletsAtom } = await import("/runtime/records/thread/outlets.js");
  // The seat of the widget `review` offers `offers`, as its `ThreadCards` do.
  const offer = (offers) =>
    documentRuntime.registry.set(widgetOutletsAtom("review"), { seat: "seat", offers });
  const markup =
    '<section id="tab"><section id="review"><p>Line</p></section></section>' +
    '<section id="other"></section>';
  const template = document.createElement("template");
  template.innerHTML = markup;
  documentRuntime.registry.set(pageSourceAtom, walkSource(template.content));
  document.body.innerHTML = markup;
  const sent = served("sent", { thread: "t-1" });
  publish(
    [sent],
    [
      servedThread(
        [
          {
            id: "t-1",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Look here.",
            anchor: { element: "review" },
          },
          {
            id: "m-1",
            kind: "reply",
            author: "agent",
            revision: 1,
            parent: "t-1",
            text: "Choose.",
          },
        ],
        { anchor: { element: "review" }, outlet: "review" },
      ),
    ],
  );
  pageScriptsRan.set(true);
  placeThreads({
    threads: readAtom(threadsAtom).collection.threads,
    pending: null,
    saved: [],
  });
  const held = (region) =>
    readWork(readAtom, sourceNodeById(readAtom, region)).user.map((item) => item.id);
  try {
    assert.deepEqual([held("tab"), held("other")], [[], []]);
    offer([{ outlet: "review-outlet", datum: null, hold: null }]);
    assert.deepEqual([held("tab"), held("other")], [["widget:sent"], []]);
    offer([]);
    assert.deepEqual(held("tab"), [], "an outlet withdrawn draws the message nowhere");
  } finally {
    offer([]);
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
    document.body.replaceChildren();
  }
});

test("a subject stands at the element it names, or nowhere", () => {
  document.body.innerHTML =
    '<main><section id="notes"><h2>Notes</h2><p>Words.</p></section></main>';
  const at = (id) => document.getElementById(id);
  try {
    assert.equal(subjectPlace({ kind: "element", id: "notes" }), at("notes"));
    assert.equal(subjectPlace({ kind: "thread", id: "th-1" }), null);
    // The page as a whole names no element, so a subject on it stands nowhere.
    assert.equal(subjectPlace({ kind: "page" }), null);
  } finally {
    document.body.replaceChildren();
  }
});

/** A captured widget, in the page's markup or a message's, that declares `awaits` or not.
 * @param {string} id @param {"page" | "thread"} kind @param {boolean} awaits */
const descriptor = (id, kind, awaits) => [
  id,
  {
    id,
    tag: "lf-probe",
    document: kind === "page" ? { kind, revision: 1 } : { kind, thread: "t" },
    declaration: awaits ? { awaits: { value: "choose" } } : {},
    parent: null,
    ancestors: [],
    quoted: false,
  },
];

test("whether a region asks the user is read from the captured widgets, not its elements", () => {
  // A side list keeps room on a panel's row for the answer to what its markup asks,
  // from before the first reading lists the question, in the page or in a message's
  // markup. A panel can hold a text document of 100,000 rows, so the answer comes from
  // the captured widgets, each climbing once, and no region is searched: rows cost
  // nothing, and a widget that asks nothing marks no region.
  applicationState.identify(1);
  const captured = {
    ...applicationState.peek().document,
    registry: { $states: {} },
    authored: new Map(),
    descriptors: new Map([
      descriptor("ask", "page", true),
      descriptor("note", "page", false),
      descriptor("sent", "thread", true),
    ]),
  };
  assert.ok(applicationState.adopt(servedState(), captured));
  const rows = Array.from({ length: 5000 }, (_, k) => `<div>Row ${k}</div>`).join("");
  document.body.innerHTML =
    '<main id="page"><section id="asks"><div><div id="ask"></div></div></section>' +
    `<section id="notes"><div id="note"></div>${rows}</section>` +
    '<section id="message"><div id="sent"></div></section></main>';
  const regions = ["page", "asks", "notes", "message"].map((id) =>
    document.getElementById(id),
  );
  // The page's walk reads what the rows' insertion added, once, for every reading of
  // the page; what is counted is the reading of the regions.
  drainReading();
  const search = Element.prototype.querySelectorAll;
  let searched = 0;
  Element.prototype.querySelectorAll = function (...selector) {
    searched++;
    return search.apply(this, selector);
  };
  try {
    assert.deepEqual(
      regions.filter((region) => readWork(readAtom, region).asks).map(({ id }) => id),
      ["page", "asks", "message"],
    );
  } finally {
    Element.prototype.querySelectorAll = search;
    document.body.replaceChildren();
  }
  assert.equal(searched, 0);
});

// A press can publish and read in one batch of writes, as a widget's update does inside
// Effect UI's flush, and Effect Atom marks only the root's own selections stale before
// the batch commits.
test("a region read in the batch that captured a message's asking widget asks", () => {
  document.body.innerHTML =
    '<main><section id="asks"><div id="sent"></div></section></main>';
  const region = document.getElementById("asks");
  /** @param {boolean} awaits */
  const capture = (awaits) => ({
    ...applicationState.peek().document,
    registry: { $states: {} },
    authored: new Map(),
    descriptors: new Map([descriptor("sent", "thread", awaits)]),
  });
  applicationState.identify(1);
  try {
    assert.ok(applicationState.adopt(servedState(), capture(false)));
    assert.equal(readWork(readAtom, region).asks, false);
    let asked = null;
    Atom.batch(() => {
      assert.ok(applicationState.adopt(servedState(), capture(true)));
      asked = readWork(readAtom, region).asks;
    });
    assert.equal(asked, true);
  } finally {
    document.body.replaceChildren();
  }
});

test("a region keeps widget progress in all and actionable Questions rows in user", () => {
  document.body.innerHTML =
    '<section id="prose"><p id="prose-p">Check the window.</p></section>' +
    '<section id="mixed"><div id="keep"></div><p id="mixed-p">Follow-up.</p></section>' +
    '<section id="joined"><div id="ask"></div></section>' +
    '<section id="two-widgets"><p id="two-p">Pick both.</p></section>' +
    '<section id="quoted"><div><p id="q-one">First paragraph.</p></div>' +
    '<div id="q-tab"><p id="q-two">Unique quoted sentence here.</p></div></section>' +
    '<section id="resend"><div id="stuck"></div><p id="resend-p">Retry thread.</p></section>' +
    '<section id="quiet"><p id="quiet-p">Notes.</p></section>';
  const messageItem = (id, thread, next_actor = "user", state = "waiting") => ({
    id: `message:${id}`,
    source: { kind: "message", id },
    thread,
    message: id,
    prompt: { text: "Reply?", target: null },
    answer: null,
    end: null,
    next_actor,
    state,
    reason: null,
    outcome: state === "ended" ? "done" : null,
  });
  const resendItem = (id, subject, thread = null) => ({
    id: id,
    source: { kind: "update", id, subject },
    thread,
    message: null,
    prompt: { text: null, target: null },
    answer: null,
    end: null,
    next_actor: "user",
    state: "waiting",
    reason: "handed_back",
    outcome: null,
  });
  const thread = (id, anchor, leading, resolved = null) =>
    servedThread(
      [
        {
          id,
          kind: "comment",
          author: "agent",
          agent: "Claude",
          revision: 1,
          text: "Reply?",
          anchor,
        },
      ],
      { anchor, leading, resolved },
    );
  const proseMsg = messageItem("e-prose", "t-prose");
  const keepWidget = served("keep", { next_actor: null, state: "ended" });
  const mixedMsg = messageItem("e-mixed", "t-mixed");
  const joinedWidget = served("ask");
  const joinedMsg = messageItem("e-joined", "t-joined");
  const tw1 = served("tw-1", { thread: "t-two" });
  const tw2 = served("tw-2", { thread: "t-two" });
  const quotedBroader = messageItem("e-q-broad", "t-q-broad");
  const quotedOnly = messageItem("e-q-only", "t-q-only");
  const widgetResend = resendItem("u-stuck", { kind: "widget", id: "stuck" });
  const threadResend = resendItem(
    "u-thread",
    { kind: "thread", id: "t-resend" },
    "t-resend",
  );
  const agentMsg = messageItem("e-agent", "t-agent", "agent", "waiting");
  const unanchoredMsg = messageItem("e-unanchored", "t-unanchored");
  const row = (item, also = []) =>
    servedWorkListRow(item, {
      kind: side(item),
      owner: "user",
      subject:
        item.source.kind === "update"
          ? item.source.subject
          : item.thread
            ? { kind: "thread", id: item.thread }
            : { kind: "widget", id: item.source.id },
      also,
    });
  publish(
    [
      proseMsg,
      keepWidget,
      mixedMsg,
      joinedWidget,
      joinedMsg,
      tw1,
      tw2,
      quotedBroader,
      quotedOnly,
      widgetResend,
      threadResend,
      agentMsg,
      unanchoredMsg,
    ],
    [
      thread("t-prose", { element: "prose-p" }, proseMsg.id),
      thread("t-mixed", { element: "mixed-p" }, mixedMsg.id),
      thread("t-joined", { element: "ask" }, joinedMsg.id),
      thread("t-two", { element: "two-p" }, tw1.id),
      thread(
        "t-q-broad",
        { element: "quoted", quote: "Unique quoted sentence here." },
        quotedBroader.id,
      ),
      thread("t-q-only", { quote: "Unique quoted sentence here." }, quotedOnly.id),
      thread("t-resend", { element: "resend-p" }, threadResend.id),
      thread("t-agent", { element: "quiet-p" }, agentMsg.id),
      thread("t-unanchored", null, unanchoredMsg.id),
    ],
    [
      row(proseMsg),
      row(mixedMsg),
      // Server groups a question about an unanswered page widget via `also`: 1 row.
      row(joinedWidget, [joinedMsg.id]),
      // Server keeps two independent widgets in one anchored thread as 2 rows.
      row(tw1),
      row(tw2),
      row(quotedBroader),
      row(quotedOnly),
      row(widgetResend),
      row(threadResend),
      row(unanchoredMsg),
    ],
  );
  const allIds = (/** @type {string} */ region) =>
    readWork(readAtom, document.getElementById(region)).all.map((item) => item.id);
  const userIds = (/** @type {string} */ region) =>
    readWork(readAtom, document.getElementById(region)).user.map((item) => item.id);
  try {
    // Widget progress in `.all` stays stable; conversational Questions rows live in
    // `.user`.
    assert.deepEqual(allIds("prose"), []);
    assert.deepEqual(userIds("prose"), ["message:e-prose"]);
    assert.deepEqual(allIds("mixed"), ["widget:keep"]);
    assert.deepEqual(userIds("mixed"), ["message:e-mixed"]);
    // Joined widget+question counts once; two independent thread widgets count twice.
    assert.deepEqual(userIds("joined"), ["widget:ask"]);
    assert.deepEqual(userIds("two-widgets"), ["widget:tw-1", "widget:tw-2"]);
    // Quoted threads (with broader enclosing section or no section) resolve to the
    // exact quoted paragraph's region.
    assert.deepEqual(userIds("q-tab"), ["message:e-q-broad", "message:e-q-only"]);
    // Both page-widget and anchored-thread failed-update resends land in their region.
    assert.deepEqual(userIds("resend"), ["u-stuck", "u-thread"]);
    assert.deepEqual(userIds("quiet"), []);

    // Once answered, threads leave `.user` while answered widgets remain in `.all`.
    publish(
      [
        messageItem("e-prose", "t-prose", null, "ended"),
        keepWidget,
        messageItem("e-mixed", "t-mixed", null, "ended"),
      ],
      [
        thread("t-prose", { element: "prose-p" }, null),
        thread("t-mixed", { element: "mixed-p" }, null),
      ],
      [],
    );
    assert.deepEqual(userIds("prose"), []);
    assert.deepEqual(allIds("mixed"), ["widget:keep"]);
    assert.deepEqual(userIds("mixed"), []);
  } finally {
    document.body.replaceChildren();
  }
});

test("the question walk starts again at the question let go of, ahead of the thread it stands in", () => {
  document.body.innerHTML = '<main><p id="p">Anchor.</p></main>';
  const thread = "t-both";
  const said = {
    ...served("said", { thread }),
    id: `message:${thread}`,
    source: { kind: "message", id: thread },
    message: thread,
  };
  const widget = served("w-both", { thread });
  const row = (item) => ({
    id: item.id,
    kind: "question",
    thread,
    owner: "user",
    subject: { kind: "thread", id: thread },
    also: [],
  });
  publish(
    [said, widget],
    [
      servedThread(
        [
          {
            id: thread,
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            text: "Which?",
            anchor: { element: "p" },
          },
        ],
        { anchor: { element: "p" }, leading: said.id, resolved: null },
      ),
    ],
    [row(said), row(widget)],
  );
  const letGoAt = (question) =>
    QUESTION_WALK.near({ node: null, place: null, kind: "at", thread, question });
  try {
    assert.equal(letGoAt(widget.id), `question:${widget.id}`);
    assert.equal(letGoAt(null), `thread:${thread}`);
    // Drawn, each is the stop of a user standing in it.
    const view = document.createElement("div");
    view.className = "lf-page-thread";
    view.dataset.lfThread = thread;
    view.innerHTML = '<div class="lf-msg-body"><div id="w-both"><b>One</b></div></div>';
    document.querySelector("main").append(view);
    const standing = (selector) =>
      QUESTION_WALK.on(readAtom, locationAt(document.querySelector(selector)));
    assert.equal(standing(".lf-page-thread"), `thread:${thread}`);
    assert.equal(standing("#w-both b"), `question:${widget.id}`);
  } finally {
    publish([], [], []);
    document.body.replaceChildren();
  }
});

test("widgets rendered inside a Leaf thread surface appear in both their message region and their outer page anchor without duplication, including across mount and removal", () => {
  document.body.innerHTML =
    '<main id="page"><section id="outer"><p id="outer-p">Anchor.</p></section>' +
    '<div data-lf-runtime><div id="msg-body"></div></div></main>';
  const mw1 = served("mw-1", { thread: "t-surface" });
  const mw2 = served("mw-2", { thread: "t-surface" });
  const row = (item) => ({
    id: item.id,
    kind: "question",
    thread: item.thread,
    owner: "user",
    subject: { kind: "thread", id: item.thread },
    also: [],
  });
  publish(
    [mw1, mw2],
    [
      servedThread(
        [
          {
            id: "t-surface",
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            text: "Choose.",
            anchor: { element: "outer-p" },
          },
        ],
        { anchor: { element: "outer-p" }, leading: mw1.id, resolved: null },
      ),
    ],
    [row(mw1), row(mw2)],
  );
  const ids = (items) => items.map((item) => item.id);
  try {
    const msgBody = document.getElementById("msg-body");
    const outer = document.getElementById("outer");
    const page = document.getElementById("page");
    // Prime the cached index before mounting widgets into the message surface.
    assert.deepEqual(ids(readWork(readAtom, msgBody).all), []);
    assert.deepEqual(ids(readWork(readAtom, msgBody).user), []);
    assert.deepEqual(ids(readWork(readAtom, outer).user), [
      "widget:mw-1",
      "widget:mw-2",
    ]);

    // Mounting into the Leaf surface updates `.all` and `.user` immediately.
    msgBody.innerHTML = '<div id="mw-1"></div><div id="mw-2"></div>';
    assert.deepEqual(ids(readWork(readAtom, msgBody).all), [
      "widget:mw-1",
      "widget:mw-2",
    ]);
    assert.deepEqual(ids(readWork(readAtom, msgBody).user), [
      "widget:mw-1",
      "widget:mw-2",
    ]);
    assert.deepEqual(ids(readWork(readAtom, outer).user), [
      "widget:mw-1",
      "widget:mw-2",
    ]);
    // Shared ancestor (`#page`) sees each queue row once, not twice.
    assert.deepEqual(ids(readWork(readAtom, page).user), [
      "widget:mw-1",
      "widget:mw-2",
    ]);

    // Removing a widget from the surface removes it from `.user` immediately too.
    document.getElementById("mw-2").remove();
    assert.deepEqual(ids(readWork(readAtom, msgBody).all), ["widget:mw-1"]);
    assert.deepEqual(ids(readWork(readAtom, msgBody).user), ["widget:mw-1"]);
    assert.equal(
      readWork(readAtom, msgBody).places.get("widget:mw-1"),
      document.getElementById("mw-1"),
    );
    assert.equal(
      readWork(readAtom, outer).places.get("widget:mw-1"),
      document.getElementById("outer-p"),
    );
    assert.equal(
      readWork(readAtom, page).places.get("widget:mw-1"),
      document.getElementById("outer-p"),
    );
  } finally {
    document.body.replaceChildren();
  }
});

test("readThreads(region) and readWork(region).places share canonical resolved thread placement", async () => {
  document.body.innerHTML =
    '<main id="doc"><section id="outer"><h2>Outer</h2><p id="outer-p">Intro words.</p>' +
    '<section id="inner"><h3>Inner</h3><p id="inner-p">Distinct inner quote phrase.</p></section>' +
    "</section></main>";
  const broadAsk = {
    id: "message:e-broad",
    source: { kind: "message", id: "e-broad" },
    thread: "t-broad",
    message: "e-broad",
    prompt: { text: "Check outer?", target: null },
    answer: null,
    end: null,
    next_actor: "user",
    state: "waiting",
    reason: null,
    outcome: null,
    answered: false,
  };
  const quoteAsk = {
    ...broadAsk,
    id: "message:e-quote",
    source: { kind: "message", id: "e-quote" },
    thread: "t-quote",
    message: "e-quote",
  };
  const row = (item) => ({
    id: item.id,
    kind: "question",
    thread: item.thread,
    owner: "user",
    subject: { kind: "thread", id: item.thread },
    also: [],
  });
  publish(
    [broadAsk, quoteAsk],
    [
      servedThread(
        [
          {
            id: "t-broad",
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            text: "Broader section + quote.",
            anchor: { element: "outer", quote: "Distinct inner quote phrase." },
          },
        ],
        {
          anchor: { element: "outer", quote: "Distinct inner quote phrase." },
          leading: broadAsk.id,
          resolved: null,
        },
      ),
      servedThread(
        [
          {
            id: "t-quote",
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            text: "Quote only.",
            anchor: { quote: "Distinct inner quote phrase." },
          },
        ],
        {
          anchor: { quote: "Distinct inner quote phrase." },
          leading: quoteAsk.id,
          resolved: null,
        },
      ),
    ],
    [row(broadAsk), row(quoteAsk)],
  );
  try {
    const doc = document.getElementById("doc");
    const inner = document.getElementById("inner");
    const innerP = document.getElementById("inner-p");
    const docThreads = readThreads(readAtom, doc);
    const innerThreads = readThreads(readAtom, inner);
    const docObs = readWork(readAtom, doc);
    assert.deepEqual(
      docThreads.threads.map((t) => t.id),
      ["t-broad", "t-quote"],
    );
    assert.deepEqual(
      innerThreads.threads.map((t) => t.id),
      ["t-broad", "t-quote"],
    );
    assert.equal(docThreads.places.get("t-broad"), innerP);
    assert.equal(docThreads.places.get("t-quote"), innerP);
    assert.equal(docObs.places.get("message:e-broad"), innerP);
    assert.equal(docObs.places.get("message:e-quote"), innerP);

    // Once placeThreads() indexes threads, saved drafts, and the open anchored comment box,
    // regional reads and readers following them through `get` wake up and consult the
    // shared quote index instead of re-resolving quotes.
    const outerP = document.getElementById("outer-p");
    const seenBroad = [];
    const seenDraft = [];
    const seenPending = [];
    const follow = (read, seen) =>
      documentRuntime.registry.subscribe(Atom.make(read), (value) => seen.push(value), {
        immediate: true,
      });
    const stop = follow(
      (get) => readThreads(get, doc).places.get("t-broad") ?? null,
      seenBroad,
    );
    const stopDraft = follow(
      (get) => savedDraftPlace(get, "draft-1")?.place ?? null,
      seenDraft,
    );
    const stopPending = follow(
      (get) => pendingPlacement(get)?.place ?? null,
      seenPending,
    );
    pageScriptsRan.set(true);
    const liveThreads = readThreads(readAtom).threads;
    const readWith = ({ threads = liveThreads, saved = [], pending = null } = {}) =>
      placeThreads({ threads, saved, pending });
    const readArgs = {
      saved: [{ context: "draft-1", anchor: { element: "outer-p" } }],
      pending: { element: "inner-p" },
    };
    readWith(readArgs);
    // Re-reading unchanged placements ticks neither thread, draft, nor pending readers.
    readWith(readArgs);
    // Moving only the open anchored comment box ticks pendingPlacement without waking thread or
    // saved-draft subscribers.
    readWith({
      ...readArgs,
      pending: { element: "outer-p" },
    });
    stop();
    stopDraft();
    stopPending();
    assert.deepEqual(seenBroad, [innerP]);
    assert.deepEqual(seenDraft, [null, outerP]);
    assert.deepEqual(seenPending, [null, innerP, outerP]);
    assert.equal(placedThread(readAtom, "t-broad")?.place, innerP);
    const trackedDoc = readThreads(readAtom, doc);
    assert.deepEqual(
      trackedDoc.threads.map((t) => t.id),
      ["t-broad", "t-quote"],
    );
    assert.equal(trackedDoc.places.get("t-broad"), innerP);
    assert.equal(readWork(readAtom, doc).places.get("message:e-broad"), innerP);

    // Writing a placed thread's words into another region invalidates both
    // `readThreads(region)` and `readWork(region)` once placement tells the
    // move. (A browser also places a thread again when its element alone moves, as the
    // move collapses the live ranges over its words, which happy-dom leaves standing.)
    const moved = document.createElement("section");
    moved.id = "moved";
    document.getElementById("outer").append(moved);
    assert.deepEqual(readThreads(readAtom, moved).threads, []);
    assert.deepEqual(readWork(readAtom, moved).user, []);
    const told = placedAgain("t-broad");
    const movedP = /** @type {Element} */ (innerP.cloneNode(true));
    innerP.remove();
    moved.append(movedP);
    await told;
    assert.deepEqual(
      readThreads(readAtom, moved).threads.map((t) => t.id),
      ["t-broad", "t-quote"],
    );
    assert.deepEqual(
      readWork(readAtom, moved).user.map((item) => item.id),
      ["message:e-broad", "message:e-quote"],
    );

    // A tracked thread whose anchor resolves nowhere (e.g. detached) falls back to its
    // connected section via `tracks(id)` without re-resolving.
    const detachedThread = servedThread(
      [
        {
          id: "t-detached",
          kind: "comment",
          author: "agent",
          agent: "Claude",
          revision: 1,
          text: "Detached on outer.",
          anchor: { element: "outer", quote: "No longer here.", detached: true },
        },
      ],
      {
        anchor: { element: "outer", quote: "No longer here.", detached: true },
        resolved: null,
      },
    );
    publish(
      [broadAsk, quoteAsk],
      [...liveThreads, detachedThread],
      [row(broadAsk), row(quoteAsk)],
    );
    readWith({ threads: readThreads(readAtom).threads });
    assert.equal(placedThread(readAtom, "t-detached"), undefined);
    assert.equal(
      readThreads(readAtom, doc).places.get("t-detached"),
      document.getElementById("outer"),
    );

    // A tracked thread whose quoted text is gone falls back to its connected section
    // without re-resolving, and leaves regional readings once that section is gone.
    movedP.textContent = "Rewritten words.";
    readWith({ threads: readThreads(readAtom).threads });
    assert.equal(
      placedThread(readAtom, "t-broad")?.place,
      document.getElementById("outer"),
    );
    assert.equal(
      readThreads(readAtom, doc).places.get("t-broad"),
      document.getElementById("outer"),
    );
    document.getElementById("outer").remove();
    readWith({ threads: readThreads(readAtom).threads });
    assert.equal(readThreads(readAtom, doc).places.get("t-broad"), undefined);
    assert.equal(readThreads(readAtom, doc).places.get("t-detached"), undefined);
    assert.equal(readWork(readAtom, doc).places.get("message:e-broad"), undefined);
  } finally {
    placeThreads({
      threads: [],
      saved: [],
      pending: null,
    });
    pageScriptsRan.set(false);
    document.body.replaceChildren();
  }
});

test("Source-region readWork and readThreads file once in O(1) and preserve exact quote placement", async () => {
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { EMPTY_SOURCE, indexSourceById, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  // Source-region reads share one page filing across 8 and 64 regions (O(1) per region):
  // counted in the ids the reads look up on the page and the Questions rows they visit,
  // which the filing walks once for every region.
  const { workListsAtom } = await import("/runtime/state/work-list-api.js");
  const ITERATIONS = ["map", "filter", "forEach", "some", "every", "find", "findLast"];
  const sourceLookups = (/** @type {number} */ n) => {
    const ids = Array.from({ length: n }, (_, k) => `sr${k}`);
    const html = ids
      .map((id) => `<section id="${id}"><div id="${id}-ask"></div></section>`)
      .join("");
    document.body.innerHTML = html;
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const nodes = walkSource(tpl.content);
    const byId = indexSourceById(nodes);
    for (const [id, src] of byId) {
      const el = document.getElementById(id);
      if (el) el.lfDrawn = { source: src };
    }
    documentRuntime.registry.set(pageSourceAtom, nodes);
    publish(ids.map((id) => served(`${id}-ask`)));
    const regions = ids.map((id) => byId.get(id));
    const rows = readAtom(workListsAtom).questions;
    assert.equal(rows.length, n);
    const lookup = document.getElementById;
    let count = 0;
    document.getElementById = function (id) {
      count++;
      return lookup.call(this, id);
    };
    // Each walk of the Questions rows counts each row it visits.
    const iterations = Object.fromEntries(
      [...ITERATIONS, Symbol.iterator].map((name) => [name, Array.prototype[name]]),
    );
    for (const name of [...ITERATIONS, Symbol.iterator])
      Array.prototype[name] = function (...args) {
        if (this === rows) count += this.length;
        return iterations[name].apply(this, args);
      };
    try {
      assert.deepEqual(
        regions.map((region) => {
          const held = readWork(readAtom, region);
          return [...held.all, ...held.user].map((item) => item.id);
        }),
        ids.map((id) => [`widget:${id}-ask`, `widget:${id}-ask`]),
      );
    } finally {
      for (const name of [...ITERATIONS, Symbol.iterator])
        Array.prototype[name] = iterations[name];
      document.getElementById = lookup;
      documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
      document.body.replaceChildren();
    }
    return count / n;
  };
  assert.equal(sourceLookups(64), sourceLookups(8));
});

test("multi-copy message questions require an explicit scope and resolve per region", () => {
  document.body.innerHTML =
    '<div id="surface-a"><div class="lf-msg" data-lf-event="m1"><div class="lf-msg-body">' +
    '<div id="reply-pick"><button id="btn-a">Pick</button></div>' +
    "</div></div></div>" +
    '<div id="surface-b"><div class="lf-msg" data-lf-event="m1"><div class="lf-msg-body">' +
    '<div id="reply-pick"><button id="btn-b">Pick</button></div>' +
    "</div></div></div>";
  const record = {
    id: "widget:reply-pick",
    thread: "t1",
    message: "m1",
    source: { kind: "widget", id: "reply-pick" },
    prompt: { target: "reply-pick" },
  };
  const items = indexed([record]);
  const surfaceA = document.getElementById("surface-a");
  const surfaceB = document.getElementById("surface-b");
  const copyA = surfaceA.querySelector("#reply-pick");
  const copyB = surfaceB.querySelector("#reply-pick");
  const btnB = surfaceB.querySelector("#btn-b");
  try {
    assert.equal(questionPlace(record, items).source, null);
    assert.equal(questionPlace(record, items, surfaceA).source, copyA);
    assert.equal(questionPlace(record, items, surfaceB).source, copyB);
    assert.equal(questionHolding(items, btnB), record);
  } finally {
    document.body.replaceChildren();
  }
});
