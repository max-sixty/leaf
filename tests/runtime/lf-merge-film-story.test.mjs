// The merge player holds a chapter or runs its clock without a browser or a
// simulation tied to a renderer. The browser tests cover the routes to each input.
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { sceneAt } from "../../examples/wt-merge.page/film.js";
import {
  MergeFilm,
  MergeMessage,
} from "../../examples/wt-merge.page/widgets/lf-merge-film.js";

const chapter = ({ run, time }) => sceneAt(run, time).chapter;
const story = (steps) =>
  Effect.gen(function* () {
    const host = document.createElement("div");
    const s = yield* Story.make(MergeFilm, { host, id: "film" });
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("a held chapter pauses the clock and play continues from that outcome", () =>
  story((s) => {
    assert.equal(chapter(s.model), "setup");
    s.send(MergeMessage.PressedPlay());
    s.send(MergeMessage.HeldChapter({ chapter: "rebase" }));
    assert.equal(chapter(s.model), "rebase");
    const held = s.model.time;
    s.send(MergeMessage.Ticked({ delta: 200 }));
    assert.equal(s.model.time, held);
    s.send(MergeMessage.PressedPlay());
    s.send(MergeMessage.Ticked({ delta: 1 }));
    assert.ok(s.model.time > held);
    s.send(MergeMessage.Ticked({ delta: 100_000 }));
    assert.equal(s.model.time, s.model.run.total);
    assert.equal(s.model.playing, false);
    s.send(MergeMessage.PressedPlay());
    assert.equal(s.model.time, 0);
    assert.equal(s.model.playing, true);
  }));

test("a flag re-plots the run while keeping the chapter on screen", () =>
  story((s) => {
    s.send(MergeMessage.HeldChapter({ chapter: "merge" }));
    assert.equal(chapter(s.model), "merge");
    s.send(MergeMessage.ChangedFlag({ key: "ff", enabled: false }));
    assert.equal(chapter(s.model), "merge");
    assert.equal(s.model.flags.ff, false);
    assert.equal(s.model.playing, false);
  }));
