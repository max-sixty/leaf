/* `<lf-inbox>` state-machine, view, `HtmlPlay`, and `Story.explore` tests. Real-browser
   cross-iframe `?focus=`, Tab stop, 390px layout, and touch checks live in
   `tests/e2e/browser/inbox.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import {
  AtomRegistry,
  Component,
  Effect,
  HtmlCommand,
  Layer,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { OfflinePages, LivePages, RecordAction } from "/runtime/leaf.js";
import { receiveLivePages } from "/runtime/host/live-pages.js";
import {
  flattenLiveDecisions,
  parkSignature,
} from "../../packages/inbox/widgets/inbox-model.js";
import { Inbox, InboxKept } from "../../packages/inbox/widgets/lf-inbox.js";
import { playTest, sceneTest, storyTest } from "./effect-test.mjs";

const livePage = (pageKey, title, questions, overrides = {}) => ({
  page_key: pageKey,
  url: `http://127.0.0.1:41001/${pageKey}/?t=tok`,
  title,
  claim_session: `s-${pageKey}`,
  session_name: null,
  session_cwd: "/Users/max/workspace/leaf",
  agent: "Claude",
  activity: {
    presence: "here",
    state: "idle",
    reason: null,
    intervention: null,
    detail: "",
    counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
    ts: "2026-12-30T18:00:00Z",
    next_transition_at: null,
  },
  questions,
  threads: { open: 0, unread: 0 },
  ...overrides,
});

const q = (id, title, kind = "widget", target = id, thread = null) => ({
  id,
  kind,
  title,
  target,
  thread,
});

const PAGES = [
  livePage("p-bench", "Indexer Benchmark", [
    q("widget:roaring", "Promote roaring bitmaps to default?", "widget", "dec-roaring"),
  ]),
  livePage("p-retry", "Retry Backoff Review", [
    q("widget:backoff", "Which retry schedule should ship?", "widget", "dec-backoff"),
    q("widget:timeout", "Default client timeout?", "widget", "dec-timeout"),
  ]),
];

const DECISIONS = flattenLiveDecisions(PAGES);
const [ROARING, BACKOFF, TIMEOUT] = DECISIONS;

const parkedState = (entries = {}) => ({
  park: {
    available: true,
    units: Object.fromEntries(
      Object.entries(entries).map(([decision, as]) => [
        decision,
        { detail: { decision, as } },
      ]),
    ),
  },
});

const defaultKept = { layout: null, parkedOpen: false };

const makeProps = ({ layout = "queue", parked = {}, readonly = false } = {}) => ({
  id: "inbox",
  attrs: { id: "inbox", layout },
  readonly,
  state: parkedState(parked),
});

const keepCmd = (patch) => InboxKept.set({ id: "inbox" }, { ...defaultKept, ...patch });

const parkCmd = (decision, park) =>
  RecordAction.make({
    verb: "park",
    detail: {
      decision: decision.key,
      as: park ? parkSignature(decision) : null,
    },
    summary: `${park ? "Parked" : "Unparked"} ${decision.title}`,
  });

const resolveFocusQueue = (s) => {
  const focus = s.pending.find(({ command }) => command.name === "Inbox.FocusQueue");
  assert.ok(focus, "expected pending Inbox.FocusQueue");
  return s.resolve(focus.command, Component.noop);
};

const ackMounts = (s) => {
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.mount) s.expectMount(node.mount);
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(s.view);
};

const openFind = (s) =>
  s
    .click(HtmlLocator.role("button", { name: "Find a question" }))
    .resolve(HtmlCommand.Focus, { found: true });

const withKeys = (scene, kept = defaultKept) => {
  scene.shared(ScopeBindings, {});
  scene.shared(AdvertisesKeys, true);
  scene.shared(InboxKept, kept);
  scene.shared(LivePages, null);
  scene.shared(OfflinePages, 0);
  ackMounts(scene);
};

// ---------- 1. Story: layout, stepping, off-queue Next, Park/Unpark, FrameReturn ----------

test("split layout cold-opens first decision, SetLayout persists via Kept, and Step clamps across open/parked", () => {
  storyTest(Inbox, makeProps({ layout: "split" }), (s) => {
    s.shared(InboxKept, defaultKept);
    // Loading (null) -> arrived (PAGES) triggers `SyncOpen` automatically.
    s.shared(LivePages, null);
    s.shared(LivePages, PAGES);
    assert.equal(s.model.shown?.key, ROARING.key);
    assert.equal(s.model.afterShownKey, BACKOFF.key);
    // `view` stays null on cold open so split layout derives "focus" via `viewOf`.
    assert.equal(s.model.view, null);

    // Step advances selectedKey + shown in split mode and focuses the queue row.
    s.send({ _tag: "Step", delta: 1 });
    assert.equal(s.pending.length, 1);
    resolveFocusQueue(s);
    assert.equal(s.model.selectedKey, BACKOFF.key);
    assert.equal(s.model.shown?.key, BACKOFF.key);

    // Stepping past end clamps at TIMEOUT without re-focusing once at the boundary.
    s.send({ _tag: "Step", delta: 1 });
    resolveFocusQueue(s);
    assert.equal(s.model.selectedKey, TIMEOUT.key);
    s.send({ _tag: "Step", delta: 1 }).expectNone();

    // Switching to queue persists layout via Kept and stays on focus while active.
    const queueKept = { ...defaultKept, layout: "queue" };
    s.send({ _tag: "SetLayout", layout: "queue" })
      .expectExact(keepCmd({ layout: "queue" }))
      .resolve(keepCmd({ layout: "queue" }), Component.noop);
    s.shared(InboxKept, queueKept);
    assert.equal(s.model.view, "focus");

    // BackToQueue returns to queue and focuses queue.
    s.send({ _tag: "BackToQueue" });
    resolveFocusQueue(s);
    assert.equal(s.model.view, "queue");
  });

  // Kept overrides authored layout attribute on render and expands parked band.
  sceneTest(
    Inbox,
    makeProps({
      layout: "queue",
      parked: { [TIMEOUT.key]: parkSignature(TIMEOUT) },
    }),
    (s) => {
      withKeys(s, { layout: "split", parkedOpen: true });
      s.shared(LivePages, null);
      s.shared(LivePages, PAGES);
      ackMounts(s);
      s.expect(Locator.className("lf-inbox-shell")).toHaveAttribute(
        "data-lf-inbox-layout",
        "split",
      );
      s.expect(Locator.className("lf-inbox-shell")).toHaveAttribute(
        "data-lf-inbox-view",
        "focus",
      );
      s.expect(Locator.className("lf-inbox-group-toggle")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    },
  );
});

test("the queue says how many offline pages it didn't read, whether or not others ask", () => {
  const words = "2 offline pages not read. Ask Claude to check them.";
  for (const [pages, none] of [
    [[], "No questions."],
    [PAGES, ""],
  ])
    sceneTest(Inbox, makeProps(), (s) => {
      withKeys(s);
      s.shared(LivePages, pages);
      const lines = () =>
        s.all(Locator.className("lf-rows-empty")).map((line) => Locator.textOf(line));
      assert.deepEqual(lines(), none ? [none] : []);
      s.shared(OfflinePages, 2);
      assert.deepEqual(lines(), none ? [none, words] : [words]);
    });
});

test("answering or withdrawing keeps active pane open until OpenNext preserves queue order or FrameReturn returns", () => {
  storyTest(Inbox, makeProps({ layout: "queue" }), (s) => {
    s.shared(InboxKept, defaultKept);
    s.shared(LivePages, PAGES);
    s.send({ _tag: "OpenDecision", decision: BACKOFF }).expectNone();
    assert.equal(s.model.shown?.key, BACKOFF.key);
    assert.equal(s.model.afterShownKey, TIMEOUT.key);
    const seq1 = s.model.focusSeq;

    // BACKOFF leaves the live list (answered/withdrawn): shown stays pinned on BACKOFF!
    const withoutBackoff = [
      PAGES[0],
      livePage("p-retry", "Retry Backoff Review", [PAGES[1].questions[1]]),
    ];
    s.shared(LivePages, withoutBackoff);
    assert.equal(s.model.shown?.key, BACKOFF.key);
    assert.equal(s.model.view, "focus");

    // OpenNext jumps to TIMEOUT (preserving original queue order after BACKOFF).
    s.send({ _tag: "OpenNext" }).expectNone();
    assert.equal(s.model.shown?.key, TIMEOUT.key);
    assert.equal(s.model.focusSeq, seq1 + 1);

    // FrameReturn in queue mode returns to queue focused on TIMEOUT.
    s.send({ _tag: "FrameReturn" });
    resolveFocusQueue(s);
    assert.equal(s.model.view, "queue");
    assert.equal(s.model.selectedKey, TIMEOUT.key);

    // When all questions leave, OpenNext returns to empty queue and focuses it.
    s.send({ _tag: "OpenDecision", decision: TIMEOUT }).expectNone();
    s.shared(LivePages, []);
    s.send({ _tag: "OpenNext" });
    resolveFocusQueue(s);
    assert.equal(s.model.shown, null);
    assert.equal(s.model.view, "queue");
  });
});

test("ParkDecision records per-unit park/unpark and handles concurrent parked decisions independently", () => {
  storyTest(Inbox, makeProps({ layout: "split" }), (s) => {
    s.shared(InboxKept, defaultKept);
    s.shared(LivePages, PAGES);
    s.send({ _tag: "OpenDecision", decision: BACKOFF }).expectNone();

    // Parking BACKOFF records per-unit park and advances shown to TIMEOUT.
    s.send({ _tag: "ParkDecision", decision: BACKOFF })
      .expectExact(parkCmd(BACKOFF, true))
      .resolve(RecordAction, Component.noop);
    assert.equal(s.model.shown?.key, TIMEOUT.key);

    // Another tab/device also parks TIMEOUT -> both BACKOFF and TIMEOUT are parked,
    // leaving only ROARING open; unparking BACKOFF records `as: null` without touching TIMEOUT.
    s.props(
      makeProps({
        layout: "split",
        parked: {
          [BACKOFF.key]: parkSignature(BACKOFF),
          [TIMEOUT.key]: parkSignature(TIMEOUT),
        },
      }),
    );
    s.send({ _tag: "ParkDecision", decision: BACKOFF })
      .expectExact(parkCmd(BACKOFF, false))
      .resolve(RecordAction, Component.noop);
    assert.equal(s.model.shown?.key, BACKOFF.key);

    // ToggleParkedBand persists via Kept.
    s.send({ _tag: "ToggleParkedBand" })
      .expectExact(keepCmd({ parkedOpen: true }))
      .resolve(keepCmd({ parkedOpen: true }), Component.noop);
  });

  // Parking the sole remaining open decision in queue layout returns to queue + FocusQueue.
  storyTest(
    Inbox,
    makeProps({
      layout: "queue",
      parked: {
        [ROARING.key]: parkSignature(ROARING),
        [BACKOFF.key]: parkSignature(BACKOFF),
      },
    }),
    (s) => {
      s.shared(InboxKept, defaultKept);
      s.shared(LivePages, PAGES);
      s.send({ _tag: "OpenDecision", decision: TIMEOUT }).expectNone();
      s.send({ _tag: "ParkDecision", decision: TIMEOUT });
      assert.equal(s.pending.length, 2);
      resolveFocusQueue(s);
      s.expectExact(parkCmd(TIMEOUT, true)).resolve(RecordAction, Component.noop);
      assert.equal(s.model.shown, null);
      assert.equal(s.model.view, "queue");
    },
  );
});

// ---------- 2. Scene: waiting badge across search, kind tags, off-queue UI, empty state ----------

test("the badge counts what waits regardless of search and drops on park", () =>
  sceneTest(Inbox, makeProps({ layout: "split" }), (s) => {
    withKeys(s);
    // Loading state before LivePages answers.
    s.shared(LivePages, null);
    s.expect(Locator.className("lf-rows-empty")).toHaveText("Loading…");
    s.expect(Locator.className("lf-badge-count")).toHaveCount(0);

    // LivePages arrives with 3 open decisions.
    s.shared(LivePages, PAGES);
    ackMounts(s);
    const rows = Locator.className("lf-inbox-row");
    const badge = Locator.className("lf-badge-count");
    const search = HtmlLocator.role("searchbox", { name: "Find a question" });
    s.expect(rows).toHaveCount(3);
    s.expect(badge).toHaveText("3");

    openFind(s);
    // Search narrows rows to 1, then 0, while badge keeps total unparked count (3).
    s.type(search, "timeout");
    s.expect(rows).toHaveCount(1);
    s.expect(badge).toHaveText("3");

    s.type(search, "nothing like it");
    s.expect(rows).toHaveCount(0);
    s.expect(Locator.className("lf-rows-empty")).toHaveText("Nothing matches.");
    s.expect(badge).toHaveText("3");

    // Parking 1 decision drops badge to 2 and exposes Parked group toggle; search still
    // leaves badge at 2.
    s.type(search, "");
    s.props(
      makeProps({
        layout: "split",
        parked: { [ROARING.key]: parkSignature(ROARING) },
      }),
    );
    s.expect(badge).toHaveText("2");
    s.expect(Locator.className("lf-inbox-group-toggle")).toHaveText("Parked1");
    s.type(search, "nothing like it");
    s.expect(rows).toHaveCount(0);
    s.expect(badge).toHaveText("2");

    // Concurrent park of second item leaves 1 open and Parked 2.
    s.type(search, "");
    s.props(
      makeProps({
        layout: "split",
        parked: {
          [ROARING.key]: parkSignature(ROARING),
          [TIMEOUT.key]: parkSignature(TIMEOUT),
        },
      }),
    );
    s.expect(rows).toHaveCount(1);
    s.expect(rows).toHaveText(/Which retry schedule should ship\?/);
    s.expect(Locator.className("lf-inbox-group-count")).toHaveText("2");

    // Emptying LivePages while a pane is open leaves the pane open with "No questions." in the queue.
    s.shared(LivePages, []);
    s.expect(Locator.className("lf-rows-empty")).toHaveText("No questions.");
    s.expect(badge).toHaveCount(0);
  }));

test("an empty split inbox renders queue view with No questions and Nothing matches on search", () =>
  sceneTest(Inbox, makeProps({ layout: "split" }), (s) => {
    withKeys(s);
    s.shared(LivePages, []);
    s.expect(Locator.className("lf-inbox-shell")).toHaveAttribute(
      "data-lf-inbox-view",
      "queue",
    );
    s.expect(Locator.className("lf-rows-empty")).toHaveText("No questions.");
    openFind(s);
    s.type(HtmlLocator.role("searchbox", { name: "Find a question" }), "retry");
    s.expect(Locator.className("lf-rows-empty")).toHaveText("Nothing matches.");
  }));

test("rows tag message replies and failed sends, and off-queue pane shows Left queue with no highlighted sibling", () =>
  sceneTest(Inbox, makeProps({ layout: "split" }), (s) => {
    withKeys(s);
    const taggedPages = [
      livePage("p-tags", "Indexer Benchmark", [
        q("widget:roaring", "Promote roaring bitmaps?", "widget", "dec-roaring"),
        q("m-reply", "Which run?", "message", null, "t-1"),
        q("m-retry", "Is it cold?", "update", null, "t-2"),
      ]),
    ];
    s.shared(LivePages, null);
    s.shared(LivePages, taggedPages);
    ackMounts(s);
    const tags = Locator.className("lf-tag");
    s.expect(tags).toHaveCount(2);
    assert.deepEqual(
      s.all(tags).map((node) => Locator.textOf(node)),
      ["Reply", "Send it again"],
    );

    // Same-count replacement (1 -> 1) replaces row text immediately while keeping active
    // withdrawn pane open with Left queue, Next button, no Park, and zero aria-current="true".
    s.expect(Locator.attr("aria-current", "true")).toHaveCount(1);
    const replaced = [
      livePage("p-tags", "Indexer Benchmark", [
        q("widget:zstd", "Enable zstd block compression?", "widget", "dec-zstd"),
      ]),
    ];
    s.shared(LivePages, replaced);
    s.expect(Locator.className("lf-inbox-provenance")).toHaveText(/Left queue/);
    s.expect(HtmlLocator.role("button", { name: /Next/ })).toExist();
    s.expect(HtmlLocator.role("button", { name: "Park" })).toHaveCount(0);
    s.expect(Locator.attr("aria-current", "true")).toHaveCount(0);
    s.expect(Locator.className("lf-inbox-row")).toHaveText(
      /Enable zstd block compression\?/,
    );
  }));

// ---------- 3. HtmlPlay: real clicks over RecordAction Layer & Kept storage ----------

test("HtmlPlay drives open, Show full page, Park, and Split layout Kept storage over real Layers", async () => {
  const actions = [];
  const layer = Layer.mergeAll(
    Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
    RecordAction.toLayer((args) => {
      actions.push(args);
      return Effect.succeed("admitted");
    }),
  );
  sessionStorage.clear();
  receiveLivePages({ reading: "inbox-play-1", pages: PAGES });
  try {
    await playTest(
      Inbox,
      makeProps({ layout: "queue" }),
      (play) =>
        Effect.gen(function* () {
          yield* TestHost.settle;
          yield* play.click(
            HtmlLocator.role("button", { name: /Promote roaring bitmaps/ }),
          );
          yield* play
            .expect(Locator.className("lf-inbox-shell"))
            .toHaveAttribute("data-lf-inbox-view", "focus");
          yield* play.click(HtmlLocator.role("button", { name: "Show full page" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: "Show question" }))
            .toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Park" }));
          yield* TestHost.settle;
          assert.deepEqual(actions, [
            {
              verb: "park",
              detail: {
                decision: ROARING.key,
                as: parkSignature(ROARING),
              },
              summary: `Parked ${ROARING.title}`,
            },
          ]);
          yield* play.click(HtmlLocator.role("button", { name: "Inbox options" }));
          yield* play.click(HtmlLocator.role("radio", { name: "Split" }));
          yield* TestHost.settle;
          assert.equal(InboxKept.read({ id: "inbox" }).layout, "split");
        }),
      { layer },
    );
  } finally {
    receiveLivePages({ reading: "", pages: null });
    sessionStorage.clear();
  }
});

// ---------- 4. Exhaustive Story.explore state-space invariants ----------

test("Story.explore: focusSeq monotonicity, afterShownKey, and park invariants hold across all transitions", () => {
  const explored = Story.explore(Inbox, makeProps({ layout: "queue" }), {
    shared: [
      [LivePages, PAGES],
      [InboxKept, defaultKept],
    ],
    messages: [
      { _tag: "SetLayout", layout: "split" },
      { _tag: "SetLayout", layout: "queue" },
      { _tag: "OpenDecision", decision: ROARING },
      { _tag: "OpenDecision", decision: BACKOFF },
      { _tag: "Step", delta: 1 },
      { _tag: "Step", delta: -1 },
      { _tag: "OpenSelected" },
      { _tag: "OpenNext" },
      { _tag: "BackToQueue" },
      { _tag: "ToggleExpanded" },
      { _tag: "SetSearch", value: "timeout" },
      { _tag: "ToggledFind" },
      { _tag: "DismissSearch" },
      { _tag: "ToggleParkedBand" },
      { _tag: "ParkDecision", decision: BACKOFF },
      { _tag: "FrameReturn" },
    ],
    commands: [
      [{ name: "Inbox.FocusQueue" }, { success: () => [Component.noop] }],
      [HtmlCommand.Focus, { success: () => [{ found: true }] }],
      [RecordAction, { success: () => ["admitted"] }],
      [{ name: keepCmd({}).name }, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      assert.ok(
        after.focusSeq >= before.focusSeq,
        `focusSeq regressed on ${message._tag}`,
      );
      if (message._tag === "OpenDecision") {
        assert.equal(after.focusSeq, before.focusSeq + 1);
        assert.equal(after.view, "focus");
      }
    },
    invariant: ({ model }) => {
      if (model.shown !== null) {
        assert.notEqual(
          model.afterShownKey,
          model.shown.key,
          "afterShownKey never points back to shown itself",
        );
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 100, `explored ${explored.states} inbox states`);
});
