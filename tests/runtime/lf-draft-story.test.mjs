/* The draft's update as a story (`Story`, effect/ui/testing): what the toolbar draws
   from what its editor reports, and what a save asks of Leaf, with no page, element or
   Leaf behind it. The editor is the browser suite's (tests/browser/drafts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { RecordAction } from "/runtime/effect-widget.js";
import { Draft, FocusDraft } from "../../packages/default/widgets/lf-draft.js";
import { settleHtmlCommands } from "./story-commands.mjs";

const props = {
  id: "plan",
  exhibit: false,
  named: "the draft",
  state: { edit: { value: "Old words", available: true } },
};
const rest = {
  editing: false,
  held: null,
  submitted: null,
  failed: false,
  typing: false,
  pointed: false,
  armed: false,
  asked: null,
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
    steps(yield* Story.make(Draft, props));
  }).pipe(Effect.scoped, Effect.runSync);

/** The user saves "New words" from the editor they are in, which closes. Edit can't
 *  act while the save travels, so they wait on the draft itself. */
const save = (/** @type {any} */ s) =>
  s
    .send({ _tag: "OpenedEditor", text: "Old words" })
    .send({ _tag: "StartedSave", text: "New words", attempt: "a1" })
    .keepPending(RecordAction)
    .send({ _tag: "ClosedEditor", focused: true })
    .expectExact(saving, FocusDraft.make())
    .resolve(FocusDraft, Component.noop);

const opened = { ...rest, editing: true, held: "Old words" };

test("typing puts the toolbar away until the pointer rests on it", () =>
  story((s) => {
    s.send({ _tag: "OpenedEditor", text: "Old words" }).send({ _tag: "TypedInEditor" });
    assert.deepEqual(s.model, { ...opened, typing: true });
    s.send({ _tag: "PointedAtTools" });
    assert.equal(s.model.pointed, true);
    s.send({ _tag: "KeptTools" });
    assert.deepEqual(s.model, opened);
  }));

// The words the `text` output holds while the editor stands.
test("the Model holds the editor's words as it opens and as typing rests, until it closes", () =>
  story((s) => {
    s.send({ _tag: "OpenedEditor", text: "Old words" });
    assert.equal(s.model.held, "Old words");
    s.send({ _tag: "TypedInEditor" }).send({ _tag: "RestedTyping", text: "Old wor" });
    assert.equal(s.model.held, "Old wor");
    s.send({ _tag: "ClosedEditor", focused: false });
    assert.equal(s.model.held, null);
    // A rest the closing overtook holds nothing.
    s.send({ _tag: "RestedTyping", text: "Old w" });
    assert.deepEqual(s.model, rest);
  }));

test("a save records the edit under the draft and holds its words until Leaf answers", () =>
  story((s) => {
    save(s);
    assert.deepEqual(s.model, { ...rest, submitted: "New words" });
    s.resolve(RecordAction, "admitted");
    assert.deepEqual(s.model, rest);
  }));

test("a refused save shows Retry on the reopened editor until the user types", () =>
  story((s) => {
    save(s).resolve(RecordAction, "refused");
    assert.deepEqual(s.model, { ...rest, failed: true });
    s.send({ _tag: "OpenedEditor", text: "Old words" });
    assert.deepEqual(s.model, { ...opened, failed: true });
    s.send({ _tag: "TypedInEditor" });
    assert.equal(s.model.failed, false);
  }));

test("a save whose words another tab sent or discarded first leaves nothing to retry", () =>
  story((s) => {
    save(s).resolve(RecordAction, "unrecorded");
    assert.deepEqual(s.model, rest);
  }));

test("closing the editor gives the toolbar back at rest", () =>
  story((s) => {
    s.send({ _tag: "OpenedEditor", text: "Old words" })
      .send({ _tag: "TypedInEditor" })
      .send({ _tag: "PointedAtTools" })
      .send({ _tag: "ClosedEditor", focused: false });
    assert.deepEqual(s.model, rest);
  }));

test("closing the editor the user is in puts them on Edit", () =>
  story((s) => {
    s.send({ _tag: "OpenedEditor", text: "Old words" }).send({
      _tag: "ClosedEditor",
      focused: true,
    });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "Draft.mark[edit]"],
    ]);
  }));

// A mark's press, by pointer or by its key, is one the editor takes (`asked`), while the
// view draws the mark live: Edit at rest, Save and Discard in the open editor.
test("a toolbar press asks the editor once, while its mark is live", () =>
  story((s) => {
    s.send({ _tag: "PressedTool", tool: "save" });
    assert.equal(s.model.asked, null);
    s.send({ _tag: "PressedTool", tool: "edit" });
    assert.deepEqual(s.model.asked, { tool: "edit", count: 1, pointer: false });
    s.send({ _tag: "OpenedEditor", text: "Old words" });
    s.send({ _tag: "PressedTool", tool: "edit" });
    assert.deepEqual(s.model.asked, { tool: "edit", count: 1, pointer: false });
    // Discard by pointer says so, for the fold back from the editor's room.
    s.send({ _tag: "PressedTool", tool: "cancel", pointer: true });
    assert.deepEqual(s.model.asked, { tool: "cancel", count: 2, pointer: true });
  }));
