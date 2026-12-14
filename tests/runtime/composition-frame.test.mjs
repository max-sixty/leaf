/* The composition box's frame (annotations/composing/field-frame.js): what its presses
   ask of its owner and where the pointer stands as to Send, as a story, what it draws
   from its props, as a scene, with no editor, draft or page behind it, and what it
   brings into view once drawn, mounted; and the placeholder the box draws in its
   editor, as a scene. The owner's readings of the draft are composing-input.test.mjs's,
   and the frame on a page the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { BrowserHost, Component, Effect, Html, Layer } from "/vendor/effect-ui.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { observePreparations, renderingState } from "/runtime/base/rendering.js";
import { Adopt, mountChrome } from "/runtime/readings/effect-root.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import {
  ArmSend,
  attachedPicture,
  BoxHint,
  CompositionFrame,
  HoldsUpload,
} from "/runtime/annotations/composing/field-frame.js";

const editor = document.createElement("textarea");
// The keys of the box's words, which the scenes never read.
const boxKeys = {
  box: { scope: "box", title: "In a text box", stands: "around", rows: [] },
  leaves: false,
};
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
  nodes: [editor],
  send,
  words: true,
  sentMedia: false,
  dictation: null,
  error: null,
  alternate: null,
  drawing: null,
  media: [],
  uploading: false,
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
    s.expectMount(HoldsUpload({ uploading: false }));
    s.expectMount(Adopt({ nodes: [editor] }));
    // A composer's shelf of attachments scrolls sideways.
    s.expectMount(ReadingRegion({ name: "" }));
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
  const drawing = {
    strokes: 2,
    canvas,
    context: "unavailable",
    detail: "Capture refused",
  };
  scene({ drawing }, (s) => {
    s.expectMount(Adopt({ nodes: [canvas] }));
    const press = s.get(Locator.attr("data-lf-media-canvas", ""));
    assert.equal(
      press.attrs?.["aria-label"],
      "Inspect drawing, 2 strokes; page preview unavailable",
    );
    assert.equal(press.attrs?.title, undefined);
    assert.equal(press.attrs?.["data-lf-media-alt"], "Drawing");
    assert.equal(
      press.attrs?.["data-lf-media-caption"],
      "Drawing only; page preview unavailable.",
    );
    const status = s.get(Locator.className("lf-drawing-context-status"));
    assert.equal(status.attrs?.hidden, undefined);
  });
});

test("a picture attached to a sent message comes into view in the draw that holds it", async (t) => {
  /** @type {[Element, unknown][]} */
  const revealed = [];
  const host = Layer.succeed(Html.Host, {
    ...BrowserHost.htmlHost,
    scrollIntoView: (element, options) => revealed.push([element, options]),
  });
  const box = document.createElement("div");
  document.body.append(box);
  const sent = { ...props, sentMedia: true };
  const frameProps = createStateAtom(sent);
  const view = mountChrome(
    Component.provide(CompositionFrame, host),
    box,
    frameProps.atom,
    {
      onEmit: () => {},
    },
  );
  t.after(() => {
    view.close();
    frameProps.dispose();
    box.remove();
  });
  frameProps.set({ ...sent, media: ["/media/first.png", "/media/second.png"] });
  view.send(attachedPicture(1));
  await new Promise((resolve) => setTimeout(resolve));
  const pictures = box.querySelectorAll(".lf-composer-media-item");
  assert.equal(pictures.length, 2);
  assert.deepEqual(revealed, [[pictures[1], { block: "nearest" }]]);
  // Multiple attachments disambiguate in accessible names.
  assert.deepEqual(
    [...box.querySelectorAll(".lf-media-open")].map((b) =>
      b.getAttribute("aria-label"),
    ),
    ["View image, 1 of 2", "View image, 2 of 2"],
  );
  // A single attachment omits any ordinal from its accessible name.
  frameProps.set({ ...props, media: ["/media/first.png"] });
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(
    [".lf-media-open", ".lf-composer-media-remove"].map((cls) =>
      box.querySelector(cls)?.getAttribute("aria-label"),
    ),
    ["View image", "Remove image"],
  );
});

test("an upload holds the page's rendering until the draw that lands its picture", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const frameProps = createStateAtom(props);
  const view = mountChrome(CompositionFrame, box, frameProps.atom, {
    onEmit: () => {},
  });
  /** @type {[string, number][]} */
  const phases = [];
  const stop = observePreparations((phase) =>
    phases.push([phase, box.querySelectorAll(".lf-composer-media-item").length]),
  );
  t.after(() => {
    stop();
    view.close();
    frameProps.dispose();
    box.remove();
  });
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  frameProps.set({ ...props, uploading: true });
  await drawn();
  assert.equal(renderingState().preparationsSettled, false);
  frameProps.set({ ...props, media: ["/media/first.png"] });
  await drawn();
  // The hold ends once the shelf holds the picture.
  assert.deepEqual(phases, [
    ["begin", 0],
    ["settle", 1],
  ]);
  assert.equal(renderingState().preparationsSettled, true);
});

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
        line: "",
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
      line: "Shift+Return",
    },
    (s) => {
      const placeholder = s.get(Locator.className("lf-compose-placeholder"));
      assert.equal(placeholder.attrs?.slot, "placeholder");
      const lead = s.get(Locator.className("lf-compose-placeholder-lead"));
      assert.equal(Locator.textOf(lead), "Waiting on you");
      const words = s.get(Locator.className("lf-compose-placeholder-words"));
      assert.equal(Locator.textOf(words), "Reply");
      const line = s.get(Locator.className("lf-compose-placeholder-line"));
      assert.match(Locator.textOf(line), /New line/);
    },
  ));
