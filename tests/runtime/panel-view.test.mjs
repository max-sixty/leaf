/* What the floating panel's single Effect UI root (`FloatingPanelView`,
   panel/panel-view.ts) draws of the panel's state, how it renders every view inline
   (`errorsListView`, `versionsListView`, `menuView`, `threadsListView`,
   `workListView`) and `newsNoticeView`, how it keeps its field's box across its views
   and draws search, and what each interaction emits back to `panel.js`. */
import assert from "node:assert/strict";
import test from "node:test";
// The services the field's box reads (records/comment-field.js).
import "./boot.mjs";
import { Locator, Story } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Atom, UiAtom, Component, Effect, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { getService } from "/runtime/base/document-context.js";
import { Errors, errorsAtom } from "/runtime/transport/errors.js";
import { mountChrome } from "./chrome-root.mjs";
import { viewStanding } from "/runtime/panel/panel-nodes.js";
import {
  ActiveIcon,
  FloatingPanelView,
  shownAnew,
  PageMatchSteps,
  PanelFocus,
  PanelSearchField,
  PanelWalk,
  PresentView,
  panelWalkModel,
  SettleThreads,
} from "/runtime/panel/panel-view.js";
import {
  PressPicker,
  SearchSteps,
} from "/runtime/annotations/composing/page-search.js";
import { HoldCardSeats } from "/runtime/panel/work-list-view.js";
import { PanelActs, viewChannel } from "/runtime/panel/panel-events.js";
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
import { settled } from "./keyboard-host.mjs";
import {
  findCommands,
  menuControl,
  menuOf,
  menuRule,
  workListItem,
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
const PanelViewHere = (atom) =>
  Component.provide(
    FloatingPanelView(share(atom), shownAnew(atom)),
    Layer.merge(channels, pressesOn(noParts)),
  );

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
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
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
    const walkModel = panelWalkModel(props.stage, props.searchMode);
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
    s.expectMount(
      PanelWalk({
        openingKey: props.stage?.openingKey ?? null,
        walkable: walkModel.stops.length > 0,
        rovingKeys: walkModel.rovingKeys,
        defaultAtKey: walkModel.defaultAtKey,
        walkTo: null,
      }),
    );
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

test("emits dock, tab, search, arrangement, queue, and thread head events", () => {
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
          props: {
            kind: "list",
            empty: null,
            groups: [
              {
                key: "plan",
                title: "Plan · Ship",
                count: "0 of 1",
                folds: true,
                open: true,
                items: [
                  {
                    key: "goal:0",
                    title: "Ship",
                    done: 0,
                    total: 1,
                    steps: [
                      {
                        key: "goal:0.0",
                        face: "waiting",
                        word: "Waiting",
                        mark: null,
                        title: "Approve",
                        onUser: true,
                        runningAge: null,
                        runningText: null,
                        detail: null,
                        steps: [],
                      },
                    ],
                  },
                ],
              },
              {
                key: "done:user",
                title: "Done",
                count: 1,
                folds: true,
                open: false,
                items: [],
              },
            ],
          },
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
        aux: {
          kind: "chooser",
          label: "Group questions",
          current: "place",
          currentName: "By place",
          options: [
            { value: "place", label: "By place" },
            { value: "kind", label: "By kind" },
          ],
        },
        closeUnoffered: false,
      },
    }),
    (s) => {
      s.expectMount(PresentView({ opening: "3", route: "work-list" }));
      s.expectMount(HoldCardSeats({ open: [] }));
      s.click(HtmlLocator.role("button", { name: "Question" }));
      assert.deepEqual(settlePresses(s), [["TurnedTab", { tab: "user" }]]);
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "FloatingPanel.tab[user]"],
      ]);
      s.click(Locator.attr("data-lf-walk-key", "group:done:user"));
      assert.deepEqual(settlePresses(s), [["ToggledGroup", { key: "done:user" }]]);
      s.click(HtmlLocator.role("button", { name: "More room to write" }));
      assert.deepEqual(settlePresses(s), [["ToggledExpand", {}]]);
      s.click(HtmlLocator.role("button", { name: "Threads · Idle" }));
      assert.deepEqual(settlePresses(s), [["PressedIcon", {}]]);
      s.click(HtmlLocator.role("button", { name: "Fold to the icon" }));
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
      s.change(HtmlLocator.role("combobox", { name: "Group questions" }), "kind");
      assert.deepEqual(settlePresses(s), [["SelectedArrangement", { value: "kind" }]]);
    },
  );
});

test("expanded thread head and row expand controls both use the collapse icon", async () => {
  const host = document.createElement("div");
  const initial = Atom.make(
    baseProps({
      expanded: true,
      head: { backLabel: "Back to Threads", title: "Discussion", quiet: false },
      thread: openThread("t1", {
        heading: { pending: false, name: "Discussion", titled: true },
        onPage: null,
      }),
    }),
  );
  const root = mountChrome(PanelViewHere(initial), host, Atom.make({}), {
    onEmit: () => {},
  });
  try {
    const headBtn = host.querySelector(".lf-fp-head-expand");
    const rowBtn = host.querySelector(".lf-fp-expand");
    assert.equal(headBtn?.getAttribute("aria-label"), "Collapse");
    assert.equal(headBtn?.getAttribute("aria-pressed"), "true");
    assert.equal(
      headBtn?.querySelector("svg")?.getAttribute("data-lf-symbol"),
      "collapse",
    );
    assert.equal(rowBtn?.getAttribute("aria-label"), "Less room to write");
    assert.equal(
      rowBtn?.querySelector("svg")?.getAttribute("data-lf-symbol"),
      "collapse",
    );
  } finally {
    root.close();
  }
});

test("mounted single root renders ErrorsList and VersionsList inline and keeps the field's editor", async () => {
  const host = document.createElement("div");
  const errors = getService(Errors);
  errors.raiseError("Network lost");
  const raised = readAtom(errorsAtom).at(-1);
  const props = createStateAtom(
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
  );
  const root = mountChrome(PanelViewHere(props.atom), host, Atom.make({}));
  try {
    const editor = host.querySelector(".lf-fp-editors .lf-fp-box leaf-text");
    assert.ok(editor);
    const dismiss = /** @type {HTMLButtonElement | null} */ (
      host.querySelector(".lf-fp-dismiss")
    );
    assert.ok(dismiss);
    dismiss.click();
    assert.ok(!readAtom(errorsAtom).some(({ id }) => id === raised.id));

    props.set(
      baseProps({
        field: pageField,
        stage: {
          openingKey: "2",
          route: "versions",
          body: {
            kind: "versions",
            props: versionsReading([{ version: 1, comparable: true }], { offered: 1 }),
          },
        },
      }),
    );
    await root.committed();
    // The field's editor, with the caret and history it holds, survives the stage's
    // change intact.
    assert.equal(host.querySelector(".lf-fp-editors .lf-fp-box leaf-text"), editor);
    assert.ok(host.querySelector(".lf-fp-compare"));
  } finally {
    root.close();
    props.dispose();
  }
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
              key: "group:navigate",
              label: "Navigate",
              opens: true,
              press: { _tag: "PressedGroup", name: "navigate" },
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
          success: "Page path copied",
          error: "Page path not copied · select it to copy",
        }),
      );
      s.click(Locator.attr("data-lf-row", "group:navigate"));
      assert.deepEqual(settlePresses(s), [["PressedGroup", { name: "navigate" }]]);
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
    assert.equal(viewStanding()?.opening, "4");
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
            props: {
              kind: "summary",
              summary: {
                inHandCount: 1,
                longest: { datetime: "2026-11-30T16:50:00.000Z", text: "2m" },
                owed: "",
                now: null,
                progress: null,
                lastDone: null,
              },
            },
          },
        },
      }),
    );
    await root.committed();
    assert.equal(viewStanding()?.opening, "5");
    assert.equal(host.querySelector("time")?.textContent, "2m");
  } finally {
    root.close();
    props.dispose();
  }
});

test("leaf news dot wears data-lf-turn='user' only when unread news waits on the user", () => {
  scene(
    baseProps({
      badges: { unseen: false, news: 1, newsOnUser: true, kept: 0, onUser: 1 },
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
      badges: { unseen: false, news: 1, newsOnUser: false, kept: 0, onUser: 1 },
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
        newsOnUser: false,
        kept: 0,
        onUser: 0,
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
        route: "group",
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

  // Queue: card/line prefixes + folded/unfolded Done band; summary, errors, and thread have no stops.
  const workListStage = (doneOpen) => ({
    openingKey: "q-1",
    route: "work-list",
    body: {
      kind: "work-list",
      props: {
        kind: "list",
        groups: [
          {
            key: "open",
            title: "Open",
            folds: false,
            open: true,
            count: 2,
            items: [
              workListItem("q-1", { list: "user", card: true, opened: true }),
              workListItem("q-2", { list: "agent", card: false, opened: false }),
            ],
          },
          {
            key: "done",
            title: "Done",
            folds: true,
            open: doneOpen,
            count: 1,
            items: [workListItem("q-3", { list: "done", card: false, opened: false })],
          },
        ],
        empty: null,
      },
    },
  });
  story(baseProps({ stage: workListStage(false) }), () => {
    assert.deepEqual(panelWalkModel(workListStage(false)).stops, [
      "card:q-1",
      "line:q-2",
      "group:done",
    ]);
  });
  story(baseProps({ stage: workListStage(true) }), () => {
    assert.deepEqual(panelWalkModel(workListStage(true)).stops, [
      "card:q-1",
      "line:q-2",
      "group:done",
      "line:q-3",
    ]);
  });
  for (const emptyStage of [
    {
      openingKey: "qs-1",
      route: "work-list",
      body: {
        kind: "work-list",
        props: {
          kind: "summary",
          summary: {
            inHandCount: 1,
            longest: null,
            owed: "",
            now: null,
            progress: null,
            lastDone: null,
          },
        },
      },
    },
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
        aux: null,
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
        const scrolled = settleHtmlCommands(s);
        return [s.model.searchSelection?.key, scrolled];
      };
      assert.deepEqual(step(1), [
        "find-commands",
        [["HtmlCommand.scrollIntoView", "FloatingPanel.row[find-commands]"]],
      ]);
      assert.deepEqual(step(1), [
        "versions",
        [["HtmlCommand.scrollIntoView", "FloatingPanel.row[versions]"]],
      ]);
      assert.deepEqual(step(-1), [
        "find-commands",
        [["HtmlCommand.scrollIntoView", "FloatingPanel.row[find-commands]"]],
      ]);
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
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.scrollIntoView", "FloatingPanel.row[t-last]"],
      ]);
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-first");
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.scrollIntoView", "FloatingPanel.row[t-first]"],
      ]);
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
      settleHtmlCommands(s);
      // Typing writes no Model, so the field keeps the letter just typed until the
      // props carrying it arrive. Those props advance `queryEdit`, which ends the
      // highlight's hold: stepping forward starts again from the first row.
      s.send({ _tag: "UpdatedQuery", value: "match" });
      assert.deepEqual(settlePresses(s), [["UpdatedQuery", { value: "match" }]]);
      assert.equal(s.model.searchSelection?.key, "t-last");
      change((props) => ({ ...props, query: "match", queryEdit: 1 }));
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
      settleHtmlCommands(s);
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
    aux: { kind: "find", pressed },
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

test("mountChrome preserves .lf-fp-editors and the field's editor across stage open and close", async () => {
  const host = document.createElement("div");
  const props = createStateAtom(baseProps({ field: pageField, stage: null }));
  const root = mountChrome(PanelViewHere(props.atom), host, Atom.make({}));
  const editorIn = (seat) => seat?.querySelector(":scope > .lf-fp-box leaf-text");
  try {
    const seatBefore = host.querySelector(".lf-fp-editors");
    assert.ok(seatBefore);
    const editor = editorIn(seatBefore);
    assert.ok(editor);

    props.set(
      baseProps({
        field: pageField,
        stage: {
          openingKey: "e-toggle",
          route: "errors",
          body: { kind: "errors", props: { rows: [], details: null } },
        },
      }),
    );
    await root.committed();
    assert.equal(host.querySelector(".lf-fp-editors"), seatBefore);
    assert.equal(editorIn(seatBefore), editor);

    props.set(baseProps({ field: pageField, stage: null }));
    await root.committed();
    assert.equal(host.querySelector(".lf-fp-editors"), seatBefore);
    assert.equal(editorIn(seatBefore), editor);
  } finally {
    root.close();
    props.dispose();
  }
});

test("drawn data-lf-walk-key markers match panelWalkModel across every view kind and PanelWalk owns roving tabindex", async () => {
  const host = document.createElement("div");
  const props = createStateAtom(baseProps());
  const root = mountChrome(PanelViewHere(props.atom), host, Atom.make({}));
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
        props: {
          kind: "list",
          groups: [
            {
              key: "open",
              title: "Open",
              folds: false,
              open: true,
              count: 2,
              items: [
                workListItem("q-1", { list: "user", card: true, opened: true }),
                workListItem("q-2", { list: "agent", card: false, opened: false }),
              ],
            },
            {
              key: "done",
              title: "Done",
              folds: true,
              open: true,
              count: 1,
              items: [
                workListItem("q-3", { list: "done", card: false, opened: false }),
              ],
            },
          ],
          empty: null,
        },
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
  try {
    for (const stage of stages) {
      props.set(baseProps({ stage }));
      await root.committed();
      const model = panelWalkModel(stage);
      const drawnRoving = [...host.querySelectorAll("[data-lf-walk-key]")].map((el) =>
        el.getAttribute("data-lf-walk-key"),
      );
      const drawnStops = [
        ...host.querySelectorAll("[data-lf-walk-key]:not([data-lf-walk-column])"),
      ].map((el) => el.getAttribute("data-lf-walk-key"));
      assert.deepEqual(
        drawnRoving,
        model.rovingKeys,
        `roving mismatch on ${stage.route}`,
      );
      assert.deepEqual(drawnStops, model.stops, `stops mismatch on ${stage.route}`);
      if (model.rovingKeys.length > 0) {
        const expectedZero = model.defaultAtKey ?? model.rovingKeys[0];
        const zeroes = [
          ...host.querySelectorAll('[data-lf-walk-key][tabindex="0"]'),
        ].map((el) => el.getAttribute("data-lf-walk-key"));
        assert.deepEqual(zeroes, [expectedZero], `default rove stop on ${stage.route}`);
      }
    }
  } finally {
    root.close();
    props.dispose();
  }
});

// The box measures its view and holds the height it stood at (box-motion.js, `heldHeight`),
// which is state the view draws: nothing else writes it on the node.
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

test("the page's search takes the field afresh and lands once, and a view drawn again lands no one", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const searching = (/** @type {"menu" | "page"} */ scope, query = "") =>
    baseProps({ searchMode: scope, query, mode: { kind: "search", scope } });
  const props = createStateAtom(searching("menu", "alpha"));
  const view = PanelViewHere(props.atom);
  let root = mountChrome(view, host, Atom.make({}));
  try {
    await settled();
    const search = () =>
      /** @type {HTMLInputElement | null} */ (host.querySelector("input.lf-fp-search"));
    assert.equal(search()?.value, "alpha");
    assert.notEqual(document.activeElement, search());
    props.set(searching("page"));
    await settled();
    assert.equal(document.activeElement, search());
    assert.equal(search()?.value, "");
    search()?.blur();
    root.close();
    root = mountChrome(view, host, Atom.make({}));
    await settled();
    assert.notEqual(document.activeElement, search());
  } finally {
    root.close();
    host.remove();
  }
});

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

test("peek renders waiting revisions and staying errors with clickable presses and no above-row strip", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const pressed = [];
  const props = createStateAtom(
    baseProps({
      field: pageField,
      peek: { kind: "ready", words: "A newer page is ready" },
    }),
  );
  const view = Component.provide(
    FloatingPanelView(share(props.atom), shownAnew(props.atom)),
    Layer.merge(
      channels,
      DoPress.toLayer(
        Effect.succeed(({ press }) => Effect.sync(() => pressed.push(press._tag))),
      ),
    ),
  );
  const root = mountChrome(view, host, Atom.make({}));
  try {
    await settled();
    assert.equal(host.querySelector(".lf-fp-ready"), null);
    const peek = host.querySelector(".lf-fp-peek");
    assert.equal(peek?.hasAttribute("data-lf-shown"), true);
    assert.equal(peek?.getAttribute("data-lf-kind"), "ready");
    assert.match(peek?.textContent ?? "", /A newer page is ready/);
    peek?.querySelector("button.lf-compose-press")?.click();
    peek?.querySelector("[data-lf-voice]")?.click();
    await settled();
    assert.deepEqual(pressed, ["PressedReady", "PressedReady"]);

    props.set(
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
    await settled();
    assert.equal(peek?.getAttribute("data-lf-kind"), "error");
    assert.match(peek?.textContent ?? "", /Not sent: Chose “North”/);
    peek?.querySelector("button.lf-compose-press")?.click();
    peek?.querySelector("[data-lf-voice]")?.click();
    await settled();
    assert.deepEqual(pressed, [
      "PressedReady",
      "PressedReady",
      "PressedError",
      "PressedError",
    ]);
  } finally {
    root.close();
    props.dispose();
    host.remove();
  }
});
