/* The draft's update as a story (`Story`, effect/ui/testing): when the editor stands
   and on what words, which the Model owns while it does, what the toolbar draws from
   what the editor reports, and what a save asks of Leaf, with no page, element or Leaf
   behind it. The editor and the draft store are the browser suite's
   (tests/browser/drafts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { RecordAction } from "/runtime/effect-widget.js";
import {
  Draft,
  DraftName,
  FocusDraft,
} from "../../packages/default/widgets/lf-draft.js";
import { settleHtmlCommands } from "./story-commands.mjs";

const props = {
  id: "plan",
  exhibit: false,
  state: { edit: { value: "Old words", available: true } },
};
const rest = {
  editing: false,
  text: null,
  held: null,
  submitted: null,
  failed: false,
  typing: false,
  pointed: false,
  hovering: false,
  armed: false,
  fold: null,
  history: null,
  inside: false,
};
// The save sends the generation of the draft holding its words.
const saving = RecordAction.make({
  verb: "edit",
  detail: { value: "New words" },
  says: "Edited the draft",
  attempt: "a1",
});

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Draft, props);
    s.shared(DraftName, "the draft");
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

// A press that opens the editor on the saved words, with no edit the draft store holds,
// and leaves the user where they are.
const open = (/** @type {any} */ s) =>
  s.send({ _tag: "AskedToOpen", at: null, arrive: false, kept: null });
const opened = { ...rest, editing: true, text: "Old words", held: "Old words" };
// At rest, with the user still on the draft, as after a save from its editor (`save`).
const onDraft = { ...rest, inside: true };

/** The user types `text`, which the draft store keeps. */
const type = (/** @type {any} */ s, /** @type {string} */ text) => {
  s.send({ _tag: "TypedInEditor", text });
  return s.resolve(s.pending[0].command, Component.noop);
};

/** The user saves "New words" from the editor they are in (`EnteredDraft`), which closes. Edit can't
 *  act while the save travels, so they wait on the draft itself. */
const save = (/** @type {any} */ s) =>
  open(s)
    .send({ _tag: "EnteredDraft" })
    .send({
      _tag: "StartedSave",
      text: "New words",
      attempt: "a1",
      history: null,
    })
    .keepPending(RecordAction)
    .expectExact(FocusDraft.make(), saving)
    .resolve(FocusDraft, Component.noop);

test("a press opens the editor on the words the draft store holds, else the saved ones", () =>
  story((s) => {
    open(s);
    assert.deepEqual(s.model, opened);
    s.send({ _tag: "ClosedEditor", fold: null, history: null });
    // Words the store holds aren't the saved ones, so the caret pressed in the saved
    // words carries into none of them; the user arrives in the editor.
    s.send({ _tag: "AskedToOpen", at: [2, 2], arrive: true, kept: "Unsent words" });
    assert.deepEqual([s.model.text, s.model.held], ["Unsent words", "Unsent words"]);
    const [{ command }] = s.pending;
    assert.deepEqual(
      [command.name, command.args],
      ["ArriveInDraftEditor", { at: null, arrive: true, history: null }],
    );
    s.resolve(command, Component.noop);
  }));

test("an editor opening on the words the last one closed on takes up its history", () =>
  story((s) => {
    // The editor's words, caret and undo history as it closed (`leaf-text`'s `held`).
    const history = { kind: "draft", text: "Old words" };
    open(s).send({ _tag: "ClosedEditor", fold: null, history });
    open(s);
    // The open editor holds it from here, so the Model keeps no closed editor alive.
    assert.equal(s.model.history, null);
    let [{ command }] = s.pending;
    assert.deepEqual(
      [command.name, command.args],
      ["ArriveInDraftEditor", { at: null, arrive: false, history }],
    );
    s.resolve(command, Component.noop);
    // Words the store holds aren't the ones it closed on, so this one starts afresh.
    s.send({ _tag: "ClosedEditor", fold: null, history });
    s.send({ _tag: "AskedToOpen", at: null, arrive: true, kept: "Unsent words" });
    [{ command }] = s.pending;
    assert.deepEqual(command.args, { at: null, arrive: true, history: null });
    s.resolve(command, Component.noop);
  }));

test("the Model owns the editor's words as the user types, and the draft store keeps each", () =>
  story((s) => {
    open(s).send({ _tag: "TypedInEditor", text: "Old words!" });
    assert.equal(s.model.text, "Old words!");
    const [{ command }] = s.pending;
    assert.deepEqual(
      [command.name, command.args],
      ["KeepDraftEdit", { id: "plan", text: "Old words!" }],
    );
    s.resolve(command, Component.noop);
    // Another tab's words take the editor's place, and the editor's own echo is none.
    s.send({ _tag: "ChangedElsewhere", text: "Their words" });
    assert.equal(s.model.text, "Their words");
    s.send({ _tag: "TypedInEditor", text: "Their words" });
    assert.equal(s.pending.length, 0);
  }));

test("typing puts the toolbar away until the pointer rests on it", () =>
  story((s) => {
    type(open(s), "Old word");
    assert.deepEqual(s.model, { ...opened, text: "Old word", typing: true });
    s.send({ _tag: "PointedAtTools" });
    assert.equal(s.model.pointed, true);
    // Resting on the tools gives them presses, and the output the words typed.
    s.send({ _tag: "KeptTools" });
    assert.deepEqual(s.model, { ...opened, text: "Old word", held: "Old word" });
  }));

test("leaving the editor gives the toolbar back once the window still has focus", () =>
  story((s) => {
    type(open(s), "Old word").send({ _tag: "LeftEditor" });
    const [{ command }] = s.pending;
    assert.equal(command.name, "LeaveDraftEditor");
    // The window losing focus leaves the user in the editor and the toolbar away.
    s.resolve(command, Component.noop);
    assert.equal(s.model.typing, true);
    s.send({ _tag: "LeftEditor" });
    s.resolve(s.pending[0].command, { _tag: "KeptTools" });
    assert.deepEqual(s.model, { ...opened, text: "Old word", held: "Old word" });
  }));

// The words the `text` output holds while the editor stands.
test("the output holds the editor's words as it opens and as typing rests, until it closes", () =>
  story((s) => {
    open(s);
    assert.equal(s.model.held, "Old words");
    type(s, "Old wor").send({ _tag: "RestedTyping", text: "Old wor" });
    assert.equal(s.model.held, "Old wor");
    s.send({ _tag: "ClosedEditor", fold: null, history: null });
    assert.equal(s.model.held, null);
    // A rest the closing overtook holds nothing.
    s.send({ _tag: "RestedTyping", text: "Old w" });
    assert.deepEqual(s.model, rest);
  }));

test("the modifier held over the prose arms Edit, and leaving the prose disarms it", () =>
  story((s) => {
    s.send({ _tag: "HoveredProse", on: true, held: false });
    assert.deepEqual([s.model.hovering, s.model.armed], [true, false]);
    s.send({ _tag: "HeldModifier", held: true });
    assert.equal(s.model.armed, true);
    s.send({ _tag: "HoveredProse", on: false, held: false });
    assert.deepEqual([s.model.hovering, s.model.armed], [false, false]);
    s.send({ _tag: "HeldModifier", held: true });
    assert.equal(s.model.armed, false);
  }));

test("a save records the edit under the draft and holds its words until Leaf answers", () =>
  story((s) => {
    save(s);
    assert.deepEqual(s.model, { ...onDraft, submitted: "New words" });
    s.resolve(RecordAction, "admitted");
    assert.deepEqual(s.model, onDraft);
  }));

test("a press that would open the editor while a save travels says to wait", () =>
  story((s) => {
    save(s);
    s.send({ _tag: "AskedToOpen", at: null, arrive: true, kept: null });
    assert.equal(s.model.editing, false);
    const [{ command }] = s.pending.filter(
      (/** @type {any} */ { command }) => command.name !== "leaf/RecordAction",
    );
    assert.equal(command.name, "SayWaitForDraftSave");
    s.resolve(command, Component.noop).resolve(RecordAction, "admitted");
  }));

test("a refused save shows Retry on the reopened editor until the user types", () =>
  story((s) => {
    save(s).resolve(RecordAction, "refused");
    assert.deepEqual(s.model, { ...onDraft, failed: true });
    s.send({ _tag: "ReturnedEdit", text: "New words", arrive: false });
    assert.deepEqual(s.model, {
      ...onDraft,
      editing: true,
      text: "New words",
      held: "New words",
      failed: true,
    });
    type(s, "New words.");
    assert.equal(s.model.failed, false);
  }));

test("a save whose words another tab sent or discarded first leaves nothing to retry", () =>
  story((s) => {
    save(s).resolve(RecordAction, "unrecorded");
    assert.deepEqual(s.model, onDraft);
  }));

test("closing the editor gives the toolbar back at rest", () =>
  story((s) => {
    type(open(s), "Old word")
      .send({ _tag: "PointedAtTools" })
      .send({ _tag: "ClosedEditor", fold: null, history: null });
    assert.deepEqual(s.model, rest);
  }));

test("closing the editor the user is in puts them on Edit", () =>
  story((s) => {
    open(s)
      .send({ _tag: "EnteredDraft" })
      .send({ _tag: "ClosedEditor", fold: null, history: null });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "Draft.mark[edit]"],
    ]);
  }));

test("focus leaving the editor for its toolbar keeps the user on the draft", () =>
  story((s) => {
    open(s).send({ _tag: "EnteredDraft" });
    // The editor hears focus leave first; the toolbar it reaches is the draft's own.
    s.send({ _tag: "LeftEditor" });
    s.resolve(s.pending[0].command, Component.noop);
    assert.equal(s.model.inside, false);
    s.send({ _tag: "EnteredDraft" });
    s.send({ _tag: "ClosedEditor", fold: null, history: null });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "Draft.mark[edit]"],
    ]);
    // Leaving the draft for the page, a close leaves the user where they went.
    open(s).send({ _tag: "LeftDraft" });
    s.send({ _tag: "ClosedEditor", fold: null, history: null }).expectNone();
  }));

test("a discard by pointer folds the draft back from the height the editor took", () =>
  story((s) => {
    open(s).send({ _tag: "ClosedEditor", fold: 240, history: null });
    assert.equal(s.model.fold, 240);
    // Opening again forgets it, so a close that folds nothing leaves none.
    open(s);
    assert.equal(s.model.fold, null);
    s.send({ _tag: "ClosedEditor", fold: null, history: null });
    assert.equal(s.model.fold, null);
  }));

// A mark's press, by pointer or by its key, acts while the view draws its mark live:
// Edit at rest, Save and Discard in the open editor.
test("a toolbar press acts once, while its mark is live", () =>
  story((s) => {
    const asked = () =>
      s.pending.map((/** @type {any} */ { command }) => [command.name, command.args]);
    s.send({ _tag: "PressedTool", tool: "save" });
    assert.equal(s.pending.length, 0);
    s.send({ _tag: "PressedTool", tool: "edit" });
    assert.deepEqual(asked(), [["OpenDraftEdit", { id: "plan", saved: "Old words" }]]);
    s.resolve(s.pending[0].command, Component.noop);
    open(s).send({ _tag: "PressedTool", tool: "edit" });
    assert.equal(s.pending.length, 0);
    // Discard by pointer says so, for the fold back from the editor's room.
    s.send({ _tag: "PressedTool", tool: "cancel", pointer: true });
    assert.deepEqual(asked(), [
      [
        "DiscardDraftEdit",
        { id: "plan", saved: "Old words", text: "Old words", pointer: true },
      ],
    ]);
    s.resolve(s.pending[0].command, Component.noop);
  }));
