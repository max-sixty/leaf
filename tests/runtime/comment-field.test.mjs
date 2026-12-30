/* The comment box's field (records/comment-field.js, `CommentField`), drawn
   as its owner draws it (`mountField`): what its Send, microphone, cover, placeholder
   and shelf show of its draft, its editing session and where the user is, what a send
   its owner seats outside it does, the readings others take of a box, and what a box
   keeps as those readings change. Its frame alone is composition-frame.test.mjs's, and
   the field on a page the browser suite's. Each reading waits a task (`drawn`), since
   the field draws in Effect UI's flush. */
import assert from "node:assert/strict";
import test from "node:test";
import { byUser } from "./user-event.mjs";
import { settled as drawn } from "./timing.mjs";

// The page's server, which takes each draft the boxes' owners keep (records/drafts.js).
const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
globalThis.fetch = async () => new Response(null, { status: 204 });

await import("./boot.mjs");
const { Atom, Component, Effect, Exit, Scope } = await import("/vendor/effect-ui.js");
const { Story } = await import("effect/ui/testing");
const {
  BoxPlaces,
  CommentField,
  Drafts,
  ErrorsAt,
  holdsDraft,
  publishInputHint,
  Sessions,
  writesIn,
} = await import("/runtime/records/comment-field.js");
const { coarsePointer } = await import("/runtime/base/pointer.js");
const { clearDraft, saveDraft } = await import("/runtime/records/drafts.js");
const { writeAttachedMedia } = await import("/runtime/records/media.js");
const { Errors } = await import("/runtime/transport/errors.js");
const { EditorSessions } = await import("/runtime/records/editor-sessions.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { focusDestination } = await import("/runtime/dom/focus.js");
const { userInputsLayer } = await import("/runtime/dom/user-inputs.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { handKey } = await import("/runtime/base/field-keys.js");
const { keyReading } = await import("/runtime/dom/keyboard/shown-keys.js");
const { mountField, type } = await import("./comment-fields.mjs");

// The keys that run `command` where the user is now, as the keyboard drawn beside a box
// reads them (`keyed`).
const keysOf = (command) =>
  keyReading(readAtom)
    .reading.bindings.filter(({ to }) => to.command === command)
    .map(({ binding }) => binding);

// A box writing `draft`, holding `words`, as an owner draws it, beside the keyboard where
// its keys are to run (`keys`).
function box(t, draft, words = "", props = {}, keys = false) {
  if (words) saveDraft(draft, words);
  t.after(() => clearDraft(draft));
  return mountField(
    t,
    {
      draft,
      name: "comment",
      label: "Comment",
      hint: "Comment",
      sends: "send",
      ...props,
    },
    keys,
  );
}

// A browser that offers speech recognition, as `Recognizer` does, until the test ends.
const offerDictation = (t, Recognizer = class {}) => {
  const previous = globalThis.SpeechRecognition;
  globalThis.SpeechRecognition = Recognizer;
  t.after(() => {
    globalThis.SpeechRecognition = previous;
  });
};

test("a box's Send follows whether it can send, and an error stands on its cover until it clears, as the box keeps its editor, Send and caret", async (t) => {
  const draft = "field-errors";
  const field = box(t, draft, "Kept words", { busy: false });
  await drawn();
  const editor = field.editor();
  const send = field.send();
  const cover = field.box.querySelector(".lf-compose-error");
  focusDestination(editor, "move", { caret: [2, 6] });
  assert.equal(send.getAttribute("aria-disabled"), "false");
  field.setProps({ busy: true });
  await drawn();
  assert.equal(send.getAttribute("aria-disabled"), "true");
  field.setProps({ busy: false });
  await drawn();
  assert.equal(send.getAttribute("aria-disabled"), "false");
  const failure = getService(Errors).raiseError("Please review these words", {
    subject: draft,
    announce: false,
  });
  await drawn();
  assert.equal(cover.hidden, false);
  assert.equal(cover.textContent.trim(), "Please review these words");
  assert.equal(send.getAttribute("aria-disabled"), "true");
  failure.clear();
  await drawn();
  assert.equal(cover.hidden, true);
  assert.equal(send.getAttribute("aria-disabled"), "false");
  // The draft read again holding the words the box holds rebuilds nothing.
  saveDraft(draft, "Kept words");
  await drawn();
  assert.equal(field.editor(), editor);
  assert.equal(field.send(), send);
  assert.equal(editor.value, "Kept words");
  assert.deepEqual([editor.selectionStart, editor.selectionEnd], [2, 6]);
});

test("each box's placeholder and Send follow where the user is and the errors about it alone", async (t) => {
  t.after(() => publishInputHint(null));
  const fields = [0, 1, 2].map((index) =>
    box(t, `field-alone-${index}`, "Kept words", { hint: `Comment ${index}` }),
  );
  await drawn();
  const placeholders = () =>
    fields.map((field) => field.editor().getAttribute("placeholder"));
  const disabled = () =>
    fields.map((field) => field.send().getAttribute("aria-disabled"));
  publishInputHint({ box: fields[0].editor(), label: "c" });
  await drawn();
  assert.deepEqual(placeholders(), ["Comment 0 c", "Comment 1", "Comment 2"]);
  focusDestination(fields[1].editor(), "move");
  await drawn();
  const [first, second, third] = placeholders();
  assert.equal(first, "Comment 0 c");
  assert.match(second, /^Comment 1 ⏎/);
  assert.equal(third, "Comment 2");
  const failure = getService(Errors).raiseError("Read these words", {
    subject: "field-alone-1",
    announce: false,
  });
  await drawn();
  assert.deepEqual(disabled(), ["false", "true", "false"]);
  failure.clear();
  await drawn();
  assert.deepEqual(disabled(), ["false", "false", "false"]);
});

test("a box whose words cover its placeholder says in its own corner the key that enters it", async (t) => {
  t.after(() => publishInputHint(null));
  const draft = "field-covered";
  const field = box(t, draft, "Kept words");
  await drawn();
  const editor = field.editor();
  const key = () => field.box.querySelector(".lf-compose-key")?.textContent ?? "";
  // A key that doesn't reach this box is no key of its.
  assert.equal(key(), "");
  publishInputHint({ box: editor, label: "c" });
  await drawn();
  assert.equal(key(), "c");
  // In the words, the key is a letter typed.
  focusDestination(editor, "move");
  await drawn();
  assert.equal(key(), "");
  editor.blur();
  await drawn();
  assert.equal(key(), "c");
  // An empty box says the key in its placeholder, and a draft that arrives covers it.
  clearDraft(draft);
  await drawn();
  assert.equal(key(), "");
  saveDraft(draft, "Kept words");
  await drawn();
  assert.equal(key(), "c");
});

test("dictation and send trade the same field seat as its draft changes", async (t) => {
  offerDictation(t);
  const draft = "field-trade";
  const field = box(t, draft, "Kept words");
  await drawn();
  const microphone = field.box.querySelector(".lf-compose-dictate");
  const words = () =>
    field.box.querySelector(".lf-compose-field").hasAttribute("data-lf-words");
  assert.equal(microphone.hidden, true);
  assert.equal(field.send().hidden, false);
  clearDraft(draft);
  await drawn();
  assert.equal(microphone.hidden, false);
  assert.equal(field.send().hidden, true);
  assert.equal(words(), false);
  type(field.editor(), "A new thought");
  await drawn();
  assert.equal(microphone.hidden, true);
  assert.equal(field.send().hidden, false);
  assert.equal(words(), true);
});

test("the microphone's keys run it while the empty box shows it, as its press does", async (t) => {
  offerDictation(t);
  const draft = "field-mic-keys";
  const field = box(t, draft, "Kept words", {}, true);
  await drawn();
  const microphone = field.box.querySelector(".lf-compose-dictate");
  assert.equal(holdsDraft(readAtom, draft), true);
  assert.equal(microphone.hidden, true);
  type(field.editor(), "");
  await drawn();
  assert.equal(holdsDraft(readAtom, draft), false);
  assert.equal(microphone.hidden, false);
  microphone.focus();
  await drawn();
  assert.deepEqual(keysOf("text.dictate"), ["Enter", " "]);
  type(field.editor(), "Words again");
  await drawn();
  assert.equal(microphone.hidden, true);
  assert.deepEqual(keysOf("text.dictate"), []);
});

test("a box's placeholder says its send key beside its words once the caret is in", async (t) => {
  const field = box(t, "field-placeholder");
  await drawn();
  const editor = field.editor();
  const hint = () => editor.querySelector(":scope > .lf-compose-placeholder");
  // A placeholder that says only its plain words stands out of the editor's slot.
  assert.equal(hint().getAttribute("slot"), null);
  focusDestination(editor, "move");
  await drawn();
  assert.equal(hint().getAttribute("slot"), "placeholder");
  assert.equal(hint().querySelector(":scope > kbd.lf-key-badge")?.textContent, "⏎");
});

test("a press of the microphone, by pointer or by key, starts one dictation, and its key says it ran once", async (t) => {
  let started = 0;
  let starting = Promise.withResolvers();
  offerDictation(
    t,
    class {
      start() {
        started += 1;
        starting.resolve();
      }
      stop() {}
      abort() {}
      addEventListener() {}
    },
  );
  const heard = [];
  const hear = (event) => heard.push(event.detail);
  document.addEventListener("lf-command-invoked", hear);
  t.after(() => document.removeEventListener("lf-command-invoked", hear));
  const draft = "field-mic-press";
  const field = box(t, draft, "", {}, true);
  await drawn();
  const microphone = field.box.querySelector(".lf-compose-dictate");
  assert.equal(microphone.hidden, false);
  microphone.click();
  await starting.promise;
  await drawn();
  assert.equal(started, 1);
  getService(EditorSessions).cancelDictation(draft);
  microphone.focus();
  await drawn();
  starting = Promise.withResolvers();
  // The keyboard takes the key, so the microphone's own press doesn't start a second.
  assert.equal(
    handKey(new KeyboardEvent("keydown", { key: "Enter", cancelable: true })),
    true,
  );
  await starting.promise;
  await drawn();
  assert.equal(started, 2);
  assert.deepEqual(
    heard.map(({ id, binding }) => [id, binding]),
    [["text.dictate", "Enter"]],
  );
});

test("boxes drawn and taken away leave no mounted registry nodes behind", async (t) => {
  // Warm module-level atoms first so the baseline measures only per-box nodes.
  const draft = "field-progress";
  const warm = box(t, draft);
  await drawn();
  warm.remove();
  // The registry drops a node the task after its last reader goes.
  await drawn();
  await drawn();
  const baseline = documentRuntime.registry.getNodes().size;
  for (let i = 0; i < 5; i += 1) {
    const field = box(t, draft);
    await drawn();
    field.remove();
  }
  await drawn();
  await drawn();
  assert.equal(documentRuntime.registry.getNodes().size, baseline);
});

test("whether the user writes in a box ignores focus moving elsewhere on the page", async (t) => {
  const draft = "field-writes";
  const field = box(t, draft);
  const otherA = document.createElement("button");
  const otherB = document.createElement("button");
  document.body.append(otherA, otherB);
  t.after(() => {
    otherA.remove();
    otherB.remove();
  });
  await drawn();

  let notifications = 0;
  const derived = Atom.make((get) => writesIn(get, draft));
  t.after(
    documentRuntime.registry.subscribe(derived, () => {
      notifications += 1;
    }),
  );

  focusDestination(otherA, "move");
  focusDestination(otherB, "move");
  assert.equal(notifications, 0);

  focusDestination(field.editor(), "move");
  assert.equal(notifications, 1);
  assert.equal(documentRuntime.registry.get(derived), true);

  focusDestination(otherA, "move");
  assert.equal(notifications, 2);
  assert.equal(documentRuntime.registry.get(derived), false);
});

test("LeafText placeholder setter skips unchanged attribute writes and clears absent values", async (t) => {
  const { textField } = await import("/runtime/annotations/composing/text-field.js");
  const field = textField();
  document.body.append(field);
  t.after(() => field.remove());
  field.placeholder = "Comment";
  await Promise.resolve();

  const writes = [];
  const observer = new MutationObserver((records) => writes.push(...records));
  observer.observe(field, { attributes: true, attributeOldValue: true });
  t.after(() => observer.disconnect());

  // Re-assigning the same value writes nothing (no unchanged-write finding).
  field.placeholder = "Comment";
  await Promise.resolve();
  assert.deepEqual(
    writes.map((r) => r.attributeName),
    [],
  );

  // Setting to empty removes the attribute; repeating empty writes nothing.
  field.placeholder = "";
  await Promise.resolve();
  assert.equal(field.hasAttribute("placeholder"), false);
  assert.equal(field.placeholder, "");
  writes.length = 0;
  field.placeholder = "";
  await Promise.resolve();
  assert.deepEqual(
    writes.map((r) => r.attributeName),
    [],
  );
});

test("readings of a box made before it stands follow its edits and focus once it stands", async (t) => {
  const draft = "field-read-before";
  const hasDraft = Atom.make((get) => holdsDraft(get, draft));
  const writing = Atom.make((get) => writesIn(get, draft));
  t.after(documentRuntime.registry.subscribe(hasDraft, () => {}));
  t.after(documentRuntime.registry.subscribe(writing, () => {}));
  assert.equal(readAtom(hasDraft), false);
  assert.equal(readAtom(writing), false);

  const field = box(t, draft);
  await drawn();
  type(field.editor(), "Drawn");
  await drawn();
  assert.equal(readAtom(hasDraft), true);

  focusDestination(field.editor(), "move");
  assert.equal(readAtom(writing), true);
});

test("a dictation listens on while an owner carries its session from one box to the next, stops once the last box goes, and what it hears between boxes stands in the next", async (t) => {
  const recognizers = [];
  offerDictation(
    t,
    class {
      aborted = false;
      start() {
        recognizers.push(this);
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.aborted = true;
        this.onend?.();
      }
    },
  );

  const session = "reply:handoff-test";
  const reply = () => box(t, session, "", { hint: "Reply" });

  const first = reply();
  await drawn();
  first.box.querySelector(".lf-compose-dictate").click();
  await drawn();
  assert.equal(recognizers.length, 1);
  assert.equal(recognizers[0].aborted, false);

  // An owner keeps the session in its scope, as the comment surface keeps the comment's,
  // while the first box goes and across a task: the dictation goes on listening.
  const sessions = getService(EditorSessions);
  const keep = () => {
    const scope = Scope.makeUnsafe();
    Effect.runSync(sessions.keep(session).pipe(Scope.provide(scope)));
    const letGo = () => Effect.runSync(Scope.close(scope, Exit.void));
    t.after(letGo);
    return letGo;
  };
  const letGo = keep();
  first.remove();
  await drawn();
  assert.equal(recognizers[0].aborted, false);

  // The second box presents the session, and the owner letting go keeps it listening.
  const second = reply();
  await drawn();
  letGo();
  await drawn();
  assert.equal(recognizers[0].aborted, false);

  // The last box going, with nothing carrying the session on, stops it.
  second.remove();
  await drawn();
  assert.equal(recognizers[0].aborted, true);

  // Words heard while no box shows the session, the recognizer's last before it ends,
  // stand in the next box to show it.
  const third = reply();
  await drawn();
  third.box.querySelector(".lf-compose-dictate").click();
  await drawn();
  assert.equal(recognizers.length, 2);
  const carry = keep();
  third.remove();
  await drawn();
  recognizers[1].onresult({ results: [[{ transcript: "Heard in between" }]] });
  recognizers[1].onend();
  const fourth = reply();
  await drawn();
  carry();
  assert.equal(fourth.editor().value, "Heard in between");
  fourth.remove();
  sessions.end(session);
});

test("words a refusal gives back ahead of a dictating box's own stop its dictation, which writes nothing over them", async (t) => {
  const recognizers = [];
  offerDictation(
    t,
    class {
      aborted = false;
      start() {
        recognizers.push(this);
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.aborted = true;
        this.onend?.();
      }
    },
  );
  const draft = "reply:refused-under-dictation";
  const field = box(t, draft, "", { hint: "Reply" });
  await drawn();
  field.box.querySelector(".lf-compose-dictate").click();
  await drawn();
  recognizers[0].onresult({ results: [[{ transcript: "next" }]] });
  await drawn();
  assert.equal(field.editor().value, "next");

  // The refused message's words come back ahead of the box's own.
  saveDraft(draft, "Refused message. next", undefined, { ahead: "Refused message. " });
  await drawn();
  assert.equal(field.editor().value, "Refused message. next");
  assert.equal(recognizers[0].aborted, true);
  // The recognizer's late words go nowhere.
  recognizers[0].onresult({ results: [[{ transcript: "next sentence" }]] });
  assert.equal(field.editor().value, "Refused message. next");
});

test("a send seated outside its box is the box's send press: over an error it only lifts it and puts the caret at the words' end, else it sends the box's words and leaves the user in the box", async (t) => {
  const draft = "field-seated";
  const field = box(t, draft, "  Seated words\n", {
    seated: true,
    content: "always",
    sends: "save",
    action: "save",
  });
  await drawn();
  // The frame draws no Send of its own, and the seated one says the box's send.
  assert.equal(field.box.querySelectorAll(".lf-compose-submit").length, 1);
  const save = field.send();
  const editor = field.editor();
  assert.equal(save.getAttribute("aria-label"), "Save");
  assert.equal(save.getAttribute("aria-disabled"), "false");
  getService(Errors).raiseError("Read these words again", {
    subject: draft,
    announce: false,
  });
  await drawn();
  assert.equal(save.getAttribute("aria-disabled"), "true");
  // The user left a selection in the words and stands on Save.
  focusDestination(editor, "move", { caret: [2, 6] });
  save.focus();
  save.click();
  await drawn();
  assert.equal(field.box.querySelector(".lf-compose-error").hidden, true);
  assert.equal(document.activeElement, editor);
  assert.deepEqual([editor.selectionStart, editor.selectionEnd], [15, 15]);
  assert.deepEqual(
    field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
    [],
  );
  save.focus();
  save.click();
  await drawn();
  assert.deepEqual(
    field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
    [
      {
        _tag: "RequestedSend",
        text: "  Seated words\n",
        alternate: false,
        lands: true,
      },
    ],
  );
  assert.equal(document.activeElement, editor);
});

test("a box's shelf draws its drawing and pictures, each press saying what it holds, and a picture's removal changes the draft", async (t) => {
  // happy-dom draws nothing: the ink's strokes are what a canvas would be asked to draw.
  const strokesDrawn = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = () =>
    new Proxy(
      {
        lineTo: (x, y) => strokesDrawn.push([x, y]),
        moveTo: (x, y) => strokesDrawn.push([x, y]),
      },
      { get: (drawn, name) => drawn[name] ?? (() => {}), set: () => true },
    );
  t.after(() => (HTMLCanvasElement.prototype.getContext = getContext));
  const draft = "field-shelf";
  const field = box(
    t,
    draft,
    writeAttachedMedia("Two pictures", ["/media/first.png", "/media/second.png"]),
    {
      drawing: {
        picture: {
          strokes: [
            [
              [0, 0],
              [10, 10],
            ],
            [[5, 5]],
          ],
          left: -24,
          top: -24,
          width: 58,
          height: 58,
          scale: 1,
          crop: null,
        },
        context: "unavailable",
        detail: "Capture refused",
      },
    },
  );
  await drawn();
  const press = field.box.querySelector("[data-lf-media-canvas]");
  const canvas = press.querySelector("canvas");
  assert.equal(canvas.getAttribute("data-lf-drawing-context"), "unavailable");
  assert.deepEqual([canvas.width, canvas.height], [58, 58]);
  assert.deepEqual(strokesDrawn, [
    [0, 0],
    [10, 10],
    [5, 5],
  ]);
  assert.equal(
    press.getAttribute("aria-label"),
    "Inspect drawing, 2 strokes; page preview unavailable",
  );
  assert.equal(press.getAttribute("data-lf-media-alt"), "Drawing");
  assert.equal(
    press.getAttribute("data-lf-media-caption"),
    "Drawing only; page preview unavailable.",
  );
  assert.equal(field.box.querySelector(".lf-drawing-context-status").hidden, false);
  // Several pictures say which each is.
  const names = (selector) =>
    [...field.box.querySelectorAll(selector)].map((b) => b.getAttribute("aria-label"));
  assert.deepEqual(names(".lf-media-open[data-lf-media-url]"), [
    "View image, 1 of 2",
    "View image, 2 of 2",
  ]);
  field.box.querySelectorAll(".lf-compose-media-remove")[0].click();
  await drawn();
  assert.deepEqual(field.heard.at(-1), {
    _tag: "Edited",
    value: writeAttachedMedia("Two pictures", ["/media/second.png"]),
  });
  // One picture says no ordinal.
  assert.deepEqual(names(".lf-media-open[data-lf-media-url]"), ["View image"]);
  assert.deepEqual(names(".lf-compose-media-remove"), ["Remove image"]);
});

test("external field-end presses draw as their owner offers them and hide key caps when keys are not advertised", async (t) => {
  const originalHasFocus = document.hasFocus;
  let windowFocused = true;
  document.hasFocus = () => windowFocused;
  window.dispatchEvent(new window.Event("focus"));
  t.after(() => {
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
  });

  const field = box(t, "field-end-gate", "", {
    hint: "Status",
    enters: { word: "Next thread", keys: ["t"], tone: "thread" },
  });
  await drawn();
  const press = () => field.box.querySelector(".lf-compose-press");
  const key = () => press()?.querySelector("kbd")?.textContent ?? null;

  // Focused keyboard surface with a live key: framed control + key cap.
  assert.equal(
    press()?.querySelector(".lf-compose-press-word")?.textContent,
    "Next thread",
  );
  assert.equal(key(), "t");

  // Unfocused window while focus is between actions (`keys: ["t"]`): framed control without key cap.
  windowFocused = false;
  window.dispatchEvent(new window.Event("blur"));
  await drawn();
  assert.equal(
    press()?.querySelector(".lf-compose-press-word")?.textContent,
    "Next thread",
  );
  assert.equal(key(), null);

  // A press the owner offers where none of its keys runs, as Open latest while the caret
  // is in another box (panel/field-readings.ts, `stands`): its word alone, whether the
  // window is unfocused or focused.
  field.setProps({ enters: { word: "Open latest", keys: [] } });
  await drawn();
  assert.equal(
    press()?.querySelector(".lf-compose-press-word")?.textContent,
    "Open latest",
  );
  windowFocused = true;
  window.dispatchEvent(new window.Event("focus"));
  await drawn();
  assert.equal(key(), null);

  // Duplicate mode exit (`hint: true`, e.g. Close [esc]) shows only when keys are advertised.
  field.setProps({ enters: { word: "Close", keys: ["esc"], hint: true } });
  await drawn();
  assert.equal(press()?.querySelector(".lf-compose-press-word")?.textContent, "Close");
  assert.equal(key(), "esc");
  windowFocused = false;
  window.dispatchEvent(new window.Event("blur"));
  await drawn();
  assert.equal(press(), null);

  // What entering the box says goes with its key, which here enters another box, whether
  // or not the window is focused. A finger, which is shown no key, is told it alone.
  const word = () =>
    field.editor().querySelector(".lf-compose-placeholder-enters")?.textContent ?? "";
  field.setProps({ enters: "Comment…" });
  await drawn();
  assert.equal(word(), "");
  windowFocused = true;
  window.dispatchEvent(new window.Event("focus"));
  await drawn();
  assert.equal(word(), "");
  Object.defineProperty(coarsePointer, "matches", { configurable: true, value: true });
  t.after(() => delete coarsePointer.matches);
  coarsePointer.dispatchEvent(new window.Event("change"));
  await drawn();
  assert.equal(word(), "Comment…");
  assert.equal(field.editor().getAttribute("placeholder"), "Status · Comment…");
});

test("a press of Send made while a picture uploads sends the draft once, the picture with it, as the picture lands, unless the draft changes, the box is put away or the upload fails", async (t) => {
  const answer = globalThis.fetch;
  t.after(() => (globalThis.fetch = answer));
  const words = "See the gap";
  const picture = writeAttachedMedia(words, ["/media/gap.png"]);
  const pressed = async (t, name, props = {}) => {
    const draft = `field-upload-${name}`;
    const field = box(t, draft, words, { alternate: "Hold", ...props });
    await drawn();
    focusDestination(field.editor(), "move");
    const media = Promise.withResolvers();
    globalThis.fetch = async (url, options) =>
      String(url).endsWith("api/media") ? media.promise : answer(url, options);
    const landed = getService(EditorSessions).upload(
      draft,
      Effect.succeed([new window.Blob(["gap"], { type: "image/png" })]),
    );
    await drawn();
    assert.equal(field.send().getAttribute("aria-disabled"), "false");
    const press = async (control) => {
      control.click();
      await drawn();
      assert.equal(control.getAttribute("aria-busy"), "true");
    };
    const land = async (
      response = Response.json({ ok: true, path: "/media/gap.png" }),
    ) => {
      media.resolve(response);
      await landed;
      await drawn();
      assert.equal(field.box.querySelector('[aria-busy="true"]'), null);
    };
    const sends = () => field.heard.filter(({ _tag }) => _tag === "RequestedSend");
    return { draft, field, press, land, sends };
  };
  const sent = (alternate, lands = true) => [
    {
      _tag: "RequestedSend",
      text: picture,
      alternate,
      lands,
    },
  ];

  for (const [name, props] of [
    ["framed", {}],
    ["seated", { seated: true }],
  ])
    await t.test(`${name} Send, pressed twice`, async (t) => {
      const { field, press, land, sends } = await pressed(t, name, props);
      await press(field.send());
      await press(field.send());
      assert.deepEqual(sends(), []);
      await land();
      assert.deepEqual(sends(), sent(false));
    });
  await t.test("the second send", async (t) => {
    const { field, press, land, sends } = await pressed(t, "alternate");
    await press(field.box.querySelector(".lf-compose-alt"));
    await land();
    assert.deepEqual(sends(), sent(true));
  });
  await t.test("the draft changed since", async (t) => {
    const { draft, field, press, land, sends } = await pressed(t, "changed");
    await press(field.send());
    saveDraft(draft, "Other words");
    await drawn();
    assert.equal(field.send().getAttribute("aria-busy"), null);
    await land();
    assert.deepEqual(sends(), []);
  });
  await t.test(
    "the draft changed since, in a box drawn after its upload began",
    async (t) => {
      const draft = "field-upload-first";
      const media = Promise.withResolvers();
      globalThis.fetch = async (url, options) =>
        String(url).endsWith("api/media") ? media.promise : answer(url, options);
      const landed = getService(EditorSessions).upload(
        draft,
        Effect.succeed([new window.Blob(["gap"])]),
      );
      const field = box(t, draft, words);
      await drawn();
      focusDestination(field.editor(), "move");
      field.send().click();
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), "true");
      saveDraft(draft, "Other words");
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), null);
      media.resolve(new Response("", { status: 500 }));
      await landed;
    },
  );
  await t.test("the user left the box, which stands", async (t) => {
    t.after(provideDocumentLayer(document, userInputsLayer));
    const { field, press, land, sends } = await pressed(t, "left");
    await press(field.send());
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    t.after(() => elsewhere.remove());
    elsewhere.dispatchEvent(byUser(new Event("pointerdown", { bubbles: true })));
    focusDestination(elsewhere, "move");
    await drawn();
    await land();
    assert.deepEqual(sends(), sent(false, false));
    assert.equal(document.activeElement, elsewhere);
  });
  await t.test("the box was put away since", async (t) => {
    const { draft, field, press, land, sends } = await pressed(t, "gone");
    await press(field.send());
    field.remove();
    const next = box(t, draft);
    await drawn();
    assert.equal(next.send().getAttribute("aria-busy"), null);
    await land();
    assert.deepEqual(sends(), []);
    assert.deepEqual(
      next.heard.map(({ _tag, value }) => [_tag, value]),
      [["Edited", picture]],
    );
  });
  await t.test("the upload failed", async (t) => {
    const { field, press, land, sends } = await pressed(t, "failed");
    await press(field.send());
    await land(new Response("", { status: 500 }));
    assert.deepEqual(sends(), []);
    assert.equal(field.editor().value, words);
    const cover = field.box.querySelector(".lf-compose-error");
    assert.equal(cover.hidden, false);
    // Dismissing the error cover first, then pressing Send sends the words alone.
    cover.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    await drawn();
    assert.equal(cover.hidden, true);
    field.send().click();
    await drawn();
    assert.deepEqual(sends(), [
      { _tag: "RequestedSend", text: words, alternate: false, lands: true },
    ]);
  });
  await t.test("picture alone sends as upload lands", async (t) => {
    const draft = "field-upload-alone";
    const field = box(t, draft, "");
    await drawn();
    focusDestination(field.editor(), "move");
    const media = Promise.withResolvers();
    globalThis.fetch = async (url, options) =>
      String(url).endsWith("api/media") ? media.promise : answer(url, options);
    const landed = getService(EditorSessions).upload(
      draft,
      Effect.succeed([new window.Blob(["gap"], { type: "image/png" })]),
    );
    await drawn();
    field.send().click();
    await drawn();
    assert.equal(field.send().getAttribute("aria-busy"), "true");
    media.resolve(Response.json({ ok: true, path: "/media/alone.png" }));
    await landed;
    await drawn();
    assert.deepEqual(
      field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
      [
        {
          _tag: "RequestedSend",
          text: writeAttachedMedia("", ["/media/alone.png"]),
          alternate: false,
          lands: true,
        },
      ],
    );
  });
  await t.test("words typed after paste go with picture on pending send", async (t) => {
    const { draft, field, press, land, sends } = await pressed(t, "after-paste");
    const longer = `${words} and wraps again`;
    saveDraft(draft, longer);
    await drawn();
    await press(field.send());
    await land();
    assert.deepEqual(sends(), [
      {
        _tag: "RequestedSend",
        text: writeAttachedMedia(longer, ["/media/gap.png"]),
        alternate: false,
        lands: true,
      },
    ]);
  });
  await t.test(
    "next passage sends while earlier upload is in flight, and reopening resumes it",
    async (t) => {
      const draftA = "field-upload-a";
      const draftB = "field-upload-b";
      const media = Promise.withResolvers();
      globalThis.fetch = async (url, options) =>
        String(url).endsWith("api/media") ? media.promise : answer(url, options);
      const fieldA = box(t, draftA, words);
      await drawn();
      focusDestination(fieldA.editor(), "move");
      const landed = getService(EditorSessions).upload(
        draftA,
        Effect.succeed([new window.Blob(["gap"], { type: "image/png" })]),
      );
      await drawn();
      fieldA.remove();

      // Independent passage B sends immediately while A's upload is still running.
      const fieldB = box(t, draftB, "The other passage");
      await drawn();
      fieldB.send().click();
      await drawn();
      assert.deepEqual(
        fieldB.heard.filter(({ _tag }) => _tag === "RequestedSend"),
        [
          {
            _tag: "RequestedSend",
            text: "The other passage",
            alternate: false,
            lands: true,
          },
        ],
      );
      fieldB.remove();

      // Reopening passage A resumes its in-flight upload and sends when it lands.
      const reopenedA = box(t, draftA, words);
      await drawn();
      assert.equal(reopenedA.box.querySelectorAll(".lf-compose-media-item").length, 1);
      reopenedA.send().click();
      await drawn();
      assert.equal(reopenedA.send().getAttribute("aria-busy"), "true");
      media.resolve(Response.json({ ok: true, path: "/media/gap.png" }));
      await landed;
      await drawn();
      assert.deepEqual(
        reopenedA.heard.filter(({ _tag }) => _tag === "RequestedSend"),
        sent(false),
      );
    },
  );
  await t.test(
    "two concurrent uploads wait for both and send once with both pictures",
    async (t) => {
      const draft = "field-upload-two";
      const field = box(t, draft, words);
      await drawn();
      focusDestination(field.editor(), "move");
      const first = Promise.withResolvers();
      const second = Promise.withResolvers();
      let count = 0;
      globalThis.fetch = async (url, options) => {
        if (!String(url).endsWith("api/media")) return answer(url, options);
        count += 1;
        return count === 1 ? first.promise : second.promise;
      };
      const l1 = getService(EditorSessions).upload(
        draft,
        Effect.succeed([new window.Blob(["a"], { type: "image/png" })]),
      );
      const l2 = getService(EditorSessions).upload(
        draft,
        Effect.succeed([new window.Blob(["b"], { type: "image/png" })]),
      );
      await drawn();
      assert.equal(field.box.querySelectorAll(".lf-compose-media-item").length, 2);
      field.send().click();
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), "true");

      first.resolve(Response.json({ ok: true, path: "/media/one.png" }));
      await l1;
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), "true");
      assert.deepEqual(
        field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
        [],
      );

      second.resolve(Response.json({ ok: true, path: "/media/two.png" }));
      await l2;
      await drawn();
      assert.deepEqual(
        field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
        [
          {
            _tag: "RequestedSend",
            text: writeAttachedMedia(words, ["/media/one.png", "/media/two.png"]),
            alternate: false,
            lands: true,
          },
        ],
      );
    },
  );
  await t.test(
    "removing an earlier image or restoring landedDraft cancels pending send",
    async (t) => {
      const draft = "field-upload-restore";
      const field = box(t, draft, words);
      await drawn();
      focusDestination(field.editor(), "move");
      const first = Promise.withResolvers();
      const second = Promise.withResolvers();
      let count = 0;
      globalThis.fetch = async (url, options) => {
        if (!String(url).endsWith("api/media")) return answer(url, options);
        count += 1;
        return count === 1 ? first.promise : second.promise;
      };
      // Start both uploads so `session.uploads` remains non-empty when the first lands
      // and sets `session.landedDraft`; editing away and back to `landedDraft` must still
      // clear `landedDraft` and cancel the pending send.
      const l1 = getService(EditorSessions).upload(
        draft,
        Effect.succeed([new window.Blob(["a"], { type: "image/png" })]),
      );
      const l2 = getService(EditorSessions).upload(
        draft,
        Effect.succeed([new window.Blob(["b"], { type: "image/png" })]),
      );
      await drawn();
      first.resolve(Response.json({ ok: true, path: "/media/one.png" }));
      await l1;
      await drawn();
      saveDraft(draft, writeAttachedMedia(`${words}x`, ["/media/one.png"]));
      await drawn();
      field.send().click();
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), "true");
      saveDraft(draft, writeAttachedMedia(words, ["/media/one.png"]));
      await drawn();
      assert.equal(field.send().getAttribute("aria-busy"), null);
      second.resolve(Response.json({ ok: true, path: "/media/two.png" }));
      await l2;
      await drawn();
      assert.deepEqual(
        field.heard.filter(({ _tag }) => _tag === "RequestedSend"),
        [],
      );
    },
  );
  await t.test(
    "an in-flight page upload settles into PAGE_DRAFT without touching a thread reply opened over it",
    async (t) => {
      const { loadDraft } = await import("/runtime/records/drafts.js");
      const pageDraft = "field-upload-page";
      const replyDraft = "reply:over-page";
      const media = Promise.withResolvers();
      globalThis.fetch = async (url, options) =>
        String(url).endsWith("api/media") ? media.promise : answer(url, options);
      const keepScope = Scope.makeUnsafe();
      Effect.runSync(
        getService(EditorSessions).keep(pageDraft).pipe(Scope.provide(keepScope)),
      );
      t.after(() => Effect.runSync(Scope.close(keepScope, Exit.void)));
      const pageField = box(t, pageDraft, "");
      await drawn();
      const uploaded = getService(EditorSessions).upload(
        pageDraft,
        Effect.succeed([new window.Blob(["png"])]),
      );
      pageField.remove();
      const replyField = box(t, replyDraft, "");
      await drawn();
      media.resolve(Response.json({ path: "/media/pasted.png" }));
      await uploaded;
      await drawn();
      assert.equal(replyField.editor().value, "");
      assert.match(loadDraft(pageDraft)?.text ?? "", /\/media\/pasted\.png/);
    },
  );
});

test("external draft edits under a thread stop active dictation so late transcript writes nothing", async (t) => {
  const { loadDraft } = await import("/runtime/records/drafts.js");
  const recognizers = [];
  offerDictation(
    t,
    class {
      aborted = false;
      start() {
        recognizers.push(this);
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.aborted = true;
        this.onend?.();
      }
    },
  );
  const ctx = "page-under-thread-dictation";
  const keepScope = Scope.makeUnsafe();
  Effect.runSync(getService(EditorSessions).keep(ctx).pipe(Scope.provide(keepScope)));
  t.after(() => Effect.runSync(Scope.close(keepScope, Exit.void)));
  const field = box(t, ctx, "");
  await drawn();
  field.box.querySelector(".lf-compose-dictate").click();
  await drawn();
  assert.equal(recognizers.length, 1);
  assert.equal(recognizers[0].aborted, false);
  recognizers[0].onresult?.({ results: [[{ transcript: "Keep the" }]] });
  await drawn();

  // Thread opens over page field (page field unmounts while keep() holds dictation live).
  field.remove();
  await drawn();
  assert.equal(recognizers[0].aborted, false);

  // External edit lands on the draft while covered by the thread: the next transcript
  // sees the draft diverged, aborts dictation, and leaves the external words intact.
  saveDraft(ctx, "Written elsewhere");
  await drawn();
  recognizers[0].onresult?.({ results: [[{ transcript: "Late words" }]] });
  await drawn();
  assert.equal(recognizers[0].aborted, true);
  assert.equal(loadDraft(ctx)?.text, "Written elsewhere");
});

test("Story.explore: CommentField error-cover, busy, uploading, refused-media, and PutMedia/Moved invariants", () => {
  const baseFieldProps = {
    draft: "explore-draft",
    name: "comment",
    label: "Comment",
    hint: "Comment",
    sends: "send",
  };
  const idleSession = {
    uploading: null,
    send: null,
    dictation: { phase: "idle", status: "", failure: null },
  };
  const fieldCommands = [
    [{ name: "CommentField.acts" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.upload" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.toWordsEnd" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.backToWords" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.returnToWords" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.leave" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.rememberWriting" }, { success: () => [Component.noop] }],
    [{ name: "CommentField.recordPictures" }, { success: () => [Component.noop] }],
  ];
  const commonMessages = [
    { _tag: "Stood", scope: "box-1", dictates: true },
    { _tag: "Typed", text: "Updated words" },
    { _tag: "Typed", text: "" },
    { _tag: "Composing", on: true },
    { _tag: "Composing", on: false },
    { _tag: "CameBack" },
    { _tag: "Moved" },
    { _tag: "PressedSend", alternate: false },
    { _tag: "PressedSend", alternate: true },
    { _tag: "PressedKey", command: "text.send" },
    { _tag: "PressedCover" },
    {
      _tag: "PutMedia",
      from: [],
      to: ["/media/a.png"],
      stoodAt: { "/media/a.png": "blob:1" },
      send: { alternate: false, lands: true },
    },
    { _tag: "RemovedMedia", index: 0 },
    { _tag: "Pasted", pictures: [new window.Blob(["img"], { type: "image/png" })] },
  ];

  // 1. Error cover standing: NO interleaving ever emits RequestedSend (SOUL.md: never
  // send words the user hasn't seen again).
  const covered = Story.explore(CommentField, baseFieldProps, {
    shared: [
      [Drafts, { text: "Unsent words", ahead: "", sending: false }],
      [Sessions, idleSession],
      [ErrorsAt, "Could not send"],
      [BoxPlaces, { here: true, inBox: true, hint: "" }],
    ],
    messages: commonMessages,
    commands: fieldCommands,
    invariant: ({ model, emitted }) => {
      assert.equal(model.sends, null, "covered box never queues a kept send");
      assert.equal(
        emitted.some((e) => e._tag === "RequestedSend"),
        false,
        "covered box never emits RequestedSend",
      );
    },
    depth: 3,
  });
  assert.ok(
    covered.states > 30,
    `explored ${covered.states} covered CommentField states`,
  );

  // 2. Busy box: never emits RequestedSend and never starts an Upload.
  const busy = Story.explore(
    CommentField,
    { ...baseFieldProps, busy: true },
    {
      shared: [
        [Drafts, { text: "Busy words", ahead: "", sending: false }],
        [Sessions, idleSession],
        [ErrorsAt, null],
        [BoxPlaces, { here: true, inBox: true, hint: "" }],
      ],
      messages: commonMessages,
      commands: fieldCommands,
      invariant: ({ model, emitted, pending }) => {
        assert.equal(model.sends, null, "busy box never queues a kept send");
        assert.equal(
          emitted.some((e) => e._tag === "RequestedSend"),
          false,
          "busy box never emits RequestedSend",
        );
        assert.equal(
          pending.some((p) => p.command.name === "CommentField.upload"),
          false,
          "busy box never uploads pasted pictures",
        );
      },
      depth: 3,
    },
  );
  assert.ok(busy.states > 20, `explored ${busy.states} busy CommentField states`);

  // 3. Uploading + refused media + PutMedia/Typed cancellation:
  //    - While uploading, PressedSend queues keep-send/keep-alternate instead of emitting RequestedSend.
  //    - Typed or RemovedMedia clears any pending `model.sends` so edited words are never auto-sent.
  //    - A box with `refusesMedia` never triggers CommentField.upload on Pasted.
  const uploading = Story.explore(
    CommentField,
    { ...baseFieldProps, refusesMedia: "Images not supported here" },
    {
      shared: [
        [Drafts, { text: "With photo", ahead: "", sending: false }],
        [Sessions, { ...idleSession, uploading: ["blob:1"] }],
        [ErrorsAt, null],
        [BoxPlaces, { here: true, inBox: true, hint: "" }],
      ],
      messages: [
        { _tag: "Typed", text: "Changed while uploading" },
        { _tag: "PressedSend", alternate: false },
        { _tag: "PressedSend", alternate: true },
        { _tag: "PressedKey", command: "text.send" },
        {
          _tag: "PutMedia",
          from: [],
          to: ["/media/a.png"],
          stoodAt: { "/media/a.png": "blob:1" },
          send: { alternate: false, lands: true },
        },
        {
          _tag: "PutMedia",
          from: ["/media/a.png"],
          to: ["/media/a.png", "/media/b.png"],
          stoodAt: { "/media/b.png": "blob:2" },
          send: null,
        },
        { _tag: "RemovedMedia", index: 0 },
        { _tag: "Pasted", pictures: [new window.Blob(["img"], { type: "image/png" })] },
      ],
      commands: fieldCommands,
      transition: ({ before, message, after }) => {
        if (message._tag === "Typed" || message._tag === "RemovedMedia") {
          assert.equal(
            after.sends,
            null,
            `${message._tag} clears queued sends so edited words are never auto-sent`,
          );
        }
        for (const [k, v] of Object.entries(before.stoodAt)) {
          assert.equal(after.stoodAt[k], v, "stoodAt preserves landed picture keys");
        }
      },
      invariant: ({ emitted, pending }) => {
        assert.equal(
          emitted.some((e) => e._tag === "RequestedSend"),
          false,
          "uploading box holds send rather than emitting RequestedSend directly",
        );
        assert.equal(
          pending.some((p) => p.command.name === "CommentField.upload"),
          false,
          "refusesMedia never starts Upload",
        );
      },
      depth: 3,
    },
  );
  assert.ok(
    uploading.states > 20,
    `explored ${uploading.states} uploading CommentField states`,
  );

  // 4. Empty box (content: "words", no drawing): send never emits RequestedSend.
  const empty = Story.explore(CommentField, baseFieldProps, {
    shared: [
      [Drafts, null],
      [Sessions, idleSession],
      [ErrorsAt, null],
      [BoxPlaces, { here: true, inBox: true, hint: "" }],
    ],
    messages: [
      { _tag: "PressedSend", alternate: false },
      { _tag: "PressedKey", command: "text.send" },
      { _tag: "Moved" },
    ],
    commands: fieldCommands,
    invariant: ({ emitted }) => {
      assert.equal(
        emitted.some((e) => e._tag === "RequestedSend"),
        false,
        "empty box never emits RequestedSend",
      );
    },
    depth: 2,
  });
  assert.ok(empty.states >= 5, `explored ${empty.states} empty CommentField states`);
});
