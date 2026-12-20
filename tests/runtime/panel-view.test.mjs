/* What the floating panel's single Effect UI root (`FloatingPanelView`,
   panel/panel-view.ts) draws of the panel's state, how it renders every view inline
   (`errorsListView`, `versionsListView`, `menuView`, `threadsListView`,
   `onListView`) and `newsNoticeView`, how it keeps its field's box across its views and
   draws search, and what each interaction emits back to `floating-panel.js`. */
import assert from "node:assert/strict";
import test from "node:test";
// The services the field's box reads (records/comment-field.js).
import "./boot.mjs";
import { Locator, Story } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import {
  Atom,
  UiAtom,
  Component,
  Effect,
  Html,
  Layer,
  PubSub,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import {
  ActiveLeaf,
  FloatingPanelView,
  landing,
  PanelAct,
  PanelActs,
  PageMatchSteps,
  PanelFocus,
  PanelSearchField,
  PanelWalk,
  PresentView,
  panelWalkModel,
  SettleThreads,
} from "/runtime/panel/panel-view.js";
import { FloatingPanel, panelFeatures } from "/runtime/panel/panel-host.js";
import {
  PressPicker,
  SearchSteps,
} from "/runtime/annotations/composing/select-mode.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { timeOfDay } from "/runtime/state/clock.js";
import { WatchCopy } from "/runtime/transport/copy-control.js";
import { CommentSeat } from "/runtime/annotations/composing/anchored-comment-box.js";
import { PanelSeat } from "/runtime/panel/leaf-icon.js";
import { settled } from "./keyboard-host.mjs";
import { settleHtmlCommands } from "./story-commands.mjs";

// The panel's view as its host draws it, told nothing from outside it (panel-host.js,
// `PanelActs`).
const share = (atom) => UiAtom.share(atom, { name: "FloatingPanel.props" });
const PanelViewHere = (atom) =>
  Component.provide(
    FloatingPanelView(share(atom)),
    Layer.succeed(PanelActs, PanelActs.of({ acts: Stream.never })),
  );

/** @param {Partial<import("/runtime/panel/panel-view.js").FloatingPanelProps>} [overrides] */
const baseProps = (overrides = {}) => ({
  rest: "row",
  flipped: false,
  long: false,
  offers: false,
  asks: false,
  corner: false,
  unfocused: false,
  resolved: false,
  head: null,
  joinedNotice: null,
  stage: null,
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
  leaf: { name: "Menu · Idle", tone: "", expanded: false },
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
  peek: null,
  callbacks: null,
  ...overrides,
});

/** The panel's field holding the page's comment box (`PanelFieldProps`).
 *  @type {import("/runtime/panel/panel-view.js").PanelFieldProps} */
const pageField = {
  page: {
    label: "Comment on the page",
    hint: "Comment",
    hintParts: null,
    enters: null,
    closed: false,
    marks: {},
    saves: { title: "save draft", does: "unavailable" },
  },
  thread: false,
  threadId: null,
  reply: null,
};

/** @template T @param {object} props @param {(s: any) => T} steps */
const scene = (props, steps) =>
  Effect.gen(function* () {
    const panel = share(Atom.make(props));
    const s = yield* HtmlScene.make(FloatingPanelView(panel), landing(props));
    s.shared(panel, props);
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    // No comment box stands in the panel's row (anchored-comment-box.js).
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
    s.expectMount(ActiveLeaf({ seated: false }));
    // The row of filters scrolls sideways.
    if (props.controls) s.expectMount(ReadingRegion({ name: "" }));
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

/** @template T @param {object} props @param {(s: any) => T} steps */
const story = (props, steps) =>
  Effect.gen(function* () {
    const panel = share(Atom.make(props));
    const s = yield* Story.make(FloatingPanelView(panel), landing(props));
    s.shared(panel, props);
    const change = (f) => {
      props = f(props);
      s.shared(panel, props);
      s.props(() => landing(props));
    };
    return steps(s, change);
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
    const leaf = s.get(HtmlLocator.role("button", { name: "Menu · Idle" }));
    assert.equal(leaf.attrs["aria-expanded"], "false");
  }));

test("panel host declaratively reflects rest, open, search, expanded, long, offers, tone, asks, corner, and unfocused", () =>
  scene(
    baseProps({
      rest: "mark",
      long: true,
      offers: true,
      asks: true,
      corner: true,
      unfocused: true,
      expanded: true,
      searchMode: "threads",
      leaf: { name: "Unfold Leaf", tone: "working", expanded: null },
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
    },
  ));

test("live drawing draws page search and renders the resolved mark", () => {
  scene(
    baseProps({
      resolved: true,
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
      s.emitted({ _tag: "PressedExit" });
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
      head: {
        threadHead: null,
        threadId: null,
        backLabel: "Back to Menu",
        title: "Errors",
        threadHeading: null,
        quiet: false,
        threadKey: null,
        onPage: null,
        showClose: true,
        closeUnoffered: false,
      },
      stage: {
        openingKey: "1",
        route: "errors",
        threadId: null,
        rises: false,
        body: {
          kind: "errors",
          props: {
            rows: [
              {
                id: 7,
                message: "Save failed",
                at,
                revision: 2,
                stack: "at save",
                press: "Retry",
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
      s.expectMount(PresentView({ mountView: null }));
      s.click(HtmlLocator.role("button", { name: `Retry: Save failed, ${said}` }));
      s.emitted({ _tag: "ErrorsEvent", event: { _tag: "Pressed", id: 7 } });
      s.click(HtmlLocator.role("button", { name: `Dismiss: Save failed, ${said}` }));
      s.emitted({ _tag: "ErrorsEvent", event: { _tag: "Dismissed", id: 7 } });
      s.click(HtmlLocator.role("button", { name: "Back to Menu" }));
      s.emitted({ _tag: "PressedBack" });
      s.click(HtmlLocator.role("button", { name: "Close" }));
      s.emitted({ _tag: "PressedClose" });
    },
  );
});

test("renders Versions view inline and emits its events directly", () =>
  scene(
    baseProps({
      head: {
        threadHead: null,
        threadId: null,
        backLabel: "Back to Menu",
        title: "Versions",
        threadHeading: null,
        quiet: false,
        threadKey: null,
        onPage: null,
        showClose: true,
        closeUnoffered: false,
      },
      stage: {
        openingKey: "2",
        route: "versions",
        threadId: null,
        rises: false,
        body: {
          kind: "versions",
          props: {
            failed: null,
            rows: [
              {
                key: "version:2",
                version: 2,
                active: true,
                name: "v2",
                note: null,
                current: true,
                at: false,
                comparable: false,
                comparing: false,
              },
              {
                key: "version:1",
                version: 1,
                active: false,
                name: "v1",
                note: "First draft",
                current: false,
                at: true,
                comparable: true,
                comparing: false,
              },
            ],
            token: "v2",
          },
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ mountView: null }));
      s.click(HtmlLocator.role("button", { name: "v1 First draft" }));
      s.emitted({
        _tag: "VersionsEvent",
        event: { _tag: "RequestedShow", version: 1, current: false, active: false },
      });
      s.click(HtmlLocator.role("button", { name: "Compare with v1" }));
      s.emitted({
        _tag: "VersionsEvent",
        event: { _tag: "RequestedCompare", version: 1 },
      });
    },
  ));

test("emits dock, tab, search, arrangement, queue, and thread head events", () => {
  scene(
    baseProps({
      searchMode: "threads",
      query: "alpha",
      head: {
        threadHead: null,
        threadId: "t-1",
        backLabel: null,
        title: "Thread",
        threadHeading: { pending: false, name: "Thread title", titled: true },
        quiet: false,
        threadKey: "t-1",
        onPage: { inMessage: false },
        showClose: false,
        closeUnoffered: false,
      },
      stage: {
        openingKey: "3",
        route: "on-list",
        threadId: null,
        rises: false,
        body: {
          kind: "on-list",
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
                    item: false,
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
          { id: "user", label: "On Me", current: true, count: 2, command: null },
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
          label: "Group On Me",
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
      s.expectMount(PresentView({ mountView: null }));
      s.click(HtmlLocator.role("button", { name: "On Me" }));
      s.emitted({ _tag: "OnListEvent", event: { _tag: "PressedPlanOnMe" } });
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "FloatingPanel.tab[user]"],
      ]);
      s.click(Locator.attr("data-lf-walk-key", "group:done:user"));
      s.emitted({
        _tag: "OnListEvent",
        event: { _tag: "ToggledGroup", key: "done:user" },
      });
      s.click(HtmlLocator.role("button", { name: "More room to write" }));
      s.emitted({ _tag: "ToggledExpand" });
      s.click(HtmlLocator.role("button", { name: "Menu · Idle" }));
      s.emitted({ _tag: "PressedLeaf" });
      s.click(HtmlLocator.role("button", { name: "Fold to the Leaf icon" }));
      s.emitted({ _tag: "PressedMinimize" });
      s.click(HtmlLocator.role("button", { name: "Threads 3" }));
      s.emitted({ _tag: "PressedTab", tab: "threads" });
      s.click(HtmlLocator.role("button", { name: "Show on page" }));
      s.emitted({ _tag: "PressedShowOnPage" });
      s.click(HtmlLocator.role("button", { name: "Expand" }));
      s.emitted({ _tag: "ToggledExpand" });
      s.type(Locator.attr("class", "lf-fp-search lf-search-input"), "beta");
      s.emitted({ _tag: "UpdatedQuery", value: "beta" });
      s.change(HtmlLocator.role("combobox", { name: "Group On Me" }), "kind");
      s.emitted({ _tag: "SelectedArrangement", value: "kind" });
    },
  );
});

test("expanded thread head and row expand controls both use the collapse icon", async () => {
  const host = document.createElement("div");
  const initial = Atom.make(
    baseProps({
      expanded: true,
      head: {
        threadHead: null,
        threadId: "t1",
        backLabel: "Back to Threads",
        title: "Discussion",
        threadHeading: null,
        quiet: false,
        threadKey: "t1",
        onPage: null,
        showClose: true,
        closeUnoffered: false,
      },
    }),
  );
  const root = mountChrome(PanelViewHere(initial), host, Atom.map(initial, landing), {
    onEmit: () => {},
  });
  try {
    const headBtn = host.querySelector(".lf-fp-head-expand");
    const rowBtn = host.querySelector(".lf-fp-expand");
    assert.equal(headBtn?.getAttribute("aria-label"), "Collapse");
    assert.equal(headBtn?.getAttribute("aria-pressed"), "true");
    assert.equal(
      headBtn?.querySelector("svg")?.getAttribute("data-lf-icon"),
      "collapse",
    );
    assert.equal(rowBtn?.getAttribute("aria-label"), "Less room to write");
    assert.equal(
      rowBtn?.querySelector("svg")?.getAttribute("data-lf-icon"),
      "collapse",
    );
  } finally {
    root.close();
  }
});

test("mounted single root renders ErrorsList and VersionsList inline and keeps the field's editor", async () => {
  const host = document.createElement("div");
  /** @type {import("/runtime/panel/panel-view.js").FloatingPanelEvents[]} */
  const events = [];
  const props = createStateAtom(
    baseProps({
      field: pageField,
      stage: {
        openingKey: "1",
        route: "errors",
        threadId: null,
        rises: false,
        body: {
          kind: "errors",
          props: {
            rows: [
              {
                id: 9,
                message: "Network lost",
                at: Date.parse("2026-11-30T17:05:00.000Z"),
                revision: 1,
                stack: "at net",
                press: null,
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
  const root = mountChrome(
    PanelViewHere(props.atom),
    host,
    Atom.map(props.atom, landing),
    {
      onEmit: (event) => events.push(event),
    },
  );
  try {
    const editor = host.querySelector(".lf-fp-editors .lf-fp-box leaf-text");
    assert.ok(editor);
    const dismiss = /** @type {HTMLButtonElement | null} */ (
      host.querySelector(".lf-fp-dismiss")
    );
    assert.ok(dismiss);
    dismiss.click();
    assert.deepEqual(events, [
      { _tag: "ErrorsEvent", event: { _tag: "Dismissed", id: 9 } },
    ]);

    events.length = 0;
    props.set(
      baseProps({
        field: pageField,
        stage: {
          openingKey: "2",
          route: "versions",
          threadId: null,
          rises: false,
          body: {
            kind: "versions",
            props: {
              failed: null,
              rows: [
                {
                  key: "version:1",
                  version: 1,
                  active: false,
                  name: "v1",
                  note: null,
                  current: false,
                  at: true,
                  comparable: true,
                  comparing: false,
                },
              ],
              token: "v2",
            },
          },
        },
      }),
    );
    await root.committed();
    // The field's editor, with the caret and history it holds, survives the stage's
    // change intact.
    assert.equal(host.querySelector(".lf-fp-editors .lf-fp-box leaf-text"), editor);
    const compare = /** @type {HTMLButtonElement | null} */ (
      host.querySelector(".lf-fp-compare")
    );
    assert.ok(compare);
    compare.click();
    assert.deepEqual(events, [
      { _tag: "VersionsEvent", event: { _tag: "RequestedCompare", version: 1 } },
    ]);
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
        threadId: null,
        rises: false,
        body: {
          kind: "menu",
          props: {
            status: null,
            rows: [
              {
                kind: "group",
                key: "group:navigate",
                name: "navigate",
                label: "Navigate",
                value: "",
                disabled: false,
              },
              {
                kind: "copy",
                key: "copy:path",
                row: "copy:path",
                label: "Page path",
                copies: "/tmp/page",
                disabled: false,
                title: null,
              },
            ],
            searchQuery: null,
            observeFeedback: null,
          },
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ mountView: null }));
      s.expectMount(
        WatchCopy({
          value: "/tmp/page",
          success: "Page path copied",
          error: "Page path not copied · select it to copy",
        }),
      );
      s.click(Locator.attr("data-lf-row", "group:navigate"));
      s.emitted({
        _tag: "MenuEvent",
        event: { _tag: "PressedGroup", name: "navigate" },
      });
      s.mounted(WatchCopy, "copied");
      s.emitted({ _tag: "MenuEvent", event: { _tag: "Copied" } });
    },
  );
  scene(
    baseProps({
      stage: {
        openingKey: "6",
        route: "threads",
        threadId: null,
        rises: false,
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
            openCount: 1,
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
      s.expectMount(PresentView({ mountView: null }));
      s.click(Locator.attr("data-lf-key", "t-1"));
      s.emitted({ _tag: "ThreadsEvent", event: { _tag: "PressedThread", key: "t-1" } });
      s.click(Locator.attr("data-lf-band", ""));
      s.emitted({
        _tag: "ThreadsEvent",
        event: { _tag: "ToggledGroup", key: "resolved" },
      });
    },
  );
  // Mounted root renders an open view and the notice of joining threads, whose press
  // settles Threads' list as the notice says (`SettleThreads`), and runs PresentView's
  // mountView cleanup.
  const host = document.createElement("div");
  let mountedViews = 0;
  let unmountedViews = 0;
  const callbacks = {
    mountView: () => {
      mountedViews += 1;
      return () => {
        unmountedViews += 1;
      };
    },
  };
  const props = createStateAtom(
    baseProps({
      resolved: true,
      callbacks,
      joinedNotice: {
        text: "1 new",
        label: "1 thread resolved",
        keys: ["t-1"],
        inResolved: true,
      },
      stage: {
        openingKey: "4",
        route: "errors",
        threadId: null,
        rises: false,
        body: {
          kind: "errors",
          props: { rows: [], details: null },
        },
      },
    }),
  );
  const emitted = [];
  const settles = [];
  const root = mountChrome(
    Component.provide(
      PanelViewHere(props.atom),
      SettleThreads.toLayer(({ inResolved }) =>
        Effect.sync(() => settles.push(inResolved)),
      ),
    ),
    host,
    Atom.map(props.atom, landing),
    { onEmit: (event) => emitted.push(event._tag) },
  );
  try {
    assert.equal(mountedViews, 1);
    assert.equal(unmountedViews, 0);
    assert.ok(host.querySelector(".lf-fp-opened[data-lf-resolved]"));
    const joined = host.querySelector(".lf-fp-joined .lf-thread-news");
    assert.equal(joined?.textContent, "1 new");
    joined.click();
    await root.committed();
    assert.deepEqual(settles, [true]);
    assert.deepEqual(emitted, []);
    // Switching to another opening unmounts the previous view.
    props.set(
      baseProps({
        callbacks,
        stage: {
          openingKey: "5",
          route: "on-list",
          threadId: null,
          rises: false,
          body: {
            kind: "on-list",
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
    assert.equal(mountedViews, 2);
    assert.equal(unmountedViews, 1);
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
      const leaf = s.get(HtmlLocator.role("button", { name: "Menu · Idle" }));
      const badge = s.get(Locator.attr("class", "lf-fp-badge lf-badge-count"));
      assert.equal(leaf.attrs["data-lf-cleared"], "");
      assert.equal(badge.attrs["data-lf-shown"], "");
      assert.equal(
        s.get(Locator.attr("data-lf-icon", "check")).attrs["data-lf-icon"],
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
        threadId: null,
        rises: false,
        body: {
          kind: "menu",
          props: {
            status: null,
            rows: [
              { kind: "rule", key: "rule:0" },
              {
                kind: "control",
                key: "disabled",
                row: "disabled",
                label: "Disabled",
                value: "",
                shortcut: [],
                command: null,
                urgent: false,
                opens: false,
                disabled: true,
              },
              {
                kind: "control",
                key: "versions",
                row: "versions",
                label: "Versions",
                value: "",
                shortcut: [],
                command: null,
                urgent: false,
                opens: true,
                disabled: false,
              },
              {
                kind: "thread",
                key: "thread:t-1",
                threadKey: "t-1",
                name: "Review",
              },
            ],
            searchQuery: "ver",
            observeFeedback: null,
          },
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
    threadId: null,
    rises: false,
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
        openCount: 1,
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
  const onListItem = (key, list, card) => ({
    key,
    list,
    card,
    opened: card,
    questionId: null,
    walked: false,
    where: "",
    kind: "task",
    heading: { kind: "text", text: key },
    name: { kind: "text", text: key },
    title: key,
    prompt: "",
    message: null,
    carried: [],
    canShow: false,
    answered: false,
    answers: { kind: "none" },
    discussThreadKey: null,
    end: { kind: "none" },
    runningLine: null,
    previewAt: null,
  });
  const onListStage = (doneOpen) => ({
    openingKey: "q-1",
    route: "on-list",
    threadId: null,
    rises: false,
    body: {
      kind: "on-list",
      props: {
        kind: "list",
        groups: [
          {
            key: "open",
            title: "Open",
            folds: false,
            open: true,
            count: 2,
            items: [onListItem("q-1", "user", true), onListItem("q-2", "agent", false)],
          },
          {
            key: "done",
            title: "Done",
            folds: true,
            open: doneOpen,
            count: 1,
            items: [onListItem("q-3", "done", false)],
          },
        ],
        empty: null,
      },
    },
  });
  story(baseProps({ stage: onListStage(false) }), () => {
    assert.deepEqual(panelWalkModel(onListStage(false)).stops, [
      "card:q-1",
      "line:q-2",
      "group:done",
    ]);
  });
  story(baseProps({ stage: onListStage(true) }), () => {
    assert.deepEqual(panelWalkModel(onListStage(true)).stops, [
      "card:q-1",
      "line:q-2",
      "group:done",
      "line:q-3",
    ]);
  });
  for (const emptyStage of [
    {
      openingKey: "qs-1",
      route: "on-list",
      threadId: null,
      rises: false,
      body: {
        kind: "on-list",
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
      threadId: null,
      rises: false,
      body: { kind: "errors", props: { rows: [], details: null } },
    },
    {
      openingKey: "th-1",
      route: "thread",
      threadId: "t-1",
      rises: false,
      body: { kind: "thread", threadKey: "t-1" },
    },
  ]) {
    story(baseProps({ stage: emptyStage }), (s) => {
      assert.deepEqual(panelWalkModel(emptyStage).stops, []);
      assert.equal(walked(s, "ArrowDown", null), undefined);
    });
  }
});

test("story: Versions walks normalize from Compare and Left/Right switch columns only on comparable rows", () =>
  story(
    baseProps({
      stage: {
        openingKey: "v-1",
        route: "versions",
        threadId: null,
        rises: false,
        body: {
          kind: "versions",
          props: {
            failed: null,
            rows: [
              {
                key: "version:2",
                version: 2,
                active: true,
                name: "v2",
                note: null,
                current: true,
                at: false,
                comparable: false,
                comparing: false,
              },
              {
                key: "version:1",
                version: 1,
                active: false,
                name: "v1",
                note: null,
                current: false,
                at: true,
                comparable: true,
                comparing: false,
              },
            ],
            token: "v2",
          },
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
          { id: "user", label: "On Me", count: null, current: true, command: null },
          {
            id: "agent",
            label: "On Agent",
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
      s.emitted({ _tag: "TurnedTab", tab: "agent", fromStrip: false });
      assert.deepEqual(settleHtmlCommands(s), []);
      s.send({ _tag: "SteppedTab", direction: -1, fromTab: "menu" });
      s.emitted({ _tag: "TurnedTab", tab: "threads", fromStrip: true });
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "FloatingPanel.tab[threads]"],
      ]);
    },
  );
  story(baseProps({ controls: null }), (s) => {
    s.send({ _tag: "SteppedTab", direction: 1, fromTab: null });
    assert.deepEqual([...(s.emittedEvents ?? [])], []);
  });
});

const threadsStage = (openingKey, names, searched = false) => ({
  openingKey,
  route: "threads",
  threadId: null,
  rises: false,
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
      openCount: names.length,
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
        threadId: null,
        rises: false,
        body: {
          kind: "menu",
          props: {
            status: null,
            rows: [
              {
                kind: "control",
                key: "versions",
                row: "versions",
                label: "Versions",
                value: "",
                shortcut: [],
                command: null,
                urgent: false,
                opens: true,
                disabled: false,
              },
            ],
            searchQuery: "ver",
            observeFeedback: null,
          },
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
      s.send({ _tag: "UpdatedQuery", value: "match" }).emitted({
        _tag: "UpdatedQuery",
        value: "match",
      });
      assert.equal(s.model.searchSelection?.key, "t-last");
      change((props) => ({ ...props, query: "match", queryEdit: 1 }));
      s.send({ _tag: "SteppedSearch", direction: 1 });
      assert.equal(s.model.searchSelection?.key, "t-last");
      assert.equal(s.model.searchSelection?.queryEdit, 1);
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
  const root = mountChrome(
    PanelViewHere(props.atom),
    host,
    Atom.map(props.atom, landing),
  );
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
  const root = mountChrome(
    PanelViewHere(props.atom),
    host,
    Atom.map(props.atom, landing),
  );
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
          threadId: null,
          rises: false,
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
  const root = mountChrome(
    PanelViewHere(props.atom),
    host,
    Atom.map(props.atom, landing),
  );
  const onListItem = (key, list, card) => ({
    key,
    list,
    card,
    opened: card,
    questionId: null,
    walked: false,
    where: "",
    kind: "task",
    heading: { kind: "text", text: key },
    name: { kind: "text", text: key },
    title: key,
    prompt: "",
    message: null,
    carried: [],
    canShow: false,
    answered: false,
    answers: { kind: "none" },
    discussThreadKey: null,
    end: { kind: "none" },
    runningLine: null,
    previewAt: null,
  });
  const stages = [
    {
      openingKey: "c-menu",
      route: "menu",
      threadId: null,
      rises: false,
      body: {
        kind: "menu",
        props: {
          status: null,
          rows: [
            { kind: "rule", key: "rule:0" },
            {
              kind: "control",
              key: "off",
              row: "off",
              label: "Off",
              value: "",
              shortcut: [],
              command: null,
              urgent: false,
              opens: false,
              disabled: true,
            },
            {
              kind: "control",
              key: "on",
              row: "on",
              label: "On",
              value: "",
              shortcut: [],
              command: null,
              urgent: false,
              opens: false,
              disabled: false,
            },
          ],
          searchQuery: "on",
          observeFeedback: null,
        },
      },
    },
    {
      openingKey: "c-threads",
      route: "threads",
      threadId: null,
      rises: false,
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
          openCount: 1,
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
      route: "on-list",
      threadId: null,
      rises: false,
      body: {
        kind: "on-list",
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
                onListItem("q-1", "user", true),
                onListItem("q-2", "agent", false),
              ],
            },
            {
              key: "done",
              title: "Done",
              folds: true,
              open: true,
              count: 1,
              items: [onListItem("q-3", "done", false)],
            },
          ],
          empty: null,
        },
      },
    },
    {
      openingKey: "c-versions",
      route: "versions",
      threadId: null,
      rises: false,
      body: {
        kind: "versions",
        props: {
          failed: null,
          rows: [
            {
              key: "version:2",
              version: 2,
              active: true,
              name: "v2",
              note: null,
              current: true,
              at: false,
              comparable: false,
              comparing: false,
            },
            {
              key: "version:1",
              version: 1,
              active: false,
              name: "v1",
              note: null,
              current: false,
              at: true,
              comparable: true,
              comparing: false,
            },
          ],
          token: "v2",
        },
      },
    },
    {
      openingKey: "c-errors",
      route: "errors",
      threadId: null,
      rises: false,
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

// What happened outside the view reaches the views hearing as it happens, once: the
// view it reaches lands the user as it says, and a view drawn again after it, as one
// drawn again before the first heard it, lands no one (panel-view.js, `PanelActs`).
test("an act told to the panel's view lands once, and a view drawn again lands no one", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const props = createStateAtom(
    baseProps({ searchMode: "page", mode: { kind: "search", scope: "page" } }),
  );
  // The panel's publishing, as floating-panel.js builds it.
  let acts = null;
  const tell = (act) => {
    if (acts) PubSub.publishUnsafe(acts, act);
  };
  const view = Component.provide(
    FloatingPanelView(share(props.atom)),
    Layer.effect(
      PanelActs,
      Effect.gen(function* () {
        const hub = yield* PubSub.unbounded();
        acts = hub;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (acts === hub) acts = null;
          }).pipe(Effect.andThen(PubSub.shutdown(hub))),
        );
        return PanelActs.of({ acts: Stream.fromPubSub(hub) });
      }),
    ),
  );
  let root = mountChrome(view, host, Atom.map(props.atom, landing));
  try {
    await settled();
    const search = () => host.querySelector("input.lf-fp-search");
    tell(PanelAct.PageSearchAsked());
    await settled();
    assert.equal(document.activeElement, search());
    search()?.blur();
    root.close();
    root = mountChrome(view, host, Atom.map(props.atom, landing));
    await settled();
    assert.notEqual(document.activeElement, search());
    // Told as one view goes and another draws, it reaches neither.
    tell(PanelAct.PageSearchAsked());
    root.close();
    root = mountChrome(view, host, Atom.map(props.atom, landing));
    await settled();
    assert.notEqual(document.activeElement, search());
  } finally {
    root.close();
    host.remove();
  }
});

// A press of Threads' notice settles the list through the panel's host alone
// (panel-host.js, `SettleThreads`), and the view lands on the first row the notice named
// once the draw that shows it has committed, at every join: from the notice the keyboard
// stands on, then from the row the first landing left the user on, with a controller
// that only settles the list behind the host.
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
  const { panel } = panelFeatures({
    props: props.atom,
    bind: () => () => {},
    before: () => {},
    after: () => {},
    heard: () => {},
    settleThreads: (inResolved) => {
      settles.push(inResolved);
      listed = [...held, ...listed];
      held = [];
      props.set(propsOf());
    },
    thread: {
      drawn: () => undefined,
      resolving: () => ({ node: null, landing: null }),
    },
    acts: Stream.never,
  });
  // The panel in its slot, as the document's root draws it.
  const PanelRoot = Html.component({
    name: "TestPanelRoot",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  })
    .make({
      init: () => null,
      update: ($) => $,
      view: (h) =>
        h.div.children(
          FloatingPanel.render(h, { key: "panel", props: {}, fallback: () => h.span }),
        ),
    })
    .pipe(Component.provide(panel));
  const root = mountChrome(PanelRoot, host, Atom.make({}));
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
