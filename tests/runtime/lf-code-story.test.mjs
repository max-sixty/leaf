import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { renderingState } from "/runtime/base/rendering.js";
import { authoredHolder } from "/runtime/base/widget-roots.js";
import { Tell } from "/runtime/leaf.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { useBoot } from "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  Code,
  CodeKept,
  ColorCode,
  ReadCodeWrap,
  RefreshCodeLayout,
  rowsOf,
} from "../../packages/default/widgets/lf-code.js";

const { mountTree } = useBoot();

const INPUTS = {
  playhead: { contract: "source-lines", reference: "for", property: "playhead" },
};
const props = {
  id: "snippet",
  attrs: {},
  children: [],
  value: "def f():\n    return 1",
};

// The tab keeps `wrap` and `notesShown` via `CodeKept`.
test("the reading controls start from what the tab kept, hold the reader's choices and restore the sideways position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Code, props);
    story.shared(CodeKept, { wrap: null, notesShown: false });
    story.send({ _tag: "PressedNotes" });
    const keepNotes = CodeKept.set(props, { wrap: null, notesShown: true });
    story.expectExact(keepNotes, RefreshCodeLayout.make({}));
    story.resolve(keepNotes, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
    story.shared(CodeKept, { wrap: null, notesShown: true });

    // The page's CSS initially set the block to scroll. The first press reads its
    // actual presentation and remembers where the reader panned.
    story.send({ _tag: "PressedWrap" }).expectExact(ReadCodeWrap.make());
    story.resolve(ReadCodeWrap, {
      _tag: "CompletedReadCodeWrap",
      wrapped: false,
      horizontal: 48,
    });
    const keepWrapOn = CodeKept.set(props, { wrap: true, notesShown: true });
    story.expectExact(keepWrapOn, RefreshCodeLayout.make({ horizontal: undefined }));
    story.resolve(keepWrapOn, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
    story.shared(CodeKept, { wrap: true, notesShown: true });

    story.send({ _tag: "PressedWrap" });
    story.resolve(ReadCodeWrap, {
      _tag: "CompletedReadCodeWrap",
      wrapped: true,
      horizontal: 0,
    });
    const keepWrapOff = CodeKept.set(props, { wrap: false, notesShown: true });
    story.expectExact(keepWrapOff, RefreshCodeLayout.make({ horizontal: 48 }));
    story.resolve(keepWrapOff, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("an excerpt docks notes at their source numbers, in gaps, and at the foot", () => {
  const lines = ["a", "  b", "c"].map((text) => [{ text, style: "" }]);
  const notes = [18, 11, 99, 14, 11, 5].map((at) => ({ at }));
  const { rows, foot, last } = rowsOf(lines, "10-11,20", notes);
  assert.deepEqual(
    rows.map((row) =>
      row.kind === "line"
        ? [row.from, row.hang, row.notes]
        : [`${row.from}-${row.to}`, row.notes],
    ),
    [
      [10, 2, []],
      [11, 4, [1, 4]],
      ["12-19", [3, 0]],
      [20, 2, []],
    ],
  );
  assert.deepEqual(foot, [2, 5]);
  assert.equal(last, 20);

  const repeated = rowsOf(lines, "1-2,2", [{ at: 2 }]);
  assert.deepEqual(
    repeated.rows.map(({ from, notes }) => [from, notes]),
    [
      [1, []],
      [2, []],
      [2, [0]],
    ],
  );
});

test("a block naming a language holds the page via Tell until its colored lines load", () => {
  const busyTells = (view) =>
    Scene.children(view, Tell).filter(({ props }) => props.busy === true);
  const pythonProps = { ...props, attrs: { class: "language-python" } };
  const s = Scene.start(Code, pythonProps);
  s.shared(CodeKept, { wrap: null, notesShown: true });
  s.shared(ScopeBindings, {});
  s.shared(AdvertisesKeys, true);
  assert.equal(busyTells(s.view).length, 1);
  s.expect(Locator.attr("data-lf-line", "2")).toHaveText("return 1");
  s.expect(Locator.attr("data-lf-syn")).toBeAbsent();
  s.loaded("colored", [
    [
      { text: "def", style: "color: red" },
      { text: " f():", style: "" },
    ],
    [{ text: "    return 1", style: "" }],
  ]);
  s.expect(Locator.attr("data-lf-syn")).toHaveText("def");
  s.expect(Locator.attr("data-lf-line", "2")).toHaveText("return 1");
  assert.deepEqual(busyTells(s.view), []);

  // A new source draws plain in the same block, holding the page, until its own
  // coloring loads.
  s.props({ ...pythonProps, value: "x = 2" });
  assert.equal(busyTells(s.view).length, 1);
  s.expect(Locator.attr("data-lf-line", "1")).toHaveText("x = 2");
  s.expect(Locator.attr("data-lf-syn")).toBeAbsent();
  s.loaded("colored", [
    [
      { text: "x", style: "color: blue" },
      { text: " = 2", style: "" },
    ],
  ]);
  s.expect(Locator.attr("data-lf-syn")).toHaveText("x");
  assert.deepEqual(busyTells(s.view), []);
});

test("a block holds the page's wait from mount until its coloring lands, and a failed coloring lets go and fails the block", async () => {
  /** @type {Map<string, PromiseWithResolvers<any>>} */
  const colorings = new Map();
  const coloring = ColorCode.toLayer(({ source }) =>
    Effect.promise(() => {
      const loading = Promise.withResolvers();
      colorings.set(source, loading);
      return loading.promise;
    }),
  );
  adoptRegistry({
    "lf-code-held": { content: "data", inputs: INPUTS },
    $modules: { "lf-code-held": "widgets/lf-code-held.js" },
  });
  defineTestWidget("lf-code-held", Component.provide(Code, coloring));
  for (const outcome of ["colored", "failed"]) {
    const host = document.createElement("div");
    document.body.append(host);
    const tpl = document.createElement("template");
    tpl.innerHTML = `<lf-code-held id="code-${outcome}" class="language-python"><pre>${outcome} = 1</pre></lf-code-held>`;
    const tree = mountTree(host, walkSource(tpl.content));
    try {
      await drawSettled();
      const block = /** @type {HTMLElement} */ (host.querySelector("lf-code-held"));
      assert.equal(block.querySelector("[data-lf-syn]"), null);
      assert.equal(block.hasAttribute("data-lf-rendered"), false);
      assert.equal(
        renderingState().preparationsSettled,
        false,
        "the first draw holds page rendering readiness",
      );
      const loading = colorings.get(`${outcome} = 1`);
      assert.ok(loading);
      if (outcome === "colored") {
        loading.resolve([
          [
            { text: "colored", style: "color: red" },
            { text: " = 1", style: "" },
          ],
        ]);
        await drawSettled();
        assert.equal(block.querySelector("[data-lf-syn]")?.textContent, "colored");
        assert.equal(block.hasAttribute("data-lf-rendered"), true);
        assert.equal(renderingState().preparationsSettled, true);
      } else {
        loading.reject(new Error("no grammar"));
        await drawSettled();
        // The failure view draws its own `<lf-code-held>`.
        const failed = /** @type {HTMLElement} */ (host.querySelector("lf-code-held"));
        assert.equal(failed.querySelector("[data-lf-syn]"), null);
        assert.equal(failed.hasAttribute("data-lf-rendered"), false);
        assert.equal(failed.hasAttribute("data-lf-failed"), true);
        assert.equal(renderingState().preparationsSettled, true);
        assert.match(
          failed.querySelector(".lf-error")?.textContent ?? "",
          /no grammar/,
        );
      }
    } finally {
      tree.close();
      host.remove();
    }
  }
});

test("docked notes keep data-lf-authored on their wrapper span so authoredHolder never returns lf-note", async () => {
  adoptRegistry({
    "lf-code-notes-holder": { content: "data", inputs: INPUTS },
    "lf-note": { content: "markup" },
    $modules: { "lf-code-notes-holder": "widgets/lf-code-notes-holder.js" },
  });
  defineTestWidget("lf-code-notes-holder", Code);
  const host = document.createElement("div");
  document.body.append(host);
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-code-notes-holder id="noted"><pre>a = 1\nb = 2</pre><lf-note line="1">This retries.</lf-note></lf-code-notes-holder>';
  const tree = mountTree(host, walkSource(tpl.content));
  try {
    await drawSettled();
    const block = /** @type {HTMLElement} */ (
      host.querySelector("lf-code-notes-holder")
    );
    const note = block.querySelector("lf-note");
    assert.ok(note);
    assert.equal(note.hasAttribute("data-lf-authored"), false);
    assert.equal(note.parentElement?.classList.contains("lf-code-note"), true);
    assert.equal(note.parentElement?.hasAttribute("data-lf-authored"), true);
    assert.notEqual(authoredHolder(block), note);
  } finally {
    tree.close();
    host.remove();
  }
});
