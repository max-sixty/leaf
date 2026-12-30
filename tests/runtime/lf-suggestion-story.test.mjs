/* The suggestion widget's update, view, mount, margin contribution, word emphasis,
   keyboard digits, Accept all, and optimistic/refusal/retry delivery (`Story`,
   `HtmlPlay`, `BrowserHost`, `TestClock`). Layout geometry, margin positioning, CSS
   transitions/folds, and browser focus painting live in
   `tests/e2e/browser/widgets/suggestions.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator } from "effect/ui/testing";
import { Effect, Layer } from "/vendor/effect-ui.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

// Install a controllable reduced-motion MediaQueryList before `motion.ts` captures
// `matchMedia("(prefers-reduced-motion: reduce)")` at module load time.
let reducedMotion = false;
const origMatchMedia = globalThis.matchMedia.bind(globalThis);
globalThis.matchMedia = window.matchMedia = (query) => {
  if (!query.includes("prefers-reduced-motion")) return origMatchMedia(query);
  return {
    get matches() {
      return reducedMotion;
    },
    media: query,
    addEventListener() {},
    removeEventListener() {},
  };
};

await import("./boot.mjs");
const { RecordAction, UndoAction } = await import("/runtime/effect-widget.js");
const { getService } = await import("/runtime/base/document-context.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { pageControls } = await import("/runtime/base/page-controls.js");
const { runtimeAtoms } = await import("/runtime/state/context.js");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { freshKey, walkSource } = await import("/runtime/readings/authored-tree.js");
const { contributionEntries } = await import("/runtime/features/contributions.js");
const { askedFocus } = await import("/runtime/features/contribution-controls.js");
const { acceptAll } = await import("/runtime/features/question-view.js");
const { Delivery, sendingLayer } = await import("/runtime/host/delivery.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { announcementAtom, noticeReadingAtom } =
  await import("/runtime/transport/notifications.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { AnchorTravel, CommandDispatch, Sending, Undo } =
  await import("/runtime/records/app-services.js");
const { commandDispatchLayer } = await import("/runtime/records/pending/dispatch.js");
const { makeUndo } = await import("/runtime/records/undo.js");
const { AdvertisesKeys } = await import("/runtime/dom/keyboard/shown-keys.js");
const { KEY_SCOPE } = await import("/runtime/dom/keyboard/key-location.js");
const { Suggestion, default: SuggestionWidget } =
  await import("../../browser/widgets/lf-suggestion.js");
const { acts, answering } = await import("./acts.mjs");
const { effectTest, playTest, provideDocumentTestLayer, storyTest } =
  await import("./effect-test.mjs");
const { drawSettled, mountTree } = await import("./mount-tree.mjs");
const { registerTestWidget } = await import("./test-widgets.mjs");
const { settled } = await import("./timing.mjs");
const { servedState, servedWorkListRow } = await import("../served.mjs");

registerTestWidget("lf-suggestion", SuggestionWidget);

const DECIDE_SPEC = { unit: "widget", record: { kind: "value" } };
const SUGGESTION_DECL = {
  content: "members",
  inline: true,
  question: "decide",
  verbs: { decide: { ...DECIDE_SPEC, writer: "user" } },
};
const SUGGESTION_REGISTRY = {
  $layer: { identity: "lf-suggestion-story" },
  $modules: { "lf-suggestion": "/widgets/lf-suggestion.js" },
  "lf-suggestion": SUGGESTION_DECL,
  "lf-old": { owners: ["lf-suggestion"], inline: true },
  "lf-new": { owners: ["lf-suggestion"], inline: true },
  $states: {
    "lf-suggestion": { decide: { writer: "user", definition: {} } },
  },
};
adoptRegistry(SUGGESTION_REGISTRY);

/** Parse authored HTML into `SourceNode[]` as Leaf's runtime hands a widget.
 * @param {string} markup */
const sourceChildren = (markup) => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return walkSource(template.content, { keyOf: (el) => el.id || freshKey() });
};

/** @param {string | null} outcome @param {{ available?: boolean, undoable?: boolean }} [opts] */
const stateOf = (outcome, { available = true, undoable = true } = {}) => ({
  decide: {
    available,
    undoable,
    detail: outcome ? { outcome } : {},
    ...(outcome ? { action: "decide" } : {}),
  },
});

const defaultChildren = sourceChildren(
  '<lf-old><p id="was">Retry twice.</p></lf-old><lf-new><p id="now">Retry three times.</p></lf-new>',
);

/** @param {object} [overrides] */
const makeProps = (overrides = {}) => ({
  id: "sug",
  attrs: { id: "sug" },
  readonly: false,
  children: defaultChildren,
  state: stateOf(null),
  ...overrides,
});

const contributionFor = (/** @type {string} */ id) =>
  [...contributionEntries()].find((entry) => entry.key === `suggestion:${id}`) ?? null;

const highlightCount = (/** @type {Element} */ root, /** @type {string} */ name) =>
  [...(CSS.highlights.get(name) ?? [])].filter((r) => root.contains(r.startContainer))
    .length;

/** Mount authored markup containing `<lf-suggestion>` through Leaf's real `Seat` +
 *  `drawRoot` + `SuggestionMount` pipeline (`mountTree`).
 *  @param {{ after: (fn: () => unknown) => void }} t
 *  @param {string} markup
 *  @param {{ layer?: any, keys?: boolean }} [options] */
async function mountSuggestionMarkup(
  t,
  markup,
  { layer = Layer.empty, keys = false } = {},
) {
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, sourceChildren(markup), { keys, layer });
  t.after(async () => {
    tree.close();
    await settled();
    container.remove();
  });
  await drawSettled();
  return {
    container,
    element: () =>
      /** @type {HTMLElement | null} */ (container.querySelector("lf-suggestion")),
    revise: async (nextMarkup) => {
      tree.revise(sourceChildren(nextMarkup));
      await drawSettled();
    },
  };
}

const noopDispatchLayer = (recorded = [], undos = []) =>
  Layer.succeed(CommandDispatch, {
    dispatchWidget: () => Promise.resolve(true),
    recordWidgetAction: (_identity, action) => {
      recorded.push(action);
      return Promise.resolve(true);
    },
    takeBackWidgetAction: (_identity, args) => {
      undos.push(args);
      return Promise.resolve(true);
    },
  });

const noopActionsLayer = () =>
  Layer.mergeAll(
    RecordAction.toLayer(() => Effect.succeed("admitted")),
    UndoAction.toLayer(() => Effect.succeed("admitted")),
  );

// ---------- 1. Story unit tests ----------

test("Suggestion records accept/reject decisions, withdraws via UndoAction, and ignores invalid states", () => {
  storyTest(Suggestion, makeProps(), (s) => {
    s.shared(AdvertisesKeys, false);
    // Undid while pending is ignored.
    s.send({ _tag: "Undid" }).expectNone();
    // Decided records `decide` with outcome and formatted summary.
    s.send({ _tag: "Decided", outcome: "accept", label: "change: Retry three times." })
      .expectExact(
        RecordAction.make({
          verb: "decide",
          detail: { outcome: "accept" },
          summary: "Accepted suggested change: Retry three times.",
        }),
      )
      .resolve(RecordAction, "admitted");
    // Asked increments count monotonically.
    s.send({ _tag: "Asked", answer: "reject" });
    assert.deepEqual(s.model.asked, { answer: "reject", count: 1 });
    s.send({ _tag: "Asked", answer: "reject" });
    assert.deepEqual(s.model.asked, { answer: "reject", count: 2 });
  });

  // Unavailable suggestion records nothing.
  storyTest(
    Suggestion,
    makeProps({ state: stateOf(null, { available: false }) }),
    (s) => {
      s.shared(AdvertisesKeys, false);
      s.send({
        _tag: "Decided",
        outcome: "accept",
        label: "change: Retry",
      }).expectNone();
    },
  );

  // Decided suggestion ignores further Decided and sends UndoAction on Undid.
  storyTest(Suggestion, makeProps({ state: stateOf("reject") }), (s) => {
    s.shared(AdvertisesKeys, false);
    s.send({ _tag: "Decided", outcome: "accept", label: "change: Retry" }).expectNone();
    s.send({ _tag: "Undid" })
      .expectExact(UndoAction.make({ verb: "decide" }))
      .resolve(UndoAction, "admitted");
  });
});

// ---------- 2. HtmlPlay: proposed quiet labels ----------

test("Suggestion draws proposed quiet labels while pending and clears them once decided", () => {
  const layer = noopActionsLayer();
  const quiet = Locator.className("lf-quiet");
  return playTest(
    Suggestion,
    makeProps(),
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(quiet).toHaveCount(2);
        yield* play
          .expect(Locator.inside(Locator.tag("lf-old"), quiet))
          .toHaveText("proposed deletion");
        yield* play
          .expect(Locator.inside(Locator.tag("lf-new"), quiet))
          .toHaveText("proposed insertion");

        play.root.setProps(makeProps({ state: stateOf("accept") }));
        yield* play.expect(quiet).toHaveCount(0);

        play.root.setProps(makeProps({ state: stateOf(null) }));
        yield* play.expect(quiet).toHaveCount(2);
      }),
    { layer },
  );
});

// ---------- 3. Mounted Suggestion: word emphasis, focus handoff, authored-only naming,
//               deletion target fallback, reduced motion, margin digit keys ----------

test("word-level emphasis highlights partial rewrites, clears on settlement, restores on undo, and paints nothing for a whole swap", async (t) => {
  const partialMarkup =
    '<lf-suggestion id="sug-partial">' +
    "<lf-old><p>Refill every feeder each morning.</p></lf-old>" +
    "<lf-new><p>Refill every feeder each evening.</p></lf-new>" +
    "</lf-suggestion>";
  const swapMarkup =
    '<lf-suggestion id="sug-partial">' +
    "<lf-old>Refill every feeder each morning.</lf-old>" +
    "<lf-new>The cameras watch seed levels overnight instead.</lf-new>" +
    "</lf-suggestion>";
  adoptSuggestionsState(["sug-partial"]);
  const mounted = await mountSuggestionMarkup(t, partialMarkup, {
    layer: noopDispatchLayer(),
  });
  assert.ok(highlightCount(mounted.container, "lf-sug-del") >= 1);
  assert.ok(highlightCount(mounted.container, "lf-sug-ins") >= 1);

  // Settling clears word emphasis and marks lf-old retired.
  adoptSuggestionsState(["sug-partial"], [], { "sug-partial": "accept" });
  await drawSettled();
  assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
  assert.equal(
    mounted.element()?.querySelector("lf-old")?.hasAttribute("data-lf-retired"),
    true,
  );
  assert.equal(highlightCount(mounted.container, "lf-sug-del"), 0);
  assert.equal(highlightCount(mounted.container, "lf-sug-ins"), 0);

  // Undoing restores word emphasis and clears retirement.
  adoptSuggestionsState(["sug-partial"]);
  await drawSettled();
  assert.equal(mounted.element()?.getAttribute("data-lf-state"), null);
  assert.ok(highlightCount(mounted.container, "lf-sug-del") >= 1);
  assert.ok(highlightCount(mounted.container, "lf-sug-ins") >= 1);

  // A whole swap shares too few characters to paint any word emphasis.
  await mounted.revise(swapMarkup);
  assert.equal(highlightCount(mounted.container, "lf-sug-del"), 0);
  assert.equal(highlightCount(mounted.container, "lf-sug-ins"), 0);
});

test("a pointer decision without button focus hands focus to Undo, and a remote decision hands focus out of a retired slot", async (t) => {
  const recorded = [];
  const slotMarkup =
    '<lf-suggestion id="sug-focus">' +
    '<lf-old><p>Fill the feeder. <button id="was" type="button">Log a fill</button></p></lf-old>' +
    '<lf-new><p>Fill the feeder when half-empty. <button id="now" type="button">Log a check</button></p></lf-new>' +
    "</lf-suggestion>";
  adoptSuggestionsState(["sug-focus"]);
  const mounted = await mountSuggestionMarkup(t, slotMarkup, {
    layer: noopDispatchLayer(recorded),
  });

  // 1. Pointer activation with document.activeElement === document.body still requests
  //    Undo focus once the accepted state commits (`pendingFocus`).
  document.body.focus();
  const offered = contributionFor("sug-focus");
  assert.ok(offered);
  assert.equal(offered.registration.activate("accept"), true);
  await drawSettled();
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].detail.outcome, "accept");

  adoptSuggestionsState(["sug-focus"], [], { "sug-focus": "accept" });
  await drawSettled();
  assert.equal(readAtom(askedFocus)?.ask.offered, offered);
  assert.equal(readAtom(askedFocus)?.ask.key, "undo");
  assert.equal(readAtom(askedFocus)?.ask.cause, "return");

  // Reset back to pending.
  adoptSuggestionsState(["sug-focus"]);
  await drawSettled();

  // 2. Remote decision while focus stands inside the kept slot does NOT steal focus.
  const wasBtn = mounted.container.querySelector("#was");
  assert.ok(wasBtn);
  wasBtn.focus();
  wasBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  const beforeKeptReject = readAtom(askedFocus)?.ask;
  adoptSuggestionsState(["sug-focus"], [], { "sug-focus": "reject" });
  await drawSettled();
  assert.equal(readAtom(askedFocus)?.ask, beforeKeptReject);

  // 3. Remote decision while focus stands inside the retired slot hands focus to Undo.
  adoptSuggestionsState(["sug-focus"]);
  await drawSettled();
  const nowBtn = mounted.container.querySelector("#now");
  assert.ok(nowBtn);
  nowBtn.focus();
  nowBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  const beforeRetiredReject = readAtom(askedFocus)?.ask;
  adoptSuggestionsState(["sug-focus"], [], { "sug-focus": "reject" });
  await drawSettled();
  const afterAsk = readAtom(askedFocus)?.ask;
  assert.notEqual(afterAsk, beforeRetiredReject);
  assert.equal(afterAsk?.offered, offered);
  assert.equal(afterAsk?.key, "undo");
  assert.equal(afterAsk?.cause, "return");
});

test("Suggestion names its own authored words ignoring runtime DOM chrome, falls back target for deletions, honours reduced motion, and answers digits from margin controls", async (t) => {
  const recorded = [];
  const undos = [];
  reducedMotion = true;
  document.body.setAttribute("data-lf-presented", "");
  const animated = [];
  const origAnimate = Element.prototype.animate;
  Element.prototype.animate = function () {
    animated.push(this.tagName.toLowerCase());
    return { cancel() {}, finish() {}, finished: Promise.resolve() };
  };
  t.after(() => {
    reducedMotion = false;
    document.body.removeAttribute("data-lf-presented");
    Element.prototype.animate = origAnimate;
  });

  const namedMarkup =
    '<lf-suggestion id="sug-named" style="display:block;--lf-motion-fold:180ms">' +
    '<lf-old><p id="was">Retry twice.</p></lf-old>' +
    '<lf-new><p id="now">Retry three times.</p></lf-new>' +
    "</lf-suggestion>";
  adoptSuggestionsState(["sug-named"]);
  const mounted = await mountSuggestionMarkup(t, namedMarkup, {
    layer: noopDispatchLayer(recorded, undos),
    keys: true,
  });
  const host = mounted.element();
  assert.ok(host);

  // Inject runtime-generated chrome inside <lf-new> DOM; authored summary must ignore it.
  const runtimeBadge = document.createElement("span");
  runtimeBadge.dataset.lfGen = "1";
  runtimeBadge.textContent = " 1 comment badge";
  mounted.container.querySelector("#now").append(runtimeBadge);

  const offered = contributionFor("sug-named");
  assert.ok(offered);
  assert.equal(offered.reading.subject, "Retry twice. → Retry three times.");
  assert.ok(
    offered.model.question,
    "pending suggestion contribution names its question scope",
  );

  // 1. A digit pressed while focused on a margin control carrying the contribution's
  //    question scope rejects ("2") and then withdraws ("1") without needing widget focus,
  //    recording authored words only.
  const marginProxy = document.createElement("button");
  marginProxy.type = "button";
  marginProxy.setAttribute(KEY_SCOPE, offered.model.question);
  mounted.container.append(marginProxy);
  marginProxy.focus();
  marginProxy.dispatchEvent(
    new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }),
  );
  await drawSettled();
  assert.deepEqual(recorded.at(-1), {
    verb: "decide",
    detail: { outcome: "reject" },
    summary: "Rejected suggested change: Retry three times.",
  });

  // Transition with reduced motion: animate must NOT be called.
  adoptSuggestionsState(["sug-named"], [], { "sug-named": "reject" });
  await drawSettled();
  assert.deepEqual(animated, []);

  // Pressing "1" on the margin control now withdraws the rejection via Undo.
  marginProxy.focus();
  marginProxy.dispatchEvent(
    new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }),
  );
  await drawSettled();
  assert.deepEqual(undos, [{ verb: "decide" }]);

  adoptSuggestionsState(["sug-named"]);
  await drawSettled();

  // 2. Accept with normal motion calls foldBlock/animate on lf-old and ignores DOM chrome.
  reducedMotion = false;
  marginProxy.focus();
  marginProxy.dispatchEvent(
    new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }),
  );
  await drawSettled();
  assert.deepEqual(recorded.at(-1), {
    verb: "decide",
    detail: { outcome: "accept" },
    summary: "Accepted suggested change: Retry three times.",
  });
  adoptSuggestionsState(["sug-named"], [], { "sug-named": "accept" });
  await drawSettled();
  assert.deepEqual(animated, ["lf-old"]);

  // 3. Deletion-only suggestion falls back its margin target to parentElement once accepted,
  //    and withdraws entries when undoable becomes false.
  adoptSuggestionsState(["sug-named"]);
  await mounted.revise(
    '<lf-suggestion id="sug-named"><lf-old>Check the thermostat every Sunday.</lf-old></lf-suggestion>',
  );
  const deletionOffer = contributionFor("sug-named");
  assert.ok(deletionOffer);
  assert.equal(deletionOffer.target(), mounted.element());
  adoptSuggestionsState(["sug-named"], [], { "sug-named": "accept" });
  await drawSettled();
  assert.equal(deletionOffer.target(), mounted.container);
  assert.equal(
    deletionOffer.reading.entries[0]?.accessibleLabel,
    "Undo accepting the suggested deletion: Check the thermostat every Sunday.",
  );

  adoptSuggestionsState(
    ["sug-named"],
    [],
    { "sug-named": "accept" },
    { undoable: false },
  );
  await drawSettled();
  assert.deepEqual(deletionOffer.reading.entries, []);
});

// ---------- 4. Accept all, optimistic state, refusal rollback, ambiguous retry, refused Undo ----------

let seq = 100;
const makeQuestion = (id, outcome = null) => ({
  id: `widget:${id}`,
  source: { kind: "widget", id, tag: "lf-suggestion" },
  thread: null,
  message: null,
  prompt: { text: `Change ${id}`, target: id },
  answer: outcome ? { event: { id: `ev-${id}` } } : null,
  end: null,
  next_actor: outcome ? null : "user",
  state: outcome ? "ended" : "waiting",
  reason: null,
  outcome: outcome ? "done" : null,
  answered: outcome !== null,
});

function adoptSuggestionsState(
  ids,
  events = [],
  outcomes = {},
  { undoable = true } = {},
) {
  const effectiveEvents = events.length
    ? events
    : Object.entries(outcomes).map(([widget, outcome], i) => ({
        id: `ev-${widget}-${i + 1}`,
        seq: i + 1,
        kind: "action",
        widget,
        verb: "decide",
        detail: { outcome },
        author: "user",
        revision: 1,
        ts: "2026-12-30T00:00:00Z",
      }));
  const questions = ids.map((id) => makeQuestion(id, outcomes[id] ?? null));
  const pendingRows = questions
    .filter((q) => !q.answered)
    .map((q) =>
      servedWorkListRow(q, {
        kind: "question",
        owner: "user",
        subject: { kind: "widget", id: q.source.id },
      }),
    );
  const doneRows = questions
    .filter((q) => q.answered)
    .map((q) =>
      servedWorkListRow(q, {
        kind: "question",
        owner: "user",
        subject: { kind: "widget", id: q.source.id },
      }),
    );
  const entries = effectiveEvents
    .filter((e) => e.kind === "action")
    .map((event) => ({
      event,
      coordinate: [event.widget, event.widget, "decide"],
      spec: DECIDE_SPEC,
      scope: "page",
      value: event.detail.outcome,
      invalidated: [],
      rank: null,
      in_force: true,
    }));
  const basisSeq = ++seq;
  const state = servedState({
    taken: basisSeq,
    reading: `sug-${basisSeq}`,
    events: effectiveEvents,
    browser: {
      basis: { through_seq: basisSeq },
      views: {
        1: {
          basis: { through_seq: basisSeq },
          questions,
          work_lists: { questions: pendingRows, done: doneRows },
          undo: undoable
            ? effectiveEvents
                .filter((e) => e.kind === "action")
                .map((event, idx, arr) => ({ event, newest: idx === arr.length - 1 }))
                .reverse()
            : [],
          document: {
            projection: {
              entries,
              desired: entries.map(({ event }) => event.id),
            },
          },
        },
      },
    },
  });
  adoptRegistry(SUGGESTION_REGISTRY);
  applicationState.identify(1);
  const doc = {
    ...applicationState.peek().document,
    registry: SUGGESTION_REGISTRY,
    authored: new Map(
      ids.map((id) => [
        id,
        {
          tag: "lf-suggestion",
          specs: new Map([["decide", DECIDE_SPEC]]),
          positions: {},
          state: { decide: { action: null, value: null, detail: {} } },
        },
      ]),
    ),
    descriptors: new Map(
      ids.map((id) => [
        id,
        {
          id,
          tag: "lf-suggestion",
          document: { kind: "page", revision: 1 },
          declaration: SUGGESTION_DECL,
          quoted: false,
        },
      ]),
    ),
  };
  applicationState.adopt(state, doc);
}

test("Accept all tracks pending suggestions and invokes accept() on each pending suggestion", (t) =>
  Effect.gen(function* () {
    const ids = ["sug-refill", "sug-thistle", "sug-in-card"];
    const recorded = [];
    adoptSuggestionsState(ids);
    const markup = ids
      .map(
        (id) =>
          `<lf-suggestion id="${id}"><lf-old>Old ${id}.</lf-old><lf-new>New ${id}.</lf-new></lf-suggestion>`,
      )
      .join("");
    yield* Effect.promise(() =>
      mountSuggestionMarkup(t, markup, { layer: noopDispatchLayer(recorded) }),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => adoptSuggestionsState([])));

    const anchorLayer = Layer.succeed(AnchorTravel, {
      openPageThread: async () => null,
    });
    yield* Layer.build(acceptAll.pipe(Layer.provide(anchorLayer)));

    const acceptControl = () =>
      pageControls().find((row) => row.key === "accept-all") ?? null;

    assert.equal(acceptControl()?.label, "Accept all (3)");

    // Accepting one decrements the count to 2.
    adoptSuggestionsState(ids, [], { "sug-refill": "accept" });
    yield* Effect.promise(() => drawSettled());
    assert.equal(acceptControl()?.label, "Accept all (2)");

    // Pressing Accept all invokes the real SuggestionMount `accept()` only on the 2 remaining pending suggestions.
    acceptControl().press();
    yield* Effect.promise(() => drawSettled());
    assert.deepEqual(
      recorded.map((action) => action.summary),
      [
        "Accepted suggested change: New sug-thistle.",
        "Accepted suggested change: New sug-in-card.",
      ],
    );

    // Once all 3 are settled, Accept all disappears from page controls.
    adoptSuggestionsState(ids, [], {
      "sug-refill": "accept",
      "sug-thistle": "accept",
      "sug-in-card": "accept",
    });
    assert.equal(acceptControl(), null);
  }).pipe(Effect.scoped, Effect.runPromise));

effectTest(
  "optimistic acceptance stays plain while held, refusal returns to pending with notice, ambiguous failure retries with same attempt, and refused Undo keeps rejected state",
  (t) =>
    Effect.gen(function* () {
      const realFetch = globalThis.fetch;
      let mode = "hold";
      let heldGate = null;
      const posted = [];
      let eventSeq = 0;
      const serverEvents = [];

      globalThis.fetch = async (url, init) => {
        const pathname = new URL(String(url)).pathname;
        if (pathname !== "/api/event") return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body ?? "{}"));
        posted.push(body);
        if (mode === "hold") {
          heldGate = Promise.withResolvers();
          const decision = await heldGate.promise;
          heldGate = null;
          return decision(body);
        }
        if (mode === "refuse-undo" && body.kind === "undo") {
          return Response.json(
            { ok: false, final: true, error: "refused before append" },
            { status: 400 },
          );
        }
        if (mode === "ambiguous-once") {
          mode = "ok";
          throw new TypeError("Failed to fetch");
        }
        const admitted = {
          ...body,
          id: `ev-${++eventSeq}`,
          seq: eventSeq,
          author: "user",
          ts: "2026-12-30T00:00:00Z",
        };
        if (body.kind === "undo") {
          const idx = serverEvents.findIndex((e) => e.id === body.undoes);
          if (idx >= 0) serverEvents.splice(idx, 1);
        } else {
          serverEvents.push(admitted);
        }
        const activeAction = serverEvents.findLast((e) => e.kind === "action");
        const outcome = activeAction?.detail?.outcome ?? null;
        adoptSuggestionsState(
          ["sug"],
          [...serverEvents],
          outcome ? { sug: outcome } : {},
        );
        return Response.json({
          ok: true,
          event: admitted,
          needs_reply: false,
          state: readAtom(runtimeAtoms.state),
        });
      };
      t.after(() => {
        globalThis.fetch = realFetch;
        for (const entry of applicationState.peek().unresolved)
          applicationState.refuse(entry.event.attempt);
        adoptSuggestionsState([]);
      });

      const appLayer = Layer.succeed(StateApplication, {
        stateInHand: () => readAtom(runtimeAtoms.state),
        receiveState: (state) => Effect.sync(() => applicationState.adopt(state)),
        settle: (commit) => Effect.sync(commit),
      });
      const fullDelivery = sendingLayer.pipe(
        Layer.provideMerge(
          Delivery.layer({
            accountRefused: () => {},
          }),
        ),
        Layer.provideMerge(appLayer),
        Layer.provideMerge(coreServicesLayer),
      );
      yield* provideDocumentTestLayer(fullDelivery);

      const sending = getService(Sending);
      const undoService = answering(makeUndo, {
        send: sending.send,
        post: sending.post,
      });

      adoptSuggestionsState(["sug"]);

      const dispatchLayer = commandDispatchLayer.pipe(
        Layer.provide(
          Layer.merge(
            acts({}),
            Layer.mergeAll(
              Layer.succeed(Sending, sending),
              Layer.succeed(Undo, undoService),
            ),
          ),
        ),
      );

      const mounted = yield* Effect.promise(() =>
        mountSuggestionMarkup(
          t,
          '<lf-suggestion id="sug"><lf-old><p id="was">Retry twice.</p></lf-old><lf-new><p id="now">Retry three times.</p></lf-new></lf-suggestion>',
          { layer: dispatchLayer },
        ),
      );
      const sync = () => Effect.promise(() => drawSettled());

      const offered = contributionFor("sug");
      assert.ok(offered);
      const entryKeys = () => offered.reading.entries.map((e) => e.key);

      // 1. Optimistic accept while POST is held: Accept/Reject gone, Undo enabled immediately,
      //    no aria-busy on host, data-lf-state="accept" set, lf-old retired.
      mode = "hold";
      offered.registration.activate("accept");
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(offered.reading.entries[0]?.disabled, false);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
      assert.equal(
        mounted.element()?.querySelector("lf-old")?.hasAttribute("data-lf-retired"),
        true,
      );
      assert.equal(mounted.element()?.getAttribute("aria-busy"), null);

      // 2. Refusal (400 final) returns to pending, restores Accept/Reject, clears data-lf-state,
      //    announces Not saved.
      assert.ok(heldGate, "POST /api/event is held");
      heldGate.resolve(() =>
        Response.json(
          { ok: false, final: true, error: "refused before append" },
          { status: 400 },
        ),
      );
      yield* sync();
      assert.deepEqual(entryKeys(), ["accept", "reject"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), null);
      assert.equal(
        mounted.element()?.querySelector("lf-old")?.hasAttribute("data-lf-retired"),
        false,
      );
      assert.ok(
        readAtom(errorsAtom).some((err) =>
          /Not saved: Accepted .+ — refused before append/.test(err.message),
        ),
        `expected refusal error, got: ${JSON.stringify(readAtom(errorsAtom))}`,
      );

      // 3. Ambiguous network error retries with the exact same `attempt`, keeping accepted
      //    state plain (no Accept/Reject) while retrying, then settles cleanly and announces
      //    via the live region without showing a visible notice.
      const beforeRetry = posted.length;
      mode = "ambiguous-once";
      document.body.focus();
      offered.registration.activate("accept");
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
      yield* TestClock.adjust("5 seconds");
      yield* sync();
      const retryBatch = posted.slice(beforeRetry);
      assert.equal(retryBatch.length, 2, "ambiguous decision retried once");
      assert.equal(
        retryBatch[0].attempt,
        retryBatch[1].attempt,
        "retry reused the exact same attempt",
      );
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
      assert.equal(
        readAtom(announcementAtom)?.words,
        "Accepted suggested change: Retry three times.",
      );
      assert.equal(readAtom(noticeReadingAtom).visible, false);

      // Undo the accepted decision cleanly back to pending.
      mode = "ok";
      offered.registration.activate("undo");
      yield* sync();
      assert.deepEqual(entryKeys(), ["accept", "reject"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), null);

      // 4. Reject, then refuse Undo -> keeps rejected outcome and Undo entry + Undo failed notice;
      //    retrying Undo withdraws cleanly.
      offered.registration.activate("reject");
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "reject");
      assert.match(
        offered.reading.entries[0]?.accessibleLabel ?? "",
        /^Undo rejecting/,
      );

      mode = "refuse-undo";
      offered.registration.activate("undo");
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "reject");
      assert.ok(
        readAtom(errorsAtom).some((err) => /Undo failed/.test(err.message)) ||
          /Undo failed/.test(String(readAtom(noticeReadingAtom).message)),
        `expected Undo failed, got errors=${JSON.stringify(readAtom(errorsAtom))} notice=${JSON.stringify(readAtom(noticeReadingAtom))}`,
      );

      mode = "ok";
      offered.registration.activate("undo");
      yield* sync();
      assert.deepEqual(entryKeys(), ["accept", "reject"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), null);
    }),
);
