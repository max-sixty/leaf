/* The options group's update and state rendering (`Story`, `HtmlPlay`, effect/ui/testing):
   what a pick, an asked pick, own words, and Done ask of Leaf, the fold the settled
   disclosure holds, Done's pressed state, and single-vs-multiple choice output. Layout,
   focus, and browser gestures live in the browser suite. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { Component, Effect, Html, HtmlCommand, Schema } from "/vendor/effect-ui.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { Draft, Focus, Leaf, RecordAction, UndoAction } from "/runtime/leaf.js";
import {
  GroupPageFacts,
  Options,
  OptionsKept,
  OptionsRoot,
  StandOnPick,
  WriteCell,
} from "../../packages/default/widgets/lf-options.js";
import { playTest } from "./effect-test.mjs";

/** @param {string} id @param {string} label @param {string} [value] @param {Record<string, string>} [extra] */
const optionNode = (id, label, value, extra = {}) => ({
  tag: "lf-option",
  key: id,
  attrs: { id, ...(value !== undefined ? { value } : {}), ...extra },
  children: [label],
});

/** @param {string[] | null} value @param {string[]} [words] */
const picks = (value, words = []) => ({
  value,
  ...(words.length && { words }),
});
/** What the user has picked: `verb` names the act that holds it, `choose` for an answer
 * and `mark` for a pick in a group taking several, before Done sends it.
 * @param {string[]} picked @param {object} [more] @param {string[]} [words]
 * @param {"choose" | "mark"} [verb] */
const reading = (picked, more = {}, words = [], verb = "choose") => {
  const acted = picked.length || words.length;
  return {
    choose: { available: true },
    mark: { available: true },
    ...(acted && {
      [verb]: { available: true, action: verb, detail: picks(picked, words) },
    }),
    ...more,
  };
};
/** @param {string[]} picked @param {string[]} [words] @param {object} [more] */
const marked = (picked, words = [], more = {}) => reading(picked, more, words, "mark");

const defaultChildren = [
  optionNode("ship", "Ship it"),
  optionNode("hold", "Hold it", "wait"),
];

/** @param {{ multiple?: boolean, settled?: boolean, readonly?: boolean, state?: any }} given */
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

/** @param {object} given @param {(s: any, props: any) => void} story */
const tell = (given, story) =>
  Effect.gen(function* () {
    const {
      asking = false,
      unsent = null,
      settledOpen = false,
      ...rest
    } = /** @type {any} */ (given);
    const props = makeProps(rest);
    const s = yield* Story.make(Options, props);
    s.shared(GroupPageFacts, {
      asking,
      changes: 0,
      refs: {},
      labels: { ship: "Ship it", hold: "Hold it" },
    });
    s.shared(Draft, unsent);
    s.shared(OptionsKept, settledOpen);
    story(s, props);
  }).pipe(Effect.scoped, Effect.runSync);

const reachField = [
  Focus.make({ ref: WriteCell, selector: "leaf-text", cause: "move" }),
  HtmlCommand.scrollIntoView(WriteCell, noop, { block: "nearest" }),
];
const standOnQuestion = Focus.make({ ref: OptionsRoot, cause: "return" });

/** @param {string} verb */
const records =
  (verb) =>
  /** @param {string[] | null} value @param {string} summary @param {string[]} [words]
   * @param {string} [attempt] */
  (value, summary, words, attempt) =>
    RecordAction.make({
      verb,
      detail: { value, ...(words && { words }) },
      summary,
      ...(attempt && { attempt }),
    });
// An answer summarizes itself, as Questions then shows it, and a mark what it changed.
const chose = records("choose");
const marks = records("mark");
const cleared = (summary = "Cleared selection") => chose(null, summary);

test("a pick in a group taking one replaces the pick in force", () =>
  tell({ state: reading(["ship"]) }, (s) => {
    s.send({ _tag: "Picked", id: "hold" })
      .expectExact(chose(["hold"], "Hold it"))
      .resolve(RecordAction, Component.noop);
  }));

test("picking the one option in force again clears the answer", () =>
  tell({ state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(cleared())
      .resolve(RecordAction, Component.noop),
  ));

test("picking the shown option while a single-choice question is asked answers with it", () =>
  tell({ asking: true, state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(chose(["ship"], "Ship it"))
      .resolve(RecordAction, Component.noop),
  ));

test("a group taking several adds a pick after those in force, and drops one", () =>
  tell({ multiple: true, state: marked(["hold"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "ship" })
      .expectExact(marks(["hold", "ship"], "Chose “Ship it”"))
      .resolve(RecordAction, Component.noop),
  ));

test("dropping one of several names the option dropped", () =>
  tell({ multiple: true, state: marked(["hold", "ship"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(marks(["ship"], "Dropped “Hold it”"))
      .resolve(RecordAction, Component.noop),
  ));

test("words sent on a question taking one answer replace the pick, and a pick replaces the words", () => {
  tell(
    {
      state: reading(["ship"], {}, ["Neither"]),
      unsent: { text: "Ship half", attempt: "a".repeat(32) },
    },
    (s) =>
      s
        .send({ _tag: "Sent" })
        .expectExact(
          chose([], "Ship half", ["Ship half"], "a".repeat(32)),
          standOnQuestion,
        )
        .resolve(RecordAction, Component.noop)
        .resolve(Focus, Component.noop),
  );
  tell({ state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(StandOnPick.make({ id: "hold" }), chose(["hold"], "Hold it"))
      .resolve(StandOnPick, Component.noop)
      .resolve(RecordAction, Component.noop),
  );
});

test("a press on the circle beside the field answers with the words in it, or reaches the empty field", () => {
  tell({ unsent: { text: "Ship half" } }, (s) =>
    s
      .send({ _tag: "Sent" })
      .expectExact(chose([], "Ship half", ["Ship half"]), standOnQuestion)
      .resolve(RecordAction, Component.noop)
      .resolve(Focus, Component.noop),
  );
  tell({}, (s) =>
    s
      .send({ _tag: "Sent" })
      .expectExact(...reachField)
      .resolve(Focus, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true }),
  );
});

test("words sent on a question taking several stand beside its picks and earlier words", () => {
  const state = marked(["ship"], ["Ask Ana", "Ask Ben"]);
  tell(
    { multiple: true, state, unsent: { text: "Ask Ana", attempt: "a".repeat(32) } },
    (s) =>
      s
        .send({ _tag: "Sent" })
        .expectExact(
          marks(["ship"], "Added “Ask Ana”", ["Ask Ben", "Ask Ana"], "a".repeat(32)),
          ...reachField,
        )
        .resolve(RecordAction, Component.noop)
        .resolve(Focus, Component.noop)
        .resolve(HtmlCommand.ScrollIntoView, { found: true }),
  );
  tell({ multiple: true, state }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(marks(["ship", "hold"], "Chose “Hold it”", ["Ask Ana", "Ask Ben"]))
      .resolve(RecordAction, Component.noop),
  );
});

test("a press on the user's own words takes them out of the answer", () =>
  tell({ multiple: true, state: marked(["ship"], ["Ask Ana", "Ask Ben"]) }, (s) =>
    s
      .send({ _tag: "PressedOwn", index: 0 })
      .expectExact(marks(["ship"], "Took back “Ask Ana”", ["Ask Ben"]), ...reachField)
      .resolve(RecordAction, Component.noop)
      .resolve(Focus, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true }),
  ));

test("a press on the user's own words that answer a question clears the answer", () =>
  tell({ state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "PressedOwn", index: 0 })
      .expectExact(cleared("Took back “Ship half”"), ...reachField)
      .resolve(RecordAction, Component.noop)
      .resolve(Focus, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true }),
  ));

// What the press logs is what Questions shows as the answer (`questionEnding`): the
// options in the group's order, and the user's own words as their row shows them.
test("an answer says its picks in the group's order, then the user's words as they are drawn", () => {
  tell(
    {
      multiple: true,
      state: marked(["hold", "ship"], ["or **never**", "---"]),
    },
    (s) =>
      s
        .send({ _tag: "PressedDone" })
        .expectExact(
          chose(["hold", "ship"], "Ship it, Hold it, or never, ---", [
            "or **never**",
            "---",
          ]),
        )
        .resolve(RecordAction, Component.noop),
  );
});

test("a press on the user's own words while the question is asked again answers with them", () =>
  tell({ asking: true, state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "PressedOwn", index: 0 })
      .expectExact(chose([], "Ship half", ["Ship half"]))
      .resolve(RecordAction, Component.noop),
  ));

test("a group that takes no pick now asks nothing", () => {
  tell({ readonly: true }, (s) => s.send({ _tag: "Picked", id: "ship" }).expectNone());
  tell({ state: { choose: { available: false }, mark: { available: false } } }, (s) =>
    s.send({ _tag: "Picked", id: "ship" }).expectNone(),
  );
  tell({}, (s) => s.send({ _tag: "Picked", id: "nowhere" }).expectNone());
});

test("an asked pick answers with the option holding its value, and an empty one clears the answer in the asker's words", () => {
  tell({}, (s) =>
    s
      .send({ _tag: "Asked", value: "wait", words: "Wait a week" })
      .expectExact(chose(["hold"], "Hold it"))
      .resolve(RecordAction, Component.noop),
  );
  tell({ state: reading(["ship"]) }, (s) =>
    s
      .send({ _tag: "Asked", value: "", words: "Clear" })
      .expectExact(cleared("Clear"))
      .resolve(RecordAction, Component.noop),
  );
  tell({ state: reading([], {}, ["Ship half"]) }, (s) =>
    s
      .send({ _tag: "Asked", value: "wait", words: "Wait a week" })
      .expectExact(chose(["hold"], "Hold it"))
      .resolve(RecordAction, Component.noop),
  );
  // A value two options share does not say which to pick, so `--choose` ignores it.
  tell(
    {
      children: [optionNode("now", "Now", "next"), optionNode("soon", "Soon", "next")],
    },
    (s) => s.send({ _tag: "Asked", value: "next", words: "Next" }).expectNone(),
  );
});

/** Presses Done, with `text` left in the field, and tells what it records.
 * @param {any} s @param {string} [text] */
const finish = (s, text = "") => {
  s.shared(Draft, text ? { text, attempt: "a1", payload: undefined } : null);
  return s.send({ _tag: "PressedDone" });
};

test("Done answers with every pick marked, and with the words left in the field", () => {
  // An empty set is an answer too.
  tell({ multiple: true }, (s) =>
    finish(s)
      .expectExact(chose([], "No options selected"))
      .resolve(RecordAction, Component.noop),
  );
  tell({ multiple: true, state: marked(["ship"], ["Ask Ana"]) }, (s) =>
    finish(s, "Ask Ben")
      .expectExact(
        marks(["ship"], "Added “Ask Ben”", ["Ask Ana", "Ask Ben"], "a1"),
        chose(["ship"], "Ship it, Ask Ana, Ask Ben", ["Ask Ana", "Ask Ben"]),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop),
  );
});

// The answer Done sent, as the state holds it.
const sent = (/** @type {string[]} */ value) => ({
  choose: { action: "choose", available: true, detail: { value } },
});
const takenBack = {
  choose: { action: "choose", available: true, detail: { value: null } },
};

test("a second press on Done leaves the answer while the picks are what it sent", () => {
  for (const state of [
    marked(["hold", "ship"], [], sent(["ship", "hold"])),
    reading([], sent(["ship"])),
  ])
    tell({ multiple: true, state }, (s) => finish(s).expectNone());
  // Words left in the field since are sent rather than passed over.
  tell({ multiple: true, state: marked(["ship"], [], sent(["ship"])) }, (s) =>
    finish(s, "Ask Ben")
      .expectExact(
        cleared("Took back the answer"),
        marks(["ship"], "Added “Ask Ben”", ["Ask Ben"], "a1"),
        chose(["ship"], "Ship it, Ask Ben", ["Ask Ben"]),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop),
  );
});

test("a pick changed after Done takes the answer back, once", () => {
  tell({ multiple: true, state: marked(["ship"], [], sent(["ship"])) }, (s) => {
    s.send({ _tag: "Picked", id: "hold" })
      .expectExact(
        cleared("Took back the answer"),
        marks(["ship", "hold"], "Chose “Hold it”"),
      )
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop);
    // The double-click that pick began was for a word, so its answer stands again.
    s.send({ _tag: "ReachedForWords" })
      .expectExact(
        UndoAction.make({ verb: "mark" }),
        UndoAction.make({ verb: "choose" }),
      )
      .resolve(UndoAction, Component.noop)
      .resolve(UndoAction, Component.noop);
  });
  tell({ multiple: true, state: marked(["ship", "hold"], [], takenBack) }, (s) =>
    s
      .send({ _tag: "Picked", id: "hold" })
      .expectExact(marks(["ship"], "Dropped “Hold it”"))
      .resolve(RecordAction, Component.noop),
  );
});

test("Done answers again with the picks the user left when a revision asks the question again", () =>
  tell({ asking: true, multiple: true, state: reading([], sent(["ship"])) }, (s) =>
    finish(s)
      .expectExact(chose(["ship"], "Ship it"))
      .resolve(RecordAction, Component.noop),
  ));

// The tab keeps `settledOpen` via `OptionsKept`.
test("the settled disclosure opens from where this tab left it, and holds each fold", () => {
  tell({ settled: true, settledOpen: true }, (s, props) => {
    const keepClosed = OptionsKept.set(props, false);
    s.send({ _tag: "ToggledSettled" })
      .expectExact(keepClosed)
      .resolve(keepClosed, Component.noop);
  });
  tell({ settled: true }, (s, props) => {
    const keepOpen = OptionsKept.set(props, true);
    s.send({ _tag: "Revealed" })
      .expectExact(keepOpen)
      .resolve(keepOpen, Component.noop);
    s.shared(OptionsKept, true);
    // A reveal inside an open group leaves it as it stands.
    s.send({ _tag: "Revealed" }).expectNone();
  });
});

test("the field's key puts the user in it", () =>
  tell({}, (s) => {
    s.send({ _tag: "ReachedField" })
      .expectExact(...reachField)
      .resolve(Focus, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
  }));

test("Options draws Done pressed state and reports one choice or none", () => {
  const LeafScope = Html.component({
    name: "OptionsLeafScope",
    model: Schema.Null,
    message: Schema.Struct({
      _tag: Schema.Literal("Collected"),
      reports: Schema.Array(Schema.Any),
    }),
    events: Schema.Struct({
      _tag: Schema.Literal("Collected"),
      reports: Schema.Array(Schema.Any),
    }),
    shares: {
      key: Leaf,
      schema: Schema.Any,
      value: () => null,
      collects: {
        schema: Schema.Any,
        onChange: (reports) => ({ _tag: "Collected", reports }),
      },
    },
  }).make({
    init: () => null,
    update: ($, msg) => $.emit(msg),
    parts: () => ({}),
  });

  const Harness = Html.component({
    name: "OptionsHarness",
    props: Schema.Struct({
      attrs: Schema.Record(Schema.String, Schema.String),
      state: Schema.Any,
    }),
    model: Schema.Struct({
      attrs: Schema.Record(Schema.String, Schema.String),
      state: Schema.Any,
      choice: Schema.Any,
    }),
    message: Schema.Union([
      Schema.Struct({ _tag: Schema.Literal("Got"), choice: Schema.Any }),
      Schema.Struct({
        _tag: Schema.Literal("Set"),
        attrs: Schema.Record(Schema.String, Schema.String),
        state: Schema.Any,
      }),
    ]),
  }).make({
    init: ({ props }) => ({ attrs: props.attrs, state: props.state, choice: null }),
    update: ($, msg) =>
      msg._tag === "Got"
        ? $.evolve({ choice: () => msg.choice })
        : $.evolve({ attrs: () => msg.attrs, state: () => msg.state }),
    view: (h, model) =>
      LeafScope(h, {
        key: "scope",
        onEmit: ({ reports }) => ({
          _tag: "Got",
          choice:
            reports.find((report) => report.outputs && "choice" in report.outputs)
              ?.outputs.choice ?? null,
        }),
        view: () =>
          Options(h, {
            key: "opts",
            props: makeProps({
              attrs: model.attrs,
              children: [
                optionNode("ship", "Ship it", "next"),
                optionNode("hold", "Hold it", "later"),
              ],
              state: model.state,
            }),
          }),
      }),
  });

  return playTest(
    Harness,
    {
      attrs: { id: "ship-or-hold", multiple: "", "no-other": "" },
      state: marked(["ship"]),
    },
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        // Done aria-pressed tracks whether the sent answer matches the marked picks,
        // and choice output carries the unique value when one option is picked.
        const done = Locator.attr("class", /\blf-done\b/);
        yield* play.expect(done).toHaveAttribute("aria-pressed", "false");
        assert.equal(play.root.model().choice?.value, "next");

        play.root.send({
          _tag: "Set",
          attrs: { id: "ship-or-hold", multiple: "", "no-other": "" },
          state: marked(["ship"], [], sent(["ship"])),
        });
        yield* TestHost.settle;
        yield* play.expect(done).toHaveAttribute("aria-pressed", "true");

        // Picking a second option with a different value clears the sent answer and
        // reports "" as the choice value (placing any bound board card in undecided).
        play.root.send({
          _tag: "Set",
          attrs: { id: "ship-or-hold", multiple: "", "no-other": "" },
          state: marked(["ship", "hold"], [], takenBack),
        });
        yield* TestHost.settle;
        yield* play.expect(done).toHaveAttribute("aria-pressed", "false");
        assert.equal(play.root.model().choice?.value, "");
      }),
  );
});

test("a settled group names its authored selected option when prior picks are invalidated and withholds options until opened", () =>
  playTest(
    Options,
    makeProps({
      attrs: { id: "ship-or-hold", settled: "", "no-other": "" },
      children: [
        optionNode("c-pg", "Postgres", undefined, { label: "Postgres", selected: "" }),
        optionNode("c-redis", "Redis", undefined, { label: "Redis", invalidated: "" }),
      ],
      state: reading([]),
    }),
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        const row = Locator.className("lf-settled");
        yield* play.expect(row).toHaveText("Settled: Postgres");
        yield* play.expect(row).toHaveAttribute("aria-expanded", "false");
        yield* play
          .expect(Locator.attr("id", "c-pg"))
          .toHaveAttribute("hidden", "until-found");
        yield* play.expect(Locator.attr("id", "c-pg")).toHaveAttribute("selected", "");

        yield* play.click(row);
        yield* TestHost.settle;
        yield* play.expect(row).toHaveAttribute("aria-expanded", "true");
        yield* play.expect(Locator.attr("id", "c-pg")).toHaveAttribute("hidden", false);
      }),
  ));

test("Story.explore: Options pick, undo-reopen, Done, own-words, and settled disclosure invariants", () => {
  const multipleProps = makeProps({
    multiple: true,
    settled: true,
    state: marked(["ship"], ["Ask Ana"], sent(["ship"])),
  });
  const keptCmd = { name: OptionsKept.set(multipleProps, true).name };
  for (const settledOpen of [false, true]) {
    const multiple = Story.explore(Options, multipleProps, {
      shared: [
        [
          GroupPageFacts,
          {
            asking: false,
            changes: 0,
            refs: {},
            labels: { ship: "Ship it", hold: "Hold it" },
          },
        ],
        [Draft, { text: "Ask Ben", attempt: "a1", payload: undefined }],
        [OptionsKept, settledOpen],
      ],
      messages: [
        { _tag: "Picked", id: "hold" },
        { _tag: "Picked", id: "ship" },
        { _tag: "ReachedForWords" },
        { _tag: "PressedOwn", index: 0 },
        { _tag: "Sent" },
        { _tag: "PressedDone" },
        { _tag: "ToggledSettled" },
        { _tag: "Revealed" },
      ],
      commands: [
        [RecordAction, { success: () => [Component.noop] }],
        [UndoAction, { success: () => [Component.noop] }],
        [Focus, { success: () => [Component.noop] }],
        [HtmlCommand.ScrollIntoView, { success: () => [{ found: true }] }],
        [StandOnPick, { success: () => [Component.noop] }],
        [keptCmd, { success: () => [Component.noop] }],
      ],
      transition: ({ message, after }) => {
        // Picked on an already-answered multiple group marks reopened so a
        // double-click ReachedForWords undoes both mark and choose.
        if (message._tag === "Picked") {
          assert.equal(after.reopened, true);
        }
      },
      invariant: ({ model, pending }) => {
        for (const { command } of pending) {
          if (command.name !== keptCmd.name) continue;
          // Any OptionsKept update flips away from the current settledOpen reading.
          assert.equal(command.args.value, !settledOpen);
        }
        const undos = pending
          .filter((p) => p.command.name === UndoAction.key)
          .map((p) => p.command.args.verb);
        // In multiple mode, choose is never undone before a prior pick reopened Done's answer.
        if (undos.includes("choose")) {
          assert.equal(
            model.reopened,
            true,
            "choose is undone only after a pick reopened a Done answer",
          );
        }
      },
      depth: 3,
    });
    assert.ok(
      multiple.states > 10,
      `explored ${multiple.states} multiple-options states (settledOpen=${settledOpen})`,
    );
  }
  // Revealed never closes an already-open settled disclosure.
  Story.explore(Options, multipleProps, {
    shared: [
      [
        GroupPageFacts,
        {
          asking: false,
          changes: 0,
          refs: {},
          labels: { ship: "Ship it", hold: "Hold it" },
        },
      ],
      [Draft, { text: "Ask Ben", attempt: "a1", payload: undefined }],
      [OptionsKept, true],
    ],
    messages: [{ _tag: "Revealed" }],
    invariant: ({ pending }) => {
      assert.deepEqual(pending, []);
    },
    depth: 2,
  });

  // Single-choice from either an existing own-words answer or an existing pick: picks and
  // own words stay mutually exclusive and never emit `mark`.
  for (const state of [reading([], {}, ["Existing"]), reading(["ship"])]) {
    const single = Story.explore(Options, makeProps({ state }), {
      shared: [
        [
          GroupPageFacts,
          {
            asking: true,
            changes: 0,
            refs: {},
            labels: { ship: "Ship it", hold: "Hold it" },
          },
        ],
        [Draft, { text: "Custom", attempt: "a2", payload: undefined }],
        [OptionsKept, false],
      ],
      messages: [
        { _tag: "Picked", id: "ship" },
        { _tag: "Picked", id: "hold" },
        { _tag: "Sent" },
        { _tag: "PressedOwn", index: 0 },
        { _tag: "Asked", value: "wait", words: "Wait" },
        { _tag: "Asked", value: "", words: "Clear" },
        { _tag: "ReachedForWords" },
      ],
      commands: [
        [RecordAction, { success: () => [Component.noop] }],
        [UndoAction, { success: () => [Component.noop] }],
        [Focus, { success: () => [Component.noop] }],
        [HtmlCommand.ScrollIntoView, { success: () => [{ found: true }] }],
        [StandOnPick, { success: () => [Component.noop] }],
      ],
      invariant: ({ pending }) => {
        for (const { command } of pending) {
          if (command.name !== RecordAction.key) continue;
          assert.equal(command.args.verb, "choose");
          const { value, words } = command.args.detail;
          assert.equal(
            Boolean(value?.length && words?.length),
            false,
            "single-choice pick and own words are mutually exclusive",
          );
        }
      },
      depth: 2,
    });
    assert.ok(single.states > 5, `explored ${single.states} single-options states`);
  }

  // Unavailable or readonly options never record any action across any message interleaving.
  const locked = Story.explore(
    Options,
    makeProps({
      readonly: true,
      state: {
        ...reading(["ship"]),
        choose: { ...reading(["ship"]).choose, available: false },
        mark: { available: false },
      },
    }),
    {
      shared: [
        [
          GroupPageFacts,
          {
            asking: false,
            changes: 0,
            refs: {},
            labels: { ship: "Ship it", hold: "Hold it" },
          },
        ],
        [Draft, { text: "Blocked", attempt: "a3", payload: undefined }],
        [OptionsKept, false],
      ],
      messages: [
        { _tag: "Picked", id: "ship" },
        { _tag: "Sent" },
        { _tag: "PressedOwn", index: 0 },
        { _tag: "PressedDone" },
        { _tag: "Asked", value: "wait", words: "Wait" },
      ],
      invariant: ({ pending }) => {
        assert.deepEqual(pending, []);
      },
      depth: 3,
    },
  );
  assert.equal(locked.closed, true);
});
