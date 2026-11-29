// The merge player holds a chapter or runs its clock without a browser or a
// simulation tied to a renderer. The browser tests cover the routes to each input.
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { sceneAt } from "../../examples/wt-merge.page/film.js";
import {
  MergeFilm,
  MergeMessage,
  RevealOnPhone,
} from "../../examples/wt-merge.page/widgets/lf-merge-film.js";

const chapter = ({ run, time }) => sceneAt(run, time).chapter;
const story = (steps) =>
  Effect.gen(function* () {
    const s = yield* Story.make(MergeFilm, { id: "film" });
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("a held chapter pauses the clock and play continues from that outcome", () =>
  story((s) => {
    assert.equal(chapter(s.model), "setup");
    s.send(MergeMessage.HeldChapter({ chapter: "constructor" }));
    assert.equal(chapter(s.model), "setup");
    s.send(MergeMessage.PressedPlay());
    s.send(MergeMessage.HeldChapter({ chapter: "rebase" }))
      .expectExact(RevealOnPhone.make({ target: "film" }))
      .resolve(RevealOnPhone, Component.noop);
    assert.equal(chapter(s.model), "rebase");
    const held = s.model.time;
    s.send(MergeMessage.Ticked({ delta: 200 }));
    assert.equal(s.model.time, held);
    s.send(MergeMessage.PressedPlay());
    s.send(MergeMessage.Ticked({ delta: 1 }));
    assert.ok(s.model.time > held);
    const before = s.model.time;
    s.send(MergeMessage.Ticked({ delta: 100_000 }));
    assert.equal(s.model.time, before + 0.1);

    s.send(MergeMessage.Sought({ time: s.model.run.total - 0.05 }));
    s.send(MergeMessage.PressedPlay());
    s.send(MergeMessage.Ticked({ delta: 100 }));
    assert.equal(s.model.time, s.model.run.total);
    assert.equal(s.model.playing, false);
    s.send(MergeMessage.PressedPlay());
    assert.equal(s.model.time, 0);
    assert.equal(s.model.playing, true);
  }));

test("a flag re-plots the run while keeping the chapter on screen", () =>
  story((s) => {
    s.send(MergeMessage.HeldChapter({ chapter: "merge" }))
      .expectExact(RevealOnPhone.make({ target: "film" }))
      .resolve(RevealOnPhone, Component.noop);
    assert.equal(chapter(s.model), "merge");
    s.send(MergeMessage.ChangedFlag({ key: "ff", enabled: false }));
    assert.equal(chapter(s.model), "merge");
    assert.equal(s.model.flags.ff, false);
    assert.equal(s.model.playing, false);
  }));
