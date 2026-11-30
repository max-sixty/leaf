/* The composition box's frame (annotations/composing/field-frame.js): what its presses
   ask of its owner and where the pointer stands as to Send, as a story, and what it
   draws from its props, as a scene, with no editor, draft or page behind it. The owner's
   readings of the draft are composing-input.test.mjs's, and the frame on a page the
   browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Adopt } from "/runtime/readings/effect-root.js";
import {
  ArmSend,
  CompositionFrame,
  DeclareKeys,
} from "/runtime/annotations/composing/field-frame.js";

const editor = document.createElement("textarea");
// The keys a box declares, which the scenes never read.
const boxKeys = () => ({ at: editor, title: "", rows: [] });
const micKeys = () => ({ at: editor, title: "", rows: [] });
const send = {
  label: "Comment",
  action: "send",
  className: "",
  disabled: false,
  hidden: false,
  empty: false,
  keys: "Enter",
  binding: "Enter",
  line: "",
  composing: false,
};
const props = {
  editor,
  send,
  words: true,
  sentMedia: false,
  dictation: null,
  error: null,
  alternate: null,
  drawing: null,
  media: [],
  keys: boxKeys,
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(CompositionFrame, props));
  }).pipe(Effect.scoped, Effect.runSync);

/** @template T @param {object} given @param {(s: any) => T} read @returns {T} */
const scene = (given, read) =>
  Effect.gen(function* () {
    const s = yield* Scene.make(CompositionFrame, { ...props, ...given });
    s.expectMount(Adopt({ nodes: [editor] }));
    s.expectMount(DeclareKeys({ declared: boxKeys }));
    if (given.send !== null) s.expectMount(ArmSend({}));
    if (given.dictation) s.expectMount(DeclareKeys({ declared: micKeys }));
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
    s.send({ _tag: "PressedMediaRemove", index: 1 }).emitted({
      _tag: "RequestedRemoveMedia",
      index: 1,
    });
    s.send({ _tag: "PointedSend" });
    assert.equal(s.model.send, "pointed");
    s.send({ _tag: "ArmedSend" });
    assert.equal(s.model.send, "armed");
    s.send({ _tag: "LeftSend" });
    assert.equal(s.model.send, "away");
  }));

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
        keys: micKeys,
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

test("an error stands on its cover, and a press on the cover asks to lift it", () =>
  scene({ error: "Read these words again" }, (s) => {
    const cover = s.get(Locator.className("lf-compose-error"));
    assert.equal(cover.attrs?.hidden, undefined);
    assert.equal(Locator.textOf(cover), "Read these words again");
    s.fire(Locator.className("lf-compose-error"), "pointerdown").emitted({
      _tag: "RequestedUncover",
    });
  }));

test("a drawing's press says what its thumbnail holds of the page behind the ink", () => {
  const canvas = document.createElement("canvas");
  const drawing = { strokes: 2, canvas, context: "unavailable" };
  scene({ drawing }, (s) => {
    s.expectMount(Adopt({ nodes: [canvas] }));
    const press = s.get(Locator.attr("data-lf-media-canvas", ""));
    assert.equal(
      press.attrs?.["aria-label"],
      "Inspect drawing, 2 strokes; page preview unavailable",
    );
    assert.equal(press.attrs?.["data-lf-media-alt"], "Drawing");
    assert.equal(
      press.attrs?.["data-lf-media-caption"],
      "Drawing only; page preview unavailable.",
    );
    const status = s.get(Locator.className("lf-drawing-context-status"));
    assert.equal(status.attrs?.hidden, undefined);
  });
});
