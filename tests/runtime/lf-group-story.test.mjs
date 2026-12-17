import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TakeBack } from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Commentable } from "../../packages/default/widgets/comment-mark.js";
import {
  Group,
  GroupUndo,
  ReturnFocus,
} from "../../packages/default/widgets/lf-group.js";

const controlsLocator = Locator.className("lf-group-controls");
const commentLocator = Locator.attr("aria-label", "Comment");
const undoLocator = Locator.className("lf-group-undo");
const heading = { tag: "h2", key: "h2", attrs: {}, children: ["Ship?"] };
const hgroupHeading = {
  tag: "hgroup",
  key: "hg",
  attrs: {},
  children: [{ tag: "p", key: "kicker", attrs: {}, children: ["Decision"] }, heading],
};

test("lf-group draws its corner controls on live heading-led groups and issues ComposeThread / TakeBack", () =>
  Effect.gen(function* () {
    const start = (extra = {}, commentable = true, undo = null) =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(Group, {
          id: "ship-q",
          children: ["\n  ", heading],
          ...extra,
        });
        scene.shared(Commentable, commentable);
        scene.shared(GroupUndo, undo);
        scene.shared(ScopeBindings, {});
        scene.shared(AdvertisesKeys, true);
        return scene;
      });

    // At rest (no undoable action): only Comment sits inside `.lf-group-controls.lf-mark-bar`.
    const live = yield* start();
    const bars = live.all(controlsLocator);
    assert.equal(bars.length, 1);
    assert.ok(bars[0].attrs.class?.includes("lf-mark-bar"));
    assert.equal(bars[0].attrs["data-lf-bar"], "");
    assert.equal(bars[0].attrs["data-lf-joined"], "");
    assert.equal(live.all(commentLocator).length, 1);
    assert.equal(live.all(undoLocator).length, 0);
    live.click(commentLocator);
    live.expectExact(ComposeThread.make({})).resolve(ComposeThread, Component.noop);

    // When an undoable action stands in the group: Undo sits directly left of Comment
    // with the canonical undo label, and pressing it runs TakeBack({}) + ReturnFocus.
    const undoLabel = "Undo: Chose “Ship now”";
    const withUndo = yield* start({}, true, undoLabel);
    const undoButtons = withUndo.all(undoLocator);
    assert.equal(undoButtons.length, 1);
    assert.equal(undoButtons[0].attrs["aria-label"], undoLabel);
    assert.equal(withUndo.all(commentLocator).length, 1);
    withUndo.click(undoLocator);
    withUndo
      .expectExact(TakeBack.make({}), ReturnFocus.make({ id: "ship-q" }))
      .resolve(TakeBack, "admitted")
      .resolve(ReturnFocus, Component.noop);

    // Also drawn when opened by an `<hgroup>` containing a visible heading.
    const hgroupScene = yield* start(
      { children: ["\n  ", hgroupHeading] },
      true,
      undoLabel,
    );
    assert.equal(hgroupScene.all(commentLocator).length, 1);
    assert.equal(hgroupScene.all(undoLocator).length, 1);

    // Omitted offline / without page id, inside an exhibit, or in a thread message.
    assert.equal((yield* start({}, false, null)).all(controlsLocator).length, 0);
    assert.equal(
      (yield* start({ exhibit: true }, true, undoLabel)).all(controlsLocator).length,
      0,
    );
    assert.equal(
      (yield* start({ surface: "message" }, true, undoLabel)).all(controlsLocator)
        .length,
      0,
    );

    // Omitted when the group does not open with a visible heading, leaving the top-right
    // corner to its first child (nested `lf-group`, `<pre>`, prose, or hidden heading).
    for (const children of [
      [],
      [{ tag: "pre", key: "pre", attrs: {}, children: [] }],
      [{ tag: "lf-group", key: "inner", attrs: { id: "inner" }, children: [heading] }],
      ["Lead words ", heading],
      [{ ...heading, attrs: { hidden: "" } }],
      [
        {
          tag: "hgroup",
          key: "hg-empty",
          attrs: {},
          children: [{ tag: "p", key: "p", attrs: {}, children: ["Kicker"] }],
        },
      ],
    ]) {
      const scene = yield* start({ children }, true, undoLabel);
      assert.equal(scene.all(controlsLocator).length, 0);
      assert.equal(scene.all(undoLocator).length, 0);
    }
  }).pipe(Effect.scoped, Effect.runSync));
