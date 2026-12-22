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
  ReachAnother,
} from "../../packages/default/widgets/lf-options.js";

/** @param {string} id @param {string} label @param {string} [value] */
const optionNode = (id, label, value) => ({
  tag: "lf-option",
  key: id,
  attrs: { id, ...(value !== undefined ? { value } : {}) },
  children: [label],
});

/** @param {string[]} picked @param {object} [more] */
const reading = (picked, more = {}) => ({
  choose: { available: true, detail: { value: picked } },
  add: { available: true, units: {} },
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
    const { standing = null, ...rest } = /** @type {any} */ (given);
    const s = yield* Story.make(Options, makeProps(rest));
    s.shared(GroupPageFacts, {
      standing,
      first: false,
      changes: 0,
      refs: {},
      labels: { ship: "Ship it", hold: "Hold it" },
    });
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

/** @param {string[]} value @param {string} says */
const chose = (value, says) =>
  RecordAction.make({ verb: "choose", detail: { value }, says });

test("a pick in a group taking one replaces the pick in force", () =>
  tell({ state: reading(["ship"]) }, (s) => {
    s.send({ _tag: "Picked", id: "hold" })
      .expectExact(chose(["hold"], "Chose “Hold it”"))
      .resolve(RecordAction, Component.noop);
    // The add field's words remember the pick the user made beside them.
    assert.deepEqual(s.model.chose, ["hold"]);
  }));

test("picking the one option in force again clears the pick", () =>
  tell({ state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(chose([], "Cleared selection"))
      .resolve(RecordAction, Component.noop),
  ));

test("picking the shown option while a single-choice question is asked answers with it", () =>
  tell({ standing: "asked", state: reading(["ship"]) }, (s) =>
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

test("a pick of an option the user added names it by its words", () =>
  tell(
    {
      state: reading([], {
        add: {
          available: true,
          units: { "choice-option-1": { detail: { text: "Ship half" } } },
        },
      }),
    },
    (s) =>
      s
        .send({ _tag: "Picked", id: "choice-option-1" })
        .expectExact(chose(["choice-option-1"], "Chose “Ship half”"))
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
});

test("Done marks the set answered, and a second press takes that answer back", () => {
  tell({ multiple: true }, (s) =>
    s
      .send({ _tag: "PressedDone" })
      .expectExact(
        RecordAction.make({ verb: "answer", detail: {}, says: "Marked answered" }),
      )
      .resolve(RecordAction, Component.noop),
  );
  tell(
    {
      multiple: true,
      state: reading([], { answer: { action: "a1", undoable: true } }),
    },
    (s) =>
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

test("a digit names an option for good: one added later takes the next, and keeps it", () =>
  tell({ multiple: true }, (s) => {
    // The author's options, another option and Done are numbered as the group mounts.
    assert.deepEqual(s.model.numbered, ["choose:ship", "choose:hold", "write", "done"]);
    s.send({ _tag: "Numbered", ids: ["choose:added-1", "choose:ship"] }).expectNone();
    assert.deepEqual(s.model.numbered, [
      "choose:ship",
      "choose:hold",
      "write",
      "done",
      "choose:added-1",
    ]);
  }));

test("the key for another option puts the user in the add field", () =>
  tell({}, (s) => {
    s.send({ _tag: "ReachedAnother" })
      .expectExact(ReachAnother.make())
      .resolve(ReachAnother, Component.noop);
  }));
