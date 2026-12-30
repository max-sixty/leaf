import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import {
  SortFilm,
  SortMessage,
} from "../../examples/rust-sort.page/widgets/lf-sort-film.js";

const story = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(SortFilm, { id: "sort-film" }));
  }).pipe(Effect.scoped, Effect.runSync);

test("the sort clock uses the chosen speed, stops at the end and replays from the start", () =>
  story((s) => {
    s.send(SortMessage.ToggledPlay());
    s.send(SortMessage.ChangedSpeed());
    s.send(SortMessage.Ticked({ delta: 50 }));
    assert.deepEqual([s.model.time, s.model.speed, s.model.playing], [0.2, 4, true]);

    s.send(SortMessage.Ticked({ delta: s.model.film.total * 1000 }));
    assert.equal(s.model.time.toFixed(2), "0.60");
    assert.equal(s.model.playing, true);

    s.send(SortMessage.Scrubbed({ time: s.model.film.total - 0.02 }));
    s.send(SortMessage.ToggledPlay());
    s.send(SortMessage.Ticked({ delta: s.model.film.total * 1000 }));
    assert.deepEqual([s.model.time, s.model.playing], [s.model.film.total, false]);
    s.send(SortMessage.ToggledPlay());
    assert.deepEqual([s.model.time, s.model.playing], [0, true]);
  }));

test("following a comment holds its step on the exact input it described", () =>
  story((s) => {
    s.send(SortMessage.Shuffled());
    const recorded = s.model.film.steps[12];
    s.send(SortMessage.ChoseInput({ input: "nearly" }));
    s.send(SortMessage.ToggledPlay());

    s.send(SortMessage.Travelled({ id: 1, key: "moment:random:8:12" }));
    assert.deepEqual(
      [s.model.input, s.model.seed, s.model.time, s.model.playing, s.model.shown],
      [
        "random",
        8,
        recorded.start + recorded.dur - 0.01,
        false,
        { id: 1, at: "moment:random:8:12" },
      ],
    );
    assert.deepEqual(s.model.film.steps[12], recorded);
    s.send(SortMessage.Ticked({ delta: 100 }));
    assert.equal(s.model.time, recorded.start + recorded.dur - 0.01);
  }));
