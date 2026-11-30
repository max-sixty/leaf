import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { defineWidget, HoldPresentation } from "/runtime/effect-widget.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  Code,
  ColorCode,
  ReadCodeWrap,
  RefreshCodeLayout,
  rowsOf,
} from "../../packages/default/widgets/lf-code.js";

const host = Equal.byReferenceUnsafe(document.createElement("lf-code"));
host.id = "walk";
const props = {
  host,
  source: "def f():\n    return 1",
  language: null,
  lines: null,
  hi: null,
  notes: [],
  interactive: true,
  initialWrapTitle: () => "wrap lines",
  savedWrap: null,
  savedNotes: "hidden",
};

test("the reading controls keep their choices and restore the sideways position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Code, props);
    assert.equal(story.model.notesShown, false);
    story.send({ _tag: "PressedNotes" });
    story.expectExact(
      KeepInTab.make({ key: "code-notes:walk", value: "shown" }),
      RefreshCodeLayout.make({}),
    );
    story.resolve(KeepInTab, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
    assert.equal(story.model.notesShown, true);

    // The page's CSS initially set the block to scroll. The first press reads its
    // actual presentation and remembers where the reader panned.
    story.send({ _tag: "PressedWrap" }).expectExact(ReadCodeWrap.make());
    story.resolve(ReadCodeWrap, {
      _tag: "CompletedReadCodeWrap",
      wrapped: false,
      horizontal: 48,
    });
    story.expectExact(
      KeepInTab.make({ key: "code-wrap:walk", value: "true" }),
      RefreshCodeLayout.make({ horizontal: undefined }),
    );
    story.resolve(KeepInTab, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
    assert.equal(story.model.wrap, true);

    story.send({ _tag: "PressedWrap" });
    story.resolve(ReadCodeWrap, {
      _tag: "CompletedReadCodeWrap",
      wrapped: true,
      horizontal: 0,
    });
    story.expectExact(
      KeepInTab.make({ key: "code-wrap:walk", value: "false" }),
      RefreshCodeLayout.make({ horizontal: 48 }),
    );
    story.resolve(KeepInTab, Component.noop);
    story.resolve(RefreshCodeLayout, Component.noop);
    assert.equal(story.model.wrap, false);
  }).pipe(Effect.scoped, Effect.runSync));

test("an excerpt docks notes at their source numbers, in gaps, and at the foot", () => {
  const lines = ["a", "  b", "c"].map((text) => [{ text, style: "" }]);
  const notes = [18, 11, 99, 14, 11, 5].map((at) => ({ at }));
  const { rows, foot, last } = rowsOf(lines, "10-11,20", notes);
  assert.deepEqual(
    rows.map((row) =>
      row.kind === "line"
        ? [row.from, row.indent, row.notes]
        : [`${row.from}-${row.to}`, row.notes],
    ),
    [
      [10, 0, []],
      [11, 2, [1, 4]],
      ["12-19", [3, 0]],
      [20, 0, []],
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

test("a block naming a language holds the page on a hidden marker until its colored lines load", () => {
  const s = Scene.start(Code, { ...props, language: "python" });
  s.expectMount(HoldPresentation({ host }));
  s.expect(Locator.tag("pre")).toBeAbsent();
  s.loaded("colored", [
    [
      { text: "def", style: "color: red" },
      { text: " f():", style: "" },
    ],
    [{ text: "    return 1", style: "" }],
  ]);
  s.expect(Locator.attr("data-lf-syn")).toHaveText("def");
  s.expect(Locator.attr("data-lf-line", "2")).toHaveText("return 1");
  s.expect(Locator.attr("hidden")).toBeAbsent();

  // A new source draws plain in the same block, holding the page, until its own
  // coloring loads.
  s.props({ ...props, language: "python", source: "x = 2" });
  s.expectMount(HoldPresentation({ host }));
  s.expect(Locator.attr("data-lf-line", "1")).toHaveText("x = 2");
  s.expect(Locator.attr("data-lf-syn")).toBeAbsent();
  s.loaded("colored", [
    [
      { text: "x", style: "color: blue" },
      { text: " = 2", style: "" },
    ],
  ]);
  s.expect(Locator.attr("data-lf-syn")).toHaveText("x");
  s.expect(Locator.attr("hidden")).toBeAbsent();
});

test("a block holds the page's wait from before its first draw commits until its coloring lands, and a failed coloring lets go and fails the block", async () => {
  /** @type {Map<string, PromiseWithResolvers<any>>} */
  const colorings = new Map();
  // The coloring's Layer builds only when the test says, so a Mount that started at
  // commit, which waits for it, would dispatch no wait until then.
  const built = Promise.withResolvers();
  const coloring = ColorCode.toLayer(
    Effect.promise(() => built.promise).pipe(
      Effect.as(({ source }) =>
        Effect.promise(() => {
          const loading = Promise.withResolvers();
          colorings.set(source, loading);
          return loading.promise;
        }),
      ),
    ),
  );
  defineWidget("lf-code-held", Component.provide(Code, coloring), {
    inputs: (element) => ({
      ...props,
      host: element,
      source: element.getAttribute("source") ?? "",
      language: "python",
    }),
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  for (const outcome of ["colored", "failed"]) {
    const block = document.createElement("lf-code-held");
    block.setAttribute("source", `${outcome} = 1`);
    /** @type {Promise<unknown>[]} */
    const waits = [];
    block.addEventListener("pending-task", (event) =>
      waits.push(/** @type {any} */ (event).complete),
    );
    document.body.append(block);
    assert.ok(waits.length > 0, "the first draw holds the page");
    // What the block shows as the page's wait lets go.
    const released = Promise.all(waits).then(() => ({
      colored: block.querySelector("[data-lf-syn]")?.textContent,
      rendered: block.classList.contains("lf-rendered"),
    }));
    built.resolve(undefined);
    await tick();
    assert.equal(block.classList.contains("lf-rendered"), false);
    const loading = colorings.get(`${outcome} = 1`);
    assert.ok(loading);
    if (outcome === "colored") {
      loading.resolve([
        [
          { text: "colored", style: "color: red" },
          { text: " = 1", style: "" },
        ],
      ]);
      assert.deepEqual(await released, { colored: "colored", rendered: true });
    } else {
      const failed = new Promise((resolve) =>
        block.addEventListener("error", (event) =>
          resolve(/** @type {ErrorEvent} */ (event).error.message),
        ),
      );
      loading.reject(new Error("no grammar"));
      assert.equal(await failed, "no grammar");
      assert.deepEqual(await released, { colored: undefined, rendered: false });
    }
    block.remove();
  }
});
