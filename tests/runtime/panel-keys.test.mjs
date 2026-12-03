/* The floating panel's own keys follow what its view drew through `get`: as a draw
   commits, the scopes its view stands read the facts that draw gave them, whether the
   open view lists a stop, which stop leads the menu, and whether the menu's search holds
   words, so no key waits for a paint of the keys to read the panel again. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { word } from "/runtime/dom/keyboard/bindings.js";
import { reflectFirstScopes, reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { createVersionsCommands } from "/runtime/panel/panel-keyboard-controller.js";
import { FloatingPanelView } from "/runtime/panel/panel-view.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** @param {object} [overrides] */
const baseProps = (overrides = {}) => ({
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
  const root = mountChrome(FloatingPanelView, host);
  await root.draw(props);
  await settled();
  reflectFirstScopes();
  reflectKeys();
  // The keys an element of the view says it takes, the host itself where `selector` is
  // null.
  const keysOf = (selector) =>
    (
      (selector ? host.querySelector(selector) : host)?.getAttribute(
        "aria-keyshortcuts",
      ) ?? ""
    )
      .split(" ")
      .filter(Boolean);
  return {
    host,
    keysOf,
    // Draw `next` and let its Mounts hear it, then read the keys with no paint of them.
    async draw(next) {
      await root.draw(next);
      await settled();
      reflectKeys();
    },
    close() {
      root.close();
      host.remove();
    },
  };
}

test("the menu's search offers its keys as its words and rows are drawn", async () => {
  const view = await panel(menu(["versions"]));
  try {
    const search = () => view.keysOf("input.lf-fp-search");
    assert.ok(search().includes("ArrowDown"));
    assert.ok(!search().includes("Enter"), "no words to press the first row for");
    await view.draw(menu(["versions"], "ver"));
    assert.ok(search().includes("Enter"));
    await view.draw(menu([], "zzz"));
    assert.deepEqual(
      search().filter((key) => key === "Enter" || key === "ArrowDown"),
      [],
      "no row to step into or press",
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

test("Up from the menu's first row goes back to its search as the rows above it go", async () => {
  const view = await panel(menu(["first", "second"]));
  try {
    const stage = () => view.keysOf(".lf-fp-stage");
    view.host.querySelector('[data-lf-walk-key="second"]').focus();
    reflectKeys();
    assert.ok(!stage().includes("ArrowUp"), "the row above takes Up");
    await view.draw(menu(["second"]));
    assert.equal(document.activeElement?.dataset.lfWalkKey, "second");
    assert.ok(stage().includes("ArrowUp"));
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
