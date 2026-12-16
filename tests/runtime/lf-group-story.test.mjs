import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { ComposeThread } from "/runtime/threads.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Commentable } from "../../packages/default/widgets/comment-mark.js";
import { Group } from "../../packages/default/widgets/lf-group.js";

const commentLocator = Locator.attr("aria-label", "Comment");

test("lf-group draws its Comment mark when live on the page and issues ComposeThread on press", () =>
  Effect.gen(function* () {
    const start = (extra = {}, commentable = true) =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(Group, {
          id: "ship-q",
          children: [],
          ...extra,
        });
        scene.shared(Commentable, commentable);
        scene.shared(ScopeBindings, {});
        scene.shared(AdvertisesKeys, true);
        return scene;
      });

    const live = yield* start();
    const buttons = live.all(commentLocator);
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].attrs["data-lf-bar"], "");
    live.click(commentLocator);
    live.expectExact(ComposeThread.make({})).resolve(ComposeThread, Component.noop);

    // Omitted offline / without page id, inside an exhibit, or in a thread message.
    assert.equal((yield* start({}, false)).all(commentLocator).length, 0);
    assert.equal((yield* start({ exhibit: true }, true)).all(commentLocator).length, 0);
    assert.equal(
      (yield* start({ surface: "message" }, true)).all(commentLocator).length,
      0,
    );
  }).pipe(Effect.scoped, Effect.runSync));
