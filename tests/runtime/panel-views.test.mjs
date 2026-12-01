/* What the floating panel's ported views draw and emit (panel/pages-list.ts,
   panel/menu-view.ts, panel/threads-list.ts): All pages' self and neighbour rows, the
   menu's status block, seated/copy/group rows and search matches, and Threads' drafts,
   open threads, folded resolved disclosure and empty/loading states. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "@effect/ui/testing";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect } from "/vendor/effect-ui.js";
import { MenuView } from "/runtime/panel/menu-view.js";
import { PagesList } from "/runtime/panel/pages-list.js";
import { ObserveFeedback } from "/runtime/panel/panel-helpers.js";
import { ThreadsList } from "/runtime/panel/threads-list.js";
import { agePreview } from "/runtime/state/presence.js";
import { THREADS_OFFLINE } from "/runtime/records/thread/state.js";
import { PresentCopy, WaCopyButton } from "/runtime/transport/copy-control.js";

/** @template C @template T @param {C} component @param {object} props @param {(s: any) => T} steps */
const scene = (component, props, steps) =>
  Effect.gen(function* () {
    return steps(yield* HtmlScene.make(component, props));
  }).pipe(Effect.scoped, Effect.runSync);

// ---------- PagesList ----------

test("PagesList draws self row as non-link, neighbour rows as external links, and previews", () =>
  scene(
    PagesList,
    {
      rows: [
        {
          key: "self",
          self: true,
          href: null,
          title: "Design review",
          tone: "listening",
          parts: [{ text: "Ready", voice: "leaf" }],
          account: "Design review\n/repo/app\nReady",
          rest: "/repo/app",
        },
        {
          key: "other-1",
          self: false,
          href: "http://127.0.0.1:4123/",
          title: "Release notes",
          tone: "working",
          parts: [{ text: "Editing summary", voice: "agent" }],
          account: "Release notes\n/repo/docs\nEditing summary",
          rest: "/repo/docs",
        },
      ],
    },
    (s) => {
      const selfRow = s.get(
        Locator.and(Locator.tag("div"), Locator.attr("class", "lf-fp-page")),
      );
      assert.equal(Locator.textOf(selfRow), "Design reviewThis page/repo/app");
      assert.deepEqual(selfRow.props.lfPreview(), {
        name: "Design review\n/repo/app\nReady",
      });
      const link = s.get(Locator.attr("data-lf-key", "other-1"));
      assert.equal(link.tag, "a");
      assert.equal(link.attrs.href, "http://127.0.0.1:4123/");
      assert.equal(link.attrs.target, "_blank");
      assert.equal(link.attrs.rel, "noopener");
      assert.deepEqual(link.props.lfPreview(), {
        detail: ["Release notes\n/repo/docs\nEditing summary"],
      });
      s.expect(Locator.text("Editing summary")).toExist();
    },
  ));

test("PagesList shows an empty message when no pages are live", () =>
  scene(PagesList, { rows: [] }, (s) => {
    s.expect(Locator.text("No pages are live.")).toExist();
  }));

// ---------- MenuView ----------

test("MenuView renders root status with ObserveFeedback, seated controls, copy row, and groups", () =>
  scene(
    MenuView,
    {
      status: {
        summary: [
          {
            text: "Running checks",
            voice: "agent",
            source: { item: "u-1", event_id: "e-2" },
          },
        ],
        explain: [{ text: "1 queued", voice: "leaf" }],
        heldLines: { summary: 1, explain: 1 },
      },
      rows: [
        { kind: "errors", key: "errors", count: 2, unseen: true, disabled: false },
        {
          kind: "control",
          key: "versions",
          row: "versions",
          label: "Versions",
          value: "v3",
          shortcut: ["g", "V"],
          command: "navigation.panel.versions",
          urgent: false,
          disabled: false,
          opens: true,
        },
        {
          kind: "copy",
          key: "copy:path",
          row: "copy:path",
          label: "page path",
          copies: "/tmp/page",
          disabled: false,
          title: "/tmp/page",
        },
        {
          kind: "group",
          key: "group:navigate",
          name: "navigate",
          label: "Navigate",
          value: "",
          disabled: false,
        },
        { kind: "rule", key: "rule" },
        {
          kind: "control",
          key: "gone-row",
          row: "gone-row",
          label: "Gone action",
          value: "",
          shortcut: [],
          command: null,
          urgent: false,
          disabled: true,
          opens: false,
        },
      ],
      searchQuery: null,
      observeFeedback: null,
    },
    (s) => {
      const state = s.get(Locator.attr("class", "lf-fp-state"));
      assert.equal(state.attrs["data-lf-held-lines"], "");
      s.expectMount(
        ObserveFeedback({
          feedback: {
            input_id: "u-1",
            reply_id: "e-2",
            reply_kind: "work",
            presentation_kind: "status_words",
            surface: "panel",
          },
          observe: null,
        }),
      );
      s.expectMount(
        PresentCopy({
          className: "lf-fp-copy-item",
          label: "",
          success: "Page path copied",
          error: "Page path not copied · select it to copy",
          trigger: true,
        }),
      );
      const copy = s.get(Locator.tag("wa-copy-button"));
      assert.equal(copy.props.value, "/tmp/page");
      assert.equal(copy.props.disabled, false);
      const copyBtn = s.get(Locator.attr("data-lf-row", "copy:path"));
      assert.deepEqual(copyBtn.props.lfPreview(), { detail: ["/tmp/page"] });
      assert.equal(s.get(Locator.attr("data-lf-row", "gone-row")).attrs.disabled, "");

      s.click(Locator.attr("data-lf-row", "errors"));
      s.emitted({ _tag: "PressedErrors" });
      s.click(Locator.attr("data-lf-row", "versions"));
      s.emitted({ _tag: "PressedControl", key: "versions" });
      s.click(Locator.attr("data-lf-row", "group:navigate"));
      s.emitted({ _tag: "PressedGroup", name: "navigate" });
      s.fireElement(WaCopyButton, Locator.tag("wa-copy-button"), "wa-copy", {});
      s.emitted({ _tag: "Copied" });
      s.fireElement(WaCopyButton, Locator.tag("wa-copy-button"), "wa-error", {});
      s.emitted({ _tag: "CopyRefused" });
    },
  ));

test("MenuView renders search matches, empty match notice, and command search fallback", () => {
  scene(
    MenuView,
    {
      status: null,
      rows: [
        { kind: "thread", key: "thread:t-1", threadKey: "t-1", name: "Audit plan" },
        {
          kind: "version",
          key: "version:2",
          version: 2,
          current: false,
          active: false,
          name: "v2",
          note: "Tightened audit",
        },
      ],
      searchQuery: "audit",
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.attr("class", "lf-fp-state")).toHaveCount(0);
      s.expect(Locator.text("No row, thread or version matches.")).toHaveCount(0);
      s.click(Locator.attr("data-lf-row", "thread:t-1"));
      s.emitted({ _tag: "PressedThread", key: "t-1" });
      s.click(HtmlLocator.role("button", { name: "v2Tightened auditVersion" }));
      s.emitted({
        _tag: "PressedVersion",
        version: 2,
        current: false,
        active: false,
      });
      s.click(HtmlLocator.role("button", { name: "Search commands for “audit”" }));
      s.emitted({ _tag: "PressedFindCommands", query: "audit" });
    },
  );
  scene(
    MenuView,
    {
      status: null,
      rows: [],
      searchQuery: "zzz",
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.text("No row, thread or version matches.")).toExist();
      s.expect(
        HtmlLocator.role("button", { name: "Search commands for “zzz”" }),
      ).toExist();
    },
  );
});

test("MenuView renders a group subview without status block or search footer", () =>
  scene(
    MenuView,
    {
      status: null,
      rows: [
        {
          kind: "control",
          key: "leaves",
          row: "leaves",
          label: "All pages",
          value: "2",
          shortcut: ["g", "L"],
          command: "navigation.panel.leaves",
          urgent: false,
          disabled: false,
          opens: false,
        },
      ],
      searchQuery: null,
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.attr("class", "lf-fp-state")).toHaveCount(0);
      s.expect(Locator.tag("hr")).toHaveCount(0);
      s.click(Locator.attr("data-lf-row", "leaves"));
      s.emitted({ _tag: "PressedControl", key: "leaves" });
    },
  ));

// ---------- ThreadsList ----------

const threadRow = (key, overrides = {}) => ({
  key,
  heading: { pending: false, name: `Thread ${key}`, titled: true },
  unread: false,
  resolved: false,
  userTurn: false,
  status: null,
  resolvedAge: null,
  ...overrides,
});

test("ThreadsList renders drafts, open threads, and folded resolved disclosure", () => {
  const base = {
    drafts: [
      {
        key: "draft:c-1",
        context: "c-1",
        said: "Check the baseline",
        about: "Introduction",
        gone: false,
        kind: "Comment",
      },
      {
        key: "draft:r-1",
        context: "r-1",
        said: "Wait on this",
        about: "Thread gone",
        gone: true,
        kind: "Reply",
      },
    ],
    open: [
      threadRow("t-1", {
        unread: true,
        userTurn: true,
        status: { text: "Your turn", voice: "agent" },
      }),
      threadRow("t-2", {
        heading: { pending: true, name: "First words", titled: false },
      }),
    ],
    openCount: 2,
    resolved: [],
    hasResolved: true,
    resolvedCount: 1,
    resolvedOpen: false,
    searched: false,
    phase: "ready",
    callbacks: null,
  };
  const resolvedRows = [
    threadRow("t-3", {
      resolved: true,
      status: { text: "Resolved", voice: "leaf" },
      resolvedAge: { datetime: "2026-11-30T17:00:00.000Z", text: "5m" },
    }),
  ];

  scene(ThreadsList, base, (s) => {
    s.expect(Locator.text("Drafts")).toExist();
    s.expect(Locator.text("Open")).toExist();
    const t1 = s.get(Locator.attr("data-lf-key", "t-1"));
    assert.equal(t1.attrs["data-lf-unread"], "");
    assert.equal(t1.attrs["data-lf-turn"], "user");
    assert.equal(
      Locator.get(t1, Locator.attr("class", "lf-fp-news-mark lf-unread-dot")).attrs[
        "data-lf-turn"
      ],
      "user",
    );
    const t2 = s.get(Locator.attr("data-lf-key", "t-2"));
    assert.equal(
      Locator.get(t2, Locator.attr("class", "lf-fp-news-mark lf-unread-dot")).attrs[
        "data-lf-turn"
      ],
      undefined,
    );
    s.expect(Locator.text("Generating thread name…")).toExist();

    // Resolved is folded by default: heading stands even when folded rows are omitted.
    const toggle = s.get(Locator.attr("data-lf-band", ""));
    assert.equal(toggle.attrs["aria-expanded"], "false");
    s.expect(Locator.attr("data-lf-key", "t-3")).toHaveCount(0);

    s.click(Locator.attr("data-lf-key", "draft:c-1"));
    s.emitted({ _tag: "PressedDraft", context: "c-1" });
    s.click(Locator.attr("data-lf-key", "t-1"));
    s.emitted({ _tag: "PressedThread", key: "t-1" });
    s.click(Locator.attr("data-lf-band", ""));
    s.emitted({ _tag: "ToggledGroup", key: "resolved" });
  });

  // Unfolded resolved shows resolved rows with their PanelAge <time>.
  scene(ThreadsList, { ...base, resolved: resolvedRows, resolvedOpen: true }, (s) => {
    const toggle = s.get(Locator.attr("data-lf-band", ""));
    assert.equal(toggle.attrs["aria-expanded"], "true");
    const resolvedRow = s.get(Locator.attr("data-lf-key", "t-3"));
    assert.equal(resolvedRow.attrs["data-lf-resolved"], "");
    const time = s.get(Locator.tag("time"));
    assert.equal(time.attrs.datetime, "2026-11-30T17:00:00.000Z");
    assert.equal(time.props.lfPreview, agePreview);
    assert.equal(Locator.textOf(time), "5m");
  });
});

test("ThreadsList shows empty, no-match, loading, and offline states", () => {
  const empty = {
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
  };
  scene(ThreadsList, empty, (s) => {
    s.expect(Locator.text("No open threads. Comment below to start one.")).toExist();
  });
  scene(ThreadsList, { ...empty, searched: true }, (s) => {
    s.expect(Locator.text("Nothing matches.")).toExist();
  });
  scene(ThreadsList, { ...empty, phase: "loading" }, (s) => {
    s.expect(Locator.text("Loading current threads…")).toExist();
    s.expect(Locator.text("No open threads. Comment below to start one.")).toHaveCount(
      0,
    );
  });
  scene(ThreadsList, { ...empty, phase: "offline" }, (s) => {
    s.expect(Locator.text(`${THREADS_OFFLINE}.`)).toExist();
  });
});
