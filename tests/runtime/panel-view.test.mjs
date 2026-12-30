/* What the floating panel's single Effect UI root (`FloatingPanelView`,
   panel/panel-view.ts) draws of the panel's state, how it renders every view inline
   (`errorsListView`, `versionsListView`, `menuView`, `threadsListView`,
   `workListView`) and `newsNoticeView`, how it keeps its field's box across its views
   and draws search, and what each interaction emits back to `panel.js`. */
import assert from "node:assert/strict";
import test from "node:test";
// The services the field's box reads (records/comment-field.js).
import "./boot.mjs";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import {
  Atom,
  AtomRegistry,
  UiAtom,
  Component,
  Effect,
  Equal,
  Exit,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { getService } from "/runtime/base/document-context.js";
import { Errors, errorsAtom } from "/runtime/transport/errors.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { EditorSessions } from "/runtime/records/editor-sessions.js";
import { mountChrome } from "./chrome-root.mjs";
import { effectTest, playTest } from "./effect-test.mjs";
import { activeView } from "/runtime/panel/panel-nodes.js";
import {
  ActiveIcon,
  FloatingPanelView,
  shownAnew,
  PageMatchSteps,
  PanelFocus,
  PanelSearchField,
  PresentView,
  panelWalkModel,
  SettleThreads,
} from "/runtime/panel/panel-view.js";
import {
  PressPicker,
  SearchSteps,
} from "/runtime/annotations/composing/page-search.js";
import { PanelActs, viewChannel } from "/runtime/panel/panel-events.js";
import { Versions } from "/runtime/features/version.js";
import { PanelBox } from "/runtime/panel/box-motion.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { PanelStore } from "/runtime/panel/panel-state.js";
import { DoPress, pressesOn } from "/runtime/panel/presses.js";
import {
  LATEST_VERSION_COMMAND,
  VERSIONS_COMPARE_COMMAND,
} from "/runtime/panel/panel-routes.js";
import { KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { timeOfDay } from "/runtime/state/clock.js";
import { WatchCopy } from "/runtime/transport/copy-control.js";
import { CommentSeat } from "/runtime/annotations/composing/box.js";
import { PanelSeat } from "/runtime/panel/icon.js";
import { settled } from "./timing.mjs";
import {
  findCommands,
  menuControl,
  menuOf,
  menuRule,
  questionLine,
  workLine,
  workListOf,
  openThread,
  versionsReading,
} from "./panel-fixtures.mjs";
import { settleHtmlCommands, settlePresses } from "./story-commands.mjs";

// The panel's view as its host draws it.
const share = (atom) => UiAtom.share(atom, { name: "FloatingPanel.props" });
// The channel the application provides the panel's view (panel-events.js, `viewChannel`),
// which tests tell nothing.
const channels = viewChannel(PanelActs);
// What the panel's presses do (presses.js) where no part of the panel takes one.
const noParts = /** @type {any} */ ({
  field: {},
  icon: {},
  keys: {},
  thread: {},
  threads: {},
  workLists: {},
});
// Services `FloatingPanelView` (`CommentField` and `pressesOn`) reads when mounted
// standalone under `TestHost` rather than `mountChrome`.
const panelServices = () =>
  Layer.mergeAll(
    Layer.succeed(Errors, getService(Errors)),
    Layer.succeed(Notifications, getService(Notifications)),
    Layer.succeed(EditorSessions, getService(EditorSessions)),
    Layer.succeed(PanelStore, getService(PanelStore)),
    Layer.succeed(PanelNav, getService(PanelNav)),
    Layer.succeed(PanelBox, getService(PanelBox)),
    Layer.succeed(Versions, getService(Versions)),
  );

const PanelViewHere = (atom) =>
  Component.provide(
    FloatingPanelView(share(atom), shownAnew(atom)),
    Layer.merge(channels, pressesOn(noParts)).pipe(Layer.provideMerge(panelServices())),
  );

/** Run an `HtmlPlay` over `FloatingPanelView` with reactive `setProps` updates. */
const playPanel = (initial, body, { presses = pressesOn(noParts) } = {}) => {
  const propsAtom = Atom.make(initial);
  const view = Component.provide(
    FloatingPanelView(share(propsAtom), shownAnew(propsAtom)),
    Layer.merge(channels, presses).pipe(Layer.provideMerge(panelServices())),
  );
  return playTest(view, {}, (play) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const setProps = (next) =>
        Effect.sync(() => registry.set(propsAtom, next)).pipe(
          Effect.andThen(TestHost.settle),
        );
      yield* body(play, setProps);
    }),
  );
};

/** @param {Partial<import("/runtime/panel/panel-view.js").FloatingPanelProps>} [overrides] */
const baseProps = ({ stage = null, ...overrides } = {}) => ({
  rest: "row",
  flipped: false,
  long: false,
  offers: false,
  asks: false,
  corner: false,
  unfocused: false,
  yields: false,
  head: null,
  thread: null,
  joinedNotice: null,
  stage: stage && { viewKey: stage.openingKey, room: null, ...stage },
  controls: null,
  expanded: false,
  field: null,
  searchMode: "",
  searchPrompt: "Find a thread or message…",
  query: "",
  queryEdit: 0,
  mode: null,
  modePreview: null,
  exit: null,
  icon: { name: "Threads · Idle", tone: "", expanded: false },
  badges: { unseen: false, news: 0, newsUserTurn: false, kept: 0, questions: 0 },
  peek: null,
  keys: [],
  callbacks: null,
  ...overrides,
});

/** The panel's field holding the page's comment box (panel/field.ts, `face`). */
const pageField = {
  thread: null,
  threadId: null,
  says: {
    label: "Comment on the page",
    hint: "Comment",
    hintParts: null,
    enters: null,
    pips: null,
    closed: false,
    marks: {},
  },
  hintLead: null,
  reopens: false,
  saves: { title: "save draft", does: "unavailable" },
};

/** @template T @param {object} props @param {(s: any) => T} steps */
const scene = (props, steps) =>
  Effect.gen(function* () {
    const panel = share(Atom.make(props));
    const shown = shownAnew(panel.atom);
    const s = yield* HtmlScene.make(FloatingPanelView(panel, shown), {});
    s.shared(panel, props);
    s.shared(shown, documentRuntime.registry.get(shown.atom));
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    // No comment box stands in the panel's row (box.js).
    s.shared(CommentSeat, null);
    s.shared(PanelSeat, null);
    const listSearching = props.searchMode === "menu" || props.searchMode === "threads";
    const optionKeys =
      props.searchMode === "menu" && props.stage?.body.kind === "menu"
        ? panelWalkModel(props.stage).stops
        : props.searchMode === "threads" && props.stage?.body.kind === "threads"
          ? [
              ...props.stage.body.props.drafts.map((d) => d.key),
              ...props.stage.body.props.open.map((t) => t.key),
            ]
          : [];
    const activeKey =
      listSearching && props.query.trim() !== "" ? (optionKeys[0] ?? null) : null;
    s.expectMount(PanelFocus({}));
    s.expectMount(PanelSearchField({ listSearching, activeKey }));
    s.expectMount(ActiveIcon({ seated: false }));
    // The row of filters scrolls sideways, marked as a scroll surface.
    if (props.controls)
      s.expect(Locator.className("lf-fp-filters")).toHaveAttribute(
        "data-lf-scroll",
        "",
      );
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

/** @template T @param {object} props @param {(s: any) => T} steps */
const story = (props, steps) =>
  Effect.gen(function* () {
    const read = createStateAtom(props);
    const panel = share(read.atom);
    const shown = shownAnew(panel.atom);
    const stop = documentRuntime.registry.mount(shown.atom);
    const s = yield* Story.make(FloatingPanelView(panel, shown), {});
    const change = (f) => {
      props = f(props);
      read.set(props);
      s.shared(panel, props);
      s.shared(shown, documentRuntime.registry.get(shown.atom));
    };
    change((same) => same);
    const done = steps(s, change);
    stop();
    return done;
  }).pipe(Effect.scoped, Effect.runSync);

// The stops the list walk's steps sent so far land on (`LandOnStop`), each settled.
const landings = (s) =>
  [...s.pending].flatMap(({ command }) => {
    if (command.name !== "FloatingPanel.landOnStop") return [];
    s.resolve(command, Component.noop);
    return [command.args.key];
  });
// The stop a step of the list walk lands on, or undefined where it lands nowhere.
const walked = (s, binding, from) =>
  landings(s.send({ _tag: "Walked", binding, from }))[0];

test("initial drawing renders the panel host, empty editor seat, and dock row", () =>
  scene(baseProps(), (s) => {
    const panel = s.get(Locator.tag("leaf-floating-panel"));
    assert.equal(panel.attrs.class, "lf-ui lf-floating-panel");
    assert.equal(panel.attrs.part, "panel");
    assert.equal(panel.attrs.role, "region");
    assert.equal(panel.attrs["aria-label"], "Leaf");
    assert.equal(panel.attrs["data-lf-rest"], "row");
    s.expect(Locator.attr("class", "lf-fp-editors")).toExist();
    s.expect(Locator.attr("class", "lf-fp-response")).toExist();
    const leaf = s.get(HtmlLocator.role("button", { name: "Threads · Idle" }));
    assert.equal(leaf.attrs["aria-expanded"], "false");
  }));

test("panel host declaratively reflects rest, open, search, expanded, long, offers, tone, asks, corner, unfocused, and yields", () =>
  scene(
    baseProps({
      rest: "mark",
      long: true,
      offers: true,
      asks: true,
      corner: true,
      unfocused: true,
      yields: true,
      expanded: true,
      searchMode: "threads",
      icon: { name: "Threads", tone: "working", expanded: false },
    }),
    (s) => {
      const panel = s.get(Locator.tag("leaf-floating-panel"));
      assert.equal(panel.attrs["data-lf-rest"], "mark");
      assert.equal(panel.attrs["data-lf-search"], "threads");
      assert.equal(panel.attrs["data-lf-expanded"], "");
      assert.equal(panel.attrs["data-lf-long"], "");
      assert.equal(panel.attrs["data-lf-offers"], "");
      assert.equal(panel.attrs["data-lf-tone"], "working");
      assert.equal(panel.attrs["data-lf-asks"], "");
      assert.equal(panel.attrs["data-lf-corner"], "");
      assert.equal(panel.attrs["data-lf-unfocused"], "");
      assert.equal(panel.attrs["data-lf-yields"], "");
    },
  ));

test("live drawing draws page search and renders the resolved mark", () => {
  scene(
    baseProps({
      thread: openThread("t-1", {
        controls: { resolved: true, news: null, resolution: null, unread: null },
      }),
      searchMode: "page",
      mode: { kind: "search", scope: "page" },
      exit: { label: "Close search", disabled: false },
    }),
    (s) => {
      const opened = s.get(Locator.attr("class", "lf-fp-opened"));
      assert.equal(opened.attrs["data-lf-resolved"], "");
      s.expect(HtmlLocator.role("searchbox", { name: "Search page text" })).toExist();
      s.expect(Locator.attr("class", "lf-fp-mode")).toExist();
      s.click(HtmlLocator.role("button", { name: "Close search" }));
      assert.deepEqual(settlePresses(s), [["PressedExit", {}]]);
    },
  );
});

// The page search's steps back and ahead stand disabled until a search answers a step,
// and each is the press of the picker's row for it (panel-view.js, `PageMatchSteps`).
test("the page search's steps stand until a search answers them, and press the picker's rows", () => {
  const next = HtmlLocator.role("button", { name: "Next match" });
  const previous = HtmlLocator.role("button", { name: "Previous match" });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PageMatchSteps, {});
    s.shared(SearchSteps, false);
    s.expect(next).toHaveAttribute("aria-disabled", "true");
    s.expect(previous).toHaveAttribute("aria-disabled", "true");
    s.shared(SearchSteps, true);
    s.expect(next).toHaveAttributes({ "aria-disabled": false });
    s.expect(previous).toHaveAttributes({ "aria-disabled": false });
    s.click(next)
      .expectExact(
        PressPicker.make({ command: "page.search.match.next", binding: null }),
      )
      .resolve(PressPicker, undefined);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("renders Errors view inline and emits its events directly", () => {
  const at = Date.parse("2026-11-30T17:05:00.000Z");
  const said = timeOfDay(at);
  scene(
    baseProps({
      head: { backLabel: "Back to Menu", title: "Errors", quiet: false },
      stage: {
        openingKey: "1",
        route: "errors",
        body: {
          kind: "errors",
          props: {
            rows: [
              {
                error: {
                  id: 7,
                  message: "Save failed",
                  at,
                  revision: 2,
                  stack: "at save",
                  press: { action: "retry" },
                },
                stands: true,
                live: true,
              },
            ],
            details: null,
          },
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "1", route: "errors" }));
      s.click(HtmlLocator.role("button", { name: `Retry: Save failed, ${said}` }));
      assert.deepEqual(settlePresses(s), [["PressedError", { id: 7 }]]);
      s.click(HtmlLocator.role("button", { name: `Dismiss: Save failed, ${said}` }));
      assert.deepEqual(settlePresses(s), [["DismissedError", { id: 7 }]]);
      s.click(HtmlLocator.role("button", { name: "Back to Menu" }));
      assert.deepEqual(settlePresses(s), [["PressedBack", {}]]);
      s.click(HtmlLocator.role("button", { name: "Close" }));
      assert.deepEqual(settlePresses(s), [["PressedClose", {}]]);
    },
  );
});

test("renders Versions view inline and emits its events directly", () =>
  scene(
    baseProps({
      head: { backLabel: "Back to Menu", title: "Versions", quiet: false },
      stage: {
        openingKey: "2",
        route: "versions",
        body: {
          kind: "versions",
          props: versionsReading(
            [
              { version: 2, active: true, current: true },
              { version: 1, comparable: true, note: "First draft" },
            ],
            { offered: 1 },
          ),
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "2", route: "versions" }));
      s.click(HtmlLocator.role("button", { name: "v1 First draft" }));
      assert.deepEqual(settlePresses(s), [
        ["PressedVersion", { revision: 1, current: false, active: false }],
      ]);
      s.click(HtmlLocator.role("button", { name: "Compare with v1" }));
      assert.deepEqual(settlePresses(s), [["PressedCompare", { revision: 1 }]]);
    },
  ));

test("emits dock, tab, search, work list, and thread head events", () => {
  scene(
    baseProps({
      searchMode: "threads",
      query: "alpha",
      head: { backLabel: null, title: "Thread", quiet: false },
      thread: openThread("t-1", {
        heading: { pending: false, name: "Thread title", titled: true },
        place: { index: 0, count: 2 },
        onPage: { inMessage: false },
      }),
      stage: {
        openingKey: "3",
        route: "work-list",
        body: {
          kind: "work-list",
          props: workListOf(
            [
              workLine("goal", {
                count: "0 of 1",
                waits: { key: "widget:rollout", title: "Approve" },
              }),
            ],
            { done: 1 },
          ),
        },
      },
      controls: {
        tabs: [
          { id: "menu", label: "Menu", current: false, count: null, command: null },
          { id: "user", label: "Questions", current: true, count: 2, command: null },
          {
            id: "threads",
            label: "Threads",
            current: false,
            count: 3,
            command: "navigation.panel.threads",
          },
        ],
        finding: null,
        closeUnoffered: false,
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "3", route: "work-list" }));
      s.click(HtmlLocator.role("button", { name: "Question: Approve" }));
      assert.deepEqual(settlePresses(s), [["PressedShow", { key: "widget:rollout" }]]);
      s.click(Locator.attr("data-lf-walk-key", "group:done"));
      assert.deepEqual(settlePresses(s), [["ToggledGroup", { key: "done" }]]);
      s.click(HtmlLocator.role("button", { name: "Widen panel" }));
      assert.deepEqual(settlePresses(s), [["ToggledExpand", {}]]);
      s.click(HtmlLocator.role("button", { name: "Threads · Idle" }));
      assert.deepEqual(settlePresses(s), [["PressedIcon", {}]]);
      s.click(HtmlLocator.role("button", { name: "Collapse panel" }));
      assert.deepEqual(settlePresses(s), [["PressedMinimize", {}]]);
      s.click(HtmlLocator.role("button", { name: "Threads 3" }));
      assert.deepEqual(settlePresses(s), [["PressedTab", { tab: "threads" }]]);
      s.expect(Locator.attr("class", "lf-margin-preview-position")).toHaveText("1/2");
      s.expect(HtmlLocator.role("button", { name: "Previous thread" })).toHaveAttribute(
        "disabled",
        "",
      );
      s.click(HtmlLocator.role("button", { name: "Next thread" }));
      assert.deepEqual(settlePresses(s), [["PressedStepThread", { delta: 1 }]]);
      s.click(HtmlLocator.role("button", { name: "Show on page" }));
      assert.deepEqual(settlePresses(s), [["PressedShowOnPage", {}]]);
      s.click(HtmlLocator.role("button", { name: "Expand" }));
      assert.deepEqual(settlePresses(s), [["ToggledExpand", {}]]);
      s.type(Locator.attr("class", "lf-fp-search lf-search-input"), "beta");
      assert.deepEqual(settlePresses(s), [["UpdatedQuery", { value: "beta" }]]);
    },
  );
});

test("expanded thread head and row expand controls both use the collapse icon", () =>
  scene(
    baseProps({
      expanded: true,
      head: { backLabel: "Back to Threads", title: "Discussion", quiet: false },
      thread: openThread("t1", {
        heading: { pending: false, name: "Discussion", titled: true },
        onPage: null,
      }),
    }),
    (s) => {
      const headBtn = s.get(Locator.className("lf-fp-head-expand"));
      const rowBtn = s.get(Locator.className("lf-fp-expand"));
      assert.equal(headBtn.attrs["aria-label"], "Collapse");
      assert.equal(
        Locator.get(headBtn, Locator.tag("svg")).attrs["data-lf-symbol"],
        "collapse",
      );
      assert.equal(rowBtn.attrs["aria-label"], "Narrow panel");
      assert.equal(
        Locator.get(rowBtn, Locator.tag("svg")).attrs["data-lf-symbol"],
        "collapse",
      );
    },
  ));

test("mounted single root renders ErrorsList and VersionsList inline and keeps the field's editor", () => {
  const errors = getService(Errors);
  errors.raiseError("Network lost");
  const raised = readAtom(errorsAtom).at(-1);
  return playPanel(
    baseProps({
      field: pageField,
      stage: {
        openingKey: "1",
        route: "errors",
        body: {
          kind: "errors",
          props: {
            rows: [
              {
                error: {
                  id: raised.id,
                  message: "Network lost",
                  at: Date.parse("2026-11-30T17:05:00.000Z"),
                  revision: 1,
                  stack: "at net",
                  press: null,
                },
                stands: false,
                live: true,
              },
            ],
            details: null,
          },
        },
      },
    }),
    (play, setProps) =>
      Effect.gen(function* () {
        const editorLocator = Locator.inside(
          Locator.className("lf-fp-editors"),
          Locator.inside(Locator.className("lf-fp-box"), Locator.tag("leaf-text")),
        );
        const editor = play.root.get(editorLocator);
        yield* play.click(Locator.className("lf-fp-dismiss"));
        assert.ok(!readAtom(errorsAtom).some(({ id }) => id === raised.id));

        yield* setProps(
          baseProps({
            field: pageField,
            stage: {
              openingKey: "2",
              route: "versions",
              body: {
                kind: "versions",
                props: versionsReading([{ version: 1, comparable: true }], {
                  offered: 1,
                }),
              },
            },
          }),
        );
        // The field's editor, with the caret and history it holds, survives the stage's
        // change intact.
        assert.equal(play.root.get(editorLocator), editor);
        yield* play.expect(Locator.className("lf-fp-compare")).toExist();
      }),
  );
});

test("renders Menu and Threads views inline and emits their events directly", async () => {
  scene(
    baseProps({
      stage: {
        openingKey: "5",
        route: "menu",
        body: {
          kind: "menu",
          props: menuOf([
            {
              key: "errors",
              label: "Errors",
              opens: true,
              press: { _tag: "PressedErrors" },
            },
            {
              key: "copy:path",
              label: "Page path",
              copies: { words: "/tmp/page", name: "Page path" },
            },
          ]),
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "5", route: "menu" }));
      s.expectMount(
        WatchCopy({
          value: "/tmp/page",
          noun: "Page path",
        }),
      );
      s.click(Locator.attr("data-lf-row", "errors"));
      assert.deepEqual(settlePresses(s), [["PressedErrors", {}]]);
      s.mounted(WatchCopy, "copied");
      assert.deepEqual(settlePresses(s), [["Copied", {}]]);
    },
  );
  scene(
    baseProps({
      stage: {
        openingKey: "6",
        route: "threads",
        body: {
          kind: "threads",
          props: {
            drafts: [],
            open: [
              {
                key: "t-1",
                heading: { pending: false, name: "Thread one", titled: true },
                unread: false,
                resolved: false,
                userTurn: false,
                status: null,
                age: null,
              },
            ],
            resolved: [],
            hasResolved: true,
            resolvedCount: 1,
            resolvedOpen: false,
            searched: false,
            phase: "ready",
            callbacks: null,
          },
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "6", route: "threads" }));
      s.click(Locator.attr("data-lf-key", "t-1"));
      assert.deepEqual(settlePresses(s), [["PressedThread", { key: "t-1" }]]);
      s.click(Locator.attr("data-lf-band", ""));
      assert.deepEqual(settlePresses(s), [["ToggledGroup", { key: "resolved" }]]);
    },
  );
  // Mounted root renders an open view and the notice of joining threads, whose press
  // settles Threads' list as the notice says (`SettleThreads`), and the view stands for
  // its opening while it stands (`PresentView`).
  const host = document.createElement("div");
  const props = createStateAtom(
    baseProps({
      thread: openThread("t-1", {
        controls: { resolved: true, news: null, resolution: null, unread: null },
      }),
      joinedNotice: {
        text: "1 new",
        label: "1 thread resolved",
        keys: ["t-1"],
        inResolved: true,
      },
      stage: {
        openingKey: "4",
        route: "errors",
        body: {
          kind: "errors",
          props: { rows: [], details: null },
        },
      },
    }),
  );
  const settles = [];
  const root = mountChrome(
    Component.provide(
      PanelViewHere(props.atom),
      SettleThreads.toLayer(({ inResolved }) =>
        Effect.sync(() => settles.push(inResolved)),
      ),
    ),
    host,
    Atom.make({}),
  );
  try {
    assert.equal(activeView()?.opening, "4");
    assert.ok(host.querySelector(".lf-fp-opened[data-lf-resolved]"));
    const joined = host.querySelector(".lf-fp-joined .lf-thread-news");
    assert.equal(joined?.textContent, "1 new");
    joined.click();
    await root.committed();
    assert.deepEqual(settles, [true]);
    // Switching to another opening unmounts the previous view.
    props.set(
      baseProps({
        stage: {
          openingKey: "5",
          route: "work-list",
          body: {
            kind: "work-list",
            props: workListOf([
              workLine("task-1", {
                age: { datetime: "2026-11-30T16:50:00.000Z", text: "2m" },
              }),
            ]),
          },
        },
      }),
    );
    await root.committed();
    assert.equal(activeView()?.opening, "5");
    assert.equal(host.querySelector("time")?.textContent, "2m");
  } finally {
    root.close();
    props.dispose();
  }
});

test("leaf news dot wears data-lf-turn='user' only when unread news waits on the user", () => {
  scene(
    baseProps({
      badges: { unseen: false, news: 1, newsUserTurn: true, kept: 0, questions: 1 },
    }),
    (s) => {
      const dot = s.get(Locator.attr("class", "lf-fp-news-dot lf-unread-dot"));
      assert.equal(dot.attrs["data-lf-shown"], "");
      assert.equal(dot.attrs["data-lf-turn"], "user");
      assert.equal(dot.attrs["data-lf-drafts"], undefined);
    },
  );
  scene(
    baseProps({
      badges: { unseen: false, news: 1, newsUserTurn: false, kept: 0, questions: 1 },
    }),
    (s) => {
      const dot = s.get(Locator.attr("class", "lf-fp-news-dot lf-unread-dot"));
      assert.equal(dot.attrs["data-lf-shown"], "");
      assert.equal(dot.attrs["data-lf-turn"], undefined);
    },
  );
});

test("leaf cleared confirmation reuses the count badge for a check mark", () => {
  scene(
    baseProps({
      badges: {
        unseen: false,
        news: 0,
        newsUserTurn: false,
        kept: 0,
        questions: 0,
        cleared: true,
      },
    }),
    (s) => {
      const leaf = s.get(HtmlLocator.role("button", { name: "Threads · Idle" }));
      const badge = s.get(Locator.attr("class", "lf-fp-badge lf-badge-count"));
      assert.equal(leaf.attrs["data-lf-cleared"], "");
      assert.equal(badge.attrs["data-lf-shown"], "");
      assert.equal(
        s.get(Locator.attr("data-lf-symbol", "check")).attrs["data-lf-symbol"],
        "check",
      );
    },
  );
});

test("story: list walk skips rules, disabled menu rows, and folded items", () => {
  story(
    baseProps({
      stage: {
        openingKey: "g-1",
        route: "menu",
        body: {
          kind: "menu",
          props: menuOf([
            menuRule,
            menuControl("disabled", { label: "Disabled", disabled: true }),
            menuControl("versions", { label: "Versions", opens: true }),
            {
              key: "thread:t-1",
              label: "Review",
              press: { _tag: "PressedThread", key: "t-1" },
            },
            menuRule,
            findCommands("ver"),
          ]),
        },
      },
    }),
    (s) => {
      const walk = (binding, from) => walked(s, binding, from);
      assert.deepEqual(
        [
          walk("ArrowDown", null),
          walk("ArrowDown", "versions"),
          walk("ArrowDown", "thread:t-1"),
          walk("ArrowUp", "find-commands"),
          walk("End", null),
          walk("Home", "find-commands"),
        ],
        [
          "versions",
          "thread:t-1",
          "find-commands",
          "thread:t-1",
          "find-commands",
          "versions",
        ],
      );
    },
  );

  // Threads: Drafts -> Open -> Resolved band (and unfolded Resolved when open).
  const threadsStage = (resolvedOpen) => ({
    openingKey: "t-1",
    route: "threads",
    body: {
      kind: "threads",
      props: {
        drafts: [
          {
            key: "draft:page",
            context: "page",
            said: "Note",
            about: "Page",
            gone: false,
            kind: "Draft",
          },
        ],
        open: [
          {
            key: "t-open",
            heading: { pending: false, name: "Open", titled: true },
            unread: false,
            resolved: false,
            userTurn: true,
            status: null,
            age: null,
          },
        ],
        resolved: [
          {
            key: "t-done",
            heading: { pending: false, name: "Done", titled: true },
            unread: false,
            resolved: true,
            userTurn: false,
            status: null,
            age: null,
          },
        ],
        hasResolved: true,
        resolvedCount: 1,
        resolvedOpen,
        searched: false,
        phase: "ready",
        callbacks: null,
      },
    },
  });
  story(baseProps({ stage: threadsStage(false) }), (s) => {
    assert.deepEqual(panelWalkModel(threadsStage(false)).stops, [
      "draft:page",
      "t-open",
      "group:resolved",
    ]);
    assert.equal(walked(s, "End", null), "group:resolved");
  });
  story(baseProps({ stage: threadsStage(true) }), (s) => {
    assert.deepEqual(panelWalkModel(threadsStage(true)).stops, [
      "draft:page",
      "t-open",
      "group:resolved",
      "t-done",
    ]);
    assert.equal(walked(s, "End", null), "t-done");
  });

  // A work list: its lines, a goal's steps where it stands open, and Done, folded or not;
  // errors and a thread have no stops.
  const workListStage = (doneOpen) => ({
    openingKey: "q-1",
    route: "work-list",
    body: {
      kind: "work-list",
      props: workListOf(
        [
          workLine("goal", { opened: true, steps: [workLine("step")] }),
          workLine("task"),
        ],
        { done: 1, items: doneOpen ? [workLine("done-1")] : [] },
      ),
    },
  });
  story(baseProps({ stage: workListStage(false) }), () => {
    assert.deepEqual(panelWalkModel(workListStage(false)).stops, [
      "line:goal",
      "line:step",
      "line:task",
      "group:done",
    ]);
  });
  story(baseProps({ stage: workListStage(true) }), () => {
    assert.deepEqual(panelWalkModel(workListStage(true)).stops, [
      "line:goal",
      "line:step",
      "line:task",
      "group:done",
      "line:done-1",
    ]);
  });
  for (const emptyStage of [
    {
      openingKey: "e-1",
      route: "errors",
      body: { kind: "errors", props: { rows: [], details: null } },
    },
    {
      openingKey: "th-1",
      route: "thread",
      body: { kind: "thread", threadKey: "t-1" },
    },
  ]) {
    story(baseProps({ stage: emptyStage }), (s) => {
      assert.deepEqual(panelWalkModel(emptyStage).stops, []);
      assert.equal(walked(s, "ArrowDown", null), undefined);
    });
  }
});

// The keys the keyboard reports for Versions (panel-keys.test.mjs) run what a click on
// the row they name runs.
test("Versions' digits, `l` and `v` run what a click on its rows runs, `v` for the row the user is on", () =>
  scene(
    baseProps({
      stage: {
        openingKey: "versions",
        route: "versions",
        body: {
          kind: "versions",
          props: versionsReading(
            [1, 2, 3].map((version) => ({
              version,
              active: version === 3,
              current: version === 3,
              comparable: version < 3,
            })),
            { token: "v3", offered: 2, latest: { shown: "v3", disabled: false } },
          ),
        },
      },
    }),
    (s) => {
      const pressed = (command, binding) =>
        settlePresses(
          s.childEmit(KeyScopeRows, "keys:panel", {
            _tag: "Pressed",
            command,
            binding,
          }),
        );
      s.expectMount(PresentView({ opening: "versions", route: "versions" }));
      s.mounted(PanelFocus, {
        _tag: "Focused",
        at: { row: "version:1", tab: null, view: false, notice: false, rtl: false },
      });
      assert.deepEqual(pressed(VERSIONS_COMPARE_COMMAND, "v"), [
        ["PressedCompare", { revision: 1 }],
      ]);
      assert.deepEqual(pressed("panel.floating.versions.pick", "2"), [
        ["PressedVersion", { revision: 2, current: false, active: false }],
      ]);
      assert.deepEqual(pressed(LATEST_VERSION_COMMAND, "l"), [["PressedLatest", {}]]);
    },
  ));

test("story: Versions walks normalize from Compare and Left/Right switch columns only on comparable rows", () =>
  story(
    baseProps({
      stage: {
        openingKey: "v-1",
        route: "versions",
        body: {
          kind: "versions",
          props: versionsReading(
            [
              { version: 2, active: true, current: true },
              { version: 1, comparable: true },
            ],
            { offered: 1 },
          ),
        },
      },
    }),
    (s) => {
      const switched = (direction, from) =>
        settleHtmlCommands(s.send({ _tag: "SwitchedVersionColumn", direction, from }));
      // Stepping forward from a comparable version moves to its Compare column.
      assert.deepEqual(switched("forward", "version:1"), [
        ["HtmlCommand.focus", "FloatingPanel.row[compare:version:1]"],
      ]);
      // Stepping back from Compare returns to its version row.
      assert.deepEqual(switched("back", "compare:version:1"), [
        ["HtmlCommand.focus", "FloatingPanel.row[version:1]"],
      ]);
      // Non-comparable row is a no-op.
      assert.deepEqual(switched("forward", "version:2"), []);
      // Walking up from Compare normalizes to that version row first, landing on v2.
      assert.equal(walked(s, "ArrowUp", "compare:version:1"), "version:2");
    },
  ));

test("story: tab turning cycles the tab strip in both directions, reports strip origin, and ignores missing controls", () => {
  story(
    baseProps({
      controls: {
        tabs: [
          { id: "menu", label: "Menu", count: null, current: false, command: null },
          { id: "user", label: "Questions", count: null, current: true, command: null },
          {
            id: "agent",
            label: "Tasks",
            count: null,
            current: false,
            command: null,
          },
          {
            id: "threads",
            label: "Threads",
            count: null,
            current: false,
            command: null,
          },
        ],
        finding: null,
        closeUnoffered: false,
      },
    }),
    (s) => {
      s.send({ _tag: "SteppedTab", direction: 1, fromTab: null });
      assert.deepEqual(settlePresses(s), [["EnteredTab", { tab: "agent" }]]);
      assert.deepEqual(settleHtmlCommands(s), []);
      s.send({ _tag: "SteppedTab", direction: -1, fromTab: "menu" });
      assert.deepEqual(settlePresses(s), [["PressedTab", { tab: "threads" }]]);
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "FloatingPanel.tab[threads]"],
      ]);
    },
  );
  story(baseProps({ controls: null }), (s) => {
    s.send({ _tag: "SteppedTab", direction: 1, fromTab: null });
    assert.deepEqual(settlePresses(s), []);
  });
});

const threadsStage = (openingKey, names, searched = false) => ({
  openingKey,
  route: "threads",
  body: {
    kind: "threads",
    props: {
      drafts: [],
      open: names.map(([key, name]) => ({
        key,
        heading: { pending: false, name, titled: true },
        unread: false,
        resolved: false,
        userTurn: false,
        status: null,
        age: null,
      })),
      resolved: [],
      hasResolved: false,
      resolvedCount: 0,
      resolvedOpen: false,
      searched,
      phase: "ready",
      callbacks: null,
    },
  },
});

test("story: combobox search steps cycle Menu and Threads matches and guard no-ops", () => {
  story(
    baseProps({
      searchMode: "menu",
      query: "ver",
      stage: {
        openingKey: "m-2",
        route: "menu",
        body: {
          kind: "menu",
          props: menuOf([
            menuControl("versions", { label: "Versions", opens: true }),
            menuRule,
            findCommands("ver"),
          ]),
        },
      },
    }),
    (s) => {
      // With a non-empty query, stops[0] ("versions") is active by default, so stepping
      // forward lands on "find-commands" and wraps back to "versions".
      const step = (direction) => {
        s.send({ _tag: "SteppedSearch", direction });
        return s.model.searchSelection?.key;
      };
      assert.equal(step(1), "find-commands");
      assert.equal(step(1), "versions");
      assert.equal(step(-1), "find-commands");
    },
  );

  // With an empty Threads search query, ArrowUp starts at the bottom row directly above
  // the search box, and ArrowDown wraps to the first row.
  story(
    baseProps({
      searchMode: "threads",
      query: "",
      stage: threadsStage("t-search", [
        ["t-first", "First match"],
        ["t-last", "Last match"],
      ]),
    }),
    (s, change) => {
      s.send({ _tag: "SteppedSearch", direction: -1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-first");
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
      // Typing writes no Model, so the field keeps the letter just typed until the
      // props carrying it arrive. Those props advance `queryEdit`, which ends the
      // highlight's hold: stepping forward starts again from the first row.
      s.send({ _tag: "UpdatedQuery", value: "match" });
      assert.deepEqual(settlePresses(s), [["UpdatedQuery", { value: "match" }]]);
      assert.equal(s.model.searchSelection?.key, "t-last");
      change((props) => ({ ...props, query: "match", queryEdit: 1 }));
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
    },
  );

  // Outside list search or with empty stops, SteppedSearch is a no-op.
  for (const searchMode of ["page", "threads", "menu"]) {
    story(baseProps({ searchMode, stage: null }), (s) => {
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection, null);
    });
  }
});

// Threads' search opened where Threads stands, by `/` or its press, lands the user in
// its field as the view draws it open; Threads arriving with its search already open,
// as a live sample's host shows it, lands no one there (panel-view.js,
// `threadsSearching`).
test("story: Threads' search lands in its field as it opens where Threads stands", () => {
  const find = (pressed) => ({
    tabs: [],
    finding: pressed,
    closeUnoffered: false,
  });
  const threads = threadsStage("t-find", [["t-first", "First"]]);
  story(baseProps({ stage: threads, controls: find(false) }), (s, change) => {
    change((props) => ({ ...props, searchMode: "threads", controls: find(true) }));
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "FloatingPanel.search"],
    ]);
    change((props) => ({ ...props, query: "fir", queryEdit: 1 }));
    assert.deepEqual(settleHtmlCommands(s), []);
  });
  story(baseProps(), (s, change) => {
    change((props) => ({
      ...props,
      stage: threads,
      searchMode: "threads",
      controls: find(true),
    }));
    assert.deepEqual(settleHtmlCommands(s), []);
  });
});

test("mountChrome wires combobox aria-selected, ariaControlsElements and ariaActiveDescendantElement", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const props = createStateAtom(
    baseProps({
      searchMode: "threads",
      query: "eval",
      stage: threadsStage(
        "t-live",
        [
          ["t-1", "Eval lean"],
          ["t-2", "Eval broad"],
        ],
        true,
      ),
    }),
  );
  const root = mountChrome(PanelViewHere(props.atom), host, Atom.make({}));
  try {
    const input = host.querySelector("input.lf-fp-search");
    const listbox = host.querySelector('.lf-fp-stage [role="listbox"]');
    const rows = [...host.querySelectorAll(".lf-fp-thread")];
    assert.ok(listbox);
    assert.equal(input?.getAttribute("role"), "combobox");
    assert.equal(input?.getAttribute("aria-haspopup"), "listbox");
    assert.deepEqual(input.ariaControlsElements, [listbox]);
    assert.equal(rows[0].getAttribute("role"), "option");
    assert.equal(rows[0].getAttribute("aria-selected"), "true");
    assert.equal(rows[1].getAttribute("aria-selected"), "false");
    assert.equal(input.ariaActiveDescendantElement, rows[0]);
    assert.deepEqual(
      rows.map((row) => row.getAttribute("tabindex")),
      ["-1", "-1"],
    );

    // Newly mounted combobox options after a search narrows and re-expands keep tabindex="-1".
    props.set(
      baseProps({
        searchMode: "threads",
        query: "zzz",
        stage: threadsStage("t-live", [], true),
      }),
    );
    await root.committed();
    props.set(
      baseProps({
        searchMode: "threads",
        query: "eval",
        stage: threadsStage(
          "t-live",
          [
            ["t-1", "Eval lean"],
            ["t-3", "Eval fresh"],
          ],
          true,
        ),
      }),
    );
    await root.committed();
    assert.deepEqual(
      [...host.querySelectorAll(".lf-fp-thread")].map((row) =>
        row.getAttribute("tabindex"),
      ),
      ["-1", "-1"],
    );

    props.set(baseProps({ searchMode: "page", query: "eval", stage: null }));
    await root.committed();
    assert.equal(input?.getAttribute("role"), null);
    assert.equal(input.ariaControlsElements, null);
    assert.equal(input.ariaActiveDescendantElement, null);
  } finally {
    root.close();
    props.dispose();
    host.remove();
  }
});

test("FloatingPanelView preserves .lf-fp-editors and the field's editor across stage open and close", () =>
  playPanel(baseProps({ field: pageField, stage: null }), (play, setProps) =>
    Effect.gen(function* () {
      const seatLocator = Locator.className("lf-fp-editors");
      const editorIn = (seat) =>
        Locator.get(
          seat,
          Locator.inside(Locator.className("lf-fp-box"), Locator.tag("leaf-text")),
        );
      const seatBefore = play.root.get(seatLocator);
      const editor = editorIn(seatBefore);

      yield* setProps(
        baseProps({
          field: pageField,
          stage: {
            openingKey: "e-toggle",
            route: "errors",
            body: { kind: "errors", props: { rows: [], details: null } },
          },
        }),
      );
      assert.equal(play.root.get(seatLocator), seatBefore);
      assert.equal(editorIn(seatBefore), editor);

      yield* setProps(baseProps({ field: pageField, stage: null }));
      assert.equal(play.root.get(seatLocator), seatBefore);
      assert.equal(editorIn(seatBefore), editor);
    }),
  ));

test("drawn data-lf-walk-key markers match panelWalkModel across every view kind, and Tab reaches one of them", () => {
  const stages = [
    {
      openingKey: "c-menu",
      route: "menu",
      body: {
        kind: "menu",
        props: menuOf([
          menuControl("off", { label: "Off", disabled: true }),
          menuControl("on", { label: "On" }),
          menuRule,
          findCommands("on"),
        ]),
      },
    },
    {
      openingKey: "c-threads",
      route: "threads",
      body: {
        kind: "threads",
        props: {
          drafts: [
            {
              key: "draft:page",
              context: "page",
              said: "Note",
              about: "Page",
              gone: false,
              kind: "Draft",
            },
          ],
          open: [
            {
              key: "t-open",
              heading: { pending: false, name: "Open", titled: true },
              unread: false,
              resolved: false,
              userTurn: true,
              status: null,
              age: null,
            },
          ],
          resolved: [],
          hasResolved: true,
          resolvedCount: 1,
          resolvedOpen: false,
          searched: false,
          phase: "ready",
          callbacks: null,
        },
      },
    },
    {
      openingKey: "c-queue",
      route: "work-list",
      body: {
        kind: "work-list",
        props: workListOf(
          [
            questionLine("q-1", { opened: true }),
            workLine("q-2", {
              opened: true,
              count: "0 of 1",
              steps: [workLine("q-3")],
            }),
          ],
          { done: 1, items: [workLine("q-4")] },
        ),
      },
    },
    {
      openingKey: "c-versions",
      route: "versions",
      body: {
        kind: "versions",
        props: versionsReading(
          [
            { version: 2, active: true, current: true },
            { version: 1, comparable: true },
          ],
          { offered: 1 },
        ),
      },
    },
    {
      openingKey: "c-errors",
      route: "errors",
      body: { kind: "errors", props: { rows: [], details: null } },
    },
  ];
  return playPanel(baseProps(), (play, setProps) =>
    Effect.gen(function* () {
      for (const stage of stages) {
        yield* setProps(baseProps({ stage }));
        const model = panelWalkModel(stage);
        const keyed = play.root.all(Locator.attr("data-lf-walk-key"));
        const drawnRoving = keyed.map((el) => el.attrs["data-lf-walk-key"]);
        const drawnStops = keyed
          .filter((el) => !("data-lf-walk-column" in el.attrs))
          .map((el) => el.attrs["data-lf-walk-key"]);
        assert.deepEqual(
          drawnRoving,
          model.rovingKeys,
          `roving mismatch on ${stage.route}`,
        );
        assert.deepEqual(drawnStops, model.stops, `stops mismatch on ${stage.route}`);
        if (model.rovingKeys.length > 0) {
          const expectedZero = model.defaultAtKey ?? model.rovingKeys[0];
          const zeroes = keyed
            .filter((el) => el.attrs.tabindex === "0")
            .map((el) => el.attrs["data-lf-walk-key"]);
          assert.deepEqual(
            zeroes,
            [expectedZero],
            `default rove stop on ${stage.route}`,
          );
        }
      }
    }),
  );
});

// The box measures its view and holds the height it stood at (box-motion.js, `heldHeight`),
// which is state the view draws: nothing else writes it on the node. Runs on `mountChrome`
// so `PresentView`'s Mount also executes and would be caught if it touched `style.height`.
test("the open view stands at the height the box holds, and at what it fits once let go", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const stage = (room) => ({ ...threadsStage("1:", [["t-1", "First"]]), room });
  const props = createStateAtom(baseProps({ stage: stage(null) }));
  const root = mountChrome(PanelViewHere(props.atom), host, Atom.make({}));
  const view = () => host.querySelector(".lf-fp-view");
  try {
    await settled();
    const drawn = view();
    assert.equal(drawn.style.height, "");
    props.set(baseProps({ stage: stage(240) }));
    await settled();
    assert.equal(view().style.height, "240px");
    props.set(baseProps({ stage: stage(null) }));
    await settled();
    assert.equal(view().style.height, "");
    // The same node throughout, so the reader's place in it stands.
    assert.equal(view(), drawn);
  } finally {
    root.close();
    props.dispose();
    host.remove();
  }
});

effectTest(
  "the page's search takes the field afresh and lands once, and a view drawn again lands no one",
  () => {
    const searching = (/** @type {"menu" | "page"} */ scope, query = "") =>
      baseProps({ searchMode: scope, query, mode: { kind: "search", scope } });
    const propsAtom = Atom.make(searching("menu", "alpha"));
    const view = PanelViewHere(propsAtom);
    const search = Locator.className("lf-fp-search");
    return Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const firstScope = yield* Scope.make();
      const first = yield* HtmlPlay.make(view, {}).pipe(Scope.provide(firstScope));
      yield* first.expect(search).toHaveValue("alpha");
      yield* first.expect(search).toBeFocused(false);
      registry.set(propsAtom, searching("page"));
      yield* TestHost.settle;
      yield* first.expect(search).toBeFocused();
      // `ClearSearch` clears the DOM input's `.value` property on `SearchRef`.
      assert.equal(first.root.get(search).value, "");
      yield* first.blur(search);
      yield* Scope.close(firstScope, Exit.void);

      const second = yield* HtmlPlay.make(view, {});
      yield* second.expect(search).toBeFocused(false);
    });
  },
  { layer: AtomRegistry.layer.pipe(Layer.provideMerge(TestHost.layer())) },
);

// A press of Threads' notice settles the list through the view's `SettleThreads`
// alone (panel.js), and the view lands on the first row the notice named once the draw
// that shows it has committed, at every join: from the notice the keyboard stands on,
// then from the row the first landing left the user on.
test("each press of Threads' notice settles the list through the panel's host and lands on the row it named", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const noticeOf = (names) => ({
    text: `${names.length} new`,
    label: `${names.length} new thread`,
    keys: names.map(([key]) => key),
    inResolved: false,
  });
  // The list as the controller reads it: the rows it draws, and those its notice holds.
  let listed = [["t-1", "First"]];
  let held = [["t-2", "Second"]];
  const propsOf = () =>
    baseProps({
      joinedNotice: held.length ? noticeOf(held) : null,
      stage: threadsStage("1:", listed),
    });
  const props = createStateAtom(propsOf());
  const settles = [];
  const view = Component.provide(
    PanelViewHere(props.atom),
    SettleThreads.toLayer(
      Effect.succeed(({ inResolved }) =>
        Effect.sync(() => {
          settles.push(inResolved);
          listed = [...held, ...listed];
          held = [];
          props.set(propsOf());
        }),
      ),
    ),
  );
  const root = mountChrome(view, host, Atom.make({}));
  const notice = () => host.querySelector(".lf-fp-joined .lf-thread-news");
  const row = (key) => host.querySelector(`[data-lf-walk-key="${key}"]`);
  try {
    await settled();
    notice().focus();
    await settled();
    notice().click();
    await settled();
    assert.deepEqual(settles, [false]);
    assert.equal(notice(), null);
    assert.equal(document.activeElement, row("t-2"));

    held = [["t-3", "Third"]];
    props.set(propsOf());
    await settled();
    notice().click();
    await settled();
    assert.deepEqual(settles, [false, false]);
    assert.equal(document.activeElement, row("t-3"));
    assert.equal(row("t-3")?.getAttribute("tabindex"), "0");
  } finally {
    root.close();
    props.dispose();
    host.remove();
  }
});

test("peek renders waiting revisions and staying errors with clickable presses", () => {
  const pressed = [];
  const peek = Locator.className("lf-fp-peek");
  const pressButton = Locator.inside(
    peek,
    Locator.and(Locator.tag("button"), Locator.className("lf-compose-press")),
  );
  const words = Locator.inside(peek, Locator.attr("data-lf-voice"));
  return playPanel(
    baseProps({
      field: pageField,
      peek: { kind: "ready", words: "A newer page is ready" },
    }),
    (play, setProps) =>
      Effect.gen(function* () {
        yield* play.expect(peek).toHaveAttributes({
          "data-lf-shown": "",
          "data-lf-kind": "ready",
        });
        yield* play.expect(peek).toHaveText(/A newer page is ready/);
        yield* play.click(pressButton);
        yield* play.click(words);
        assert.deepEqual(pressed, ["PressedReady", "PressedReady"]);

        yield* setProps(
          baseProps({
            field: pageField,
            peek: {
              kind: "error",
              id: 7,
              words: "Not sent: Chose “North”",
              action: "show",
            },
          }),
        );
        yield* play.expect(peek).toHaveAttribute("data-lf-kind", "error");
        yield* play.expect(peek).toHaveText(/Not sent: Chose “North”/);
        yield* play.click(pressButton);
        yield* play.click(words);
        assert.deepEqual(pressed, [
          "PressedReady",
          "PressedReady",
          "PressedError",
          "PressedError",
        ]);
      }),
    {
      presses: DoPress.toLayer(
        Effect.succeed(({ press }) => Effect.sync(() => pressed.push(press._tag))),
      ),
    },
  );
});

test("Story.explore: FloatingPanelView search selection, walk stop persistence, joined settle, and tab/thread routing invariants", () => {
  const threadsStage = {
    openingKey: "ex-1",
    route: "threads",
    body: {
      kind: "threads",
      props: {
        drafts: [
          {
            key: "draft:page",
            context: "page",
            said: "Note",
            about: "Page",
            gone: false,
            kind: "Draft",
          },
        ],
        open: [
          {
            key: "t-1",
            heading: { pending: false, name: "First", titled: true },
            unread: true,
            resolved: false,
            userTurn: true,
            status: null,
            age: null,
          },
          {
            key: "t-2",
            heading: { pending: false, name: "Second", titled: true },
            unread: false,
            resolved: false,
            userTurn: false,
            status: null,
            age: null,
          },
        ],
        resolved: [],
        hasResolved: false,
        resolvedCount: 0,
        resolvedOpen: false,
        searched: true,
        phase: "ready",
        callbacks: null,
      },
    },
  };
  const validKeys = new Set(["draft:page", "t-1", "t-2"]);
  const panelProps = baseProps({
    searchMode: "threads",
    query: "e",
    queryEdit: 2,
    stage: threadsStage,
    joinedNotice: { keys: ["t-2"], inResolved: false, count: 1, text: "1 new" },
    controls: {
      tabs: [
        { id: "menu", label: "Menu", current: false, count: null, command: null },
        { id: "user", label: "Questions", current: false, count: 1, command: null },
        { id: "threads", label: "Threads", current: true, count: 2, command: null },
      ],
      finding: true,
      closeUnoffered: true,
    },
  });
  const panelAtom = share(Atom.make(panelProps));
  const shown = shownAnew(panelAtom.atom);
  const View = FloatingPanelView(panelAtom, shown);
  const explored = Story.explore(
    View,
    {},
    {
      shared: [
        [panelAtom, panelProps],
        [
          shown,
          {
            entry: null,
            searching: true,
            searchesPage: false,
            tab: "threads",
            lands: undefined,
          },
        ],
        [ScopeBindings, {}],
        [CommentSeat, null],
        [PanelSeat, null],
      ],
      messages: [
        { _tag: "SteppedSearch", direction: 1 },
        { _tag: "SteppedSearch", direction: -1 },
        {
          _tag: "Focused",
          at: { row: "t-1", tab: null, view: false, notice: false, rtl: false },
        },
        {
          _tag: "Focused",
          at: { row: null, tab: null, view: false, notice: true, rtl: false },
        },
        {
          _tag: "Focused",
          at: { row: null, tab: "threads", view: false, notice: false, rtl: false },
        },
        { _tag: "PressedJoined" },
        { _tag: "Settled", keys: ["t-2"], carried: false },
        { _tag: "Settled", keys: ["t-2"], carried: true },
        { _tag: "Found" },
        { _tag: "ShownTab", tab: "user" },
        { _tag: "SteppedTab", direction: 1, fromTab: "threads" },
        { _tag: "SteppedTab", direction: -1, fromTab: null },
        { _tag: "OpenedMatch", binding: "Enter" },
      ],
      commands: [
        [DoPress, { success: () => [Component.noop] }],
        [
          SettleThreads,
          {
            success: () => [
              { _tag: "Settled", keys: ["t-2"], carried: false },
              { _tag: "Settled", keys: ["t-2"], carried: true },
            ],
          },
        ],
        [
          { name: "FloatingPanel.landInListSearch" },
          { success: () => [Component.noop] },
        ],
        [{ name: "HtmlCommand.focus" }, { success: () => [Component.noop] }],
        [{ name: "HtmlCommand.scrollIntoView" }, { success: () => [Component.noop] }],
        [{ name: "Press" }, { success: () => [Component.noop] }],
      ],
      transition: ({ before, message, after }) => {
        // Leaving a row without landing on another row preserves the remembered walk stop.
        if (message._tag === "Focused" && message.at.row === null) {
          assert.equal(after.stop, before.stop);
        }
        // Focusing a new row updates the remembered walk stop; an unchanged focus event is a no-op.
        if (message._tag === "Focused" && message.at.row !== null) {
          assert.equal(
            after.stop,
            Equal.equals(message.at, before.focus) ? before.stop : message.at.row,
          );
        }
        // Found and ShownTab always clear the remembered walk stop.
        if (message._tag === "Found" || message._tag === "ShownTab") {
          assert.equal(after.stop, null);
        }
        // Uncarried Settled moves the walk stop to the first named row without losing it.
        if (message._tag === "Settled" && !message.carried) {
          assert.equal(after.stop, "t-2");
        }
      },
      invariant: ({ model }) => {
        if (model.searchSelection !== null) {
          assert.ok(
            validKeys.has(model.searchSelection.key),
            `searchSelection ${model.searchSelection.key} is a valid option`,
          );
          assert.equal(model.searchSelection.of, ["threads", "ex-1", 2].join("\0"));
        }
      },
      depth: 3,
      states: 15_000,
    },
  );
  assert.ok(
    explored.states > 80,
    `explored ${explored.states} FloatingPanelView states`,
  );
});

test("tabbed views carry quiet tab titles with folded Done and emit PressedAskAgent on unmatched menu search", () => {
  const pressed = [];
  return playPanel(
    baseProps({
      head: { title: "Tasks", backLabel: null, quiet: true },
      stage: {
        openingKey: "wl-1",
        route: "work-list",
        body: {
          kind: "work-list",
          props: {
            empty: "No tasks.",
            lines: [],
            done: {
              key: "done",
              title: "Done",
              folds: true,
              open: false,
              count: 1,
              items: [],
            },
          },
        },
      },
    }),
    (play, setProps) =>
      Effect.gen(function* () {
        yield* play.expect(Locator.className("lf-fp-title")).toHaveText("Tasks");
        yield* play
          .expect(Locator.className("lf-fp-title"))
          .toHaveAttribute("class", /\blf-quiet\b/);
        yield* play.expect(Locator.text("No tasks.")).toExist();
        yield* play.expect(Locator.attr("data-lf-band", "")).toHaveText(/Done/);
        yield* play
          .expect(Locator.attr("data-lf-band", ""))
          .toHaveAttribute("aria-expanded", "false");

        yield* setProps(
          baseProps({
            head: { title: "Leaf", backLabel: null, quiet: true },
            searchMode: "menu",
            stage: {
              openingKey: "menu-ask",
              route: "menu",
              body: {
                kind: "menu",
                props: {
                  status: null,
                  empty: true,
                  rows: [
                    {
                      key: "ask-agent",
                      label: "Ask Claude “dark mode”",
                      press: { _tag: "PressedAskAgent", words: "dark mode" },
                    },
                  ],
                },
              },
            },
          }),
        );
        yield* play.expect(Locator.className("lf-fp-title")).toHaveText("Leaf");
        yield* play.click(Locator.attr("data-lf-row", "ask-agent"));
        assert.deepEqual(pressed, [{ _tag: "PressedAskAgent", words: "dark mode" }]);
      }),
    {
      presses: DoPress.toLayer(
        Effect.succeed(({ press }) => Effect.sync(() => pressed.push(press))),
      ),
    },
  );
});
