/* The floating panel's own keys follow what its view drew through `get`: as a draw
   commits, the scopes its view stands read the facts that draw gave them, whether the
   open view lists a stop and which match its search names, so no key waits for a paint
   of the keys to read the panel again. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { word } from "/runtime/dom/keyboard/bindings.js";
import { reflectFirstScopes, reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { createVersionsCommands } from "/runtime/panel/panel-keyboard-controller.js";
import { FloatingPanelView } from "/runtime/panel/panel-view.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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

// The panel's view drawn into a host on the page, and what a key pass reads of it.
async function panel(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const state = createStateAtom(props);
  const root = mountChrome(FloatingPanelView, host, state.atom);
  await settled();
  reflectFirstScopes();
  reflectKeys();
  // The keys an element of the view says it takes, `<leaf-floating-panel>` where `selector` is
  // null.
  const keysOf = (selector) =>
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
    // Draw `next` and let its Mounts hear it, then read the keys with no paint of them.
    async draw(next) {
      state.set(next);
      await root.committed();
      await settled();
      reflectKeys();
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
    view.host.querySelector("input.lf-fp-search").focus();
    await settled();
    reflectKeys();
    assert.ok(search().includes("ArrowDown") && search().includes("ArrowUp"));
    assert.ok(
      search().includes("ArrowLeft") && search().includes("ArrowRight"),
      "empty search turns panel tabs with left/right arrows",
    );
    assert.ok(!search().includes("Enter"), "no words name a match to open");
    await view.draw(menu(["versions"], "ver"));
    assert.ok(search().includes("Enter"));
    assert.ok(
      !search().includes("ArrowLeft") && !search().includes("ArrowRight"),
      "non-empty search keeps left/right arrows for caret movement",
    );
    await view.draw(menu([], "zzz"));
    assert.deepEqual(
      search().filter((key) =>
        ["Enter", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(key),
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
    view.host.querySelector(".lf-fp-view").focus();
    reflectKeys();
    assert.equal(walks(), false, "an empty list has no row to walk to");
    await view.draw(menu(["versions"], "", false));
    assert.equal(document.activeElement, view.host.querySelector(".lf-fp-view"));
    assert.equal(walks(), true);
  } finally {
    view.close();
  }
});

test("Escape's let-go stands down while the page's words are selected", async () => {
  const { declareCurrentLocation } = await import("/runtime/panel/page-keys/page.js");
  const { escapeInvocation } = await import("/runtime/dom/keyboard/dispatch.js");
  declareCurrentLocation({ pageState: () => false });
  const words = document.createElement("p");
  words.textContent = "Words on the page";
  const button = document.createElement("button");
  document.body.append(words, button);
  const reading = Atom.make((get) => escapeInvocation(get)?.row.id ?? null);
  const stop = documentRuntime.registry.mount(reading);
  const now = () => documentRuntime.registry.get(reading);
  try {
    button.focus();
    reflectKeys();
    assert.equal(now(), "navigation.release");
    getSelection()?.selectAllChildren(words);
    await settled();
    reflectKeys();
    assert.notEqual(now(), "navigation.release");
    getSelection()?.removeAllRanges();
    await settled();
    reflectKeys();
    assert.equal(now(), "navigation.release");
  } finally {
    stop();
    words.remove();
    button.remove();
  }
});

test("Versions' `v` presses the Compare the user stands on, else the one Versions opened at as drawn", () => {
  const view = document.createElement("div");
  view.className = "lf-fp-view";
  document.body.append(view);
  // A version row as Versions draws it, with its Compare.
  const version = (at) => {
    const row = document.createElement("div");
    row.className = "lf-fp-version";
    if (at) row.dataset.lfAt = "";
    const item = document.createElement("button");
    const compare = document.createElement("button");
    compare.className = "lf-fp-compare";
    row.append(item, compare);
    return { row, item, compare };
  };
  const { keys, noteDrawn } = createVersionsCommands({
    shownView: () => view,
    versionsShown: () => true,
    putAwayThen: (run) => run(),
    showVersion: () => {},
  });
  const compare = keys.find((row) => row.id === "panel.floating.versions.compare");
  const reading = Atom.make((get) => word(get, compare.control));
  const stop = documentRuntime.registry.mount(reading);
  const now = () => documentRuntime.registry.get(reading);
  try {
    assert.equal(now(), null);
    const opened = version(true);
    const other = version(false);
    view.append(opened.row, other.row);
    noteDrawn();
    assert.equal(now(), opened.compare);
    other.item.focus();
    assert.equal(now(), other.compare);
  } finally {
    stop();
    view.remove();
  }
});
