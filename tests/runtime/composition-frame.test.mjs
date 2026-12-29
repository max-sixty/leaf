/* The composition box's frame (records/field-frame.js): what its presses
   ask of its owner and where the pointer stands as to Send, as a story, and what it
   draws from its props, as a scene, with no editor, draft or page behind it; and the
   placeholder the box draws in its editor, as a scene. The field's readings of its
   draft and its shelf are comment-field.test.mjs's, and the frame on a page the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { ArmSend, BoxHint, CompositionFrame } from "/runtime/records/field-frame.js";

// The keys of the box's words, which the scenes never read.
const boxKeys = {
  box: { scope: "box", title: "In a text box", stands: "around", rows: [] },
  leaves: false,
};
const send = {
  label: "Comment",
  action: "send",
  className: "",
  tone: "user",
  disabled: false,
  hidden: false,
  empty: false,
  keys: "Enter",
  binding: "Enter",
  line: "",
  composing: false,
};
const props = {
  send,
  words: true,
  hint: "",
  shelf: "over",
  dictation: null,
  error: null,
  alternate: null,
  keys: boxKeys,
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(CompositionFrame, props));
  }).pipe(Effect.scoped, Effect.runSync);

/** @template T @param {object} given @param {(s: any) => T} read @returns {T} */
const scene = (given, read, { advertises = true, onFrame = {} } = {}) =>
  Effect.gen(function* () {
    const s = yield* Scene.make(CompositionFrame, { ...props, ...given });
    s.shared(AdvertisesKeys, advertises);
    s.shared(ScopeBindings, onFrame);
    if (given.send !== null) s.expectMount(ArmSend({}));
    return read(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("each press asks the owner for what it names, and Send arms as the pointer rests", () =>
  story((s) => {
    s.send({ _tag: "PressedSend" }).emitted({
      _tag: "RequestedSend",
      alternate: false,
    });
    s.send({ _tag: "PressedAlternate" }).emitted({
      _tag: "RequestedSend",
      alternate: true,
    });
    s.send({ _tag: "PressedCover" }).emitted({ _tag: "RequestedUncover" });
    s.send({ _tag: "PointedSend" });
    assert.equal(s.model.send, "pointed");
    s.send({ _tag: "ArmedSend" });
    assert.equal(s.model.send, "armed");
    s.send({ _tag: "LeftSend" });
    assert.equal(s.model.send, "away");
  }));

test("a press on the microphone asks for a dictation only while it stands and would act", () => {
  const mic = {
    phase: "idle",
    failure: null,
    status: "",
    hidden: false,
    disabled: false,
  };
  for (const [dictation, asks] of [
    [null, false],
    [{ ...mic, hidden: true }, false],
    [{ ...mic, disabled: true }, false],
    [mic, true],
  ])
    Effect.gen(function* () {
      const s = yield* Story.make(CompositionFrame, { ...props, dictation });
      const pressed = s.send({ _tag: "PressedDictate" });
      if (asks) pressed.emitted({ _tag: "RequestedDictate" });
    }).pipe(Effect.scoped, Effect.runSync);
});

test("an empty box offering dictation stands the microphone in Send's place", () =>
  scene(
    {
      words: false,
      send: { ...send, hidden: true, empty: true, disabled: true },
      dictation: {
        phase: "idle",
        failure: null,
        status: "",
        hidden: false,
        disabled: false,
      },
    },
    (s) => {
      const field = s.get(Locator.className("lf-compose-field"));
      assert.equal(field.attrs?.["data-lf-words"], undefined);
      const submit = s.get(Locator.className("lf-compose-submit"));
      assert.equal(submit.attrs?.hidden, "");
      assert.equal(submit.attrs?.["aria-disabled"], "true");
      const mic = s.get(Locator.className("lf-compose-dictate"));
      assert.equal(mic.attrs?.hidden, undefined);
      assert.equal(mic.attrs?.["aria-pressed"], "false");
      assert.equal(mic.attrs?.["aria-label"], "Dictate");
    },
  ));

test("the frame's corner says the key that enters the box from where the user is, where keys are shown", () => {
  const corner = (hint, reads) =>
    scene(
      { hint },
      (s) => Locator.textOf(s.get(Locator.className("lf-compose-key"))),
      reads,
    );
  const onFrame = { "text.enter": ["Enter"] };
  assert.equal(corner("c"), "c");
  assert.equal(corner("", { onFrame }), "⏎");
  assert.equal(corner("c", { onFrame, advertises: false }), "");
});

test("an error stands on its cover, and a press on the cover asks to lift it", () =>
  scene({ error: "Read these words again" }, (s) => {
    const cover = s.get(Locator.className("lf-compose-error"));
    assert.equal(cover.attrs?.hidden, undefined);
    assert.equal(Locator.textOf(cover), "Read these words again");
    s.fire(Locator.className("lf-compose-error"), "pointerdown").emitted({
      _tag: "RequestedUncover",
    });
  }));

/** @param {object} given @param {(s: any) => void} read */
const hint = (given, read) =>
  Effect.gen(function* () {
    read(
      yield* Scene.make(BoxHint, {
        rich: false,
        lead: "",
        words: "Comment",
        entering: "",
        key: "",
        ...given,
      }),
    );
  }).pipe(Effect.scoped, Effect.runSync);

test("a placeholder that says only its words stands out of the editor's slot", () =>
  hint({}, (s) => {
    const placeholder = s.get(Locator.className("lf-compose-placeholder"));
    assert.equal(placeholder.attrs?.slot, undefined);
    assert.equal(Locator.textOf(placeholder), "");
  }));

test("a placeholder that says more draws its owner's words and its keys", () =>
  hint(
    {
      rich: true,
      lead: {
        view: (h, words) => [h.span.class("standing").children(words)],
        data: "Waiting on you",
      },
      words: "Reply",
      entering: "to write",
      key: "C",
    },
    (s) => {
      const placeholder = s.get(Locator.className("lf-compose-placeholder"));
      assert.equal(placeholder.attrs?.slot, "placeholder");
      const lead = s.get(Locator.className("lf-compose-placeholder-lead"));
      assert.equal(Locator.textOf(lead), "Waiting on you");
      const words = s.get(Locator.className("lf-compose-placeholder-words"));
      assert.equal(Locator.textOf(words), "Reply");
    },
  ));
