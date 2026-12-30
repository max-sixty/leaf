/* The draft's update as a story (`Story`, effect/ui/testing): when the editor stands
   and on what words, which the Model owns while it does, what the toolbar draws from
   what the editor reports, and what a save asks of Leaf, with no page, element or Leaf
   behind it. The editor and the draft store are the browser suite's
   (tests/e2e/browser/drafts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Draft as LeafDraft, Focus, RecordAction } from "/runtime/effect-widget.js";
import {
  ClearSaved,
  Draft,
  DraftName,
  DraftRoot,
  joined,
  RestTyping,
} from "../../packages/default/widgets/lf-draft.js";

const props = {
  id: "plan",
  readonly: false,
  state: {
    edit: { value: "Old words", detail: { value: "Old words" }, available: true },
  },
};
// What an edit of the saved words begins from.
const began = { over: "Old words" };
const rest = {
  editing: false,
  text: null,
  began,
  wrote: null,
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
  summary: "Edited the draft",
  attempt: "a1",
});

/** @param {(s: any) => void} steps @param {object} [extra] */
const story = (steps, extra = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Draft, { ...props, ...extra });
    s.shared(DraftName, "the draft");
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

// A press that opens the editor on the saved words, with no edit the draft store holds,
// and leaves the user where they are.
const open = (/** @type {any} */ s) =>
  s.send({ _tag: "AskedToOpen", at: null, arrive: false });
const opened = {
  ...rest,
  editing: true,
  text: "Old words",
  opened: "Old words",
  held: "Old words",
};

/** What the Model holds of the edit, beside the saved words' reading. */
const editing = (/** @type {any} */ s) => {
  const { drawn: _, ...model } = s.model;
  return model;
};

/** The user types `text`, which starts the rest timer. */
const type = (/** @type {any} */ s, /** @type {string} */ text) =>
  s.send({ _tag: "TypedInEditor", text }).keepPending(RestTyping);

const focusDraft = Focus.make({ ref: DraftRoot, cause: "return" });
const clearDraft = LeafDraft.set({ id: "plan", verb: "edit" }, null);
/** @param {any} s @param {{ focused?: boolean, fold?: number | null }} [opts] */
const close = (s, { focused = false, fold = null } = {}) =>
  s
    .send({ _tag: "ClosedEditor", focused, fold, stood: null, clear: "clear" })
    .resolve(clearDraft, Component.noop);

/** The user saves "New words" from the editor they are in, which closes and returns
 *  focus to the draft itself. */
const save = (/** @type {any} */ s) =>
  open(s)
    .send({
      _tag: "StartedSave",
      text: "New words",
      unmerged: [],
      attempt: "a1",
      focused: true,
      stood: null,
    })
    .keepPending(ClearSaved)
    .keepPending(RecordAction)
    .expectExact(focusDraft, ClearSaved.make(), saving)
    .resolve(Focus, Component.noop);

test("a press opens the editor on the words the draft store holds, else the saved ones", () => {
  story((s) => {
    open(s);
    assert.deepEqual(editing(s), opened);
  });
  // Words the store holds aren't the saved ones, so the caret pressed in the saved
  // words carries into none of them; the user arrives in the editor.
  story(
    (s) => {
      close(s);
      s.send({ _tag: "AskedToOpen", at: [2, 2], arrive: true });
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
    },
    { draft: { attempt: "a1", text: "Unsent words", payload: began } },
  );
});

test("the Model follows the editor's words, and the editor keeps the words it opened on", () =>
  story((s) => {
    type(open(s), "Old words!");
    assert.equal(s.model.text, "Old words!");
    // The words the editor draws from stay those it opened on, so a Model a step
    // behind the editor never loads its older words into it.
    assert.equal(s.model.opened, "Old words");
    // Another tab's words, which the draft's element puts in the editor, take the
    // Model's, and the editor's own echo starts no new command.
    s.send({ _tag: "ChangedElsewhere", text: "Their words", began });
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
    assert.deepEqual(editing(s), {
      ...opened,
      wrote: "Old word",
      text: "Old word",
      typing: true,
    });
    // Resting on the tools reveals and arms them, and gives the output the words typed.
    s.send({ _tag: "KeptTools" });
    assert.deepEqual(editing(s), {
      ...opened,
      wrote: "Old word",
      text: "Old word",
      held: "Old word",
    });
    s.resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(editing(s), {
      ...opened,
      wrote: "Old word",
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
    assert.deepEqual(editing(s), {
      ...opened,
      wrote: "Old word",
      text: "Old word",
      held: "Old word",
    });
    s.resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(editing(s), {
      ...opened,
      wrote: "Old word",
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
    close(s);
    assert.equal(s.model.held, null);
    // A rest the closing overtook holds nothing.
    s.send({ _tag: "RestedTyping" });
    assert.deepEqual(editing(s), { ...rest, wrote: "Old wor" });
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
    assert.deepEqual(editing(s), { ...rest, submitted: "New words", confirming: true });
    s.resolve(RecordAction, "admitted");
    assert.deepEqual(editing(s), { ...rest, confirming: true });
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.deepEqual(editing(s), rest);
  }));

test("a press that would open the editor while a save travels says to wait", () =>
  story((s) => {
    save(s);
    s.send({ _tag: "AskedToOpen", at: null, arrive: true });
    assert.equal(s.model.editing, false);
    const [{ command }] = s.pending.filter(
      (/** @type {any} */ { command }) =>
        command.name !== "leaf/RecordAction" && command.name !== "ClearDraftSaved",
    );
    assert.equal(command.name, "leaf/Announce");
    s.resolve(command, Component.noop)
      .resolve(RecordAction, "admitted")
      .resolve(ClearSaved, { _tag: "ClearedSaved" });
  }));

test("a refused save shows Retry on the reopened editor until the user types", () =>
  story((s) => {
    save(s).resolve(RecordAction, "refused");
    assert.deepEqual(editing(s), { ...rest, failed: true });
    s.send({ _tag: "ReturnedEdit", text: "New words", began, arrive: false });
    assert.deepEqual(editing(s), {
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
    assert.deepEqual(editing(s), { ...rest, confirming: true });
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.deepEqual(editing(s), rest);
  }));

test("the saved confirmation clears on reopen, refusal, or timer and skips unchanged closes", () =>
  story((s) => {
    close(open(s));
    assert.equal(s.model.confirming, false);
    assert.equal(s.pending.length, 0);

    save(s).resolve(RecordAction, "admitted");
    assert.equal(s.model.confirming, true);
    open(s);
    assert.equal(s.model.confirming, false);
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
    assert.equal(s.model.confirming, false);
    close(s);

    save(s).resolve(RecordAction, "refused");
    assert.equal(s.model.confirming, false);
    assert.equal(s.model.failed, true);
    s.resolve(ClearSaved, { _tag: "ClearedSaved" });
  }));

test("closing the editor gives the toolbar back at rest", () =>
  story((s) => {
    close(type(open(s), "Old word")).resolve(RestTyping, { _tag: "RestedTyping" });
    assert.deepEqual(editing(s), { ...rest, wrote: "Old word" });
  }));

test("closing the editor the user is in returns focus to the draft", () =>
  story((s) => {
    open(s)
      .send({
        _tag: "ClosedEditor",
        focused: true,
        fold: null,
        stood: null,
        clear: "clear",
      })
      .expectExact(focusDraft, clearDraft)
      .resolve(Focus, Component.noop)
      .resolve(clearDraft, Component.noop);
  }));

test("a discard by pointer folds the draft back from the height the editor took", () =>
  story((s) => {
    close(open(s), { fold: 240 });
    assert.equal(s.model.fold, 240);
    // Opening again forgets it, so a close that folds nothing leaves none.
    open(s);
    assert.equal(s.model.fold, null);
    close(s);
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
    const box = { id: "plan", fresh: began, began };
    assert.deepEqual(asked(), [["OpenDraftEdit", box]]);
    s.resolve(s.pending[0].command, Component.noop);
    open(s).send({ _tag: "PressedTool", tool: "edit" });
    assert.equal(s.pending.length, 0);
    // Discard by pointer says so, for the fold back from the editor's room.
    s.send({ _tag: "PressedTool", tool: "cancel", pointer: true });
    assert.deepEqual(asked(), [["DiscardDraftEdit", { ...box, pointer: true }]]);
    s.resolve(s.pending[0].command, Component.noop);
  }));

/** @param {string[]} paragraphs */
const letter = (...paragraphs) => paragraphs.join("\n\n");

test("a save takes in each paragraph only the agent changed, else stands as typed", () => {
  const [fee, clubs, coat] = ["The fee is £184.", "Clubs start late.", "Bring a coat."];
  const was = letter(fee, clubs, coat);
  for (const [name, own, now, text, unmerged, from = was] of [
    ["the user changed nothing", was, letter(fee, clubs), letter(fee, clubs), []],
    ["the agent changed nothing", letter(clubs), was, letter(clubs), []],
    [
      "a paragraph each",
      letter("The fee is due.", clubs, coat),
      letter(fee, clubs, "Bring boots.", "Bye."),
      letter("The fee is due.", clubs, "Bring boots.", "Bye."),
      [],
    ],
    [
      "one paragraph, and the agent another",
      letter("The fee is due.", clubs, coat),
      letter("The fee is £201.", clubs, "Bring boots."),
      letter("The fee is due.", clubs, coat),
      [
        { was: fee, now: "The fee is £201." },
        { was: coat, now: "Bring boots." },
      ],
    ],
    [
      "one paragraph the same way, and the agent another",
      letter("The fee is £201.", clubs, coat),
      letter("The fee is £201.", clubs, "Bring boots."),
      letter("The fee is £201.", clubs, coat),
      [
        { was: fee, now: "The fee is £201." },
        { was: coat, now: "Bring boots." },
      ],
    ],
    [
      "a paragraph the user changed and the agent moved",
      letter(fee, clubs, "Bring boots."),
      letter(coat, fee, clubs),
      letter(fee, clubs, "Bring boots."),
      [
        { was: "", now: `${coat}\n\n` },
        { was: `\n\n${coat}`, now: "" },
      ],
    ],
    [
      "a sentence the user moved and the agent took out",
      letter("Hello.", clubs, `${coat} ${fee}`),
      letter("Hello.", clubs, coat),
      letter("Hello.", clubs, `${coat} ${fee}`),
      [{ was: `Hello. ${fee}`, now: "Hello." }],
      letter(`Hello. ${fee}`, clubs, coat),
    ],
    [
      "one sentence out of a paragraph, each to another",
      letter("The fee", clubs, `${coat} is £184.`),
      letter("The fee", `${clubs} is £184.`, coat),
      letter("The fee", clubs, `${coat} is £184.`),
      [
        { was: "The fee is £184.", now: "The fee" },
        { was: clubs, now: `${clubs} is £184.` },
      ],
    ],
    [
      "one paragraph both added, in two places",
      letter(fee, "Bye.", clubs, coat),
      letter(fee, clubs, coat, "Bye."),
      letter(fee, "Bye.", clubs, coat),
      [{ was: "", now: "\n\nBye." }],
    ],
    [
      "a copy each of one paragraph out",
      letter(clubs, fee, coat),
      letter(fee, clubs, coat),
      letter(clubs, fee, coat),
      [{ was: `${fee}\n\n`, now: "" }],
      letter(fee, clubs, fee, coat),
    ],
    [
      "lines with no blank one between them, which are one paragraph",
      "Hi,\nThe fee is due.\nJo",
      "Hi,\nThe fee is £184.\nJo B",
      "Hi,\nThe fee is due.\nJo",
      [{ was: "Hi,\nThe fee is £184.\nJo", now: "Hi,\nThe fee is £184.\nJo B" }],
      "Hi,\nThe fee is £184.\nJo",
    ],
    [
      "paragraphs with spaces on the blank line",
      `${fee}\n  \nMine.`,
      `The fee is £201.\n  \n${coat}`,
      "The fee is £201.\n  \nMine.",
      [],
      `${fee}\n  \n${coat}`,
    ],
  ])
    assert.deepEqual(joined(from, own, now), { text, unmerged }, name);
});

test("a save of a paragraph the agent changed too is what the user typed", () => {
  const [nine, elm, coat] = [
    "Come at nine.",
    "The door is on Elm Street.",
    "Wear a coat.",
  ];
  const [hung, came, must] = ["He hung there.", "The sinners came up.", "It must go."];
  for (const [name, was, own, now] of [
    [
      "a price beside a sentence of theirs (#11846)",
      "The term costs £184 a child.",
      "The term costs £184 a child. Cheques are fine too.",
      "The term costs £201 a child.",
    ],
    [
      "a sentence beside a paragraph of theirs (#11987)",
      letter(nine, elm, coat),
      letter(nine, "Parking is free.", `${elm} It is green.`, `${coat} And boots.`),
      letter(nine, `${elm} Ring twice.`, coat),
    ],
    [
      "two sentences joined, one of which they reworded (#12065)",
      `${hung} ${came} ${must}`,
      `${hung} ${came} Something had to be done.`,
      `${hung} The sinners came up and it must go.`,
    ],
    [
      "a sentence moved into their paragraph (#12078)",
      letter(`${hung} ${came}`, must),
      letter(`${hung} ${came}`, "It must go now."),
      letter(hung, `${came} ${must}`),
    ],
    [
      "a price in their sentence, and the next one out (#12096)",
      "The fee is £184 a child. We hold a raffle.",
      "The fee is £184 each. We hold a raffle.",
      "The fee is £201 a child.",
    ],
  ]) {
    const { text, unmerged } = joined(was, own, now);
    assert.equal(text, own, name);
    assert.ok(unmerged.length, name);
  }
});
