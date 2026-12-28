/* The options group's update as a story (`Story`, effect/ui/testing): what a pick,
   an asked pick and Done ask of Leaf, and the fold the settled disclosure holds, with
   no page, element or Leaf behind them. The drawing on a page is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept, RecordAction, TakeBack } from "/runtime/effect-widget.js";
import {
  GroupPageFacts,
  Options,
  ReachField,
  StandOnQuestion,
  ReadUnsent,
  StandOnPick,
} from "../../packages/default/widgets/lf-options.js";

/** @param {string} id @param {string} label @param {string} [value] */
const optionNode = (id, label, value) => ({
  tag: "lf-option",
  key: id,
  attrs: { id, ...(value !== undefined ? { value } : {}) },
  children: [label],
});

/** @param {string[]} picked @param {object} [more] @param {string[]} [words] */
const reading = (picked, more = {}, words = []) => ({
  choose: {
    available: true,
    ...((picked.length || words.length) && { action: "choose" }),
    detail: { value: picked, ...(words.length && { words }) },
  },
  answer: { available: true },
  ...more,
});

const defaultChildren = [
  optionNode("ship", "Ship it"),
  optionNode("hold", "Hold it", "wait"),
];

/** @param {{ multiple?: boolean, settled?: boolean, exhibit?: boolean, state?: any, kept?: any }} given */
const makeProps = ({ multiple = false, settled = false, ...rest } = {}) => ({
  id: "ship-or-hold",
  attrs: {
    id: "ship-or-hold",
    ...(multiple ? { multiple: "" } : {}),
    ...(settled ? { settled: "" } : {}),
  },
  surface: "page",
  children: defaultChildren,
  state: reading([]),
  ...rest,
});

/** @param {object} given @param {(s: any) => void} story */
const tell = (given, story) =>
  Effect.gen(function* () {
    const { asking = false, ...rest } = /** @type {any} */ (given);
    const s = yield* Story.make(Options, makeProps(rest));
    s.shared(GroupPageFacts, {
      asking,
      changes: 0,
      refs: {},
      labels: { ship: "Ship it", hold: "Hold it" },
    });
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

/** @param {string[]} value @param {string} says @param {string[]} [words] @param {string} [attempt] */
const chose = (value, says, words, attempt) =>
  RecordAction.make({
    verb: "choose",
    detail: { value, ...(words && { words }) },
    says,
    ...(attempt && { attempt }),
  });

test("a pick in a group taking one replaces the pick in force", () =>
  tell({ state: reading(["ship"]) }, (s) => {
    s.send({ _tag: "Picked", id: "hold" })
      .expectExact(chose(["hold"], "Chose “Hold it”"))
      .resolve(RecordAction, Component.noop);
  }));

test("picking the one option in force again clears the pick", () =>
  tell({ state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(chose([], "Cleared selection"))
      .resolve(RecordAction, Component.noop),
  ));

test("picking the shown option while a single-choice question is asked answers with it", () =>
  tell({ asking: true, state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(chose(["ship"], "Chose “Ship it”"))
      .resolve(RecordAction, Component.noop),
  ));

test("a group taking several adds a pick after those in force, and drops one", () =>
  tell({ multiple: true, state: reading(["hold"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(chose(["hold", "ship"], "Chose “Ship it”"))
      .resolve(RecordAction, Component.noop),
  ));

test("dropping one of several names the option dropped", () =>
  tell({ multiple: true, state: reading(["hold", "ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(chose(["ship"], "Dropped “Hold it”"))
      .resolve(RecordAction, Component.noop),
  ));

const GROUP = "ship-or-hold";

test("words sent on a question taking one answer replace the pick, and a pick replaces the words", () => {
  tell({ state: reading(["ship"], {}, ["Neither"]) }, (s) =>
    s
      .send({ _tag: "Sent", text: "Ship half", attempt: "a".repeat(32) })
      .expectExact(
        chose([], "Answered “Ship half”", ["Ship half"], "a".repeat(32)),
        StandOnQuestion.make(),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(StandOnQuestion, Component.noop),
  );
  tell({ state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(StandOnPick.make({ id: "hold" }), chose(["hold"], "Chose “Hold it”"))
      .resolve(StandOnPick, Component.noop)
      .resolve(RecordAction, Component.noop),
  );
});

test("a press on the circle beside the field answers with the words in it, or reaches the empty field", () => {
  tell({}, (s) =>
    s
      .send({ _tag: "Sent", text: "Ship half" })
      .expectExact(
        chose([], "Answered “Ship half”", ["Ship half"]),
        StandOnQuestion.make(),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(StandOnQuestion, Component.noop),
  );
  tell({}, (s) =>
    s
      .send({ _tag: "Sent", text: "" })
      .expectExact(ReachField.make())
      .resolve(ReachField, Component.noop),
  );
});

test("words sent on a question taking several stand beside its picks and earlier words", () => {
  const state = reading(["ship"], {}, ["Ask Ana", "Ask Ben"]);
  tell({ multiple: true, state }, (s) =>
    s
      .send({ _tag: "Sent", text: "Ask Ana", attempt: "a".repeat(32) })
      .expectExact(
        chose(["ship"], "Answered “Ask Ana”", ["Ask Ben", "Ask Ana"], "a".repeat(32)),
        StandOnQuestion.make(),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(StandOnQuestion, Component.noop),
  );
  tell({ multiple: true, state }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(chose(["ship", "hold"], "Chose “Hold it”", ["Ask Ana", "Ask Ben"]))
      .resolve(RecordAction, Component.noop),
  );
});

test("a press on the user's own words takes them out of the answer", () =>
  tell({ multiple: true, state: reading(["ship"], {}, ["Ask Ana", "Ask Ben"]) }, (s) =>
    s
      .send({ _tag: "PressedOwn", index: 0 })
      .expectExact(
        chose(["ship"], "Took back “Ask Ana”", ["Ask Ben"]),
        ReachField.make(),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(ReachField, Component.noop),
  ));

test("a press on the user's own words while the question is asked again answers with them", () =>
  tell({ asking: true, state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "PressedOwn", index: 0 })
      .expectExact(chose([], "Answered “Ship half”", ["Ship half"]))
      .resolve(RecordAction, Component.noop),
  ));

test("a group that takes no pick now asks nothing", () => {
  tell({ exhibit: true }, (s) => s.send({ _tag: "Picked", id: "ship" }).expectNone());
  tell({ state: { ...reading([]), choose: { available: false } } }, (s) =>
    s.send({ _tag: "Picked", id: "ship" }).expectNone(),
  );
  tell({}, (s) => s.send({ _tag: "Picked", id: "nowhere" }).expectNone());
});

test("an asked pick takes the options answering with its value, in the asker's words", () => {
  tell({}, (s) =>
    s
      .send({ _tag: "Asked", value: "wait", words: "Wait a week" })
      .expectExact(chose(["hold"], "Wait a week"))
      .resolve(RecordAction, Component.noop),
  );
  tell({ state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Asked", value: "", words: "Clear" })
      .expectExact(chose([], "Clear"))
      .resolve(RecordAction, Component.noop),
  );
  tell({ state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "Asked", value: "wait", words: "Wait a week" })
      .expectExact(chose(["hold"], "Wait a week"))
      .resolve(RecordAction, Component.noop),
  );
});

test("Done marks the set answered, with the words left in the field, and a second press takes that answer back unless the picks have changed", () => {
  /** @param {string[]} value @param {string[]} [words] */
  const done = (value, words = []) =>
    RecordAction.make({
      verb: "answer",
      detail: { value, words },
      says: "Marked answered",
    });
  const read = ReadUnsent.make({ group: GROUP });
  tell({ multiple: true }, (s) =>
    s
      .send({ _tag: "PressedDone" })
      .expectExact(read)
      .resolve(ReadUnsent, { _tag: "Finished", text: "" })
      .expectExact(done([]))
      .resolve(RecordAction, Component.noop),
  );
  tell({ multiple: true, state: reading(["ship"], {}, ["Ask Ana"]) }, (s) =>
    s
      .send({ _tag: "PressedDone" })
      .expectExact(read)
      .resolve(ReadUnsent, { _tag: "Finished", text: "Ask Ben" })
      .expectExact(
        chose(["ship"], "Answered “Ask Ben”", ["Ask Ana", "Ask Ben"]),
        done(["ship"], ["Ask Ana", "Ask Ben"]),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop),
  );
  const sent = (/** @type {string[]} */ value) => ({
    answer: { action: "a1", undoable: true, available: true, detail: { value } },
  });
  tell({ multiple: true, state: reading(["ship", "hold"], sent(["ship"])) }, (s) =>
    s
      .send({ _tag: "PressedDone" })
      .expectExact(read)
      .resolve(ReadUnsent, { _tag: "Finished", text: "" })
      .expectExact(done(["ship", "hold"]))
      .resolve(RecordAction, Component.noop),
  );
  tell(
    {
      multiple: true,
      state: reading(["hold", "ship"], sent(["ship", "hold"])),
    },
    (s) =>
      s
        .send({ _tag: "PressedDone" })
        .expectExact(TakeBack.make({ verb: "answer" }))
        .resolve(TakeBack, Component.noop),
  );
  // The pick Done sent was refused, so no pick stands to differ from it.
  tell({ multiple: true, state: reading([], sent(["ship"])) }, (s) =>
    s
      .send({ _tag: "PressedDone" })
      .expectExact(TakeBack.make({ verb: "answer" }))
      .resolve(TakeBack, Component.noop),
  );
  tell(
    {
      multiple: true,
      state: reading([], { answer: { action: "a1", undoable: false } }),
    },
    (s) => s.send({ _tag: "PressedDone" }).expectNone(),
  );
});

// The tab keeps `settledOpen` via `Kept.set`.
test("the settled disclosure opens from where this tab left it, and holds each fold", () => {
  tell({ settled: true, kept: { settledOpen: true } }, (s) => {
    assert.equal(s.model.open, true);
    const keepClosed = Kept.set(
      { id: "ship-or-hold", name: "settledOpen", scope: undefined },
      false,
    );
    s.send({ _tag: "ToggledSettled" })
      .expectExact(keepClosed)
      .resolve(keepClosed, Component.noop);
    assert.equal(s.model.open, false);
  });
  tell({ settled: true }, (s) => {
    assert.equal(s.model.open, false);
    const keepOpen = Kept.set(
      { id: "ship-or-hold", name: "settledOpen", scope: undefined },
      true,
    );
    s.send({ _tag: "Revealed" })
      .expectExact(keepOpen)
      .resolve(keepOpen, Component.noop);
    assert.equal(s.model.open, true);
    // A reveal inside an open group leaves it as it stands.
    s.send({ _tag: "Revealed" }).expectNone();
  });
});

test("a digit names one option while any stands: one a revision brings takes the next, and options replaced whole start again", () =>
  tell({ multiple: true }, (s) => {
    // The author's options, the field and Done are numbered as the group mounts.
    assert.deepEqual(s.model.numbered, ["choose:ship", "choose:hold", "write", "done"]);
    s.send({ _tag: "Numbered", ids: ["choose:new", "choose:ship"] }).expectNone();
    assert.deepEqual(s.model.numbered, [
      "choose:ship",
      "choose:hold",
      "write",
      "done",
      "choose:new",
    ]);
    const replaced = ["choose:a", "choose:b", "write", "done"];
    s.send({ _tag: "Numbered", ids: replaced }).expectNone();
    assert.deepEqual(s.model.numbered, replaced);
  }));

test("the field's key puts the user in it", () =>
  tell({}, (s) => {
    s.send({ _tag: "ReachedField" })
      .expectExact(ReachField.make())
      .resolve(ReachField, Component.noop);
  }));
