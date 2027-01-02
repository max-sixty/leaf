/* The Leaf menu shows beside a row the keys that run its command from where focus
   stands now, read as a field's end reads them (panel/menu.ts,
   `controlRow`), so a row shows no key a press there wouldn't run, as none while a
   text box keeps the row's letter for its typing. */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { Atom, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { registerPageControl } from "/runtime/base/page-controls.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { createMenu } from "/runtime/panel/menu.js";
import { UndoKeys, undoLayer } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { acts } from "./acts.mjs";
import { hostKeyboard, offerKeys, withFocusedWindow } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";
import { servedState, servedThread } from "../served.mjs";

const boot = useBoot();
const { panelStore, standingPanel } = panelFixtures(boot);
const none = () => {};

test("a menu row shows only a key that runs its command from where focus stands", async (t) => {
  withFocusedWindow(t);
  await hostKeyboard(t, undefined, undefined, undefined, boot.context);
  // Whether the command a row shows keys for runs, and whether the row is offered.
  const lends = createStateAtom(true);
  const offered = createStateAtom(true);
  const withdraw = offerKeys(
    Atom.make((get) => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          { command: "test.menu.alpha", title: "alpha", keys: ["a"], does: "runs" },
          {
            command: "test.menu.lent",
            title: "lent",
            keys: ["l"],
            does: get(lends.atom) ? "runs" : "unavailable",
          },
          { command: "test.menu.own", title: "own", keys: ["Shift+o"], does: "runs" },
        ],
      },
    ]),
    none,
  );
  t.after(
    registerPageControl({
      key: "test:alpha",
      label: "Alpha",
      command: "test.menu.alpha",
      offered: (get) => get(offered.atom),
    }),
  );
  t.after(
    registerPageControl({
      key: "test:borrows",
      label: "Borrows",
      command: "test.menu.own",
      keysOf: "test.menu.lent",
    }),
  );
  await standingPanel();
  const panel = panelStore();
  const menu = createMenu(panel);
  // The open menu's rows, as their seats hold them while it stands (`seatsAtom`).
  let rows = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => menu.menu(get).rows),
    (value) => (rows = value),
    { immediate: true },
  );
  const input = document.createElement("input");
  document.body.append(input);
  t.after(() => {
    stop();
    withdraw();
    lends.dispose();
    offered.dispose();
    input.remove();
  });
  const keys = () =>
    Object.fromEntries(
      rows.flatMap((row) => (row.key.startsWith("test:") ? [[row.key, row.keys]] : [])),
    );

  // The menu opens once the keyboard's reading stands, so its seats hold the keys then.
  await settled();
  panel.pushRoute({ view: "menu" });
  await settled();
  assert.deepEqual(keys(), { "test:alpha": ["a"], "test:borrows": ["l"] });

  // Where the command a row shows keys for doesn't run, the row shows its own command's.
  lends.set(false);
  await settled();
  assert.deepEqual(keys()["test:borrows"], ["Shift+o"]);

  // A row the menu holds after it leaves offer runs on no key, so it shows none.
  offered.set(false);
  await settled();
  assert.equal(rows.find((row) => row.key === "test:alpha")?.disabled, true);
  assert.deepEqual(keys()["test:alpha"], []);
  offered.set(true);

  // A text box keeps every letter for its typing, so no row shows one while focus is in
  // it, and the rows show their keys again once focus leaves it.
  focusDestination(input, "move");
  await settled();
  assert.deepEqual(keys(), { "test:alpha": [], "test:borrows": [] });
  input.blur();
  await settled();
  assert.deepEqual(keys(), { "test:alpha": ["a"], "test:borrows": ["Shift+o"] });

  // Its search finds a row by its name, and ends with the press that hands its words to
  // the command reference.
  panel.setQuery("borr");
  await settled();
  assert.deepEqual(
    rows.map(({ key, press }) => [key, press?._tag]),
    [
      ["test:borrows", "PressedControl"],
      ["rule", undefined],
      ["find-commands", "PressedFindCommands"],
    ],
  );
  assert.equal(rows.at(-1)?.press?.query, "borr");
});

test("the menu's Undo row hides its key while focus is in search and restores it when focus leaves", async (t) => {
  withFocusedWindow(t);
  const comment = {
    kind: "comment",
    author: "user",
    id: "c-menu-undo",
    seq: 1,
    attempt: "att-menu-undo",
    revision: 1,
    text: "Menu undo check.",
    ts: "2026-11-27T00:00:00Z",
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      taken: 20,
      events: [comment],
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: {
            basis: { through_seq: 1 },
            undo: [{ event: comment, newest: true }],
            thread: { threads: [servedThread([comment])] },
          },
        },
      },
    }),
  );
  await hostKeyboard(
    t,
    UndoKeys,
    undoLayer.pipe(
      Layer.provide(acts({ post: () => Promise.resolve({}) }, boot.context)),
    ),
    undefined,
    boot.context,
  );
  await standingPanel();
  const panel = panelStore();
  const menu = createMenu(panel);
  const search = document.createElement("input");
  search.type = "search";
  document.body.append(search);
  t.after(() => {
    search.remove();
    applicationState.adopt(
      servedState({
        taken: 21,
        browser: {
          basis: { through_seq: 1 },
          views: { 1: { basis: { through_seq: 1 } } },
        },
      }),
    );
  });

  await settled();
  panel.pushRoute({ view: "menu" });
  focusDestination(search, "move");
  await settled();

  const undoRow = () =>
    menu.menu(readAtom).rows.find((row) => row.key === "command:history.undo");
  assert.equal(undoRow()?.label, "Undo");
  assert.match(String(undoRow()?.note), /^commented/);
  assert.deepEqual(undoRow()?.keys, []);
  assert.equal(
    keyReading(readAtom).reading.commands.some(
      ({ at, keys }) => at.command === "history.undo" && keys.length > 0,
    ),
    false,
  );

  search.blur();
  await settled();
  assert.ok((undoRow()?.keys ?? []).length > 0);
});

test("menu orders TOOLS and PARTS with rules, chevrons only list-openers, signs status, and searches threads/versions/commands/Ask", async (t) => {
  const { commandsBefore } = await import("/runtime/panel/page-place.js");
  const { servedActivity, servedMessage } = await import("../served.mjs");
  const { wordsText } = await import("/runtime/base/voice.js");
  const { errorsAtom, Errors } = await import("/runtime/transport/errors.js");
  const errors = boot.get(Errors);
  const { errorsWaiting } = await import("/runtime/panel/menu.js");
  const { FOLD } = await import("/runtime/panel/panel-routes.js");
  const { GO_TO_OPEN } = await import("/runtime/dom/keyboard/key-reading.js");

  await hostKeyboard(t, undefined, undefined, undefined, boot.context);
  const unmountCommands = documentRuntime.registry.mount(commandsBefore);
  const withdrawKeys = offerKeys(
    Atom.make(() => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          { command: GO_TO_OPEN, title: "Go to", keys: ["g"], does: "runs" },
          { command: "comment.page", title: "Comment", keys: ["c"], does: "runs" },
          {
            command: "browser.caret",
            title: "Caret browsing",
            keys: ["F7"],
            does: "runs",
          },
          {
            command: "panel.threads",
            title: "Threads",
            keys: [],
            through: { command: GO_TO_OPEN, binding: "Shift+t" },
            does: "runs",
          },
          { command: "panel.close", title: "Close", keys: ["Escape"], does: "runs" },
        ],
      },
    ]),
    none,
  );
  await standingPanel();
  const panel = panelStore();
  const menu = createMenu(panel);

  // Register tools and every part's controls in scrambled order to verify TOOLS, PARTS, and rules.
  const controls = [
    [`command:${FOLD}`, "Collapse panel"],
    ["keyboard", "Keyboard shortcuts"],
    ["about", "About this page"],
    ["versions", "Versions"],
    ["command:page.search.open", "Search page"],
    ["command:annotations.toggle", "Hide annotations"],
    ["command:history.undo", "Undo"],
    ["command:capture.area.open", "Capture area"],
    ["command:design.mode.enter", "Design"],
    ["command:draw.mode.enter", "Draw"],
    ["command:select.mode.open", "Select"],
    ["command:comment.page", "Comment"],
  ];
  const unregister = [];
  for (const [key, label] of controls) {
    try {
      unregister.push(
        registerPageControl({
          key,
          label,
          ...(key === "command:history.undo"
            ? { note: "Comment “Is the window long enough?”" }
            : {}),
        }),
      );
    } catch {
      // Already registered by boot.mjs or an earlier test in this file.
    }
  }
  const prevErrs = documentRuntime.registry.get(errorsAtom);
  t.after(() => {
    unmountCommands();
    withdrawKeys();
    for (const off of unregister) off();
    panel.closeRoutes();
    panel.setQuery("");
    for (const e of documentRuntime.registry.get(errorsAtom)) {
      if (!prevErrs.some((p) => p.id === e.id)) errors.dismissError(e.id);
    }
  });

  const state = servedState({
    taken: 100,
    agent: "Claude",
    activity: servedActivity({
      state: "running",
      detail: "Drafting the rollout",
      detail_source: "status",
      ts: new Date().toISOString(),
    }),
    versions: [
      {
        version: 1,
        revision: 1,
        url: "/versions/v1.html",
        ts: "2026-12-01T10:00:00.000Z",
      },
      {
        version: 2,
        revision: 2,
        url: "/versions/v2.html",
        ts: "2026-12-01T11:00:00.000Z",
      },
    ],
    active: { revision: 2, version: 2, url: "/versions/v2.html", label: "v2" },
    browser: {
      basis: { through_seq: 2 },
      version_notes: { 2: "tightened margins" },
      views: {
        1: {
          basis: { through_seq: 2 },
          thread: {
            threads: [
              servedThread(
                [
                  servedMessage("t-window", {
                    kind: "comment",
                    author: "user",
                    text: "Is the window long enough?",
                  }),
                ],
                { title: "Window sizing" },
              ),
            ],
          },
        },
      },
    },
  });
  applicationState.identify(1);
  assert.equal(applicationState.adopt(state), true);

  const readMenu = () =>
    documentRuntime.registry.get(Atom.make((get) => menu.menu(get)));

  panel.pushRoute({ view: "menu" });
  await settled();
  const opened = readMenu();

  // 1. TOOLS (including Comment) and PARTS (separated by rules) stand in canonical order;
  //    only list-opening rows wear `opens: true`.
  const tools = opened.rows.filter((r) => r.tool).map((r) => r.tool);
  assert.deepEqual(tools, ["comment", "select", "draw", "design", "capture"]);
  const partOrder = opened.rows
    .filter((r) => !r.tool)
    .map((r) => (r.key.startsWith("rule:") ? "—" : r.key));
  assert.deepEqual(partOrder, [
    "command:history.undo",
    "command:annotations.toggle",
    "—",
    "command:page.search.open",
    "—",
    "versions",
    "about",
    "—",
    "keyboard",
    `command:${FOLD}`,
  ]);
  const openers = opened.rows.filter((r) => r.opens).map((r) => r.key);
  assert.deepEqual(openers, ["versions"]);

  // 2. Status signs working activity by capitalized agent name with age and no extra explain.
  assert.equal(opened.status?.speaker, "Claude");
  assert.equal(wordsText(opened.status?.summary ?? []), "Drafting the rollout");
  assert.equal(opened.status?.age, "just now");
  assert.deepEqual(opened.status?.explain, []);

  // 3. errorsWaiting ignores an error already shown in the field, and flags unseen ones.
  const errRef = errors.raiseError("Sync hiccup");
  const raised = documentRuntime.registry
    .get(errorsAtom)
    .find((e) => e.message === "Sync hiccup");
  assert.ok(raised);
  assert.equal(
    documentRuntime.registry.get(Atom.make((get) => errorsWaiting(get, raised))),
    false,
  );
  assert.equal(
    documentRuntime.registry.get(Atom.make((get) => errorsWaiting(get, null))),
    true,
  );
  errRef.clear();

  // 4. Search matches Undo by label, titled thread by comment text (NOT Undo's note),
  //    versions by name or note, command shortcuts, and falls back to Ask Claude.
  panel.setQuery("undo");
  assert.ok(readMenu().rows.some((r) => r.key === "command:history.undo"));

  panel.setQuery("window long");
  const windowHits = readMenu().rows.map((r) => r.key);
  assert.ok(
    windowHits.includes("thread:t-window"),
    "comment text finds its titled thread",
  );
  assert.ok(
    !windowHits.includes("command:history.undo"),
    "Undo row note does not match thread comment search",
  );

  panel.setQuery("tightened");
  assert.ok(readMenu().rows.some((r) => r.key === "version:2"));
  panel.setQuery("v1");
  assert.ok(readMenu().rows.some((r) => r.key === "version:1"));

  for (const keyQuery of ["F7", "g t", "esc"]) {
    panel.setQuery(keyQuery);
    assert.equal(
      readMenu().rows.at(-1)?.key,
      "find-commands",
      `shortcut query ${keyQuery} offers Search commands`,
    );
  }

  panel.setQuery("dark mode");
  const askRow = readMenu().rows.at(-1);
  assert.equal(askRow?.key, "ask-agent");
  assert.equal(askRow?.label, "Ask Claude “dark mode”");
  assert.deepEqual(askRow?.press, { _tag: "PressedAskAgent", words: "dark mode" });
});
