/* The suggestion widget's update, view, mount, margin contribution, word emphasis,
   keyboard digits, Accept all, and optimistic/refusal/retry delivery (`Story`,
   `HtmlPlay`, `BrowserHost`, `TestClock`). Layout geometry, margin positioning, CSS
   transitions/folds, and browser focus painting live in
   `tests/e2e/browser/widgets/suggestions.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator } from "effect/ui/testing";
import { Atom, AtomRegistry, Context, Effect, Layer } from "/vendor/effect.js";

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

const { useBoot } = await import("./boot.mjs");
const boot = useBoot();
const { mountTree } = boot;
const { RecordAction, UndoAction } = await import("/runtime/leaf.js");
const { WatchAnswers } = await import("/runtime/host/answer-digits.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { pageControls } = await import("/runtime/base/page-controls.js");
const { runtimeAtoms } = await import("/runtime/state/context.js");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { pageSourceAtom } = await import("/runtime/state/page-source.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { freshKey, walkSource } = await import("/runtime/readings/authored-tree.js");
const { stageAuthoredStates } = await import("/runtime/records/projection/authored.js");
const { stageWidgetDescriptors } =
  await import("/runtime/records/widget-descriptors.js");
const { contributionEntries } = await import("/runtime/features/contributions.js");
const { askedFocus } = await import("/runtime/features/contribution-controls.js");
const { acceptAll } = await import("/runtime/features/question-view.js");
const { Delivery, sendingLayer } = await import("/runtime/host/delivery.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { announcementAtom, noticeReadingAtom } =
  await import("/runtime/transport/notifications.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { CommandDispatch, Sending, Undo } =
  await import("/runtime/records/app-services.js");
const { commandDispatchLayer } = await import("/runtime/records/pending/dispatch.js");
const { makeUndo } = await import("/runtime/records/undo.js");
const { AdvertisesKeys } = await import("/runtime/dom/keyboard/shown-keys.js");
const { KEY_SCOPE } = await import("/runtime/dom/keyboard/key-location.js");
const { Suggestion, default: SuggestionWidget } =
  await import("../../browser/widgets/lf-suggestion.js");
const { acts } = await import("./acts.mjs");
const { effectTest, playTest, storyTest } = await import("./effect-test.mjs");
const { createPageServer, documentServicesLayer } =
  await import("./in-process-page.mjs");
const { drawSettled } = await import("./mount-tree.mjs");
const { defineTestWidget } = await import("./test-widgets.mjs");
const { settled } = await import("./timing.mjs");
const { servedRegistry } = await import("../served.mjs");

defineTestWidget("lf-suggestion", SuggestionWidget);
adoptRegistry(servedRegistry());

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

/** Adopt a canonical `createPageServer` state and document metadata into `applicationState`. */
function adoptServerDoc(server, state = server.state()) {
  const rev = server.activeRevision;
  const scratch = document.createElement("div");
  scratch.innerHTML = server.htmlOf(rev);
  adoptRegistry(server.registry);
  documentRuntime.registry.set(pageSourceAtom, walkSource(scratch));
  applicationState.identify(rev);
  applicationState.adopt(state, {
    ...applicationState.peek().document,
    revision: rev,
    registry: server.registry,
    authored: stageAuthoredStates(scratch),
    descriptors: stageWidgetDescriptors(scratch, { kind: "page", revision: rev }),
  });
}

/** Mount authored markup containing `<lf-suggestion>` through Leaf's real `mountTree` +
 *  `SuggestionMount` pipeline backed by `createPageServer`.
 *  @param {{ after: (fn: () => unknown) => void }} t
 *  @param {string} markup
 *  @param {{ layer?: any, keys?: boolean, server?: ReturnType<typeof createPageServer> }} [options] */
async function mountSuggestionMarkup(
  t,
  markup,
  { layer = Layer.empty, keys = false, server: existingServer } = {},
) {
  const server = existingServer ?? createPageServer({ html: `<main>${markup}</main>` });
  const peer = server.peer();
  if (!existingServer) {
    documentRuntime.registry.reset();
    documentRuntime.registry.mount(askedFocus);
  }
  adoptServerDoc(server);
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, sourceChildren(markup), { keys, layer });
  t.after(async () => {
    tree.close();
    await settled();
    container.remove();
    documentRuntime.registry.reset();
  });
  await drawSettled();
  return {
    server,
    peer,
    container,
    element: () =>
      /** @type {HTMLElement | null} */ (container.querySelector("lf-suggestion")),
    decide: async (id, outcome) => {
      const [status, body] = peer.action(id, "decide", { outcome });
      assert.equal(status, 200, JSON.stringify(body));
      applicationState.adopt(body.state);
      await drawSettled();
      return body.event;
    },
    undoEvent: async (ev) => {
      const [status, body] = peer.undo(ev.id);
      assert.equal(status, 200, JSON.stringify(body));
      applicationState.adopt(body.state);
      await drawSettled();
    },
    revise: async (nextMarkup) => {
      const nextRev = server.activeRevision + 1;
      server.publish(nextRev, `<main>${nextMarkup}</main>`, { broadcast: false });
      adoptServerDoc(server);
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

/** The seat's sight of the answers, which all show in a test host. */
const answersShown = WatchAnswers.toLayer(() =>
  Effect.succeed({ hides: () => false, show: () => {} }),
);

const noopActionsLayer = () =>
  Layer.mergeAll(
    answersShown,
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
//               deletion target, reduced motion, margin digit keys ----------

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
  const mounted = await mountSuggestionMarkup(t, partialMarkup, {
    layer: noopDispatchLayer(),
  });
  assert.ok(highlightCount(mounted.container, "lf-sug-del") >= 1);
  assert.ok(highlightCount(mounted.container, "lf-sug-ins") >= 1);

  // Settling clears word emphasis and marks lf-old retired.
  const accepted = await mounted.decide("sug-partial", "accept");
  assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
  assert.equal(
    mounted.element()?.querySelector("lf-old")?.hasAttribute("data-lf-retired"),
    true,
  );
  assert.equal(highlightCount(mounted.container, "lf-sug-del"), 0);
  assert.equal(highlightCount(mounted.container, "lf-sug-ins"), 0);

  // Undoing restores word emphasis and clears retirement.
  await mounted.undoEvent(accepted);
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

  const accepted = await mounted.decide("sug-focus", "accept");
  assert.equal(readAtom(askedFocus)?.ask.offered, offered);
  assert.equal(readAtom(askedFocus)?.ask.key, "undo");
  assert.equal(readAtom(askedFocus)?.ask.cause, "return");

  // Reset back to pending.
  await mounted.undoEvent(accepted);

  // 2. Remote decision while focus stands inside the kept slot does NOT steal focus.
  const wasBtn = mounted.container.querySelector("#was");
  assert.ok(wasBtn);
  wasBtn.focus();
  wasBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  const beforeKeptReject = readAtom(askedFocus)?.ask;
  const rejected = await mounted.decide("sug-focus", "reject");
  assert.equal(readAtom(askedFocus)?.ask, beforeKeptReject);

  // 3. Remote decision while focus stands inside the retired slot hands focus to Undo.
  await mounted.undoEvent(rejected);
  const nowBtn = mounted.container.querySelector("#now");
  assert.ok(nowBtn);
  nowBtn.focus();
  nowBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  const beforeRetiredReject = readAtom(askedFocus)?.ask;
  await mounted.decide("sug-focus", "reject");
  const afterAsk = readAtom(askedFocus)?.ask;
  assert.notEqual(afterAsk, beforeRetiredReject);
  assert.equal(afterAsk?.offered, offered);
  assert.equal(afterAsk?.key, "undo");
  assert.equal(afterAsk?.cause, "return");
});

test("Suggestion names its own authored words ignoring runtime DOM chrome, keeps its own target for deletions, honors reduced motion, and answers digits from margin controls", async (t) => {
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
  const rejected = await mounted.decide("sug-named", "reject");
  assert.deepEqual(animated, []);

  // Pressing "1" on the margin control now withdraws the rejection via Undo.
  marginProxy.focus();
  marginProxy.dispatchEvent(
    new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }),
  );
  await drawSettled();
  assert.deepEqual(undos, [{ verb: "decide" }]);

  await mounted.undoEvent(rejected);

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
  const accepted = await mounted.decide("sug-named", "accept");
  assert.deepEqual(animated, ["lf-old"]);

  // 3. An accepted deletion offers Undo on the suggestion itself, and withdraws it when
  //    undoable becomes false.
  await mounted.undoEvent(accepted);
  await mounted.revise(
    '<lf-suggestion id="sug-named"><lf-old>Check the thermostat every Sunday.</lf-old></lf-suggestion>',
  );
  const deletionOffer = contributionFor("sug-named");
  assert.ok(deletionOffer);
  assert.equal(deletionOffer.target, mounted.element());
  await mounted.decide("sug-named", "accept");
  assert.equal(deletionOffer.target, mounted.element());
  assert.equal(
    deletionOffer.reading.entries[0]?.accessibleLabel,
    "Undo accepting the suggested deletion: Check the thermostat every Sunday.",
  );

  const nonUndoable = mounted.server.state();
  nonUndoable.browser.views[String(mounted.server.activeRevision)].undo = [];
  applicationState.adopt(nonUndoable);
  await drawSettled();
  assert.deepEqual(deletionOffer.reading.entries, []);
});

// ---------- 4. Accept all, optimistic state, refusal rollback, ambiguous retry, refused Undo ----------

test("Accept all tracks pending suggestions, and answers each as one act", (t) =>
  Effect.gen(function* () {
    const ids = ["sug-refill", "sug-thistle", "sug-in-card"];
    const recorded = [];
    const markup = ids
      .map(
        (id) =>
          `<lf-suggestion id="${id}"><lf-old>Old ${id}.</lf-old><lf-new>New ${id}.</lf-new></lf-suggestion>`,
      )
      .join("");
    const mounted = yield* Effect.promise(() =>
      mountSuggestionMarkup(t, markup, { layer: noopDispatchLayer(recorded) }),
    );

    const noted = [];
    const undoLayer = Layer.succeed(Undo, {
      retainGesture: (made) => noted.push(made),
    });
    yield* Layer.build(
      acceptAll.pipe(
        Layer.provide(
          Layer.mergeAll(
            undoLayer,
            noopDispatchLayer(recorded),
            Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
          ),
        ),
      ),
    );

    const acceptControl = () =>
      pageControls().find((row) => row.key === "accept-all") ?? null;

    assert.equal(acceptControl()?.label, "Accept all (3)");

    // Accepting one decrements the count to 2.
    yield* Effect.promise(() => mounted.decide("sug-refill", "accept"));
    assert.equal(acceptControl()?.label, "Accept all (2)");

    // Pressing Accept all answers only the 2 suggestions still open.
    acceptControl().press();
    yield* Effect.promise(() => drawSettled());
    assert.deepEqual(
      recorded.map((action) => action.summary),
      [
        "Accepted suggested change: New sug-thistle.",
        "Accepted suggested change: New sug-in-card.",
      ],
    );
    assert.deepEqual(noted, [recorded.map(({ attempt }) => attempt)]);

    // Once all 3 are settled, Accept all disappears from page controls.
    yield* Effect.promise(() => mounted.decide("sug-thistle", "accept"));
    yield* Effect.promise(() => mounted.decide("sug-in-card", "accept"));
    assert.equal(acceptControl(), null);
  }).pipe(Effect.scoped, Effect.runPromise));

effectTest(
  "optimistic acceptance stays plain while held, refusal returns to pending with notice, ambiguous failure retries with same attempt, and refused Undo keeps rejected state",
  (t) =>
    Effect.gen(function* () {
      const markup =
        '<lf-suggestion id="sug"><lf-old><p id="was">Retry twice.</p></lf-old><lf-new><p id="now">Retry three times.</p></lf-new></lf-suggestion>';
      const server = createPageServer({ html: `<main>${markup}</main>` });
      const http = server.createHttp();
      documentRuntime.registry.reset();
      documentRuntime.registry.mount(Atom.make((get) => get(errorsAtom)));
      t.after(() => {
        http.closeStreams();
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
        Layer.provideMerge(documentServicesLayer(server, http.client)),
      );
      const deliveryCtx = yield* Layer.build(fullDelivery);

      const sending = Context.get(deliveryCtx, Sending);
      const undoService = Effect.runSync(
        makeUndo.pipe(
          Effect.provide(
            Layer.merge(
              acts({ send: sending.send, post: sending.post }, boot.context),
              Layer.succeedContext(deliveryCtx),
            ),
          ),
        ),
      );

      const dispatchLayer = commandDispatchLayer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            acts({}, boot.context),
            Layer.succeedContext(deliveryCtx),
            Layer.succeed(Undo, undoService),
          ),
        ),
      );

      const mounted = yield* Effect.promise(() =>
        mountSuggestionMarkup(t, markup, { layer: dispatchLayer, server }),
      );
      const sync = () => Effect.promise(() => drawSettled());
      const eventPosts = () => http.requests.filter((r) => r.path === "/api/event");

      const offered = contributionFor("sug");
      assert.ok(offered);
      const entryKeys = () => offered.reading.entries.map((e) => e.key);

      // 1. Optimistic accept while POST is held: Accept/Reject gone, Undo enabled immediately,
      //    no aria-busy on host, data-lf-state="accept" set, lf-old retired.
      const acceptHold = http.hold("/api/event");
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
      const heldAccept = yield* Effect.promise(() => acceptHold.next());
      heldAccept.fulfill(400, {
        ok: false,
        final: true,
        error: "refused before append",
      });
      acceptHold.release();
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
      const beforeRetry = eventPosts().length;
      const retryHold = http.hold("/api/event");
      document.body.focus();
      offered.registration.activate("accept");
      const failedPost = yield* Effect.promise(() => retryHold.next());
      failedPost.fail("Failed to fetch");
      retryHold.release();
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "accept");
      yield* TestClock.adjust("5 seconds");
      yield* sync();
      const retryBatch = eventPosts().slice(beforeRetry);
      assert.equal(retryBatch.length, 2, "ambiguous decision retried once");
      assert.equal(
        retryBatch[0].body.attempt,
        retryBatch[1].body.attempt,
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

      const stopRefuse = http.refuse("/api/event", {
        status: 400,
        body: { ok: false, final: true, error: "refused before append" },
      });
      offered.registration.activate("undo");
      yield* sync();
      assert.deepEqual(entryKeys(), ["undo"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), "reject");
      assert.ok(
        readAtom(errorsAtom).some((err) => /Undo failed/.test(err.message)) ||
          /Undo failed/.test(String(readAtom(noticeReadingAtom).message)),
        `expected Undo failed, got errors=${JSON.stringify(readAtom(errorsAtom))} notice=${JSON.stringify(readAtom(noticeReadingAtom))}`,
      );

      stopRefuse();
      offered.registration.activate("undo");
      yield* sync();
      assert.deepEqual(entryKeys(), ["accept", "reject"]);
      assert.equal(mounted.element()?.getAttribute("data-lf-state"), null);
    }),
);
