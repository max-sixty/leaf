/* The draft's update as a story (`Story`, effect/ui/testing): when the editor stands
   and on what words, which the Model owns while it does, what the toolbar draws from
   what the editor reports, and what a save asks of Leaf, with no page, element or Leaf
   behind it. The editor and the draft store are the browser suite's
   (tests/e2e/browser/drafts). */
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
  mergeEdits,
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

/** What the Model holds of the edit, beside the saved words' reading. */
const editing = (/** @type {any} */ s) => {
  const { drawn: _, ...model } = s.model;
  return model;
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
      unmerged: [],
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
    assert.deepEqual(editing(s), opened);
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
    s.send({ _tag: "ClosedEditor", focused: false, fold: null });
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
    assert.deepEqual(editing(s), { ...rest, failed: true });
    s.send({ _tag: "ReturnedEdit", text: "New words", arrive: false });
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
    assert.deepEqual(editing(s), { ...rest, wrote: "Old word" });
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

test("a save keeps the words the user changed and takes the agent's other changes", () => {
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
      change("Prices", "All prices")
        .replace("a board", "two boards")
        .replace("soon", "Friday"),
    ],
    [
      "one sentence",
      change("a board", "a board, by the gate"),
      change("We put", "I put"),
      change("a board", "a board, by the gate"),
    ],
    [
      "one word of a sentence, and another sentence",
      change("go up", "go down"),
      change("go up", "rise").replace("a board", "two boards"),
      change("go up", "go down"),
    ],
    [
      "both rewrote a sentence",
      change("We put in a board.", "A board now stands by the gate."),
      change("We put in a board.", "We put a sign in."),
      change("We put in a board.", "A board now stands by the gate."),
    ],
    [
      "a sentence each at the end of a paragraph",
      change("a board.", "a board. Come and see it."),
      change("a board.", "two boards. Ask Mel."),
      change("a board.", "two boards. Ask Mel. Come and see it."),
    ],
    [
      "the user's sentence, and one more",
      change("a board.", "a board. Come and see it."),
      change("a board.", "a board. Come and see it. Ask Mel."),
      change("a board.", "a board. Come and see it."),
    ],
    [
      "a paragraph each, one starting as the other does",
      `${was}\n\nMel`,
      `${was}\n\nMelanie brings the cake.`,
      `${was}\n\nMel`,
    ],
    [
      "a sentence the user wrote on from as another device saved it",
      change("a board.", "a board. We meet at six."),
      change("a board.", "a board. We meet at "),
      change("a board.", "a board. We meet at six."),
    ],
    [
      "words side by side",
      change("a board", "a board by the gate"),
      change("a board", "two boards"),
      change("a board", "a board by the gate"),
    ],
    [
      "one word the same way, and another word",
      change("Prices go", "Fees go"),
      change("Prices go up", "Fees go right up"),
      change("Prices go", "Fees go"),
    ],
    [
      "a word each of a short sentence",
      change("Prices go up", "Rents go up"),
      change("Prices go up", "Prices go down"),
      change("Prices go up", "Rents go up"),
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
    assert.equal(mergeEdits(was, own, now).text, merged, name);
});

test("no sentence of the agent's lands in another paragraph as the user adds and drops them", () => {
  const [nine, elm, coat] = [
    "We open at nine.",
    "The door is on Elm Street.",
    "Bring a coat.",
  ];
  const parking = "Parking is free.";
  for (const [name, own, now, merged] of [
    [
      "one added before two the user changed",
      [nine, parking, `${elm} It is green.`, `${coat} Wear boots.`],
      [nine, `${elm} Ring twice.`, coat],
      [nine, parking, `${elm} It is green.`, `${coat} Wear boots.`],
    ],
    [
      "one taken out before two the user changed",
      [`${elm} It is green.`, `${coat} Wear boots.`],
      [nine, `${elm} Ring twice.`, coat],
      [`${elm} It is green.`, `${coat} Wear boots.`],
    ],
    // The agent's sentence has no paragraph left to stand in.
    [
      "its own taken out",
      [`${elm} It is green.`, `${coat} Wear boots.`],
      [`${nine} Ring twice.`, elm, coat],
      [`${elm} It is green.`, `${coat} Wear boots.`],
    ],
    [
      "another put in the place of its own",
      [nine, parking, coat],
      [nine, `${elm} Ring twice.`, coat],
      [nine, parking, coat],
    ],
  ]) {
    const text = (/** @type {string[]} */ paragraphs) => paragraphs.join("\n\n");
    assert.equal(
      mergeEdits(text([nine, elm, coat]), text(own), text(now)).text,
      text(merged),
      name,
    );
  }
});

test("no sentence in the user's box goes or stands twice as the agent recuts the paragraph", () => {
  const [he, sinners, must] = ["He hung there.", "The sinners came up.", "It must go."];
  const mine = "Something had to be done.";
  const joined = "The sinners came up and it must go.";
  for (const [name, was, own, now, merged] of [
    [
      "two joined, the user's own rewrite in one",
      [he, sinners, must],
      [he, sinners, mine],
      [he, joined],
      [he, sinners, mine],
    ],
    [
      "two joined, the user's own rewrite in another",
      [he, sinners, must],
      ["He hung on.", sinners, must],
      [he, joined],
      ["He hung on.", sinners, must],
    ],
    [
      "one split",
      [he, joined],
      [he, mine],
      [he, "The sinners came up.", "And it must go."],
      [he, mine],
    ],
    [
      "two swapped, one the user reworded",
      [he, sinners, must],
      ["He hung on.", sinners, must],
      [sinners, he, must],
      ["He hung on.", sinners, must],
    ],
    [
      "one moved that the user took out",
      [he, sinners, must],
      [sinners, must],
      [sinners, he, must],
      [sinners, must],
    ],
    [
      "one moved past another the user reworded",
      [he, sinners, must, "Night fell."],
      [he, sinners, "It must go now.", "Night fell."],
      [sinners, must, "Night fell.", he],
      [he, sinners, "It must go now.", "Night fell."],
    ],
    [
      "every sentence in the present tense",
      ["He sang.", "She ate.", "They all walked home by the river."],
      [
        "He sang.",
        "She ate.",
        "They all walked home by the river.",
        mine,
        "Night fell.",
      ],
      ["He sings.", "She eats.", "They all walk home by the river."],
      [
        "He sings.",
        "She eats.",
        "They all walk home by the river.",
        mine,
        "Night fell.",
      ],
    ],
    [
      "a word out of one, and the user's in another",
      [he, "The sinners came right up."],
      ["He hung on.", "The sinners came right up."],
      [he, sinners],
      ["He hung on.", sinners],
    ],
    [
      "one added to, beside the user's",
      [he, sinners],
      [he, "The sinners climbed up."],
      ["He hung there with his mouth open.", sinners],
      ["He hung there with his mouth open.", "The sinners climbed up."],
    ],
    [
      "one taken out",
      [he, sinners, must],
      [he, sinners, must, mine],
      [he, must],
      [he, sinners, must, mine],
    ],
    [
      "two joined, the user's rewrite sharing few words with either",
      [he, sinners, "Gently he let the thread down to the floor of Hell."],
      [he, sinners, "Into the dark it went."],
      [
        he,
        "The sinners came up, and he let the thread down, gently, to the floor of Hell.",
      ],
      [he, sinners, "Into the dark it went."],
    ],
    // The user's removal stands, so the joined sentence doesn't bring it back.
    [
      "two joined, one the user took out",
      [he, sinners, must],
      [he, must],
      [he, joined],
      [he, must],
    ],
    [
      "one added beside another both kept",
      [he, sinners, must],
      ["He hung on.", sinners, must],
      [he, sinners, must, mine],
      ["He hung on.", sinners, must, mine],
    ],
  ])
    assert.equal(
      mergeEdits(was.join(" "), own.join(" "), now.join(" ")).text,
      merged.join(" "),
      name,
    );
});

// What each paragraph held, what the agent made of it, and what the user's box held, which
// is what a save gives. The words the reports leave out are filled in.
test("a translator's paragraphs save as their box holds them while the agent joins or splits", () => {
  for (const [name, was, now, own] of [
    [
      "the last two joined, and one was dropped",
      "He hung there with his mouth open. The sinners came crawling up in their thousands and climbed busily up the shining thread. If he did not do something now the thread would break in two and fall.",
      "He hung there with his mouth open. The sinners came on in their thousands, and if he did not do something now the thread would break in two and fall.",
      "He hung there with his mouth open. The sinners came crawling up in their thousands and climbed busily up the shining thread. Something had to be done, and done now, or the thread would go.",
    ],
    [
      "the last three joined, and both versions stood",
      "He must drop head first back into Hell. That would be dreadful. But all the while the sinners, in their hundreds, in their thousands, came crawling up from the bottom of the black Pool of Blood and climbed busily, in single file, up the thin, shining thread. If he did not do something now the thread would surely break in two and fall.",
      "He must drop head first back into Hell. And still they came, in their hundreds, in their thousands, up out of the black Pool of Blood and along the thin, shining thread, and unless he did something now it would surely break in two, and fall.",
      "He must drop head first back into Hell. That would be dreadful. But all the while the sinners, in their hundreds, in their thousands, came crawling up from the bottom of the black Pool of Blood and climbed busily, in single file, up the thin, shining thread. Something had to be done, and done now, or the thread would go.",
    ],
    [
      "the end joined, and both versions stood",
      "A spider was hanging a lovely silver thread. The Buddha took it up, gently, in his hand. Then he let it down into Hell.",
      "A spider was hanging a lovely silver thread; and the Buddha took it up, gently, and between the pearl-white lotuses he let it down, straight down, to the floor of Hell so far below.",
      "A spider was hanging a lovely silver thread. The Buddha took it up, gently, in his hand. Gently he took up the thread, and let it down between the lotuses, straight down, into Hell.",
    ],
    [
      "one split, and both versions stood",
      "He read aloud, stopping at every comma, and looked at the garden while the kettle boiled.",
      "He read aloud, stopping at every comma. Then he looked at the garden. The kettle boiled.",
      "He read aloud, stopping at each comma, and gazed at the garden while the kettle sang.",
    ],
  ])
    assert.equal(mergeEdits(was, own, now).text, own, name);
});

test("a save tells the agent each change of its own that it leaves out", () => {
  const was = "The fee is £184 a child. We hold a raffle. Bring a coat.\n\nJo";
  const change = (/** @type {string} */ from, /** @type {string} */ to) =>
    was.replace(from, to);
  const now = change("184", "201");
  const raffle = { was: "We hold a raffle. ", now: "" };
  for (const [name, own, agent, unmerged] of [
    ["in another sentence, none", change("a coat", "boots"), now, []],
    [
      "in the same sentence",
      change("a child", "each"),
      now,
      [{ was: "The fee is £184 a child.", now: "The fee is £201 a child." }],
    ],
    [
      "a sentence taken out beside the user's",
      change("a coat", "boots"),
      change("We hold a raffle. ", ""),
      [raffle],
    ],
    [
      "a sentence moved out of the user's paragraph",
      change("a coat", "boots"),
      `${change("We hold a raffle. ", "")}\n\nWe hold a raffle.`,
      [
        {
          was: "We hold a raffle. Bring a coat.\n\nJo",
          now: "Bring a coat.\n\nJo\n\nWe hold a raffle.",
        },
      ],
    ],
    [
      "a paragraph the user put another in the place of",
      "Parking is free.\n\nJo",
      now,
      [{ was: "The fee is £184 a child.", now: "The fee is £201 a child." }],
    ],
  ])
    assert.deepEqual(mergeEdits(was, own, agent).unmerged, unmerged, name);
});

test("a save merges a paragraph written without spaces", () => {
  const [was, own, now] = [
    "学費は184ポンドです。小切手も使えます。",
    "よろしく。",
    "201",
  ];
  assert.equal(
    mergeEdits(was, was + own, was.replace("184", now)).text,
    was.replace("184", now) + own,
  );
});

test("a save puts the user's words where the agent moved their paragraph", () => {
  const [open, mine] = ["Prices go up in May. Nobody likes it.", "Prices rise in May."];
  for (const [name, was, own, now, merged] of [
    ["moved", [open, "B", "C"], [mine, "B", "C"], ["B", "D", open], ["B", "D", mine]],
    [
      "two moved",
      ["A", "B", "C"],
      ["A1", "B1", "C"],
      ["B", "C", "A"],
      ["B1", "C", "A1"],
    ],
    // The user's words stay where they typed them when the agent changed them too.
    [
      "one moved and another changed",
      ["A", "B", "C", "D"],
      ["A1", "B", "C", "D1"],
      ["B", "C", "D2", "A"],
      ["A1", "B", "C", "D1"],
    ],
    [
      "a sentence moved to another paragraph, beside the user's change",
      ["A one. A two. A three.", "B one."],
      ["A one. A two. Mine here.", "B one."],
      ["A one. A three.", "B one. A two."],
      ["A one. A two. Mine here.", "B one."],
    ],
    [
      "a sentence moved to a paragraph the user took out",
      ["A one. A two. A three.", "B one.", "C"],
      ["A one. A two. Mine here.", "C"],
      ["A one. A three.", "B one. A two.", "C"],
      ["A one. A two. Mine here.", "C"],
    ],
    [
      "one deleted and another changed",
      ["A one", "B two", "C"],
      ["A 1", "B 2", "C"],
      ["B two three", "C"],
      ["A 1", "B 2", "C"],
    ],
    [
      "split in two by the user",
      [open, "B", "C"],
      [mine, "Nobody likes it.", "B", "C"],
      ["B", open, "C"],
      [mine, "Nobody likes it.", "B", "C"],
    ],
  ]) {
    const text = (/** @type {string[]} */ paragraphs) => paragraphs.join("\n\n");
    assert.equal(mergeEdits(text(was), text(own), text(now)).text, text(merged), name);
  }
});
