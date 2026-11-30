/* The diff's update as stories (`Story`, @effect/ui/testing): which files it holds a
   rendering for, what the filter, Expand all and a walk ask to be done, which thread
   outlets it draws, and which drawn parts a draw reuses, with no page or Leaf behind
   them; and, on an element, when the
   outlets Leaf asks for stand and go, and what a diff taken out and put back keeps.
   Pierre's drawing and the acts on the drawn nodes are the browser suite's
   (tests/browser/widgets/test_diffs.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal, HtmlCommand } from "/vendor/effect-ui.js";
import { Announce, KeepInTab } from "/runtime/widget-services.js";
import {
  Diff,
  DiffFile,
  DiffMessage,
  FindStep,
  FocusRow,
  FoldAll,
  Land,
  ReturnFocus,
  expansionForLine,
  pressLanding,
  toExpandedMap,
} from "../../packages/diff/widgets/lf-diff.js";
import { parseDiffFromFile } from "../../packages/diff/vendor/pierre-parser.esm.js";

/** @param {string} path @param {number} lines */
const patch = (path, lines = 1) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n` +
  `@@ -1,${lines} +1,${lines} @@\n` +
  Array.from({ length: lines }, (_, line) => `-old ${line}\n+new ${line}\n`).join("");

// The element stands in as a node compared as itself, as `inputs` marks the nodes it
// reads.
const host = Equal.byReferenceUnsafe(document.createElement("lf-diff"));
const props = {
  host,
  refusal: null,
  singleFile: false,
  collapsed: false,
  overflow: null,
  pinned: true,
  commentable: true,
  notes: [],
  value: patch("a.py") + patch("b.py"),
  savedQuery: null,
  savedFolds: null,
  savedExpanded: null,
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Diff, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

/** Settle what the story's last message kept in the tab. @param {any} s */
const kept = (s) => {
  for (const { command } of s.pending)
    if (command.name === "leaf/KeepInTab") s.resolve(KeepInTab, Component.noop);
  return s;
};

/** The files a story holds a rendering for, by path. @param {any} s */
const rendering = (s) =>
  ["a.py", "b.py"].filter((path) =>
    s.subscriptions.some((/** @type {string} */ key) => key.includes(path)),
  );

test("each open file is rendered as it arrives, and a closed one as it opens", () => {
  story((s) => assert.deepEqual(rendering(s), ["a.py", "b.py"]));
  story(
    (s) => {
      assert.deepEqual(s.subscriptions, []);
      kept(s.send(DiffMessage.ToggledFile({ path: "b.py", open: true })));
      assert.deepEqual(rendering(s), ["b.py"]);
      // A file closed before its rows arrive renders nothing more.
      kept(s.send(DiffMessage.ToggledFile({ path: "b.py", open: false })));
      assert.deepEqual(s.subscriptions, []);
    },
    { collapsed: true },
  );
});

test("a file closed across a revision opens without the rows its earlier parse drew", () =>
  story(
    (s) => {
      // Rows of another parse, as a revision leaves them under a closed file.
      const earlier = { fileKey: "earlier", overflow: "wrap", digits: 1, rows: [] };
      s.send(DiffMessage.RenderedFile({ path: "b.py", rendering: earlier }));
      kept(s.send(DiffMessage.ToggledFile({ path: "b.py", open: true })));
      assert.equal(s.model.rendered["b.py"], undefined);
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { collapsed: true },
  ));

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

/** Resolve the return of focus the story's last message asked for, after checking
 *  where it goes. Its args hold the element, which `expectExact` would walk, so it is
 *  checked as itself. @param {any} s @param {boolean} toSearch */
const returned = (s, toSearch) => {
  const { command } = s.pending.find(
    (/** @type {any} */ { command }) => command.name === "ReturnDiffFocus",
  );
  assert.equal(command.args.host, host);
  assert.equal(command.args.toSearch, toSearch);
  s.resolve(ReturnFocus, Component.noop);
  kept(s);
};

test("Escape clears a live query and returns to the filter, then leaves it", () =>
  story((s) => {
    kept(s.send(DiffMessage.Searched({ query: "b.py", hold: "320px" })));
    assert.deepEqual([s.model.query, s.model.hold], ["b.py", "320px"]);
    returned(s.send(DiffMessage.PressedClearFilter()), true);
    assert.deepEqual([s.model.query, s.model.hold], ["", ""]);
    returned(s.send(DiffMessage.PressedLeaveFilter()), false);
  }));

test("Expand all folds the files the filter shows, and says the fold it made", () =>
  story((s) => {
    kept(s.send(DiffMessage.Searched({ query: "a.py", hold: "" })));
    s.send(DiffMessage.PressedFoldAll())
      .expectExact(FoldAll.make({ paths: ["a.py"] }))
      .resolve(FoldAll, DiffMessage.FoldedAll({ paths: ["a.py"], open: false }))
      .expectExact(
        Announce.make({ words: "Collapsed all files" }),
        KeepInTab.make({ name: "folds", value: '{"a.py":false}' }),
      )
      .resolve(Announce, Component.noop)
      .resolve(KeepInTab, Component.noop);
    assert.deepEqual(s.model.folds, { "a.py": false });
    assert.deepEqual(rendering(s), ["b.py"]);
  }));

test("the filter's words and the user's folds are kept in the tab, and start the diff", () => {
  story((s) =>
    s
      .send(DiffMessage.Searched({ query: "b.py", hold: "" }))
      .expectExact(KeepInTab.make({ name: "filter", value: "b.py" }))
      .resolve(KeepInTab, Component.noop)
      .send(DiffMessage.ToggledFile({ path: "a.py", open: false }))
      .expectExact(KeepInTab.make({ name: "folds", value: '{"a.py":false}' }))
      .resolve(KeepInTab, Component.noop),
  );
  // A file drawn open says so as it arrives, which keeps nothing.
  story((s) =>
    s.send(DiffMessage.ToggledFile({ path: "a.py", open: true })).expectNone(),
  );
  story(
    (s) => {
      assert.equal(s.model.query, "b.py");
      assert.deepEqual(s.model.folds, { "a.py": false });
      assert.deepEqual(rendering(s), ["b.py"]);
    },
    { savedQuery: "b.py", savedFolds: '{"a.py":false}' },
  );
});

test("Leaf's ask for outlets adds them, and its commit takes away those it left", () =>
  story((s) => {
    const line = JSON.stringify(["a.py", "new", 1]);
    const file = JSON.stringify(["b.py", "file"]);
    s.send(DiffMessage.RequestedSeats({ keys: [line] }));
    s.send(DiffMessage.RequestedSeats({ keys: [file] }));
    assert.deepEqual([s.model.outlets, s.model.seats], [[line, file], 2]);
    s.send(DiffMessage.CommittedSeats({ keys: [file] }));
    assert.deepEqual(s.model.outlets, [file]);
  }));

test("a step reads each walked file's hunks, and lands once its gesture still stands", () =>
  story(
    (s) => {
      s.send(DiffMessage.PressedStep({ unit: "hunk", back: false }))
        .expectExact(
          FindStep.make({
            unit: "hunk",
            back: false,
            every: false,
            files: ["a.py", "b.py"].map((path) => ({
              path,
              drawn: false,
              first: JSON.stringify([path, "old", 1]),
              last: JSON.stringify([path, "old", 1]),
            })),
          }),
        )
        .resolve(
          FindStep,
          DiffMessage.FoundStep({
            unit: "hunk",
            path: "b.py",
            key: JSON.stringify(["b.py", "old", 1]),
          }),
        );
      kept(s);
      assert.equal(s.model.step.path, "b.py");
      assert.equal(s.model.folds["b.py"], true);
      // A step whose gesture the user has moved on from lands nowhere.
      s.send(DiffMessage.CheckedStep({ id: s.model.step.id, stands: false }));
      assert.equal(s.model.step, null);
      kept(
        s.send(
          DiffMessage.FoundStep({
            unit: "hunk",
            path: "a.py",
            key: '["a.py","old",1]',
          }),
        ),
      );
      s.send(DiffMessage.CheckedStep({ id: s.model.step.id, stands: true }))
        .expectExact(
          Land.make({
            unit: "hunk",
            path: "a.py",
            key: '["a.py","old",1]',
            every: false,
          }),
        )
        .resolve(Land, DiffMessage.Landed({ words: "Hunk 1 of 1: a.py" }))
        .expectExact(Announce.make({ words: "Hunk 1 of 1: a.py" }))
        .resolve(Announce, Component.noop);
      assert.equal(s.model.step, null);
    },
    { collapsed: true, value: patch("a.py", 3) + patch("b.py", 3) },
  ));

/** Let the element mount and Effect UI's draws and Mounts settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

test("an outlet Leaf asks for is drawn before the call answers, and goes on its commit", async () => {
  const el = /** @type {HTMLElement & {value: unknown, threadOutlets?: Function}} */ (
    document.createElement("lf-diff")
  );
  el.id = "patch";
  el.setAttribute("collapsed", "");
  // One file, so the diff draws no filter field, whose form internals happy-dom lacks.
  el.value = patch("b.py");
  document.body.append(el);
  try {
    await settled();
    const root = /** @type {ShadowRoot} */ (el.shadowRoot);
    const head = root.querySelector('[data-lf-datum=\'["b.py","file"]\']');
    assert.ok(head && el.threadOutlets);
    const key = JSON.stringify(["b.py", "file"]);
    const target = (/** @type {Element | null} */ datumElement) => ({
      anchor: { section: "patch", datum: key },
      placement: { status: "exact", datumElement },
      thread: null,
    });
    /** @type {(() => void)[]} */
    const commits = [];
    const context = {
      signal: new AbortController().signal,
      onCommit: (/** @type {() => void} */ run) => commits.push(run),
    };
    const outlets = () => [...root.querySelectorAll("[data-lf-thread-datum]")];
    // The outlet stands only once the draw the ask started has committed.
    const asked = el.threadOutlets([target(head)], context);
    assert.ok(asked instanceof Promise);
    assert.deepEqual(outlets(), []);
    const [outlet] = await asked;
    assert.deepEqual(outlets(), [outlet]);
    assert.equal(outlet?.getAttribute("data-lf-thread-datum"), key);
    // Asked again, it answers at once with the outlet standing.
    assert.deepEqual(el.threadOutlets([target(head)], context), [outlet]);
    // A placement that seats nothing keeps it until Leaf commits, and a commit that
    // keeps what stands draws nothing.
    commits.at(-1)?.();
    assert.deepEqual(el.threadOutlets([], context), []);
    await settled();
    assert.deepEqual(outlets(), [outlet]);
    commits.at(-1)?.();
    await settled();
    assert.deepEqual(outlets(), []);
    // A call still waiting as the widget leaves is answered, with no outlet standing.
    const waiting = el.threadOutlets([target(head)], context);
    el.remove();
    const answered = await waiting;
    assert.ok(answered.every((outlet) => outlet === null || !outlet.isConnected));
  } finally {
    el.remove();
  }
});

test("a diff taken out and put back in a later task keeps its filter and folds", async () => {
  // happy-dom's form internals lack the validity the filter's `wa-input` reads.
  const attach = HTMLElement.prototype.attachInternals;
  HTMLElement.prototype.attachInternals = function () {
    const internals = attach.call(this);
    return Object.assign(internals, {
      setValidity: () => {},
      setFormValue: () => {},
      checkValidity: () => true,
      reportValidity: () => true,
      validity: { valid: true },
      validationMessage: "",
      willValidate: false,
    });
  };
  const el = /** @type {HTMLElement & {value: unknown}} */ (
    document.createElement("lf-diff")
  );
  el.id = "kept-view";
  el.setAttribute("collapsed", "");
  el.value = patch("a.py") + patch("b.py");
  const file = (/** @type {string} */ path) =>
    el.shadowRoot?.querySelector(`.lf-diff-file[data-lf-path="${path}"]`);
  const field = () =>
    /** @type {HTMLInputElement | null | undefined} */ (
      el.shadowRoot?.querySelector("wa-input")
    );
  document.body.append(el);
  try {
    await settled();
    const fold = /** @type {HTMLDetailsElement} */ (
      file("a.py")?.querySelector("details")
    );
    fold.open = true;
    fold.dispatchEvent(new Event("toggle"));
    const search = field();
    assert.ok(search);
    search.value = "a.py";
    search.dispatchEvent(new Event("input"));
    await settled();
    // Away past a microtask, the root closes, as a thread view that closes takes its
    // message's widgets out until it opens again.
    el.remove();
    await settled();
    document.body.append(el);
    await settled();
    assert.equal(field()?.value, "a.py");
    assert.equal(file("a.py")?.querySelector("details")?.open, true);
    assert.equal(file("b.py")?.getAttribute("hidden"), "until-found");
  } finally {
    el.remove();
    sessionStorage.clear();
    HTMLElement.prototype.attachInternals = attach;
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
    )
      .expectExact(
        KeepInTab.make({
          name: "expanded",
          value: JSON.stringify({
            "a.py": [{ start: 13, end: 32 }],
          }),
        }),
      )
      .resolve(KeepInTab, Component.noop);
    s.send(
      DiffMessage.PressedExpand({
        path: "a.py",
        gapKey: "before:54",
        direction: "down",
        start: 34,
        end: 53,
      }),
    )
      .expectExact(
        KeepInTab.make({
          name: "expanded",
          value: JSON.stringify({
            "a.py": [
              { start: 13, end: 32 },
              { start: 34, end: 53 },
            ],
          }),
        }),
      )
      .resolve(KeepInTab, Component.noop);
    // A reveal already covered by the current ranges keeps the model and writes nothing.
    s.send(
      DiffMessage.ExpandedForLine({
        path: "a.py",
        start: 13,
        end: 25,
      }),
    ).expectNone();
    // Bridging the remaining line collapses both ranges into one.
    s.send(
      DiffMessage.ExpandedForLine({
        path: "a.py",
        start: 33,
        end: 33,
      }),
    )
      .expectExact(
        KeepInTab.make({
          name: "expanded",
          value: JSON.stringify({
            "a.py": [{ start: 13, end: 53 }],
          }),
        }),
      )
      .resolve(KeepInTab, Component.noop);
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
      savedExpanded: JSON.stringify({
        "a.py": [
          { start: 20, end: 32 },
          { start: 13, end: 19 },
          { start: 10, end: 5 },
        ],
      }),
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
  overflow: "scroll",
  expandedKey: "",
  digits: 2,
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

/** What each pending focus names, which it then settles. @param {any} s */
const focused = (s) => {
  const named = s.pending.flatMap((/** @type {any} */ { command }) =>
    command.name === "HtmlCommand.focus"
      ? [command.args.ref.key]
      : command.name === "FocusDiffRow"
        ? [landing(command)]
        : [],
  );
  for (const { command } of [...s.pending])
    if (command.name === "HtmlCommand.focus")
      s.resolve(HtmlCommand.Focus, { found: true });
    else if (command.name === "FocusDiffRow") s.resolve(FocusRow, Component.noop);
  return named;
};

/** The element keyed `key` in a drawn view, or the child component keyed `key` where
 *  `child` is set. @param {any} node @param {string} key @param {boolean} [child]
 *  @returns {any} */
const keyed = (node, key, child = false) => {
  if (child ? node?._tag === "Child" && node.key === key : node?.elementKey === key)
    return node;
  for (const part of node?.children ?? []) {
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
    const draw = () => Diff.view(s.model, props);
    const [first, second] = [draw(), draw()];
    for (const path of ["a.py", "b.py"]) {
      const [was, is] = [first, second].map((view) => keyed(view, path, true));
      assert.ok(was, path);
      // Effect UI draws a child again only where a prop differs from the one it holds.
      for (const [name, value] of Object.entries(is.props))
        assert.equal(value, was.props[name], `${path} ${name}`);
    }
  }));

test("a file drawn again for a thread on one of its lines reuses the rows of every line", () => {
  const given = {
    host,
    source: { path: "a.py" },
    index: 0,
    rendering: drawn([1, 2, 3], null),
    error: null,
    openAtFirst: true,
    preparing: false,
    kept: false,
    filtered: false,
    opener: true,
    manifest: false,
    runStart: true,
    runEnd: true,
    seats: "",
    lineNotes: "",
    footNotes: "",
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
  // A draw that changes none of the rows, as a thread on the next file's header does.
  draw({ runEnd: false });
  const third = draw({ seats: "a:2" });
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
    kept(s.send(press("both", 2, 4)));
    assert.equal(s.model.pressed.fileKey, "a.py");
    s.send(DiffMessage.CheckedStep({ id: s.model.pressed.id, stands: true }));
    assert.equal(s.model.pressed, null);
    assert.deepEqual(focused(s), []);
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
    s.subscriptions.filter((/** @type {string} */ key) => key.includes("app.py"));
  story(
    (s) => {
      const [first] = drawing(s);
      assert.ok(first, "app.py is drawn as it arrives");
      // Two reveals in one task, as for threads in two of the file's gaps.
      kept(s.send(DiffMessage.ExpandedForLine({ path: "app.py", start: 2, end: 4 })));
      kept(s.send(DiffMessage.ExpandedForLine({ path: "app.py", start: 30, end: 32 })));
      s.send(
        DiffMessage.ExpandedForLine({ path: "app.py", start: 3, end: 3 }),
      ).expectNone();
      const merged = drawing(s);
      assert.equal(merged.length, 1);
      assert.notEqual(merged[0], first);
      assert.deepEqual(s.model.expanded, {
        "app.py": [
          { start: 2, end: 4 },
          { start: 30, end: 32 },
        ],
      });
    },
    { value },
  );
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
    expansionForLine(file, { path: "app.py", side: "both", oldLine: 2, newLine: 2 }),
    { start: 1, end: 5 },
  );
  assert.deepEqual(
    expansionForLine(file, { path: "app.py", side: "both", oldLine: 20, newLine: 20 }),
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
    expansionForLine(file, { path: "app.py", side: "both", oldLine: 8, newLine: 8 }),
    null,
  );
  assert.equal(
    expansionForLine(
      { ...file, isPartial: true },
      { path: "app.py", side: "both", oldLine: 20, newLine: 20 },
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
