/* What the floating panel's single Effect UI root (`FloatingPanelView`,
   panel/panel-view.ts) draws of the panel's state, how it hosts every view
   (`ErrorsList`, `VersionsList`, `PagesList`, `MenuView`, `ThreadsList`, `QueueView`)
   and `NewsNotice` directly as Effect UI child components, how it adopts retained editor
   and search nodes, and what each interaction emits back to `floating-panel.js`. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "@effect/ui/testing";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, Equal } from "/vendor/effect-ui.js";
import { Adopt, mountChrome } from "/runtime/readings/effect-root.js";
import { ErrorsList } from "/runtime/panel/errors-list.js";
import { MenuView } from "/runtime/panel/menu-view.js";
import { FloatingPanelView, PresentView } from "/runtime/panel/panel-view.js";
import { QueueView } from "/runtime/panel/queue-view.js";
import { ThreadsList } from "/runtime/panel/threads-list.js";
import { VersionsList } from "/runtime/panel/versions-list.js";

/** @param {Partial<import("/runtime/panel/panel-view.js").FloatingPanelProps>} [overrides] */
const baseProps = (overrides = {}) => ({
  initial: false,
  initialWords: [{ text: "Connecting…", voice: "leaf" }],
  pageFieldName: "Comment on the page",
  resolved: false,
  head: null,
  joinedNotice: null,
  stage: null,
  controls: null,
  expanded: false,
  activeEditor: null,
  searchMode: "",
  searchPrompt: "Find a thread or message…",
  query: "",
  pageSearchInput: null,
  searchControls: [],
  mode: null,
  modePreview: null,
  exit: null,
  leaf: { name: "Page menu · Idle", tone: "", expanded: false },
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
  peek: null,
  callbacks: null,
  ...overrides,
});

/** @template T @param {object} props @param {(s: any) => T} steps */
const scene = (props, steps) =>
  Effect.gen(function* () {
    return steps(yield* HtmlScene.make(FloatingPanelView, props));
  }).pipe(Effect.scoped, Effect.runSync);

test("initial drawing renders the served field, placeholder words, and dock row", () =>
  scene(baseProps({ initial: true }), (s) => {
    s.expect(Locator.attr("class", "lf-fp-shell")).toExist();
    s.expect(Locator.attr("class", "lf-fp-served-field")).toExist();
    s.expect(Locator.attr("class", "lf-fp-response")).toExist();
    s.expect(Locator.text("Connecting…")).toExist();
    const leaf = s.get(HtmlLocator.role("button", { name: "Page menu · Idle" }));
    assert.equal(leaf.attrs["aria-expanded"], "false");
  }));

test("live drawing adopts editor, page search input, search controls, and composes NewsNotice and resolved mark", () => {
  const editor = Equal.byReferenceUnsafe(document.createElement("div"));
  const pageSearch = Equal.byReferenceUnsafe(document.createElement("input"));
  const control = Equal.byReferenceUnsafe(document.createElement("button"));
  const openJoined = Equal.byReferenceUnsafe(() => null);
  scene(
    baseProps({
      resolved: true,
      activeEditor: editor,
      searchMode: "page",
      pageSearchInput: pageSearch,
      searchControls: [control],
      joinedNotice: { text: "2 new", label: "2 new threads", open: openJoined },
      mode: { kind: "search", scope: "page" },
      exit: { label: "Close search", disabled: false },
    }),
    (s) => {
      const opened = s.get(Locator.attr("class", "lf-fp-opened"));
      assert.equal(opened.attrs["data-lf-resolved"], "");
      s.expect(Locator.attr("class", "lf-fp-joined")).toExist();
      s.expectMount(Adopt({ nodes: [editor] }));
      s.expectMount(Adopt({ nodes: [pageSearch] }));
      s.expectMount(Adopt({ nodes: [control] }));
      s.expect(Locator.attr("class", "lf-fp-mode")).toExist();
      s.click(HtmlLocator.role("button", { name: "Close search" }));
      s.emitted({ _tag: "PressedExit" });
    },
  );
});

test("hosts ErrorsList directly as a child component and forwards its events", () => {
  const at = Date.parse("2026-11-30T17:05:00.000Z");
  scene(
    baseProps({
      head: {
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
        room: 240,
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
      s.expectMount(PresentView({ room: 240, declareView: null }));
      s.childEmit(ErrorsList, "errors:1", { _tag: "Pressed", id: 7 });
      s.emitted({ _tag: "ErrorsEvent", event: { _tag: "Pressed", id: 7 } });
      s.childEmit(ErrorsList, "errors:1", { _tag: "Dismissed", id: 7 });
      s.emitted({ _tag: "ErrorsEvent", event: { _tag: "Dismissed", id: 7 } });
      s.click(HtmlLocator.role("button", { name: "Back to Menu" }));
      s.emitted({ _tag: "PressedBack" });
      s.click(HtmlLocator.role("button", { name: "Close" }));
      s.emitted({ _tag: "PressedClose" });
    },
  );
});

test("hosts VersionsList directly as a child component and forwards its events", () =>
  scene(
    baseProps({
      head: {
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
        room: null,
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
      s.expectMount(PresentView({ room: null, declareView: null }));
      s.childEmit(VersionsList, "versions:2", {
        _tag: "RequestedShow",
        version: 1,
        current: false,
        active: false,
      });
      s.emitted({
        _tag: "VersionsEvent",
        event: { _tag: "RequestedShow", version: 1, current: false, active: false },
      });
      s.childEmit(VersionsList, "versions:2", { _tag: "RequestedCompare", version: 1 });
      s.emitted({
        _tag: "VersionsEvent",
        event: { _tag: "RequestedCompare", version: 1 },
      });
    },
  ));

test("emits dock, tab, search, arrangement, and thread head events", () => {
  scene(
    baseProps({
      searchMode: "threads",
      query: "alpha",
      head: {
        threadId: "t-1",
        backLabel: null,
        title: "Thread",
        threadHeading: { pending: false, name: "Thread title", titled: true },
        quiet: false,
        threadKey: "t-1",
        onPage: { inMessage: false, disabled: false },
        showClose: false,
        closeUnoffered: false,
      },
      stage: {
        openingKey: "3",
        route: "queue",
        threadId: null,
        rises: false,
        room: null,
        body: {
          kind: "queue",
          props: {
            kind: "list",
            plans: [],
            empty: "Nothing waiting on you.",
            groups: [],
          },
        },
      },
      controls: {
        tabs: [
          { id: "menu", label: "Menu", current: false, count: null, command: null },
          { id: "you", label: "On Me", current: true, count: 2, command: null },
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
      s.expectMount(PresentView({ room: null, declareView: null }));
      s.childEmit(QueueView, "queue:3", { _tag: "PressedPlanOnMe" });
      s.emitted({ _tag: "QueueEvent", event: { _tag: "PressedPlanOnMe" } });
      s.childEmit(QueueView, "queue:3", { _tag: "ToggledItem", key: "ob-1" });
      s.emitted({ _tag: "QueueEvent", event: { _tag: "ToggledItem", key: "ob-1" } });
      s.click(HtmlLocator.role("button", { name: "More room to write" }));
      s.emitted({ _tag: "ToggledExpand" });
      s.click(HtmlLocator.role("button", { name: "Page menu · Idle" }));
      s.emitted({ _tag: "PressedLeaf" });
      s.click(HtmlLocator.role("button", { name: "Fold to the leaf" }));
      s.emitted({ _tag: "PressedMinimize" });
      s.click(HtmlLocator.role("button", { name: "Threads 3" }));
      s.emitted({ _tag: "PressedTab", tab: "threads" });
      s.click(HtmlLocator.role("button", { name: "Show on page" }));
      s.emitted({ _tag: "PressedShowOnPage" });
      s.click(HtmlLocator.role("button", { name: "Expand" }));
      s.emitted({ _tag: "ToggledExpand" });
      s.type(Locator.attr("class", "lf-fp-search"), "beta");
      s.emitted({ _tag: "UpdatedQuery", value: "beta" });
      s.change(HtmlLocator.role("combobox", { name: "Group On Me" }), "kind");
      s.emitted({ _tag: "SelectedArrangement", value: "kind" });
    },
  );
});

test("expanded thread head and row expand controls both use the collapse icon", async () => {
  const host = document.createElement("div");
  const root = mountChrome(FloatingPanelView, host, { onEmit: () => {} });
  try {
    await root.draw(
      baseProps({
        expanded: true,
        head: {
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
    const headBtn = host.querySelector(".lf-fp-head-expand");
    const rowBtn = host.querySelector(".lf-fp-row > .lf-fp-expand");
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

test("mounted single root renders ErrorsList and VersionsList inline and preserves adopted editor", async () => {
  const host = document.createElement("div");
  const editor = document.createElement("div");
  editor.className = "test-editor";
  /** @type {import("/runtime/panel/panel-view.js").FloatingPanelEvents[]} */
  const events = [];
  const root = mountChrome(FloatingPanelView, host, {
    onEmit: (event) => events.push(event),
  });
  try {
    await root.draw(
      baseProps({
        activeEditor: editor,
        stage: {
          openingKey: "1",
          route: "errors",
          threadId: null,
          rises: false,
          room: null,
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
    assert.equal(host.querySelector(".lf-fp-editors .test-editor"), editor);
    const dismiss = /** @type {HTMLButtonElement | null} */ (
      host.querySelector(".lf-fp-dismiss")
    );
    assert.ok(dismiss);
    dismiss.click();
    assert.deepEqual(events, [
      { _tag: "ErrorsEvent", event: { _tag: "Dismissed", id: 9 } },
    ]);

    events.length = 0;
    await root.draw(
      baseProps({
        activeEditor: editor,
        stage: {
          openingKey: "2",
          route: "versions",
          threadId: null,
          rises: false,
          room: 180,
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
    // Adopted editor survives stage transition intact.
    assert.equal(host.querySelector(".lf-fp-editors .test-editor"), editor);
    const view = /** @type {HTMLElement | null} */ (host.querySelector(".lf-fp-view"));
    assert.equal(view?.style.height, "180px");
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
  }
});

test("hosts PagesList, MenuView, and ThreadsList directly and forwards their events", async () => {
  scene(
    baseProps({
      stage: {
        openingKey: "5",
        route: "menu",
        threadId: null,
        rises: false,
        room: null,
        body: {
          kind: "menu",
          props: { status: null, rows: [], searchQuery: null, observeFeedback: null },
        },
      },
    }),
    (s) => {
      s.expectMount(PresentView({ room: null, declareView: null }));
      s.childEmit(MenuView, "menu:5", { _tag: "PressedGroup", name: "navigate" });
      s.emitted({
        _tag: "MenuEvent",
        event: { _tag: "PressedGroup", name: "navigate" },
      });
      s.childEmit(MenuView, "menu:5", { _tag: "Copied" });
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
        room: null,
        body: {
          kind: "threads",
          props: {
            drafts: [],
            open: [],
            openCount: 0,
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
    (s) => {
      s.expectMount(PresentView({ room: null, declareView: null }));
      s.childEmit(ThreadsList, "threads:6", { _tag: "PressedThread", key: "t-1" });
      s.emitted({ _tag: "ThreadsEvent", event: { _tag: "PressedThread", key: "t-1" } });
      s.childEmit(ThreadsList, "threads:6", { _tag: "ToggledGroup", key: "resolved" });
      s.emitted({
        _tag: "ThreadsEvent",
        event: { _tag: "ToggledGroup", key: "resolved" },
      });
    },
  );
  // Mounted root renders PagesList and NewsNotice inline.
  const host = document.createElement("div");
  const root = mountChrome(FloatingPanelView, host);
  try {
    await root.draw(
      baseProps({
        resolved: true,
        joinedNotice: {
          text: "1 new",
          label: "1 new thread",
          open: Equal.byReferenceUnsafe(() => null),
        },
        stage: {
          openingKey: "4",
          route: "leaves",
          threadId: null,
          rises: false,
          room: null,
          body: {
            kind: "leaves",
            props: {
              rows: [
                {
                  key: "self",
                  self: true,
                  href: null,
                  title: "Current page",
                  tone: "listening",
                  parts: [{ text: "Ready", voice: "leaf" }],
                  account: "Current page",
                  rest: "",
                },
              ],
            },
          },
        },
      }),
    );
    assert.ok(host.querySelector(".lf-fp-opened[data-lf-resolved]"));
    assert.equal(
      host.querySelector(".lf-fp-joined .lf-thread-news")?.textContent,
      "1 new",
    );
    assert.equal(
      host.querySelector(".lf-fp-page .lf-fp-label")?.textContent,
      "Current page",
    );
  } finally {
    root.close();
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
