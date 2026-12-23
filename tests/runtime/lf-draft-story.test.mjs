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
  ClearSaved,
  Draft,
  DraftName,
  FocusDraft,
  mergeParagraphs,
  RestTyping,
} from "../../packages/default/widgets/lf-draft.js";

const props = {
  id: "plan",
  exhibit: false,
  state: { edit: { value: "Old words", available: true } },
};
const rest = {
  editing: false,
  text: null,
  wrote: false,
  opened: null,
  held: null,
  submitted: null,
  failed: false,
  confirming: false,
  typing: false,
  hovering: false,
  armed: false,
  fold: null,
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
const opened = {
  ...rest,
  editing: true,
  text: "Old words",
  opened: "Old words",
  held: "Old words",
};

/** The user types `text`, which starts the rest timer. */
const type = (/** @type {any} */ s, /** @type {string} */ text) =>
  s.send({ _tag: "TypedInEditor", text }).keepPending(RestTyping);

/** The user saves "New words" from the editor they are in, which closes and returns
 *  focus to the draft itself. */
const save = (/** @type {any} */ s) =>
  open(s)
    .send({
      _tag: "StartedSave",
      text: "New words",
      attempt: "a1",
      focused: true,
    })
    .keepPending(ClearSaved)
    .keepPending(RecordAction)
    .expectExact(FocusDraft.make(), ClearSaved.make(), saving)
    .resolve(FocusDraft, Component.noop);

test("a press opens the editor on the words the draft store holds, else the saved ones", () =>
  story((s) => {
    open(s);
    assert.deepEqual(s.model, opened);
    s.send({ _tag: "ClosedEditor", focused: false, fold: null });
    // Words the store holds aren't the saved ones, so the caret pressed in the saved
    // words carries into none of them; the user arrives in the editor.
    s.send({ _tag: "AskedToOpen", at: [2, 2], arrive: true, kept: "Unsent words" });
    assert.deepEqual(
      [s.model.text, s.model.opened, s.model.held],
      ["Unsent words", "Unsent words", "Unsent words"],
    );
    const [{ command }] = s.pending;
    assert.deepEqual(
      [command.name, command.args],
      ["ArriveInDraftEditor", { at: null, arrive: true }],
    );
    s.resolve(command, Component.noop);
  }));

test("the Model follows the editor's words, and the editor keeps the words it opened on", () =>
  story((s) => {
    type(open(s), "Old words!");
    assert.equal(s.model.text, "Old words!");
    // The words the editor draws from stay those it opened on, so a Model a step
    // behind the editor never loads its older words into it.
    assert.equal(s.model.opened, "Old words");
    // Another tab's words, which the draft's element puts in the editor, take the
    // Model's, and the editor's own echo starts no new command.
    s.send({ _tag: "ChangedElsewhere", text: "Their words" });
    assert.deepEqual(
      [s.model.text, s.model.opened, s.model.held],
      ["Their words", "Old words", "Their words"],
    );
    s.send({ _tag: "TypedInEditor", text: "Their words" });
    assert.deepEqual(
      s.pending.map((/** @type {any} */ { command }) => command.name),
      ["RestDraftTyping"],
    );
    s.resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual([s.model.text, s.model.held], ["Their words", "Their words"]);
  }));

test("typing puts the toolbar away until the pointer rests on it", () =>
  story((s) => {
    type(open(s), "Old word");
    assert.deepEqual(s.model, {
      ...opened,
      wrote: true,
      text: "Old word",
      typing: true,
    });
    // Resting on the tools reveals and arms them, and gives the output the words typed.
    s.send({ _tag: "KeptTools" });
    assert.deepEqual(s.model, {
      ...opened,
      wrote: true,
      text: "Old word",
      held: "Old word",
    });
    s.resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(s.model, {
      ...opened,
      wrote: true,
      text: "Old word",
      held: "Old word",
    });
  }));

test("leaving the editor gives the toolbar back once the window still has focus", () =>
  story((s) => {
    type(open(s), "Old word").send({ _tag: "LeftEditor" });
    const leave = s.pending.find(
      (/** @type {any} */ { command }) => command.name === "LeaveDraftEditor",
    );
    assert.ok(leave);
    // The window losing focus leaves the user in the editor and the toolbar away.
    s.resolve(leave.command, Component.noop);
    assert.equal(s.model.typing, true);
    s.send({ _tag: "LeftEditor" });
    const leaveAgain = s.pending.find(
      (/** @type {any} */ { command }) => command.name === "LeaveDraftEditor",
    );
    s.resolve(leaveAgain.command, { _tag: "KeptTools" });
    assert.deepEqual(s.model, {
      ...opened,
      wrote: true,
      text: "Old word",
      held: "Old word",
    });
    s.resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(s.model, {
      ...opened,
      wrote: true,
      text: "Old word",
      held: "Old word",
    });
  }));

// The words the `text` output holds while the editor stands.
test("the output holds the editor's words as it opens and as typing rests, until it closes", () =>
  story((s) => {
    open(s);
    assert.equal(s.model.held, "Old words");
    type(s, "Old wor").resolve(RestTyping, { _tag: "RestedTyping" });
    assert.equal(s.model.held, "Old wor");
    s.send({ _tag: "ClosedEditor", focused: false, fold: null });
    assert.equal(s.model.held, null);
    // A rest the closing overtook holds nothing.
    s.send({ _tag: "RestedTyping" });
    assert.deepEqual(s.model, { ...rest, wrote: true });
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
    assert.deepEqual(s.model, { ...rest, submitted: "New words", confirming: true });
    s.resolve(RecordAction, "admitted");
    assert.deepEqual(s.model, { ...rest, confirming: true });
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.deepEqual(s.model, rest);
  }));

test("a press that would open the editor while a save travels says to wait", () =>
  story((s) => {
    save(s);
    s.send({ _tag: "AskedToOpen", at: null, arrive: true, kept: null });
    assert.equal(s.model.editing, false);
    const [{ command }] = s.pending.filter(
      (/** @type {any} */ { command }) =>
        command.name !== "leaf/RecordAction" && command.name !== "ClearDraftSaved",
    );
    assert.equal(command.name, "SayWaitForDraftSave");
    s.resolve(command, Component.noop)
      .resolve(RecordAction, "admitted")
      .resolve(ClearSaved, { _tag: "ClearedSaved" });
  }));

test("a refused save shows Retry on the reopened editor until the user types", () =>
  story((s) => {
    save(s).resolve(RecordAction, "refused");
    assert.deepEqual(s.model, { ...rest, failed: true });
    s.send({ _tag: "ReturnedEdit", text: "New words", arrive: false });
    assert.deepEqual(s.model, {
      ...rest,
      editing: true,
      text: "New words",
      opened: "New words",
      held: "New words",
      failed: true,
    });
    type(s, "New words.");
    assert.equal(s.model.failed, false);
    s.resolve(RestTyping, { _tag: "RestedTyping" }).resolve(ClearSaved, {
      _tag: "ClearedSaved",
    });
  }));

test("a save whose words another tab sent or discarded first leaves nothing to retry", () =>
  story((s) => {
    save(s).resolve(RecordAction, "unrecorded");
    assert.deepEqual(s.model, { ...rest, confirming: true });
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.deepEqual(s.model, rest);
  }));

test("the saved confirmation clears on reopen, refusal, or timer and skips unchanged closes", () =>
  story((s) => {
    open(s).send({ _tag: "ClosedEditor", focused: false, fold: null });
    assert.equal(s.model.confirming, false);
    assert.equal(s.pending.length, 0);

    save(s).resolve(RecordAction, "admitted");
    assert.equal(s.model.confirming, true);
    open(s);
    assert.equal(s.model.confirming, false);
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.equal(s.model.confirming, false);
    s.send({ _tag: "ClosedEditor", focused: false, fold: null });

    save(s).resolve(RecordAction, "refused");
    assert.equal(s.model.confirming, false);
    assert.equal(s.model.failed, true);
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
  }));

test("closing the editor gives the toolbar back at rest", () =>
  story((s) => {
    type(open(s), "Old word")
      .send({ _tag: "ClosedEditor", focused: false, fold: null })
      .resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(s.model, { ...rest, wrote: true });
  }));

test("closing the editor the user is in returns focus to the draft", () =>
  story((s) => {
    open(s)
      .send({ _tag: "ClosedEditor", focused: true, fold: null })
      .expectExact(FocusDraft.make())
      .resolve(FocusDraft, Component.noop);
  }));

test("a discard by pointer folds the draft back from the height the editor took", () =>
  story((s) => {
    open(s).send({ _tag: "ClosedEditor", focused: false, fold: 240 });
    assert.equal(s.model.fold, 240);
    // Opening again forgets it, so a close that folds nothing leaves none.
    open(s);
    assert.equal(s.model.fold, null);
    s.send({ _tag: "ClosedEditor", focused: false, fold: null });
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
      ["DiscardDraftEdit", { id: "plan", saved: "Old words", pointer: true }],
    ]);
    s.resolve(s.pending[0].command, Component.noop);
  }));

test("a save keeps each paragraph the user changed and takes the agent's others", () => {
  const was = "Hi all,\n\nPrices go up. We put in a board.\n\nSee you soon.\n\nJo";
  const change = (/** @type {string} */ from, /** @type {string} */ to) =>
    was.replace(from, to);
  for (const [name, own, now, merged] of [
    [
      "the user changed nothing",
      was,
      change("Prices", "Rents"),
      change("Prices", "Rents"),
    ],
    ["the agent changed nothing", change("Jo", "Jo B"), was, change("Jo", "Jo B")],
    ["both made one change", `${was}\n\nBye.`, `${was}\n\nBye.`, `${was}\n\nBye.`],
    [
      "different paragraphs",
      change("Jo", "Jo B"),
      change("See you soon.\n\n", ""),
      "Hi all,\n\nPrices go up. We put in a board.\n\nJo B",
    ],
    [
      "one paragraph",
      change("Prices", "All prices"),
      change("a board", "two boards").replace("soon", "Friday"),
      change("Prices", "All prices").replace("soon", "Friday"),
    ],
    [
      "a paragraph each at the end",
      `${was} Bloggs\n\nMine.`,
      `${was}\n\nBye.`,
      `${was} Bloggs\n\nMine.\n\nBye.`,
    ],
    [
      "a blank line out beside a paragraph the agent joined",
      change("board.\n\nSee", "board.\nSee"),
      change("board.\n\nSee", "board. See"),
      change("board.\n\nSee", "board.\nSee"),
    ],
  ])
    assert.equal(mergeParagraphs(was, own, now), merged, name);
});

test("a save puts the user's words where the agent moved their paragraph", () => {
  const rent = (/** @type {number} */ flat, /** @type {string} */ day) =>
    `Rent for flat ${flat} is due on ${day}.`;
  const [open, mine, cut] = [
    "Prices go up in May. Nobody likes it.",
    "Prices rise in May. Nobody likes it.",
    "Prices go up in May.",
  ];
  for (const [name, was, own, now, merged] of [
    [
      "moved and cut",
      [open, "B", "C"],
      [mine, "B", "C"],
      ["B", "C", cut],
      ["B", "C", mine],
    ],
    [
      "all moved",
      [open, "B", "C", "D"],
      [mine, "B", "C", "D"],
      ["D", "C", "B", open],
      ["D", "C", "B", mine],
    ],
    [
      "two alike changed places",
      [rent(1, "Monday"), rent(2, "Monday")],
      [rent(1, "Friday"), rent(2, "Sunday")],
      [rent(2, "Monday"), rent(1, "Monday")],
      [rent(2, "Sunday"), rent(1, "Friday")],
    ],
    [
      "one like it changed, and it went",
      [rent(1, "Monday"), rent(2, "Monday")],
      [rent(1, "Friday"), rent(2, "Monday")],
      [rent(2, "Tuesday")],
      [rent(1, "Friday"), rent(2, "Monday")],
    ],
    [
      "split in two by the user",
      [open, "B", "C"],
      ["Prices rise in May.", "Nobody likes it.", "B", "C"],
      ["B", open, "C"],
      ["Prices rise in May.", "Nobody likes it.", "B", open, "C"],
    ],
  ]) {
    const text = (/** @type {string[]} */ paragraphs) => paragraphs.join("\n\n");
    assert.equal(mergeParagraphs(text(was), text(own), text(now)), text(merged), name);
  }
});
