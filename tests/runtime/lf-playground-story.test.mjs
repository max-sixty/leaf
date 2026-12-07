/* The playground's update as stories (`Story`, effect/ui/testing): when its working
   configuration is recorded, what a tune from elsewhere replaces, and what the
   submission does, with no page behind it. The drawing, the author's form and the
   gestures on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  Playground,
  PlaygroundMessage as Message,
} from "../../packages/playground/widgets/lf-playground.js";

/** A text field named `name` whose authored value is `value`. */
const field = (name, value) => ({
  name,
  kind: "text",
  quoted: true,
  options: [],
  input: { name, value },
  initial: value,
});
const verbs = ({
  tune = null,
  choose = null,
  available = true,
  undoable = false,
} = {}) => ({
  tune: {
    action: tune && { id: "t" },
    value: tune && "tune",
    detail: tune ? { values: tune } : {},
    available,
  },
  choose: {
    action: choose && { id: "c" },
    value: choose && "choose",
    detail: choose ?? {},
    available,
    unavailable: null,
    undoable,
  },
});
const props = (state) => ({
  state,
  id: "settings",
  fields: [field("title", "Field note"), field("tone", "quiet")],
  presets: [],
  asides: [],
  stage: [],
  output: 0,
  pageSubmit: false,
  pageReset: false,
  initialEdited: {},
  initialSubmitLabel: "Use these settings",
  initialInstruction: "Build it.",
});

// Leaf delivers each recorded gesture, and a pause still running ends with the story.
const settle = (s) => {
  for (const { command } of [...s.pending])
    s.resolve(command, command.name.startsWith("leaf/") ? "admitted" : Component.noop);
};

/** @param {unknown} state @param {(s: any) => void} body */
const story = (state, body) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(state));
    body(s);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync);

const names = (s) => s.pending.map(({ command }) => command.name);
const command = (s, name) => {
  const pending = s.pending.find(({ command }) => command.name === name);
  assert.ok(pending, `expected ${name} among ${names(s)}`);
  return pending.command;
};

test("an edit is recorded once input pauses, as one tune of the whole configuration", () =>
  story(verbs(), (s) => {
    s.send(Message.Edited({ name: "title", value: "Ridge note" }));
    assert.deepEqual(s.model.unsent, ["title"]);
    s.resolve(command(s, "PlaygroundPause"), Message.Paused());
    assert.deepEqual(command(s, "leaf/RecordAction").args, {
      verb: "tune",
      detail: { values: { title: "Ridge note", tone: "quiet" } },
      says: "Changed the playground's settings",
    });
    assert.deepEqual(s.model.unsent, []);
  }));

test("a tune from elsewhere replaces only the fields this tab has no unrecorded edit in", () =>
  story(verbs(), (s) => {
    s.send(Message.Edited({ name: "title", value: "Typing" }));
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Other tab", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.values, { title: "Typing", tone: "bold" });
    assert.deepEqual(s.model.unsent, ["title"]);
  }));

test("an edit made while no tune can be recorded is recorded once one can", () =>
  story(verbs({ available: false }), (s) => {
    s.send(Message.Edited({ name: "tone", value: "bold" }));
    s.resolve(command(s, "PlaygroundPause"), Message.Paused());
    assert.ok(!names(s).includes("leaf/RecordAction"));
    assert.deepEqual(s.model.unsent, ["tone"]);
    s.props((current) => ({ ...current, state: verbs() }));
    s.send(Message.ReadTune());
    s.resolve(command(s, "PlaygroundPause"), Message.Paused());
    assert.equal(command(s, "leaf/RecordAction").args.verb, "tune");
  }));

test("a preset pressed while no tune can be recorded is recorded once one can", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, {
      ...props(verbs({ available: false })),
      presets: [{ place: 0, label: "Bold", settings: { tone: "bold" } }],
    });
    s.send(Message.PressedPreset({ index: 0 }));
    s.send(Message.Ended());
    assert.ok(!names(s).includes("leaf/RecordAction"));
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Field note", tone: "quiet" } }),
    }));
    s.send(Message.ReadTune());
    assert.equal(s.model.values.tone, "bold");
    s.resolve(command(s, "PlaygroundPause"), Message.Paused());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: { title: "Field note", tone: "bold" },
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("the submission withdraws the choice its values and instruction match", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(
    verbs({ choose: { values, instruction: "Build it." }, undoable: true }),
    (s) => {
      s.send(Message.Chose());
      assert.deepEqual(command(s, "leaf/TakeBack").args, { verb: "choose" });
      assert.ok(!names(s).includes("leaf/RecordAction"));
    },
  );
});

test("an edited configuration submits a replacement choice, recording its settings first", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(
    verbs({ choose: { values, instruction: "Build it." }, undoable: true }),
    (s) => {
      s.send(Message.Edited({ name: "tone", value: "bold" }));
      s.send(Message.Chose());
      const recorded = s.pending
        .filter(({ command }) => command.name === "leaf/RecordAction")
        .map(({ command }) => command.args.verb);
      assert.deepEqual(recorded, ["tune", "choose"]);
    },
  );
});

test("a slice joins with the value the log already holds for it", () =>
  story(
    verbs({ tune: { title: "Field note", tone: "quiet", scale: { size: 3 } } }),
    (s) => {
      assert.deepEqual(s.model.pending, { scale: { size: 3 } });
      s.send(
        Message.DeclaredSlices({
          slices: { scale: { default: { size: 1 }, editor: "scale-editor" } },
        }),
      );
      assert.deepEqual(s.model.values.scale, { size: 3 });
      assert.deepEqual(s.model.defaults.scale, { size: 1 });
      assert.deepEqual(s.model.pending, {});
    },
  ));

test("each edit a script sets holds, and setting the values held changes nothing", () =>
  story(verbs(), (s) => {
    s.send(
      Message.DeclaredSlices({
        slices: { filters: { default: "", editor: "editor" } },
      }),
    );
    s.send(Message.SetValues({ values: { filters: "n" } }));
    s.send(Message.SetValues({ values: { filters: "na" } }));
    assert.equal(s.model.values.filters, "na");
    const before = s.model;
    s.send(Message.SetValues({ values: s.model.values }));
    assert.equal(s.model, before);
  }));

test("a preset applies fields and declared slices in one tune step and refuses undeclared targets", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, {
      ...props(verbs()),
      output: null,
      initialInstruction: "",
      presets: [
        {
          place: 0,
          label: "Errors",
          settings: { tone: "bold", filters: { level: "error" } },
        },
      ],
    });
    // Before `filters` declares, pressing the preset refuses without mutating values.
    s.send(Message.PressedPreset({ index: 0 }));
    assert.equal(
      command(s, "PlaygroundRefusal").args.words,
      "preset Errors names no field or slice filters",
    );
    assert.equal(s.model.values.tone, "quiet");
    settle(s);

    // Declaring slices that still omit a preset's target refuses immediately on DeclaredSlices.
    s.send(Message.DeclaredSlices({ slices: {} }));
    assert.equal(
      command(s, "PlaygroundRefusal").args.words,
      "preset Errors names no field or slice filters",
    );
    settle(s);

    // Declaring the slice with `editor: null` lets the preset apply field + slice in one tune.
    s.send(
      Message.DeclaredSlices({
        slices: { filters: { default: { level: "info" }, editor: null } },
      }),
    );
    s.send(Message.PressedPreset({ index: 0 }));
    s.send(Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: {
        title: "Field note",
        tone: "bold",
        filters: { level: "error" },
      },
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("SettledSetup refuses unknown preset targets on field-only playgrounds and missing instructions", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, {
      ...props(verbs()),
      output: null,
      initialInstruction: "",
      presets: [{ place: 0, label: "Typo", settings: { cutoff: 10 } }],
    });
    s.send(Message.SettledSetup());
    const refusals = s.pending
      .filter(({ command }) => command.name === "PlaygroundRefusal")
      .map(({ command }) => command.args.words);
    assert.deepEqual(refusals, [
      "preset Typo names no field or slice cutoff",
      "lf-playground needs an <lf-playground-output> or playground.instruction",
    ]);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));
