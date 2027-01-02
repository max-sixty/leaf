/* The diff's update as stories (`Story`, effect/ui/testing): which files it holds a
   rendering for, what the filter, Expand all and a walk ask to be done, which thread
   outlets it draws, and which drawn parts a draw reuses, with no page or Leaf behind
   them; and, on an element, when the
   outlets Leaf asks for stand and go, and what a diff taken out and put back keeps.
   Pierre's drawing and the acts on the drawn nodes are the browser suite's
   (tests/e2e/browser/widgets/diffs.spec.ts). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import diffRegistry from "../../packages/diff/registry.json" with { type: "json" };
import { View } from "effect/ui";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Scene, Story } from "effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { Announce, Focus, Tell, ComposeThread } from "/runtime/leaf.js";
import { useBoot } from "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { reviseSource } from "/runtime/records/source-revision.js";
import {
  Diff,
  DiffActive,
  DiffExpanded,
  DiffFile,
  DiffFilter,
  DiffFolds,
  DiffMessage,
  DiffRoot,
  FindPlace,
  Land,
  SearchRef,
  expansionForLine,
  foldsOf,
  pressLanding,
  toExpandedMap,
} from "../../packages/diff/widgets/lf-diff.js";
import { parseDiffFromFile } from "../../packages/diff/vendor/pierre-parser.esm.js";

const { mountTree } = useBoot();

/** @param {string} path @param {number} lines */
const patch = (path, lines = 1) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n` +
  `@@ -1,${lines} +1,${lines} @@\n` +
  Array.from({ length: lines }, (_, line) => `-old ${line}\n+new ${line}\n`).join("");

const props = {
  attrs: {},
  refusal: null,
  singleFile: false,
  collapsed: false,
  pinned: true,
  host: document.createElement("lf-diff"),
  commentable: true,
  value: { value: patch("a.py") + patch("b.py"), origin: null },
};

const seedDiffKept = (
  /** @type {{ id?: string, initialFilter?: any, initialFolds?: any, initialExpanded?: any, initialActive?: any }} */ given,
) => {
  const { initialFilter, initialFolds, initialExpanded, initialActive, ...rest } =
    given;
  const seeded =
    initialFilter !== undefined ||
    initialFolds !== undefined ||
    initialExpanded !== undefined ||
    initialActive !== undefined;
  const fullProps = {
    ...props,
    ...(seeded && !rest.id ? { id: "diff-story" } : {}),
    ...rest,
  };
  if (initialFilter !== undefined)
    documentRuntime.registry.set(DiffFilter.family(fullProps), initialFilter);
  if (initialFolds !== undefined)
    documentRuntime.registry.set(DiffFolds.family(fullProps), initialFolds);
  if (initialExpanded !== undefined)
    documentRuntime.registry.set(DiffExpanded.family(fullProps), initialExpanded);
  if (initialActive !== undefined)
    documentRuntime.registry.set(DiffActive.family(fullProps), initialActive);
  const cleanup = () => {
    if (initialFilter !== undefined)
      documentRuntime.registry.set(DiffFilter.family(fullProps), "");
    if (initialFolds !== undefined)
      documentRuntime.registry.set(DiffFolds.family(fullProps), {});
    if (initialExpanded !== undefined)
      documentRuntime.registry.set(DiffExpanded.family(fullProps), {});
    if (initialActive !== undefined)
      documentRuntime.registry.set(DiffActive.family(fullProps), null);
  };
  return { fullProps, cleanup };
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) => {
  const { fullProps, cleanup } = seedDiffKept(given);
  try {
    return Effect.gen(function* () {
      steps(yield* Story.make(Diff, fullProps));
    }).pipe(Effect.scoped, Effect.runSync);
  } finally {
    cleanup();
  }
};

/** The files a story holds a rendering for, by path. @param {any} s */
const rendering = (s) =>
  ["a.py", "b.py"].filter((path) =>
    s.subscriptions.some(
      (/** @type {string} */ key) => key.startsWith("render:") && key.includes(path),
    ),
  );

test("a root the element starts again draws from the parse its last root read", () => {
  /** @type {string[]} */
  const drawn = [];
  const draw = () =>
    story((s) =>
      drawn.push(
        s.subscriptions
          .filter((/** @type {string} */ key) => key.startsWith("render:"))
          .join(),
      ),
    );
  draw();
  draw();
  assert.ok(drawn[0]);
  assert.equal(drawn[1], drawn[0]);
});

test("each open file is rendered as it arrives, and a closed one as it opens", () => {
  story((s) => assert.deepEqual(rendering(s), ["a.py", "b.py"]));
  story(
    (s) => {
      assert.deepEqual(rendering(s), []);
      s.send(DiffMessage.ToggledFile({ path: "b.py", open: true }));
      assert.deepEqual(rendering(s), ["b.py"]);
      // A file closed before its rows arrive renders nothing more.
      s.send(DiffMessage.ToggledFile({ path: "b.py", open: false }));
      assert.deepEqual(rendering(s), []);
    },
    { collapsed: true },
  );
});

test("a file closed across a revision opens without the rows its earlier parse drew", () =>
  story(
    (s) => {
      // Rows of another parse, as a revision leaves them under a closed file.
      const earlier = {
        fileKey: "earlier",
        digits: 1,
        columns: 2,
        rows: [],
        colored: true,
      };
      s.send(DiffMessage.RenderedFile({ path: "b.py", rendering: earlier }));
      s.send(DiffMessage.ToggledFile({ path: "b.py", open: true }));
      assert.equal(s.model.rendered["b.py"], undefined);
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { collapsed: true },
  ));

/** Draws `path` as the story's Subscription for its rows would. @param {any} s
 *  @param {string} path @param {{colored?: boolean, expandedKey?: string}} [given] */
const draw = (s, path, { colored = false, expandedKey = "" } = {}) =>
  s.send(
    DiffMessage.RenderedFile({
      path,
      rendering: {
        fileKey: parseOf(s, path),
        expandedKey,
        digits: 1,
        columns: 2,
        rows: [],
        colored,
      },
    }),
  );
/** The parse, by `fileKey`, a story's Subscription for `path` names. @param {any} s
 *  @param {string} path */
const parseOf = (s, path) =>
  s.subscriptions
    .find((/** @type {string} */ key) => key.includes(path))
    .replaceAll("::", ":")
    .replace(/^[a-z]+:(.*\.py)(:.*)?$/, "$1");
/** The files a story has a Subscription of `kind` open for. @param {any} s
 *  @param {string} kind */
const under = (s, kind) =>
  s.subscriptions.flatMap((/** @type {string} */ key) =>
    key.startsWith(`${kind}:`) ? (key.match(/[a-z]\.py/) ?? []) : [],
  );
/** The place a hunk step reads: `path` the file the user is in, or none.
 *  @param {{back?: boolean, path?: string | null}} given */
const found = ({ back = false, path = null }) =>
  DiffMessage.FoundPlace({ unit: "hunk", back, path, on: null, next: null });
/** @param {any} s @param {string} path */
const highlight = (s, path) =>
  s.send(DiffMessage.Highlighted({ fileKey: parseOf(s, path) }));
/** @param {string[]} paths */
const patches = (...paths) => ({
  value: { value: paths.map((path) => patch(path)).join(""), origin: null },
});

test("open files are highlighted once their plain rows stand, and land in batches", () =>
  story(
    (s) => {
      const paths = ["a.py", "b.py", "c.py", "d.py", "e.py", "f.py"];
      assert.deepEqual(under(s, "highlight"), []);
      for (const path of paths) draw(s, path);
      assert.deepEqual(under(s, "highlight"), paths);
      // A closed file is highlighted no more.
      s.send(DiffMessage.ToggledFile({ path: "f.py", open: false }));
      assert.deepEqual(under(s, "highlight"), paths.slice(0, 5));
      highlight(s, "a.py");
      assert.deepEqual(under(s, "color"), ["a.py"]);
      highlight(s, "b.py");
      assert.deepEqual(under(s, "color"), ["a.py", "b.py"]);
      // A file the user holds back stays due as others become ready.
      draw(s, "b.py", { colored: true });
      highlight(s, "c.py");
      assert.deepEqual(under(s, "color"), ["a.py"]);
      assert.deepEqual(under(s, "highlight"), ["d.py", "e.py"]);
      highlight(s, "e.py");
      assert.deepEqual(under(s, "color"), ["a.py", "c.py", "e.py"]);
    },
    patches("a.py", "b.py", "c.py", "d.py", "e.py", "f.py"),
  ));

test("files opened after others are colored land from the first again", () => {
  const paths = ["a.py", "b.py", "c.py", "d.py"];
  story(
    (s) => {
      for (const path of paths) {
        s.send(DiffMessage.ToggledFile({ path, open: true }));
        draw(s, path);
        highlight(s, path);
        draw(s, path, { colored: true });
        s.send(DiffMessage.ToggledFile({ path, open: false }));
      }
      for (const path of ["e.py", "f.py"]) {
        s.send(DiffMessage.ToggledFile({ path, open: true }));
        draw(s, path);
      }
      highlight(s, "e.py");
      assert.deepEqual(under(s, "color"), ["e.py"]);
    },
    { ...patches(...paths, "e.py", "f.py"), collapsed: true },
  );
});

test("the files that are ready land once the last one still waiting is closed or fails", () => {
  const paths = ["a.py", "b.py", "c.py", "d.py"];
  /** @param {(s: any) => void} end */
  const last = (end) =>
    story(
      (s) => {
        for (const path of paths) draw(s, path);
        for (const path of paths.slice(0, 3)) highlight(s, path);
        assert.deepEqual(under(s, "color"), ["a.py", "b.py"]);
        end(s);
        assert.deepEqual(under(s, "color"), ["a.py", "b.py", "c.py"]);
      },
      patches(...paths),
    );
  last((s) => s.send(DiffMessage.ToggledFile({ path: "d.py", open: false })));
  last((s) =>
    s.send(
      DiffMessage.FailedRenderFile({
        path: "d.py",
        fileKey: parseOf(s, "d.py"),
        message: "no rows",
      }),
    ),
  );
});

test("file view renders the file it shows, and the one a reveal selects", () =>
  story(
    (s) => {
      assert.deepEqual(rendering(s), ["a.py"]);
      s.send(DiffMessage.RevealedFile({ path: "b.py" }));
      assert.equal(s.model.active, "b.py");
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { singleFile: true },
  ));

test("file view keeps its active file in the tab across asks, reveals, and steps", () => {
  /** @param {string} path */
  const keepActive = (path) => DiffActive.set({ id: "patch" }, path);
  const keepEmptyFolds = DiffFolds.set({ id: "patch" }, {});
  // Kept active restores the picked file on start; an absent kept path falls back to
  // the first file.
  story(
    (s) => {
      assert.equal(s.model.active, "b.py");
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { singleFile: true, initialActive: "b.py" },
  );
  story(
    (s) => {
      assert.equal(s.model.active, "removed.py");
      assert.deepEqual(rendering(s), ["a.py"]);
    },
    { singleFile: true, initialActive: "removed.py" },
  );
  story(
    (s) => {
      /** @param {string} path */
      const renderFile = (path) => {
        const sub = s.subscriptions.find(
          (/** @type {string} */ k) => k.startsWith("render:") && k.includes(path),
        );
        s.send(
          DiffMessage.RenderedFile({
            path,
            rendering: {
              fileKey: sub.split("::").slice(1, -1).join(":"),
              expandedKey: "",
              digits: 1,
              columns: 2,
              rows: [],
              colored: true,
            },
          }),
        );
      };
      renderFile("a.py");
      s.send(DiffMessage.Asked({ id: 1, key: JSON.stringify(["b.py", "file"]) }))
        .expectExact(keepActive("b.py"))
        .resolve(keepActive("b.py"), Component.noop);
      assert.equal(s.model.active, "b.py");
      renderFile("b.py");
      // Stepping backward by hunk into a hidden file shows it, though its rows were
      // drawn before.
      s.send(DiffMessage.PressedStep({ unit: "hunk", back: true }))
        .resolve(FindPlace, found({ back: true, path: "b.py" }))
        .expectExact(keepActive("a.py"), keepEmptyFolds)
        .resolve(keepActive("a.py"), Component.noop)
        .resolve(keepEmptyFolds, Component.noop);
      assert.equal(s.model.active, "a.py");
    },
    { id: "patch", singleFile: true },
  );
  // Multi-file view ignores active persistence on steps.
  story(
    (s) => {
      s.send(found({ path: "b.py" }))
        .expectExact(keepEmptyFolds)
        .resolve(keepEmptyFolds, Component.noop);
      assert.equal(s.model.active, null);
    },
    { id: "patch", singleFile: false },
  );
});

test("a file in file view collapses when toggled closed", () => {
  const single = { ...props, singleFile: true };
  story(
    (s) => {
      s.send(DiffMessage.DrewFiles());
      assert.equal(
        keyed(Diff.view({ ...s.model }, single), "a.py", true).props.open,
        true,
      );
      s.send(DiffMessage.ToggledFile({ path: "a.py", open: false }));
      assert.equal(
        keyed(Diff.view({ ...s.model }, single), "a.py", true).props.open,
        false,
      );
      assert.deepEqual(foldsOf(s.model, single), { "a.py": false });
    },
    { singleFile: true },
  );
});

/** Resolve the return of focus the story's last message asked for, after checking
 *  where it goes. @param {any} s @param {boolean} toSearch */
const returned = (s, toSearch) =>
  s
    .expectExact(Focus.make({ ref: toSearch ? SearchRef : DiffRoot, cause: "return" }))
    .resolve(Focus, Component.noop);

test("Escape clears a live query and returns to the filter, then leaves it", () =>
  story((s) => {
    s.send(DiffMessage.Searched({ query: "b.py", hold: "320px" }));
    assert.deepEqual([s.model.query, s.model.hold], ["b.py", "320px"]);
    returned(s.send(DiffMessage.PressedClearFilter()), true);
    assert.deepEqual([s.model.query, s.model.hold], ["", ""]);
    returned(s.send(DiffMessage.PressedLeaveFilter()), false);
  }));

test("Expand all folds the files the filter shows, and says the fold it made", () =>
  story((s) => {
    s.send(DiffMessage.Searched({ query: "a.py", hold: "" }));
    s.send(DiffMessage.PressedFoldAll())
      .expectExact(Announce.make({ words: "Collapsed the files shown" }))
      .resolve(Announce, Component.noop);
    assert.deepEqual(s.model.folds, { "a.py": false });
    assert.deepEqual(foldsOf(s.model, props), { "a.py": false });
    assert.deepEqual(rendering(s), ["b.py"]);
  }));

// The tab keeps `filter` and `expanded` as the Model holds its query and expansions,
// and `folds` as `foldsOf` gives them (lf-diff.ts, `keepDiff`).
test("the filter's words and the user's folds are kept in the tab, and start the diff", () => {
  story((s) => {
    s.send(DiffMessage.Searched({ query: "b.py", hold: "" })).expectNone();
    assert.equal(s.model.query, "b.py");
    s.send(DiffMessage.ToggledFile({ path: "a.py", open: false })).expectNone();
    assert.deepEqual(foldsOf(s.model, props), { "a.py": false });
  });
  // A file drawn open says so as it arrives, which keeps nothing.
  story((s) => {
    s.send(DiffMessage.ToggledFile({ path: "a.py", open: true })).expectNone();
    assert.deepEqual(s.model.folds, { "a.py": true });
    assert.deepEqual(foldsOf(s.model, props), {});
  });
  // A collapsed diff has its files closed, so there the tab keeps a file the user
  // opened, and none they closed again.
  story(
    (s) => {
      s.send(DiffMessage.ToggledFile({ path: "a.py", open: true }));
      s.send(DiffMessage.ToggledFile({ path: "b.py", open: true }));
      s.send(DiffMessage.ToggledFile({ path: "b.py", open: false }));
      assert.deepEqual(foldsOf(s.model, { ...props, collapsed: true }), {
        "a.py": true,
      });
    },
    { collapsed: true },
  );
  story(
    (s) => {
      assert.equal(s.model.query, "b.py");
      assert.deepEqual(s.model.folds, { "a.py": false });
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { initialFilter: "b.py", initialFolds: { "a.py": false } },
  );
});

test("pressing Comment on a file or line issues ComposeThread with that datum", () =>
  story((s) => {
    const line = JSON.stringify(["a.py", "new", "new 0"]);
    const file = JSON.stringify(["b.py", "file"]);
    s.send(DiffMessage.PressedLineComment({ path: "a.py", key: line }))
      .expectExact(ComposeThread.make({ item: line }))
      .resolve(ComposeThread, Component.noop);
    s.send(DiffMessage.PressedFileComment({ path: "b.py" }))
      .expectExact(ComposeThread.make({ item: file }))
      .resolve(ComposeThread, Component.noop);
  }));

test("a step reads each walked file's hunks, and lands once its gesture still stands", () =>
  story(
    (s) => {
      s.send(DiffMessage.PressedStep({ unit: "hunk", back: false })).resolve(
        FindPlace,
        found({ path: "b.py" }),
      );
      assert.equal(s.model.pending.path, "b.py");
      assert.equal(s.model.folds["b.py"], true);
      assert.ok(s.subscriptions.includes(`step-hold:${s.model.pending.id}`));
      // A step whose gesture the user has moved on from lands nowhere.
      s.send(DiffMessage.CheckedStep({ id: s.model.pending.id, stands: false }));
      assert.equal(s.model.pending, null);
      assert.ok(!s.subscriptions.some((key) => key.startsWith("step-")));
      s.send(found({}));
      const stop = { unit: "hunk", path: "a.py", key: '["a.py","old","old 0"]' };
      s.send(DiffMessage.CheckedStep({ id: s.model.pending.id, stands: true }))
        .expectExact(Land.make(stop))
        .resolve(Land, DiffMessage.Landed(stop))
        .expectExact(Announce.make({ words: "Hunk 1 of 1: a.py" }))
        .resolve(Announce, Component.noop);
      assert.equal(s.model.pending, null);
    },
    {
      collapsed: true,
      value: { value: patch("a.py", 3) + patch("b.py", 3), origin: null },
    },
  ));

/** @param {string} id @param {string} diffText */
const mountDiff = (id, diffText) => {
  adoptRegistry({
    "lf-diff": diffRegistry["lf-diff"],
    $modules: { "lf-diff": "widgets/lf-diff.js" },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  const diffEl = document.createElement("lf-diff");
  diffEl.id = id;
  diffEl.setAttribute("collapsed", "");
  const pre = document.createElement("pre");
  pre.textContent = diffText;
  diffEl.append(pre);
  tpl.content.append(diffEl);
  const tree = mountTree(host, walkSource(tpl.content));
  return {
    host,
    tree,
    element: () => /** @type {HTMLElement} */ (host.querySelector("lf-diff")),
  };
};

test("a diff taken out and put back in a later task keeps its filter and folds", async () => {
  const diffText = patch("a.py") + patch("b.py");
  let mounted = mountDiff("kept-view", diffText);
  const file = (/** @type {string} */ path) =>
    mounted.element().querySelector(`.lf-diff-file[data-lf-path="${path}"]`);
  const field = () =>
    /** @type {HTMLInputElement | null | undefined} */ (
      mounted.element().querySelector(".lf-diff-search input")
    );
  // The widget's module loads in its own time.
  const drawn = async () => {
    while (!field()) await drawSettled();
  };
  try {
    await drawn();
    const fold = /** @type {HTMLDetailsElement} */ (
      file("a.py")?.querySelector("details")
    );
    fold.open = true;
    fold.dispatchEvent(new Event("toggle"));
    const search = /** @type {HTMLInputElement} */ (field());
    search.value = "a.py";
    search.dispatchEvent(new Event("input"));
    await drawSettled();
    // Away past a microtask, the root closes, as a thread view that closes takes its
    // message's widgets out until it opens again.
    mounted.tree.close();
    mounted.host.remove();
    await drawSettled();
    mounted = mountDiff("kept-view", diffText);
    await drawn();
    assert.equal(field()?.value, "a.py");
    assert.equal(file("a.py")?.querySelector("details")?.open, true);
    assert.equal(file("b.py")?.getAttribute("hidden"), "until-found");
  } finally {
    mounted.tree.close();
    mounted.host.remove();
    sessionStorage.clear();
  }
});

test("hidden-line expansions merge base-file ranges, skip redundant reveals, and persist in the tab", () => {
  story((s) => {
    s.send(
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "up",
        start: 13,
        end: 32,
      }),
    );
    assert.deepEqual(s.model.expanded, {
      "a.py": [{ start: 13, end: 32 }],
    });
    s.send(
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "down",
        start: 34,
        end: 53,
      }),
    );
    assert.deepEqual(s.model.expanded, {
      "a.py": [
        { start: 13, end: 32 },
        { start: 34, end: 53 },
      ],
    });
    // A press on the remaining line collapses both ranges into one.
    s.send(
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "both",
        start: 33,
        end: 33,
      }),
    );
    assert.deepEqual(s.model.expanded, {
      "a.py": [{ start: 13, end: 53 }],
    });
  });
  story(
    (s) => {
      assert.deepEqual(s.model.expanded, {
        "a.py": [{ start: 13, end: 32 }],
      });
    },
    {
      initialExpanded: { "a.py": [{ start: 13, end: 32 }] },
    },
  );
});

/** A press on the gap `before:54` of a.py, showing base lines `start` to `end`. */
const press = (/** @type {"up" | "down" | "both"} */ direction, start, end) =>
  DiffMessage.PressedExpand({
    path: "a.py",
    gapKey: "before:54",
    direction,
    start,
    end,
  });

/** a.py drawn with a line row for each base line in `lines`, and the gap `before:54`
 *  where it still hides lines. @param {number[]} lines @param {{chunked: boolean} | null} gap */
const drawn = (lines, gap) => ({
  fileKey: "a.py",
  shown: { before: "v1", after: "v1" },
  expandedKey: "",
  digits: 2,
  colored: true,
  columns: 2,
  rows: [
    ...lines.map((line) => ({
      kind: "line",
      key: `a:${line}`,
      side: "both",
      oldLine: line,
      newLine: line,
      head: false,
      attrs: {},
      html: "",
    })),
    ...(gap
      ? [
          {
            kind: "separator",
            gapKey: "before:54",
            start: 30,
            end: 40,
            lines: 10,
            up: true,
            down: true,
            chunked: gap.chunked,
            attrs: {},
          },
        ]
      : []),
  ],
});

/** Where a press's focus puts the user: a gap's Show all or a line. @param {any} command */
const landing = (command) =>
  command.args.gap !== null ? `gap ${command.args.gap}` : `line ${command.args.line}`;

// What a headless component's parts give a view drawn outside a page: each part leaves
// the element as it is, and no key runs anything (`keys`, a scope's lookup and a
// tooltip's list alike).
const none = Object.assign(() => [], { *[Symbol.iterator]() {} });
const same = (/** @type {any} */ element) => element;
const PARTS = new Proxy(
  { keys: none, scope: same, control: same, badge: same },
  { get: (parts, name) => (name === "keys" ? none : (parts[name] ?? same)) },
);
/** The element keyed `key` in a drawn view, or the child component keyed `key` where
 *  `child` is set, through the views headless components draw. @param {any} node
 *  @param {string} key @param {boolean} [child] @returns {any} */
const keyed = (node, key, child = false) => {
  if (child ? node?._tag === "Child" && node.key === key : node?.elementKey === key)
    return node;
  const within =
    node?._tag === "Element"
      ? node.children
      : node?._tag === "Child"
        ? View.children([
            ...Object.values(node.slots ?? {}),
            typeof node.view === "function" ? node.view(PARTS) : null,
          ])
        : [];
  for (const part of within) {
    const found = keyed(part, key, child);
    if (found) return found;
  }
  return undefined;
};

test("a draw of the diff that changes no file hands each file's component the props it had", () =>
  story((s) => {
    s.send(DiffMessage.DrewFiles());
    for (const path of ["a.py", "b.py"])
      s.send(
        DiffMessage.RenderedFile({
          path,
          rendering: { ...drawn([1], null), fileKey: path },
        }),
      );
    // Each draw is of another Model object, as a draw after an update is, so each
    // derives the files afresh rather than reading the last derivation.
    const draw = () => Diff.view({ ...s.model }, props);
    const [first, second] = [draw(), draw()];
    for (const path of ["a.py", "b.py"]) {
      const [was, is] = [first, second].map((view) => keyed(view, path, true));
      assert.ok(was, path);
      // Effect UI draws a child again only where a prop isn't equal to the one it holds.
      for (const [name, value] of Object.entries(is.props))
        assert.ok(Equal.equals(value, was.props[name]), `${path} ${name}`);
    }
  }));

test("a file drawn again for a thread on one of its lines reuses the rows of every line", () => {
  const given = {
    source: { path: "a.py", shown: { before: "v1", after: "v1" } },
    rendering: drawn([1, 2, 3], null),
    error: null,
    open: true,
    filtered: false,
    opener: true,
    runStart: true,
    runEnd: true,
    seats: [],
    lineNotes: [],
    footNotes: [],
    before: null,
    after: null,
  };
  // What the file's instance keeps between its draws (`View.LazyStore`).
  const store = { lazy: undefined };
  /** @param {object} changed */
  const draw = (changed) =>
    DiffFile.view(
      null,
      { ...given, ...changed },
      undefined,
      undefined,
      undefined,
      undefined,
      store,
    );
  const first = draw({});
  // A draw that changes none of the file's rows.
  draw({ runEnd: false });
  const third = draw({ seats: ["a:2"] });
  assert.ok(keyed(third, "outlet:a:2"));
  for (const line of [1, 2, 3]) {
    const row = keyed(first, `row:a:${line}`);
    assert.ok(row, `line ${line}`);
    assert.equal(keyed(third, `row:a:${line}`), row, `line ${line}`);
  }
});

/** The file's rows arriving as its Subscription draws them. @param {any} s @param {any} rendering */
const arrive = (s, rendering) =>
  s.send(DiffMessage.RenderedFile({ path: "a.py", rendering }));

test("a press leaves the user on its step, on the gap's Show all, or on the first line it showed", () => {
  /** @param {"up" | "down" | "both"} direction @param {number} start @param {number} end */
  const pressed = (direction, start, end) => ({
    id: 1,
    path: "a.py",
    fileKey: "a.py",
    gapKey: "before:54",
    direction,
    start,
    end,
  });
  /** Where the press lands once these rows stand and its gesture does. @param {any} press @param {any} rendering */
  const lands = (press, rendering) => {
    const focus = pressLanding(press, { current: true, rendering }, true);
    return focus ? landing(focus) : null;
  };
  // A step that leaves lines for another step keeps the user on the control they pressed.
  assert.equal(
    lands(pressed("up", 2, 4), drawn([1, 2, 3, 4], { chunked: true })),
    null,
  );
  // One that leaves too few for another step puts them on Show all.
  assert.equal(
    lands(pressed("down", 20, 29), drawn([1, 20], { chunked: false })),
    "gap before:54",
  );
  // One that shows the whole gap puts them on the first line it showed, though a reveal
  // in the same task showed lines before it.
  assert.equal(
    lands(pressed("both", 10, 19), drawn([1, 2, 3, 10, 11], null)),
    "line a:10",
  );
});

test("a press lands the user only while its gesture stands, on rows of the parse it was made on", () => {
  const press = {
    id: 1,
    path: "a.py",
    fileKey: "a.py",
    gapKey: "before:54",
    direction: /** @type {const} */ ("both"),
    start: 10,
    end: 19,
  };
  const rows = drawn([1, 10, 11], null);
  const focus = pressLanding(press, { current: true, rendering: rows }, true);
  assert.equal(focus && landing(focus), "line a:10");
  // The user moved on while the rows were drawn.
  assert.equal(pressLanding(press, { current: true, rendering: rows }, false), null);
  // The rows are still to come.
  assert.equal(pressLanding(press, { current: false, rendering: rows }, true), null);
  // A revision replaced the parse the press was made on.
  assert.equal(
    pressLanding(press, { current: true, rendering: { ...rows, fileKey: "b" } }, true),
    null,
  );
});

test("a press records the parse it was made on and waits on its hold", () =>
  story((s) => {
    arrive(s, drawn([1], { chunked: true }));
    s.send(press("both", 2, 4));
    assert.equal(s.model.pending.fileKey, "a.py");
    s.send(DiffMessage.CheckedStep({ id: s.model.pending.id, stands: true }));
    assert.equal(s.model.pending, null);
    s.expectNone();
  }));

test("lines asked for together are drawn once, by the file's Subscription, and one asked for again asks nothing", () => {
  const before = Array.from(
    { length: 65 },
    (_, i) => `line_${i + 1} = ${i + 1}\n`,
  ).join("");
  const hunk = (/** @type {number} */ at) =>
    `@@ -${at},7 +${at},7 @@\n` +
    [0, 1, 2].map((i) => ` line_${at + i} = ${at + i}\n`).join("") +
    `-line_${at + 3} = ${at + 3}\n+line_${at + 3} = changed\n` +
    [4, 5, 6].map((i) => ` line_${at + i} = ${at + i}\n`).join("");
  const value = {
    files: [
      {
        path: "app.py",
        patch: `diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n${hunk(6)}${hunk(54)}`,
        before,
      },
    ],
  };
  /** The keys of the Subscriptions that draw app.py. @param {any} s */
  const drawing = (s) =>
    s.subscriptions.filter(
      (/** @type {string} */ key) =>
        key.startsWith("render:") && key.includes("app.py"),
    );
  story(
    (s) => {
      const [first] = drawing(s);
      assert.ok(first, "app.py is drawn as it arrives");
      // Trips in one task to lines in two of the file's gaps, then to one of them again.
      const ask = (/** @type {number} */ id, /** @type {number} */ line) =>
        s.send(
          DiffMessage.Asked({
            id,
            key: JSON.stringify(["app.py", "source", "new", line]),
          }),
        );
      ask(1, 2);
      ask(2, 30);
      const merged = drawing(s);
      const { expanded } = s.model;
      assert.equal(merged.length, 1);
      assert.notEqual(merged[0], first);
      assert.equal(expanded["app.py"]?.length, 2);
      ask(3, 3);
      assert.deepEqual(drawing(s), merged);
      assert.equal(s.model.expanded, expanded);
    },
    { value: { value, origin: null } },
  );
  const busyTells = (view) =>
    Scene.children(view, Tell).filter(({ props }) => props.busy === true);
  const reading = { value, origin: null };
  const scene = Scene.start(Diff, { ...props, value: reading });
  scene.shared(ScopeBindings, {});
  scene.shared(AdvertisesKeys, true);
  assert.equal(busyTells(scene.view).length, 1);
  scene.props({ ...props, value: reading, collapsed: true });
  assert.deepEqual(busyTells(scene.view), []);
  // Opening a collapsed file mounts a busy Tell.
  const { fullProps: openedProps, cleanup: cleanOpened } = seedDiffKept({
    value: reading,
    collapsed: true,
    initialFolds: { "app.py": true },
  });
  try {
    const opened = Scene.start(Diff, openedProps);
    opened.shared(ScopeBindings, {});
    opened.shared(AdvertisesKeys, true);
    assert.equal(busyTells(opened.view).length, 1);
  } finally {
    cleanOpened();
  }
});

test("toExpandedMap and expansionForLine map hidden lines across leading, middle, trailing, and split hunks", () => {
  const base = Array.from({ length: 65 }, (_, i) => `line ${i + 1}\n`);
  const edited = [...base];
  edited[8] = "line 9 changed\n";
  edited[56] = "line 57 changed\n";
  const file = parseDiffFromFile(
    { name: "app.py", contents: base.join("") },
    { name: "app.py", contents: edited.join("") },
    { context: 3, preferredDiffLib: "jsdiff" },
    true,
  );

  // Leading gap extends to gap end; middle gap picks nearer edge; trailing extends from gap start.
  assert.deepEqual(
    expansionForLine(file, { path: "app.py", side: "new", newLine: 2 }),
    { start: 1, end: 5 },
  );
  assert.deepEqual(
    expansionForLine(file, { path: "app.py", side: "new", newLine: 20 }),
    { start: 13, end: 22 },
  );
  assert.deepEqual(
    expansionForLine(file, { path: "app.py", side: "new", newLine: 48 }),
    { start: 46, end: 53 },
  );
  assert.deepEqual(
    expansionForLine(file, { path: "app.py", side: "old", oldLine: 64 }),
    { start: 61, end: 65 },
  );
  // Lines already inside a hunk or in a partial file need no expansion.
  assert.equal(
    expansionForLine(file, { path: "app.py", side: "new", newLine: 8 }),
    null,
  );
  assert.equal(
    expansionForLine(
      { ...file, isPartial: true },
      { path: "app.py", side: "new", newLine: 20 },
    ),
    null,
  );

  // Opening lines 13..32 ("Show 20 ↓") and then receiving a revision that adds a hunk at
  // lines 22..28 keeps lines 13..21 fully open and lines 29..32 open from the start of
  // the new second gap — never shifting the 20 lines onto 29..48.
  const shifted = [...edited];
  shifted[24] = "line 25 changed\n";
  const revised = parseDiffFromFile(
    { name: "app.py", contents: base.join("") },
    { name: "app.py", contents: shifted.join("") },
    { context: 3, preferredDiffLib: "jsdiff" },
    true,
  );
  assert.equal(revised.hunks.length, 3);
  assert.deepEqual(
    [...toExpandedMap(revised, [{ start: 13, end: 32 }]).entries()],
    [
      [1, { fromStart: 9, fromEnd: 0 }],
      [2, { fromStart: 4, fromEnd: 0 }],
    ],
  );
  // And an end-anchored range (34..53) stays on the tail of the split second gap.
  assert.deepEqual(
    [...toExpandedMap(revised, [{ start: 34, end: 53 }]).entries()],
    [[2, { fromStart: 0, fromEnd: 20 }]],
  );
});

// The parse of a source's text is the diff's to keep, but where the text came from is the
// reading's: rebound to another source that holds the same text, the diff's rows name
// the source they now show, so a comment on them names a source the page binds. A source
// that holds nothing leaves none of the last one's rows. The element stays through both.
test("a diff rebound to the same text from another source names the new source", async () => {
  adoptRegistry({
    "lf-diff": diffRegistry["lf-diff"],
    $modules: { "lf-diff": "widgets/lf-diff.js" },
  });
  const text = patch("a.py");
  acceptData(
    {
      version: "rebound-1",
      sources: {
        "patch-old": { contract: "unified-diff", revision: "r-old", value: text },
        "patch-new": { contract: "unified-diff", revision: "r-new", value: text },
      },
    },
    90,
  );
  await notifyDataSubscribers();
  const host = document.createElement("div");
  document.body.append(host);
  const parse = (/** @type {string} */ source) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = `<lf-diff id="rebound" source="${source}"></lf-diff>`;
    return walkSource(tpl.content);
  };
  const named = () => [
    ...new Set(
      [...host.querySelectorAll("[data-lf-projection][data-lf-item]")].map(
        (row) => /** @type {HTMLElement} */ (row).dataset.lfSource,
      ),
    ),
  ];
  const before = parse("patch-old");
  const tree = mountTree(host, before);
  try {
    await drawSettled();
    assert.deepEqual(named(), ["patch-old"]);
    const diff = host.querySelector("lf-diff");
    let held = before;
    for (const [source, names] of /** @type {const} */ ([
      ["patch-new", ["patch-new"]],
      ["patch-none", []],
    ])) {
      held = reviseSource(held, parse(source), { held: "", arriving: "" });
      tree.revise(held);
      await drawSettled();
      assert.deepEqual(named(), names);
      assert.equal(host.querySelector("lf-diff"), diff);
    }
  } finally {
    tree.close();
    host.remove();
  }
});

test("a diff whose source holds no value says so, and draws the patch once it arrives", async () => {
  adoptRegistry({
    "lf-diff": diffRegistry["lf-diff"],
    $modules: { "lf-diff": "widgets/lf-diff.js" },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-diff id="unset" source="patch-unset"></lf-diff>`;
  const tree = mountTree(host, walkSource(tpl.content));
  const body = () => host.querySelector("lf-diff .lf-diff-body");
  try {
    // The widget's module loads in its own time.
    while (!body()) await drawSettled();
    assert.equal(body()?.textContent, "No data yet.");
    acceptData(
      {
        version: "unset-1",
        sources: {
          "patch-unset": {
            contract: "unified-diff",
            revision: "r-unset",
            value: patch("a.py"),
          },
        },
      },
      91,
    );
    await notifyDataSubscribers();
    while (!host.querySelector('.lf-diff-file[data-lf-path="a.py"]'))
      await drawSettled();
    assert.doesNotMatch(body()?.textContent ?? "", /No data yet/);
  } finally {
    tree.close();
    host.remove();
  }
});

// A file's rows name the text they show. A capture that changes another file leaves them
// as they were, with nothing to draw again; one that changes the file leaves its rows
// naming the earlier text, and its head the newer, until the new rows are drawn.
test("a revision draws again only the files whose text it changes", () => {
  const texts = (/** @type {number} */ a, /** @type {number} */ b) => ({
    ...props,
    value: {
      value: {
        files: [
          { path: "a.txt", patch: patch("a.txt", a) },
          { path: "b.txt", patch: patch("b.txt", b) },
        ],
      },
      origin: { source: "review", revision: `${a}${b}`, value: `${a}${b}` },
    },
  });
  const first = texts(1, 1);
  story((s) => {
    s.send(DiffMessage.DrewFiles());
    // A render is named by the text it draws (`fileKey`, which ends with the path) and
    // its expansion.
    const drawing = () =>
      s.subscriptions.filter(
        (name) => name.startsWith("render:") && name.includes("b.txt"),
      );
    const [key] = drawing();
    const { source } = keyed(Diff.view({ ...s.model }, first), "b.txt", true).props;
    const rendering = { ...drawn([1], null), fileKey: source.fileKey, expandedKey: "" };
    s.subscription(key, DiffMessage.RenderedFile({ path: "b.txt", rendering }));
    const second = texts(2, 1);
    s.props(second);
    assert.deepEqual(drawing(), []);
    const third = texts(2, 2);
    s.props(third);
    assert.equal(drawing().length, 1);
  }, first);
});

/** `tests/diff_patch_cases.json`: a patch with the paths of its files, or with what the
 *  widget says of one it can't draw.
 *  @type {{ id: string, patch: string, files?: string[], widget?: string }[]} */
const PATCH_CASES = JSON.parse(
  readFileSync(new URL("../diff_patch_cases.json", import.meta.url), "utf8"),
).cases;

let dataSequence = 100;

/** The diff of each of `documents`, by its id, mounted together: the files it lists, and
 *  what its error box says is wrong.
 *  @param {string} form @param {Record<string, unknown>} documents */
const readDiffs = async (form, documents) => {
  adoptRegistry({
    "lf-diff": diffRegistry["lf-diff"],
    $modules: { "lf-diff": "widgets/lf-diff.js" },
  });
  const ids = Object.keys(documents);
  acceptData(
    {
      version: form,
      sources: Object.fromEntries(
        ids.map((id) => [
          `${form}-${id}`,
          { contract: "unified-diff", revision: `${form}-${id}`, value: documents[id] },
        ]),
      ),
    },
    (dataSequence += 1),
  );
  await notifyDataSubscribers();
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  tpl.innerHTML = ids
    .map((id) => `<lf-diff id="${form}-${id}" source="${form}-${id}"></lf-diff>`)
    .join("");
  const tree = mountTree(host, walkSource(tpl.content));
  try {
    const said = ".lf-diff-path, .lf-rows-empty, .lf-error";
    const diffs = () => [...host.querySelectorAll("lf-diff")];
    while (!diffs().every((diff) => diff.querySelector(said))) await drawSettled();
    return Object.fromEntries(
      diffs().map((diff, at) => [
        ids[at],
        {
          files: [...diff.querySelectorAll(".lf-diff-path")].map((path) =>
            (
              (path.querySelector(".lf-diff-destination-path") ?? path).textContent ??
              ""
            ).replaceAll("\u200b", ""),
          ),
          error:
            (
              diff.querySelector(".lf-error-reason") ??
              diff.querySelector(".lf-error")?.firstChild
            )?.textContent ?? null,
          source: diff.querySelector(".lf-error pre")?.textContent ?? null,
        },
      ]),
    );
  } finally {
    tree.close();
    host.remove();
  }
};

test("a diff draws or refuses each patch in the table, as text and as a stored file", async (t) => {
  // Each refusal is also posted to the page's agent.
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const text = await readDiffs(
    "text",
    Object.fromEntries(PATCH_CASES.map(({ id, patch }) => [id, patch])),
  );
  // A manifest holds each file's patch beside its path, and an empty patch has no file.
  const stored = await readDiffs(
    "stored",
    Object.fromEntries(
      PATCH_CASES.filter(({ patch }) => patch !== "").map(({ id, patch, files }) => [
        id,
        {
          files: files
            ? patch
                .split(/^(?=diff --git )/m)
                .map((part, at) => ({ path: files[at], patch: part }))
            : [{ path: patch.match(/^\+\+\+ (?:b\/)?(.+)$/m)?.[1], patch }],
        },
      ]),
    ),
  );
  for (const { id, patch, files, widget } of PATCH_CASES) {
    // Refused text quotes the patch; a refused file keeps its row and says why in it.
    const drawn = { files, error: null, source: null };
    assert.deepEqual(
      text[id],
      files ? drawn : { files: [], error: widget, source: patch || null },
      id,
    );
    if (files) assert.deepEqual(stored[id], drawn, id);
    else if (patch) {
      assert.equal(stored[id]?.files.length, 1, id);
      assert.equal(stored[id]?.error, `Couldn’t be shown: ${widget}`, id);
    }
  }
});

test("markup in a diffed file stays its words", async () => {
  const markup = "<img src=x onerror=globalThis.pwned=1>";
  const mounted = mountDiff(
    "inert",
    "diff --git a/example.html b/example.html\n--- a/example.html\n+++ b/example.html\n" +
      `@@ -1 +1 @@\n-old\n+${markup}\n`,
  );
  try {
    const details = () => mounted.element()?.querySelector("details");
    while (!details()) await drawSettled();
    const fold = /** @type {HTMLDetailsElement} */ (details());
    fold.open = true;
    fold.dispatchEvent(new Event("toggle"));
    while (!mounted.element().textContent?.includes(markup)) await drawSettled();
    assert.equal(mounted.element().querySelector("img"), null);
  } finally {
    mounted.tree.close();
    mounted.host.remove();
  }
});

test("hunk lines with embedded CR or Unicode line separators cannot corrupt diff headers", async () => {
  const embedded = [
    "diff --git a/app.txt b/app.txt",
    "--- a/app.txt",
    "+++ b/app.txt",
    "@@ -1,4 +1,4 @@",
    "-a",
    "-b",
    "-c",
    "-d",
    "+line1\rdiff --git a/fake b/fake",
    "+line2\u2028--- a/fake",
    "+line3\u2028Binary files a/x and b/x differ",
    "+line4\u2029copy from fake\u2028old mode 100644",
    "",
  ].join("\n");
  const renamed = [
    "diff --git a/old.txt b/new.txt",
    "similarity index 80%",
    "rename from old.txt",
    "rename to new.txt",
    "--- a/old.txt",
    "+++ b/new.txt",
    "@@ -1 +1 @@",
    "-old",
    "+kept\u2028--- a/fake",
    "",
  ].join("\n");
  for (const [id, source, expectedPath, expectedStat] of /** @type {const} */ ([
    ["embedded-separators", embedded, "app.txt", "+4 −4"],
    ["renamed-separators", renamed, "new.txt", "renamed"],
  ])) {
    const mounted = mountDiff(id, source);
    try {
      while (!mounted.element().querySelector(".lf-diff-path, .lf-error"))
        await drawSettled();
      assert.equal(mounted.element().querySelector(".lf-error"), null, id);
      assert.deepEqual(
        [...mounted.element().querySelectorAll(".lf-diff-path")].map((path) =>
          (
            (path.querySelector(".lf-diff-destination-path") ?? path).textContent ?? ""
          ).replaceAll("\u200b", ""),
        ),
        [expectedPath],
        id,
      );
      assert.equal(mounted.element().querySelector(".lf-diff-evidence"), null, id);
      const stat = mounted.element().querySelector(".lf-diff-stat")?.textContent ?? "";
      assert.ok(stat.includes(expectedStat), `${id}: ${stat}`);
      if (id === "embedded-separators") {
        assert.ok(!stat.includes("copied") && !stat.includes("renamed"), stat);
      }
    } finally {
      mounted.tree.close();
      mounted.host.remove();
    }
  }
});

test("Story.explore: Diff range merging, pending step handoffs, folds, and single-file invariants", () => {
  const exploreProps = {
    id: "patch",
    refusal: null,
    singleFile: false,
    collapsed: true,
    pinned: true,
    commentable: true,
    value: { value: patch("a.py", 3) + patch("b.py", 3), origin: null },
  };
  const keptCmds = [
    { name: DiffFilter.set(exploreProps, "").name },
    { name: DiffFolds.set(exploreProps, {}).name },
    { name: DiffExpanded.set(exploreProps, {}).name },
    { name: DiffActive.set(exploreProps, null).name },
  ].map((cmd) => [cmd, { success: () => [Component.noop] }]);
  const explored = Story.explore(Diff, exploreProps, {
    messages: (model) => [
      DiffMessage.Searched({ query: "a.py", hold: "120px" }),
      DiffMessage.PressedClearFilter(),
      DiffMessage.PressedFoldAll(),
      DiffMessage.ToggledFile({ path: "a.py", open: true }),
      DiffMessage.ToggledFile({ path: "a.py", open: false }),
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "up",
        start: 10,
        end: 20,
      }),
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "down",
        start: 22,
        end: 30,
      }),
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "both",
        start: 21,
        end: 21,
      }),
      found({ path: "a.py" }),
      DiffMessage.CheckedStep({ id: (model.pending?.id ?? 0) + 99, stands: true }),
      ...(model.pending
        ? [
            DiffMessage.CheckedStep({ id: model.pending.id, stands: false }),
            DiffMessage.CheckedStep({ id: model.pending.id, stands: true }),
          ]
        : []),
    ],
    commands: [
      [Announce, { success: () => [Component.noop] }],
      [Focus, { success: () => [Component.noop] }],
      [FindPlace, { success: () => [found({ path: "b.py" })] }],
      [
        Land,
        {
          success: (args) => [DiffMessage.Landed(args)],
        },
      ],
      ...keptCmds,
    ],
    transition: ({ before, message, after }) => {
      assert.ok(after.steps >= before.steps, "step counter is monotonic");
      if (message._tag === "PressedClearFilter") {
        assert.deepEqual([after.query, after.hold], ["", ""]);
      }
      // A stale CheckedStep id never clears or supersedes the standing pending step.
      if (
        message._tag === "CheckedStep" &&
        before.pending !== null &&
        message.id !== before.pending.id
      ) {
        assert.deepEqual(after.pending, before.pending);
      }
      // Expanded line coverage never shrinks across folds, filters, or steps.
      for (const [path, ranges] of Object.entries(before.expanded)) {
        for (const r of ranges) {
          const covered = (after.expanded[path] ?? []).some(
            (next) => next.start <= r.start && next.end >= r.end,
          );
          assert.ok(
            covered,
            `expanded range ${r.start}..${r.end} survived ${message._tag}`,
          );
        }
      }
    },
    invariant: ({ model, pending, subscriptions }) => {
      const activeSubs = subscriptions();
      // Every file's expanded ranges stay strictly sorted, disjoint, and non-adjacent.
      for (const ranges of Object.values(model.expanded)) {
        for (let i = 0; i < ranges.length; i += 1) {
          assert.ok(ranges[i].start <= ranges[i].end);
          if (i > 0) {
            assert.ok(
              ranges[i - 1].end + 1 < ranges[i].start,
              "adjacent or overlapping expanded ranges must merge",
            );
          }
        }
      }
      // Every pending step has a valid id <= steps and holds its step-hold subscription.
      if (model.pending !== null) {
        assert.ok(model.pending.id <= model.steps);
        assert.ok(
          activeSubs.includes(`step-hold:${model.pending.id}`),
          "pending step holds its intent subscription",
        );
      }
      // Default-matching folds (collapsed: true => false) are never persisted by foldsOf.
      for (const value of Object.values(foldsOf(model, exploreProps))) {
        assert.equal(
          value,
          true,
          "collapsed diff only persists explicitly opened folds",
        );
      }
      // No CheckedStep(stands: false) ever issues Land (checked via pending when model.pending cleared).
      for (const { command } of pending) {
        if (command.name === Land.key) {
          assert.equal(model.pending, null);
        }
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 100, `explored ${explored.states} diff states`);

  // Single-file mode renders at most one active file across reveals, steps, and folds.
  const singleFile = Story.explore(
    Diff,
    { ...exploreProps, singleFile: true, collapsed: false },
    {
      messages: [
        DiffMessage.RevealedFile({ path: "a.py" }),
        DiffMessage.RevealedFile({ path: "b.py" }),
        DiffMessage.ToggledFile({ path: "a.py", open: false }),
        DiffMessage.ToggledFile({ path: "b.py", open: false }),
        DiffMessage.Asked({ id: 1, key: JSON.stringify(["b.py", "file"]) }),
        DiffMessage.Asked({ id: 2, key: JSON.stringify(["a.py", "file"]) }),
      ],
      commands: keptCmds,
      invariant: ({ subscriptions }) => {
        const renderingFiles = subscriptions().filter((s) => s.startsWith("render:"));
        assert.ok(
          renderingFiles.length <= 1,
          `singleFile renders at most one file, saw ${renderingFiles.join(", ")}`,
        );
      },
      depth: 3,
    },
  );
  assert.ok(
    singleFile.states > 20,
    `explored ${singleFile.states} single-file diff states`,
  );
});
