/* The floating panel's own keys come from what its view draws and where the user is in
   it, through the keyboard the document's root hosts: the scopes its view reports read
   the facts each draw gives them, whether the open view lists a row, which match its
   search names and the row the user stands on, so no key reads the panel again as it
   goes down. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  BrowserHost,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { FloatingPanelView } from "/runtime/panel/panel-view.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// The keyboard the document's root hosts, which the panel's own root reports to.
const Root = Html.component({
  name: "Root",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => contents(h, [Keys(h, { key: "keys" })]),
});
{
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Root.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  after(() => Effect.runPromise(Fiber.interrupt(root)));
}

/** @param {object} [overrides] */
const baseProps = (overrides = {}) => ({
  rest: "row",
  long: false,
  offers: false,
  asks: false,
  corner: false,
  resolved: false,
  head: null,
  joinedNotice: null,
  stage: null,
  controls: null,
  expanded: false,
  activeEditor: null,
  searchMode: "",
  searchPrompt: "Search the menu…",
  query: "",
  mode: null,
  modePreview: null,
  exit: null,
  leaf: { name: "Page menu · Idle", tone: "", expanded: false },
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
  peek: null,
  callbacks: null,
  ...overrides,
});
const control = (key) => ({
  kind: "control",
  key,
  row: key,
  label: key,
  value: "",
  shortcut: [],
  command: null,
  urgent: false,
  opens: false,
  disabled: false,
});
// The menu standing open over `keys`, one row each, under the words `query`.
const menu = (keys, query = "", searching = true) =>
  baseProps({
    searchMode: searching ? "menu" : "",
    query,
    controls: {
      tabs: [
        { id: "menu", label: "Menu", current: true, count: null, command: null },
        { id: "you", label: "On Me", current: false, count: 0, command: null },
      ],
      aux: null,
      closeUnoffered: false,
    },
    stage: {
      openingKey: "menu",
      route: "menu",
      threadId: null,
      rises: false,
      body: {
        kind: "menu",
        props: {
          status: null,
          rows: keys.map(control),
          searchQuery: null,
          observeFeedback: null,
        },
      },
    },
  });

// The panel's view drawn into a host on the page, what it emits, and the keys an
// element of it names as running there now.
async function panel(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const state = createStateAtom(props);
  const emitted = /** @type {any[]} */ ([]);
  const root = mountChrome(FloatingPanelView, host, state.atom, {
    onEmit: (event) => emitted.push(event),
  });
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
    emitted,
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
/** @param {string} key */
const press = async (key) => {
  hearKey(new KeyboardEvent("keydown", { key, cancelable: true }));
  await settled();
  await settled();
};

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
      threadId: null,
      rises: false,
      body: {
        kind: "versions",
        props: {
          failed: null,
          token: "v3",
          latest: true,
          rows: [1, 2, 3].map((version) => ({
            key: `v${version}`,
            version,
            active: version === 3,
            name: `v${version}`,
            note: null,
            current: version === 3,
            at: version === 2,
            comparable: version < 3,
            comparing: false,
          })),
        },
      },
    },
  });

test("Versions' digits, `l` and `v` send what a click on its rows sends, `v` for the row the user is on", async () => {
  const view = await panel(versions());
  try {
    await view.focus('[data-lf-walk-key="v1"]');
    assert.ok(view.keysOf(null).includes("v") && view.keysOf(null).includes("1"));
    await press("v");
    await press("2");
    await press("l");
    await view.focus('[data-lf-walk-key="v3"]');
    await press("v");
    const sent = view.emitted.map(({ event }) => event);
    assert.deepEqual(sent, [
      { _tag: "RequestedCompare", version: 1 },
      { _tag: "RequestedShow", version: 2, current: false, active: false },
      { _tag: "RequestedLatest" },
    ]);
    // The version shown offers no comparison, so `v` there runs nothing.
    assert.ok(!view.keysOf(null).includes("v"));
  } finally {
    view.close();
  }
});
