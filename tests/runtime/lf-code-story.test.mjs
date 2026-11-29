import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  Code,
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
