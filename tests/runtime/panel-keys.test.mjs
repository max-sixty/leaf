/* The floating panel's own keys come from what its view draws and where the user is in
   it, through the keyboard the document's root hosts: the scopes its view reports read
   the facts each draw gives them, whether the open view lists a row, which match its
   search names and the row the user stands on, so no key reads the panel again as it
   goes down. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Atom, Component, UiAtom } from "/vendor/effect-ui.js";
import { PanelActs, viewChannel } from "/runtime/panel/panel-events.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { spell } from "/runtime/dom/keyboard/bindings.js";
import { mountChrome, withKeyboard } from "./chrome-root.mjs";
import { FloatingPanelView, shownAnew } from "/runtime/panel/panel-view.js";
import "./page-inputs.mjs";
import { settled } from "./timing.mjs";
import { menuControl, menuOf, versionsReading } from "./panel-fixtures.mjs";

/** @param {object} [overrides] */
const baseProps = (overrides = {}) => ({
  rest: "row",
  long: false,
  offers: false,
  asks: false,
  corner: false,
  head: null,
  thread: null,
  joinedNotice: null,
  stage: null,
  controls: null,
  expanded: false,
  field: null,
  searchMode: "",
  searchPrompt: "Search the menu…",
  query: "",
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
// The menu standing open over `keys`, one row each, under the words `query`.
const menu = (keys, query = "", searching = true) =>
  baseProps({
    searchMode: searching ? "menu" : "",
    query,
    controls: {
      tabs: [
        { id: "menu", label: "Menu", current: true, count: null, command: null },
        { id: "user", label: "Questions", current: false, count: 0, command: null },
      ],
      finding: null,
      closeUnoffered: false,
    },
    stage: {
      openingKey: "menu",
      route: "menu",
      body: {
        kind: "menu",
        props: menuOf(keys.map((key) => menuControl(key))),
      },
    },
  });

// The panel's view drawn into a host on the page, what it emits, and the keys an
// element of it names as running there now.
async function panel(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const state = createStateAtom(props);
  const view = Component.provide(
    FloatingPanelView(
      UiAtom.share(state.atom, { name: "FloatingPanel.props" }),
      shownAnew(state.atom),
    ),
    viewChannel(PanelActs),
  );
  // The panel's view beside the keyboard, as the document's root draws both.
  const root = mountChrome(withKeyboard(view), host, Atom.make({}));
  await settled();
  // The keys an element of the view says it takes, `<leaf-floating-panel>` where
  // `selector` is null.
  const keysOf = (/** @type {string | null} */ selector) =>
    (
      host
        .querySelector(selector ?? "leaf-floating-panel")
        ?.getAttribute("aria-keyshortcuts") ?? ""
    )
      .split(" ")
      .filter(Boolean);
  return {
    host,
    keysOf,
    /** Draw `next` and let the keyboard read it. */
    async draw(next) {
      state.set(next);
      await root.committed();
      await settled();
    },
    /** Put the user on `selector` and let the keyboard read where they are. */
    async focus(selector) {
      /** @type {HTMLElement} */ (host.querySelector(selector)).focus();
      await settled();
      await settled();
    },
    close() {
      root.close();
      state.dispose();
      host.remove();
    },
  };
}
test("the menu's search offers its keys as its matches are drawn", async () => {
  const view = await panel(menu(["versions"]));
  try {
    const search = () => view.keysOf("input.lf-fp-search");
    await view.focus("input.lf-fp-search");
    assert.ok(search().includes("ArrowDown") && search().includes("ArrowUp"));
    assert.ok(
      search().includes("ArrowLeft") && search().includes("ArrowRight"),
      "empty search turns panel tabs with left/right arrows",
    );
    // Enter, which presses the match the words name, is the field's own key.
    await view.draw(menu(["versions"], "ver"));
    assert.ok(search().includes("ArrowDown") && !search().includes("Enter"));
    assert.ok(
      !search().includes("ArrowLeft") && !search().includes("ArrowRight"),
      "non-empty search keeps left/right arrows for caret movement",
    );
    await view.draw(menu([], "zzz"));
    assert.deepEqual(
      search().filter((key) =>
        ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(key),
      ),
      [],
      "no match to choose or open",
    );
  } finally {
    view.close();
  }
});

test("the panel's walk is live on a list's view once the view draws a row", async () => {
  const view = await panel(menu([], "", false));
  try {
    const walks = () => view.keysOf(null).includes("ArrowDown");
    await view.focus(".lf-fp-view");
    assert.equal(walks(), false, "an empty list has no row to walk to");
    await view.draw(menu(["versions"], "", false));
    assert.equal(document.activeElement, view.host.querySelector(".lf-fp-view"));
    assert.equal(walks(), true);
  } finally {
    view.close();
  }
});

// Versions standing open over three versions, the second the one it opens at.
const versions = () =>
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
  });

// What each key runs is the view's (panel-view.test.mjs, "Versions' digits").
test("Versions offers its digits, `l` and `v`, `v` where the row the user is on compares", async () => {
  const view = await panel(versions());
  try {
    await view.focus('[data-lf-walk-key="version:1"]');
    for (const key of ["v", "1", "2", "l"]) assert.ok(view.keysOf(null).includes(key));
    // The version shown offers no comparison, so `v` there runs nothing.
    await view.focus('[data-lf-walk-key="version:3"]');
    assert.ok(!view.keysOf(null).includes("v"));
  } finally {
    view.close();
  }
});

test("a focused thread row lists each of the floating panel's keys once", async () => {
  const view = await panel(
    baseProps({
      controls: {
        tabs: [
          { id: "threads", label: "Threads", current: true, count: 2, command: null },
          { id: "menu", label: "Menu", current: false, count: null, command: null },
        ],
        finding: null,
        closeUnoffered: false,
      },
      stage: {
        openingKey: "threads",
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
              {
                key: "t-2",
                heading: { pending: false, name: "Thread two", titled: true },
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
            searched: false,
            phase: "ready",
            callbacks: null,
          },
        },
      },
    }),
  );
  try {
    await view.focus(".lf-fp-thread");
    const listed = keyReading(readAtom)
      .reading.commands.filter(({ section }) => section === "In the floating panel")
      .map(({ at: { command }, title, keys, label }) => [
        command,
        title[0].toUpperCase() + title.slice(1),
        label ?? keys.map(spell).join(" "),
      ]);
    assert.deepEqual(listed, [
      ["panel.floating.threads.find", "Find a thread", "/"],
      ["panel.floating.rows.previous", "Previous row", "↑"],
      ["panel.floating.rows.next", "Next row", "↓"],
      ["panel.floating.rows.first", "First row", "home"],
      ["panel.floating.rows.last", "Last row", "end"],
      ["panel.floating.tabs", "Move through the tabs", "← →"],
    ]);
  } finally {
    view.close();
  }
});

test("a view reached from another view closes both on pop, and real DrawKeys stands at page beneath open panel", async (t) => {
  const { Effect, Layer } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { getService } = await import("/runtime/base/document-context.js");
  const { PageModes } = await import("/runtime/dom/page-modes.js");
  const { DrawKeys } = await import("/runtime/annotations/composing/drawing.js");
  const { PanelStore } = await import("/runtime/panel/panel-state.js");
  const { hostKeyboard } = await import("./keyboard-host.mjs");
  const { settled } = await import("./timing.mjs");

  // 1. Opening Questions (`work-list`) then jumping to Threads (`threads`) replaces the
  //    route root (`g T`), so one pop closes the whole panel cleanly.
  const store = await Effect.runPromise(
    Effect.gen(function* () {
      return yield* PanelStore;
    }).pipe(
      Effect.scoped,
      Effect.provide(PanelStore.layer.pipe(Layer.provide(documentRuntime.layer))),
    ),
  );
  store.pushRoute({ view: "work-list" });
  assert.equal(readAtom(store.atom).trail.at(-1)?.view, "work-list");
  store.pushRoute({ view: "threads" });
  assert.deepEqual(
    readAtom(store.atom).trail.map((r) => r.view),
    ["threads"],
  );
  store.popRoute();
  assert.deepEqual(readAtom(store.atom).trail, []);

  // 2. Real `DrawKeys` enters `"draw-mode"` at `stands: "page"` (beneath `panel`'s
  //    `stands: "open"`, whose precedence `key-reading.test.mjs` verifies).
  const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
  t.after(provideDocumentLayer(document, PageModes.layer));
  const modes = getService(PageModes);
  await hostKeyboard(t, DrawKeys);
  modes.enter({ id: "draw", leave: () => {} });
  t.after(() => modes.leaveAll());
  await settled();
  const drawScope = keyReading(readAtom).input.scopes.find(
    (s) => s.scope === "draw-mode",
  );
  assert.equal(drawScope?.stands, "page");
  assert.equal(drawScope?.mode?.exit, "draw.mode.exit");
});
