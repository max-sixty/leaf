/* The draft's update, exploration invariants, view, timers, mount, draft store,
   revisions, undo/discard/resume flows, and multi-device conflict tracking (`Story`,
   `Story.explore`, `HtmlPlay`, `TestClock`, `BrowserHost`). CodeMirror typography/caret/
   IME, viewport geometry, CSS hover/toolbar/fold animations, clipboard, Temml, and
   server invalidation rules live in `tests/e2e/browser/drafts/draft-editing.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator, Story } from "effect/ui/testing";
import { Atom, Component, Effect, Layer } from "/vendor/effect-ui.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

globalThis.fetch = () => Promise.resolve(new Response(null, { status: 204 }));

// HappyDOM dispatches `selectionchange` synchronously inside `Selection.collapse`,
// which re-enters CodeMirror's `EditorView.update` whenever CodeMirror syncs the DOM
// selection on a focused `<leaf-text>`. Suppress that synchronous re-entrant echo.
let inSelectionCollapse = false;
const origCollapse = window.Selection.prototype.collapse;
window.Selection.prototype.collapse = function (...args) {
  inSelectionCollapse = true;
  try {
    return origCollapse.apply(this, args);
  } finally {
    inSelectionCollapse = false;
  }
};
const origDocDispatch = document.dispatchEvent.bind(document);
document.dispatchEvent = (event) =>
  inSelectionCollapse && event.type === "selectionchange"
    ? true
    : origDocDispatch(event);

await import("./boot.mjs");
await import("/runtime/annotations/composing/text-field.js");
const {
  Announce,
  Draft: LeafDraft,
  Focus,
  RecordAction,
} = await import("/runtime/effect-widget.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { runtimeAtoms } = await import("/runtime/state/context.js");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { freshKey, walkSource } = await import("/runtime/readings/authored-tree.js");
const { stageAuthoredStates } = await import("/runtime/records/projection/authored.js");
const { stageWidgetDescriptors } =
  await import("/runtime/records/widget-descriptors.js");
const { Delivery, sendingLayer } = await import("/runtime/host/delivery.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { noticeReadingAtom } = await import("/runtime/transport/notifications.js");
const { MAC } = await import("/runtime/lib/keys.js");
const { wordsText } = await import("/runtime/base/voice.js");
const { mountChrome } = await import("./chrome-root.mjs");
const { byUser } = await import("./user-event.mjs");
const { contents } = await import("/runtime/lib/effect-helpers.js");
const { Html, Schema } = await import("/vendor/effect-ui.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { AnchorTravel, Sending, Undo, WritingResume } =
  await import("/runtime/records/app-services.js");
const { commandDispatchLayer } = await import("/runtime/records/pending/dispatch.js");
const { UndoKeys, undoLayer } = await import("/runtime/records/undo.js");
const {
  Drafts,
  RESUME_WRITING,
  loadDraft,
  resumeWritingPlace,
  undoneDrafts,
  widgetDraft,
} = await import("/runtime/records/drafts.js");
const { ResumeWritingKeys, writingResumeLayer } =
  await import("/runtime/records/draft-resume.js");
const { AdvertisesKeys } = await import("/runtime/dom/keyboard/shown-keys.js");
const { KEY_SCOPE } = await import("/runtime/dom/keyboard/key-location.js");
const { scopesNamed } = await import("/runtime/dom/keyboard/key-scopes.js");
const {
  ClearSaved,
  Draft,
  DraftName,
  DraftRoot,
  joined,
  RestTyping,
  default: DraftWidget,
} = await import("../../packages/default/widgets/lf-draft.js");
const { acts } = await import("./acts.mjs");
const { playTest } = await import("./effect-test.mjs");
const { drawSettled, mountTree } = await import("./mount-tree.mjs");
const { registerTestWidget } = await import("./test-widgets.mjs");
const { settled } = await import("./timing.mjs");
const { servedState } = await import("../served.mjs");

document.documentElement.style.setProperty("--lf-motion-fold", "180ms");
document.documentElement.style.setProperty("--lf-motion-flash", "200ms");
document.documentElement.style.setProperty("--lf-motion-ease", "ease");

registerTestWidget("lf-draft", DraftWidget);

const EDIT_SPEC = { unit: "widget", record: { kind: "body" }, writer: "user" };
const DRAFT_REGISTRY = {
  $layer: { identity: "lf-draft-story" },
  $modules: { "lf-draft": "/widgets/lf-draft.js" },
  "lf-draft": {
    content: "markdown",
    verbatim: true,
    outputs: { text: { contract: "text-document" } },
    verbs: { edit: EDIT_SPEC },
  },
  $states: {
    "lf-draft": { edit: { writer: "user", definition: EDIT_SPEC } },
  },
};
adoptRegistry(DRAFT_REGISTRY);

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
const clearDraftCmd = LeafDraft.set({ id: "plan", verb: "edit" }, null);
/** @param {any} s @param {{ focused?: boolean, fold?: number | null }} [opts] */
const close = (s, { focused = false, fold = null } = {}) =>
  s
    .send({ _tag: "ClosedEditor", focused, fold, stood: null, clear: "clear" })
    .resolve(clearDraftCmd, Component.noop);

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
      .expectExact(focusDraft, clearDraftCmd)
      .resolve(Focus, Component.noop)
      .resolve(clearDraftCmd, Component.noop);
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

// ---------- Story.explore invariants & HtmlPlay + TestClock view/timer tests ----------

test("Story.explore: Draft preserves editing, toolbar, arming, and save-flight invariants across all interleavings", () => {
  const seen = {
    editing: false,
    typing: false,
    armed: false,
    submitted: false,
    confirming: false,
    failed: false,
    fold: false,
  };
  const result = Story.explore(Draft, props, {
    depth: 4,
    states: 10000,
    shared: [
      [DraftName, "the draft"],
      [AdvertisesKeys, false],
    ],
    messages: [
      { _tag: "AskedToOpen", at: null, arrive: false },
      { _tag: "TypedInEditor", text: "New words" },
      { _tag: "KeptTools" },
      { _tag: "HoveredProse", on: true, held: false },
      { _tag: "HoveredProse", on: false, held: false },
      { _tag: "HeldModifier", held: true },
      { _tag: "HeldModifier", held: false },
      {
        _tag: "ClosedEditor",
        focused: false,
        fold: 180,
        stood: null,
        clear: "clear",
      },
      { _tag: "ClearedEdit", focused: false },
      { _tag: "ChangedElsewhere", text: "Elsewhere", began },
      { _tag: "PressedEscape" },
      {
        _tag: "StartedSave",
        text: "New words",
        unmerged: [],
        attempt: "a1",
        focused: false,
        stood: null,
      },
      { _tag: "ReturnedEdit", text: "New words", began, arrive: false },
    ],
    commands: [
      [RecordAction, { success: () => ["admitted", "refused", "unrecorded"] }],
      [RestTyping, { success: () => [{ _tag: "RestedTyping" }] }],
      [ClearSaved, { success: () => [{ _tag: "ClearedSaved" }] }],
      [Focus, { success: () => [Component.noop] }],
      [clearDraftCmd, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      if (message._tag === "AskedToOpen" && !before.editing) {
        if (before.submitted !== null) assert.equal(after.editing, false);
        if (after.editing) {
          assert.equal(after.hovering, false);
          assert.equal(after.armed, false);
        }
      }
      if (message._tag === "StartedSave") {
        assert.equal(after.editing, false);
        assert.equal(after.submitted, message.text);
      }
    },
    invariant: ({ model }) => {
      if (!model.editing) {
        assert.equal(model.text, null);
        assert.equal(model.opened, null);
        assert.equal(model.held, null);
        assert.equal(model.typing, false);
      } else {
        assert.equal(model.confirming, false);
        assert.equal(model.fold, null);
      }
      if (model.armed) assert.equal(model.hovering, true);
      assert.equal(model.failed && model.confirming, false);
      if (model.editing) seen.editing = true;
      if (model.typing) seen.typing = true;
      if (model.armed) seen.armed = true;
      if (model.submitted !== null) seen.submitted = true;
      if (model.confirming) seen.confirming = true;
      if (model.failed) seen.failed = true;
      if (model.fold !== null) seen.fold = true;
    },
  });
  assert.ok(result.states > 100);
  assert.deepEqual(seen, {
    editing: true,
    typing: true,
    armed: true,
    submitted: true,
    confirming: true,
    failed: true,
    fold: true,
  });
});

test("HtmlPlay + TestClock: Draft toolbar visibility, typing pause, saved confirmation, refusal Retry, readonly, and empty string", async () => {
  /** @type {string} */
  let nextDelivery = "admitted";
  /** @type {any} */
  let releaseSave = () => {};
  const recordLayer = RecordAction.toLayer(() =>
    Effect.callback((resume) => {
      releaseSave = () => resume(Effect.succeed(nextDelivery));
    }),
  );
  const announceLayer = Announce.toLayer(() => Effect.succeed(Component.noop));
  const layer = Layer.mergeAll(recordLayer, announceLayer);

  // Readonly exhibit: formatted prose only, no toolbar or editor.
  await playTest(
    Draft,
    { ...props, readonly: true },
    (ro) =>
      Effect.gen(function* () {
        yield* ro.expect(Locator.className("lf-draft-body")).toHaveCount(1);
        yield* ro.expect(Locator.className("lf-draft-tools")).toHaveCount(0);
        yield* ro.expect(Locator.tag("leaf-text")).toHaveCount(0);
      }),
    { layer },
  );

  // Empty-string draft opens when store holds "" over non-empty saved words.
  await playTest(
    Draft,
    { ...props, draft: { attempt: "e1", text: "", payload: began } },
    (emptyDraft) =>
      Effect.gen(function* () {
        yield* emptyDraft.expect(Locator.tag("leaf-text")).toHaveCount(1);
        assert.equal(emptyDraft.root.get(Locator.tag("leaf-text")).props["value"], "");
      }),
    { layer },
  );

  // Live Draft with TestClock driving RestTyping (500ms) and ClearSaved (1200ms).
  await playTest(
    Draft,
    props,
    (p) =>
      Effect.gen(function* () {
        const editBtn = Locator.attr("data-lf-draft-action", "edit");
        const saveBtn = Locator.attr("data-lf-draft-action", "save");
        const cancelBtn = Locator.attr("data-lf-draft-action", "cancel");
        const tools = Locator.className("lf-draft-tools");
        const status = Locator.className("lf-draft-status");
        const savedShown = Locator.attr("data-lf-shown", "");
        const copyBtn = Locator.attr("aria-label", "Copy draft");

        assert.equal(p.root.get(editBtn).attrs["hidden"], undefined);
        yield* p.expect(saveBtn).toHaveAttribute("hidden", "");
        yield* p.expect(cancelBtn).toHaveAttribute("hidden", "");
        yield* p.expect(status).toHaveAttribute("hidden", "");

        // Open -> type -> toolbar marked typing -> TestClock advances 500ms -> KeptTools clears typing.
        p.root.send({ _tag: "AskedToOpen", at: null, arrive: false });
        yield* p.expect(editBtn).toHaveAttribute("hidden", "");
        assert.equal(p.root.get(saveBtn).attrs["hidden"], undefined);
        assert.equal(p.root.get(cancelBtn).attrs["hidden"], undefined);
        p.root.send({ _tag: "TypedInEditor", text: "Updated" });
        yield* p.expect(tools).toHaveAttribute("data-lf-typing", "");
        yield* TestClock.adjust("500 millis");
        yield* p.expect(copyBtn).toHaveCount(1);
        assert.equal(p.root.model()?.held, "Updated");
        p.root.send({ _tag: "KeptTools" });
        yield* p.expect(tools).toHaveCount(1);
        assert.equal(p.root.get(tools).attrs["data-lf-typing"], undefined);

        // Start save -> aria-busy while in flight, confirming badge shown -> clears at 1200ms.
        nextDelivery = "admitted";
        p.root.send({
          _tag: "StartedSave",
          text: "Updated",
          unmerged: [],
          attempt: "a1",
          focused: false,
          stood: null,
        });
        yield* p.expect(savedShown).toHaveCount(1);
        yield* p.expect(Locator.attr("aria-busy", "true")).toHaveCount(1);
        releaseSave();
        yield* p.expect(editBtn).toHaveCount(1);
        assert.equal(p.root.get(editBtn).attrs["hidden"], undefined);
        yield* p.expect(Locator.attr("aria-busy", "true")).toHaveCount(0);
        yield* TestClock.adjust("1200 millis");
        yield* p.expect(savedShown).toHaveCount(0);

        // Refused save shows status "Not saved; edit kept" and Retry action until typing.
        nextDelivery = "refused";
        p.root.send({ _tag: "AskedToOpen", at: null, arrive: false });
        p.root.send({
          _tag: "StartedSave",
          text: "Refused words",
          unmerged: [],
          attempt: "a2",
          focused: false,
          stood: null,
        });
        releaseSave();
        yield* p.expect(savedShown).toHaveCount(0);
        p.root.send({
          _tag: "ReturnedEdit",
          text: "Refused words",
          began,
          arrive: false,
        });
        yield* p.expect(status).toHaveText("Not saved; edit kept");
        assert.equal(p.root.get(status).attrs["hidden"], undefined);
        yield* p.expect(saveBtn).toHaveAttribute("aria-label", "Retry");
      }),
    { layer },
  );
});

// ---------- Mounted DraftHost + Delivery + Drafts + Undo + WritingResume harness ----------

const BOARD =
  "A training board has been fitted above the door so you can warm up before climbing.\n\n";
const PRICE_EMAIL =
  "Hi everyone,\n\n" +
  "Prices go up on 1 February.\n\n" +
  "We open late on Wednesdays until 10 pm.\n\n" +
  BOARD +
  "Thanks,\nJo";
const COAT = "We meet at nine.\n\nBring a coat.";
const AGENTS = "We meet at ten.\n\nBring a hat.";

const sourceOf = (/** @type {string} */ html) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return walkSource(template.content, { keyOf: (el) => el.id || freshKey() });
};

const draftMarkup = (/** @type {Record<string, string>} */ drafts) =>
  `<main id="m"><h1 id="away">Drafts</h1>${Object.entries(drafts)
    .map(([id, text]) => `<lf-draft id="${id}"><pre>${text}</pre></lf-draft>`)
    .join("")}</main>`;

const keptInBrowser = () =>
  new Map(
    Object.keys(localStorage)
      .filter((key) => key.includes("lf-unsent:"))
      .map((key) => JSON.parse(localStorage.getItem(key) ?? "null"))
      .filter(Boolean)
      .map((entry) => [entry.ctx, entry.record]),
  );

let globalSeq = 0;
let globalRevision = 0;
/** @type {(() => Promise<void>) | null} */
let activeAppCleanup = null;

/** Mount `<lf-draft>` widget(s) through the real `Seat` + `DraftHost` + `<leaf-text>` +
 *  `Delivery` + `Drafts` + `Undo` + `WritingResume` pipeline against an in-memory server
 *  mirroring `/api/event`, `/api/draft`, and `/api/drafts`.
 *  @param {{ after: (fn: () => unknown) => void, mock: any }} t
 *  @param {Record<string, string>} initialDrafts */
async function mountDraftApp(t, initialDrafts) {
  if (activeAppCleanup) await activeAppCleanup();
  document.body.setAttribute("data-lf-presented", "");

  // In-memory server state for events & drafts.
  let revision = ++globalRevision;
  let authored = { ...initialDrafts };
  /** @type {any[]} */
  const events = [];
  /** @type {Map<string, any>} */
  const serverDrafts = new Map();
  let draftVersion = 0;
  const storeId = `store-${++globalSeq}`;

  let offlineEvents = false;
  let offlineDrafts = false;
  /** @type {boolean} */
  let holdEvents = false;
  /** @type {{ body: any, resolve: (res: Response) => void }[]} */
  const heldEvents = [];
  /** @type {boolean} */
  let holdDraftReads = false;
  /** @type {(() => void)[]} */
  const heldDraftReadWaiters = [];
  /** @type {Promise<unknown>[]} */
  const pendingDraftFetches = [];

  const clearStorage = () => {
    for (const key of Object.keys(localStorage))
      if (
        key.includes("lf-unsent:") ||
        key.includes("lf-writing-place") ||
        key.includes("lf-gestures")
      )
        localStorage.removeItem(key);
  };
  clearStorage();

  const computeProjection = () => {
    const undoneIds = new Set(
      events.filter((e) => e.kind === "undo").map((e) => e.undoes),
    );
    const activeActions = events.filter(
      (e) => e.kind === "action" && !undoneIds.has(e.id),
    );
    /** @type {Map<string, any>} */
    const latestByWidget = new Map();
    for (const e of activeActions) latestByWidget.set(e.widget, e);
    // Include every active (non-undone) edit in `projection.entries` as the real server
    // does (`server/records/folds.ts`) so an optimistic undo of the newest edit falls
    // back to the prior standing edit immediately.
    const entries = activeActions.map((e) => ({
      event: e,
      coordinate: [e.widget, e.widget, e.verb],
      spec: EDIT_SPEC,
      scope: "page",
      value: e.detail.value,
      invalidated: [],
      rank: null,
      in_force: true,
    }));
    const desired = [...latestByWidget.values()].map(({ id }) => id);
    const undo = events
      .filter((e) => e.kind !== "undo" && !undoneIds.has(e.id))
      .reverse()
      .map((event, i) => ({ event, newest: i === 0 }));
    return { entries, desired, undo };
  };

  const buildState = () => {
    const s = ++globalSeq;
    const { entries, desired, undo } = computeProjection();
    const state = servedState({
      taken: s,
      reading: `r-${s}`,
      active: { revision },
      events: [...events],
      browser: {
        basis: { through_seq: s },
        views: {
          1: {
            basis: { through_seq: s },
            undo,
            document: {
              projection: {
                entries,
                desired,
              },
            },
          },
        },
      },
    });
    if (revision !== 1) {
      const cloned = structuredClone(state.browser.views["1"]);
      cloned.basis.revision = revision;
      state.browser.views[String(revision)] = cloned;
      delete state.browser.views["1"];
    }
    return state;
  };

  const admitEvent = (/** @type {any} */ body) => {
    const s = ++globalSeq;
    const event = {
      id: `ev-${s}`,
      seq: s,
      revision,
      author: "user",
      ts: "2026-12-01T00:00:00Z",
      ...body,
      ...(body.kind === "action"
        ? { meaning: { state: { origin: "lf-draft", ...EDIT_SPEC } } }
        : {}),
    };
    if (body.kind === "action" || body.kind === "undo") events.push(event);
    // Settling the draft attempt on the server mirrors `server/serving/drafts.ts`
    // once an action lands.
    if (body.kind === "action" && body.attempt) {
      for (const [ctx, rec] of serverDrafts) {
        if (rec.attempt === body.attempt) {
          serverDrafts.delete(ctx);
          draftVersion += 1;
        }
      }
    }
    return { event, state: buildState() };
  };

  const answerDraftFetch = async (
    /** @type {string} */ path,
    /** @type {any} */ init,
  ) => {
    if (path === "/api/drafts") {
      if (offlineDrafts) throw new TypeError("Failed to fetch");
      if (holdDraftReads)
        await new Promise((resolve) =>
          heldDraftReadWaiters.push(() => resolve(undefined)),
        );
      return Response.json({
        store: storeId,
        version: draftVersion,
        drafts: Object.fromEntries(serverDrafts),
      });
    }
    if (offlineDrafts) throw new TypeError("Failed to fetch");
    const { context, expect, record } = JSON.parse(String(init?.body));
    const current = serverDrafts.get(context) ?? null;
    const written = current === null || expect.includes(current.attempt);
    if (written) {
      draftVersion += 1;
      if (record.settled) serverDrafts.delete(context);
      else serverDrafts.set(context, { ...record, version: draftVersion });
    }
    return Response.json({
      written,
      store: storeId,
      version: draftVersion,
      record: serverDrafts.get(context) ?? null,
    });
  };

  t.mock.method(globalThis, "fetch", (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction")
      return Promise.resolve(new Response(null, { status: 204 }));
    if (path === "/api/draft" || path === "/api/drafts") {
      const p = answerDraftFetch(path, init);
      pendingDraftFetches.push(p);
      return p;
    }
    if (path === "/api/event") {
      if (offlineEvents) return Promise.reject(new TypeError("Failed to fetch"));
      const body = JSON.parse(String(init?.body));
      if (holdEvents) {
        return new Promise((resolve) => {
          heldEvents.push({ body, resolve });
        });
      }
      const { event, state } = admitEvent(body);
      return Promise.resolve(
        Response.json({ ok: true, event, needs_reply: false, state }),
      );
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  });

  const container = document.createElement("div");
  const chromeHost = document.createElement("div");
  document.body.append(container, chromeHost);
  const GlobalKeys = Html.component({
    name: "TestGlobalKeys",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      contents(h, [
        UndoKeys(h, { key: "undo-keys" }),
        ResumeWritingKeys(h, { key: "resume-keys" }),
      ]),
  });

  const captureDoc = () => {
    const scratch = document.createElement("div");
    scratch.innerHTML = draftMarkup(authored);
    const authoredStates = stageAuthoredStates(scratch);
    const descriptors = stageWidgetDescriptors(scratch, {
      kind: "page",
      revision,
    });
    return {
      ...applicationState.peek().document,
      revision,
      registry: DRAFT_REGISTRY,
      authored: authoredStates,
      descriptors,
    };
  };

  const setViewportRects = () => {
    for (const el of container.querySelectorAll("lf-draft")) {
      el.getBoundingClientRect = () =>
        /** @type {any} */ ({
          top: 20,
          bottom: 120,
          left: 20,
          right: 420,
          width: 400,
          height: 100,
          x: 20,
          y: 20,
          toJSON: () => ({}),
        });
    }
  };

  let restoreDocLayer = () => {};
  /** @type {ReturnType<typeof mountTree> | null} */
  let tree = null;
  /** @type {ReturnType<typeof mountChrome> | null} */
  let chrome = null;

  const startDocumentLayers = () => {
    const appLayer = Layer.succeed(StateApplication, {
      stateInHand: () => readAtom(runtimeAtoms.state),
      receiveState: (state) =>
        Effect.sync(() => {
          applicationState.adopt(state);
        }),
      settle: (commit) => Effect.sync(commit),
    });
    const deliveryLayer = Delivery.layer({ accountRefused: () => {} }).pipe(
      Layer.provideMerge(appLayer),
      Layer.provideMerge(coreServicesLayer),
    );
    const sending = sendingLayer.pipe(Layer.provideMerge(deliveryLayer));
    const travel = Layer.succeed(
      AnchorTravel,
      /** @type {any} */ ({
        arriveEditor: async (resolve, { intent }) => {
          const dest = resolve();
          if (!dest?.where) return null;
          if (dest.open) intent.handoff(() => dest.open?.());
          await drawSettled();
          return resolve()?.input() ?? null;
        },
        openPageThread: async () => {},
        showElement: async () => {},
      }),
    );
    const resume = writingResumeLayer.pipe(
      Layer.provideMerge(travel),
      Layer.provideMerge(deliveryLayer),
    );
    const undo = undoLayer.pipe(
      Layer.provideMerge(sending),
      Layer.provideMerge(resume),
      Layer.provideMerge(travel),
      Layer.provideMerge(deliveryLayer),
    );
    const dispatch = commandDispatchLayer.pipe(
      Layer.provideMerge(Layer.merge(acts({}), Layer.mergeAll(sending, undo, resume))),
    );
    restoreDocLayer = provideDocumentLayer(
      document,
      Layer.mergeAll(dispatch, undo, resume, sending, deliveryLayer),
    );
  };

  const mountView = async () => {
    const viewLayer = Layer.mergeAll(
      Layer.succeed(Sending, getService(Sending)),
      Layer.succeed(Undo, getService(Undo)),
      Layer.succeed(WritingResume, getService(WritingResume)),
      Layer.succeed(Drafts, getService(Drafts)),
    );
    tree = mountTree(container, sourceOf(draftMarkup(authored)), {
      keys: true,
      layer: viewLayer,
    });
    chrome = mountChrome(GlobalKeys, chromeHost, Atom.make({}));
    await drawSettled();
    setViewportRects();
  };

  adoptRegistry(DRAFT_REGISTRY);
  applicationState.identify(revision);
  assert.equal(applicationState.adopt(buildState(), captureDoc()), true);
  startDocumentLayers();
  await mountView();

  const draftsSettled = async () => {
    if (holdDraftReads) {
      await settled();
      await drawSettled();
      return;
    }
    for (let seen = -1; seen !== pendingDraftFetches.length;) {
      seen = pendingDraftFetches.length;
      await Promise.allSettled(pendingDraftFetches);
      await settled();
    }
    await drawSettled();
  };

  const flushAll = async () => {
    await draftsSettled();
    await settled();
    await drawSettled();
    setViewportRects();
  };

  let closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    if (activeAppCleanup === cleanup) activeAppCleanup = null;
    chrome?.close();
    chrome = null;
    tree?.close();
    tree = null;
    restoreDocLayer();
    documentRuntime.registry.reset();
    clearStorage();
    await settled();
    container.remove();
    chromeHost.remove();
  };
  t.after(cleanup);
  activeAppCleanup = cleanup;

  const draftEl = (/** @type {string} */ id) =>
    /** @type {HTMLElement} */ (container.querySelector(`lf-draft#${id}`));
  const bodyEl = (/** @type {string} */ id) =>
    /** @type {HTMLElement} */ (draftEl(id).querySelector(":scope > .lf-draft-body"));
  const editorEl = (/** @type {string} */ id) =>
    /** @type {any} */ (draftEl(id).querySelector(":scope > leaf-text"));
  const toolBtn = (/** @type {string} */ id, /** @type {string} */ tool) =>
    /** @type {HTMLButtonElement} */ (
      draftEl(id).querySelector(`[data-lf-draft-action="${tool}"]`)
    );

  const openEdit = async (/** @type {string} */ id) => {
    toolBtn(id, "edit").click();
    await drawSettled();
    const ed = editorEl(id);
    assert.ok(ed, `editor for #${id} did not open`);
    return ed;
  };

  const write = async (/** @type {string} */ id, /** @type {string} */ text) => {
    const ed = editorEl(id);
    assert.ok(ed, `no open editor for #${id}`);
    ed.edit(text);
    await drawSettled();
  };

  const appendText = async (/** @type {string} */ id, /** @type {string} */ suffix) => {
    const ed = editorEl(id);
    assert.ok(ed, `no open editor for #${id}`);
    const [start, end] = [ed.selectionStart, ed.selectionEnd];
    const next = ed.value.slice(0, start) + suffix + ed.value.slice(end);
    ed.edit(next);
    await drawSettled();
  };

  const pressTool = async (
    /** @type {string} */ id,
    /** @type {"edit" | "save" | "cancel"} */ tool,
  ) => {
    toolBtn(id, tool).click();
    await flushAll();
  };

  const pressAway = async () => {
    const away = /** @type {HTMLElement} */ (container.querySelector("#away"));
    const init = {
      bubbles: true,
      composed: true,
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
    };
    away.dispatchEvent(byUser(new PointerEvent("pointerdown", init)));
    away.dispatchEvent(byUser(new PointerEvent("pointerup", init)));
    away.dispatchEvent(
      byUser(new MouseEvent("click", { bubbles: true, composed: true, button: 0 })),
    );
    await flushAll();
  };

  const pressEscape = async (/** @type {string} */ id) => {
    const target = editorEl(id) ?? draftEl(id);
    target.focus();
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    );
    await flushAll();
  };

  const undo = async () => {
    await Effect.runPromise(getService(Undo).undoLast);
    await flushAll();
  };

  const resume = async (/** @type {string | undefined} */ explicitCtx) => {
    const ctx = explicitCtx ?? resumeWritingPlace()?.context;
    assert.ok(ctx, "expected a Resume writing place");
    await getService(WritingResume).resumeDraft(ctx);
    await flushAll();
  };

  const publish = async (/** @type {Record<string, string>} */ nextDrafts) => {
    revision = ++globalRevision;
    authored = { ...nextDrafts };
    assert.equal(applicationState.adopt(buildState(), captureDoc()), true);
    tree?.revise(sourceOf(draftMarkup(authored)));
    await flushAll();
  };

  // A page opening again: what module atoms held is gone, and the drafts come from the
  // server's `lf-drafts` and what the browser kept.
  const reopen = async () => {
    window.dispatchEvent(new Event("pagehide"));
    await settled();
    chrome?.close();
    tree?.close();
    restoreDocLayer();
    await settled();
    documentRuntime.registry.reset();
    offlineEvents = false;
    offlineDrafts = false;
    const served = document.createElement("script");
    served.id = "lf-drafts";
    served.type = "application/json";
    served.textContent = JSON.stringify({
      store: storeId,
      version: draftVersion,
      drafts: Object.fromEntries(serverDrafts),
    });
    document.head.append(served);
    adoptRegistry(DRAFT_REGISTRY);
    applicationState.identify(revision);
    applicationState.adopt(buildState(), captureDoc());
    startDocumentLayers();
    served.remove();
    await mountView();
    await flushAll();
  };

  const syncDraftsFromServer = async () => {
    getService(Drafts).syncDrafts({ store: storeId, version: draftVersion });
    await flushAll();
  };

  const remoteSave = async (
    /** @type {string} */ id,
    /** @type {string} */ text,
    /** @type {any} */ extraDetail = {},
  ) => {
    const ctx = widgetDraft(id, "edit");
    const existing = serverDrafts.get(ctx);
    const attempt = existing?.attempt ?? `remote-${++globalSeq}`;
    const { event, state } = admitEvent({
      kind: "action",
      widget: id,
      verb: "edit",
      attempt,
      detail: { value: text, ...extraDetail },
      summary: "Edited the draft",
    });
    if (serverDrafts.has(ctx)) {
      serverDrafts.delete(ctx);
      draftVersion += 1;
    }
    applicationState.adopt(state);
    await syncDraftsFromServer();
    return event;
  };

  const remoteUndo = async (
    /** @type {any} */ targetEvent,
    /** @type {{ storeUndone?: { text: string, over: string, unmerged?: any[] } }} */ opts = {},
  ) => {
    const { state } = admitEvent({ kind: "undo", undoes: targetEvent.id });
    if (opts.storeUndone) {
      const uCtx = `widget:undone ${targetEvent.attempt ?? targetEvent.id} edit:${targetEvent.widget}`;
      draftVersion += 1;
      serverDrafts.set(uCtx, {
        attempt: `remote-u-${++globalSeq}`,
        text: opts.storeUndone.text,
        payload: {
          over: opts.storeUndone.over,
          ...(opts.storeUndone.unmerged ? { unmerged: opts.storeUndone.unmerged } : {}),
        },
        version: draftVersion,
      });
    }
    applicationState.adopt(state);
    await syncDraftsFromServer();
  };

  const remoteWriteDraft = async (
    /** @type {string} */ ctx,
    /** @type {string} */ text,
    /** @type {object | undefined} */ payload,
  ) => {
    draftVersion += 1;
    serverDrafts.set(ctx, {
      attempt: `remote-d-${++globalSeq}`,
      text,
      ...(payload ? { payload } : {}),
      version: draftVersion,
    });
    await syncDraftsFromServer();
  };

  const actionEvents = () => events.filter((e) => e.kind === "action");
  const actionValues = () => actionEvents().map((e) => e.detail.value);
  const actionUnmerged = () => actionEvents().map((e) => e.detail.unmerged ?? []);

  return {
    draftEl,
    bodyEl,
    editorEl,
    toolBtn,
    openEdit,
    write,
    appendText,
    pressTool,
    pressAway,
    pressEscape,
    undo,
    resume,
    publish,
    reopen,
    syncDraftsFromServer,
    remoteSave,
    remoteUndo,
    remoteWriteDraft,
    flushAll,
    actionEvents,
    actionValues,
    actionUnmerged,
    heldEvents,
    setHoldEvents: (/** @type {boolean} */ on) => {
      holdEvents = on;
    },
    setOffline: (/** @type {boolean} */ on) => {
      offlineEvents = on;
      offlineDrafts = on;
    },
    setHoldDraftReads: (/** @type {boolean} */ on) => {
      holdDraftReads = on;
      if (!on) for (const fn of heldDraftReadWaiters.splice(0)) fn();
    },
    admitHeld: async (/** @type {number} */ index = 0) => {
      const next = heldEvents.splice(index, 1)[0];
      assert.ok(next, "expected a held /api/event request");
      const { event, state } = admitEvent(next.body);
      next.resolve(Response.json({ ok: true, event, needs_reply: false, state }));
      await flushAll();
      return event;
    },
    refuseHeld: async (
      /** @type {string} */ error = "refused",
      /** @type {number} */ index = 0,
    ) => {
      const next = heldEvents.splice(index, 1)[0];
      assert.ok(next, "expected a held /api/event request");
      next.resolve(Response.json({ ok: false, final: true, error }, { status: 400 }));
      await flushAll();
    },
  };
}

// ---------- Mounted integration tests ----------

test("in-flight save taken back before refusal leaves no failed save, and a save whose undo is refused stands", async (t) => {
  // 1. Save taken back before 400 refusal leaves no failed save (keeps newer edit, Save not Retry).
  const app = await mountDraftApp(t, {
    taken: "Original words.",
    saved: "Original words.",
  });
  await app.openEdit("taken");
  await app.write("taken", "Changed words.");
  app.setHoldEvents(true);
  await app.pressTool("taken", "save");
  assert.equal(app.heldEvents.length, 1);
  assert.equal(app.bodyEl("taken").textContent?.trim(), "Changed words.");

  await app.undo();
  assert.equal(app.bodyEl("taken").textContent?.trim(), "Original words.");
  await app.openEdit("taken");
  await app.write("taken", "Other words.");
  await app.refuseHeld("refused first edit", 0);
  app.setHoldEvents(false);
  // Let any queued undo settle cleanly.
  while (app.heldEvents.length) await app.refuseHeld("already gone", 0);

  assert.equal(app.toolBtn("taken", "save").getAttribute("aria-label"), "Save");
  assert.equal(app.editorEl("taken")?.value, "Other words.");
  assert.equal(
    readAtom(errorsAtom).some(({ message }) => /Not saved/.test(message)),
    false,
  );
  // Revert to saved before closing so no discard entry leaks into module-level undo state.
  await app.write("taken", "Original words.");
  await app.pressTool("taken", "cancel");

  // 2. Save whose undo is refused (400) stands as "Changed words." with Save (not Retry).
  await app.openEdit("saved");
  await app.write("saved", "Changed words.");
  app.setHoldEvents(true);
  await app.pressTool("saved", "save");
  assert.equal(app.bodyEl("saved").textContent?.trim(), "Changed words.");
  await app.undo();
  assert.equal(app.bodyEl("saved").textContent?.trim(), "Original words.");
  await app.admitHeld(0); // save admitted
  await app.refuseHeld("refused undo", 0); // undo refused
  app.setHoldEvents(false);

  assert.equal(app.bodyEl("saved").textContent?.trim(), "Changed words.");
  const reopened = await app.openEdit("saved");
  assert.equal(reopened.value, "Changed words.");
  assert.equal(app.toolBtn("saved", "save").getAttribute("aria-label"), "Save");
});

test("discard undo stack: notice press, untouched reopened scope, ordering past newer saves, LIFO, save-on-leave, and clean discard", async (t) => {
  const app = await mountDraftApp(t, {
    note: "Saved words.",
    other: "Other words.",
  });
  const typed = "Words typed, then thrown away.";

  // Discard raises "Edit discarded" with Undo press; triggering it restores & focuses editor.
  await app.openEdit("note");
  await app.write("note", typed);
  await app.pressTool("note", "cancel");
  assert.equal(app.editorEl("note"), null);
  assert.equal(app.bodyEl("note").textContent?.trim(), "Saved words.");
  const discardNotice = readAtom(noticeReadingAtom);
  assert.equal(wordsText(discardNotice.message), "Edit discarded");
  assert.equal(discardNotice.press?.action, "undo");
  assert.equal(
    typeof discardNotice.press?.command === "function"
      ? discardNotice.press.command(readAtom)
      : discardNotice.press?.command,
    "history.undo",
  );

  await app.undo();
  assert.equal(document.activeElement, app.editorEl("note"));
  assert.equal(app.editorEl("note")?.value, typed);
  assert.match(
    wordsText(readAtom(noticeReadingAtom).message),
    /Undone: discarded an edit of the draft/,
  );
  assert.deepEqual(app.actionValues(), []);

  // Reopening untouched puts `history.undo` on the editor's KEY_SCOPE; typing removes it.
  await app.pressTool("note", "cancel");
  const reopened = await app.openEdit("note");
  assert.equal(reopened.value, "Saved words.");
  const [editorScope] = (reopened.getAttribute(KEY_SCOPE) ?? "").split(" ");
  assert.ok(editorScope);
  assert.equal(
    scopesNamed(readAtom, [editorScope]).some((s) =>
      s.rows.some((r) => r.command === "history.undo" && r.does === "runs"),
    ),
    true,
  );
  await app.undo();
  assert.equal(app.editorEl("note")?.value, typed);

  await app.pressTool("note", "cancel");
  await app.openEdit("note");
  await app.write("note", "Saved words. Fresh");
  assert.equal(
    scopesNamed(readAtom, [editorScope]).some((s) =>
      s.rows.some((r) => r.command === "history.undo"),
    ),
    false,
  );
  // Reverting the fresh typing back to saved closes without pushing another discard.
  await app.write("note", "Saved words.");
  await app.pressTool("note", "cancel");
  assert.equal(app.editorEl("note"), null);

  // Newer save on #other takes undo first, then next undo brings back #note's discard.
  await app.openEdit("other");
  await app.write("other", "Other words, saved.");
  await app.pressTool("other", "save");
  assert.equal(app.bodyEl("other").textContent?.trim(), "Other words, saved.");
  await app.undo();
  assert.equal(app.bodyEl("other").textContent?.trim(), "Other words.");
  assert.equal(app.editorEl("note"), null);
  await app.undo();
  assert.equal(app.editorEl("note")?.value, typed);

  // LIFO discard stack across two drafts; reverting #other to saved leaves #note's discard next.
  await app.pressTool("note", "cancel");
  await app.openEdit("other");
  await app.write("other", "Second discarded edit.");
  await app.pressTool("other", "cancel");
  await app.undo();
  assert.equal(app.editorEl("other")?.value, "Second discarded edit.");
  await app.write("other", "Other words.");
  await app.pressEscape("other");
  assert.equal(app.editorEl("other"), null);
  await app.undo();
  assert.equal(app.editorEl("note")?.value, typed);

  // A restored discard is saved by clicking away (PressedAway).
  await app.pressAway();
  assert.equal(app.editorEl("note"), null);
  assert.equal(app.bodyEl("note").textContent?.trim(), typed);
  assert.equal(app.actionValues().at(-1), typed);

  // Discarding words unchanged from saved leaves no discard entry on undo.
  await app.undo(); // undo the save above so undo stack is empty
  await app.openEdit("note");
  await app.write("note", "Changed then back.");
  await app.write("note", "Saved words.");
  await app.pressTool("note", "cancel");
  assert.equal(app.editorEl("note"), null);
  assert.equal(
    scopesNamed(readAtom, ["page"]).some((s) =>
      s.rows.some((r) => r.command === "history.undo" && r.does === "runs"),
    ),
    false,
  );
});

test("revisions preserve unchanged paragraphs, merge non-conflicting edits across reload, tint changed paragraphs, skip reverted saves, and survive edit-to-authored reload", async (t) => {
  const app = await mountDraftApp(t, { email: PRICE_EMAIL, walk: "Authored words." });

  // 1. Changing one paragraph keeps the other <p> DOM nodes connected with same identity.
  const ps = [...app.bodyEl("email").querySelectorAll("p")];
  const kept = ps.slice(2, 5);
  assert.equal(kept.length, 3);
  const keptText = kept.map((p) => p.textContent);
  await app.publish({
    email: PRICE_EMAIL.replace("1 February", "**1 February**"),
    walk: "Authored words.",
  });
  assert.equal(app.bodyEl("email").querySelector("strong")?.textContent, "1 February");
  for (let i = 0; i < kept.length; i += 1) {
    assert.equal(kept[i].isConnected, true);
    assert.equal(kept[i].textContent, keptText[i]);
  }

  // 2. Non-conflicting merge survives live revision + reload + save, and tints ONLY changed block.
  const baseEmail = PRICE_EMAIL;
  await app.publish({ email: baseEmail, walk: "Authored words." });
  await app.openEdit("email");
  const own1 = baseEmail.replace("late", "laXXte");
  await app.write("email", own1);
  const revised = `${baseEmail.replace(BOARD, "")}\n\nAsk us anything.`;
  await app.publish({ email: revised, walk: "Authored words." });
  assert.equal(app.editorEl("email")?.value, own1);
  const own2 = own1.replace("XX", "XXYY");
  await app.write("email", own2);
  await app.reopen();
  assert.equal(app.editorEl("email")?.value, own2);
  await app.pressTool("email", "save");
  assert.equal(app.actionValues().at(-1), revised.replace("late", "laXXYYte"));

  // 3. Tinting: merging a version's changed paragraph flashes ONLY that paragraph; plain save flashes nothing.
  /** @type {string[]} */
  const flashed = [];
  const origAnimate = Element.prototype.animate;
  t.mock.method(Element.prototype, "animate", function (keyframes, options) {
    if (
      Array.isArray(keyframes) &&
      keyframes.some((frame) => frame && "backgroundColor" in frame)
    )
      flashed.push(this.textContent?.trim() ?? "");
    return origAnimate
      ? origAnimate.call(this, keyframes, options)
      : /** @type {any} */ ({ cancel() {}, finished: Promise.resolve() });
  });
  await app.publish({ email: PRICE_EMAIL, walk: "Authored words." });
  await app.undo(); // clear prior action so authored PRICE_EMAIL is standing
  await app.openEdit("email");
  await app.write("email", PRICE_EMAIL.replace("Jo", "Jo and Mel"));
  await app.publish({
    email: PRICE_EMAIL.replace("1 February", "1 March"),
    walk: "Authored words.",
  });
  flashed.length = 0;
  await app.pressEscape("email");
  assert.match(app.bodyEl("email").textContent ?? "", /1 March/);
  assert.deepEqual(flashed, ["Prices go up on 1 March."]);

  flashed.length = 0;
  await app.openEdit("email");
  await app.write(
    "email",
    app.editorEl("email").value.replace("Jo and Mel", "Jo and Mel and Ann"),
  );
  await app.pressEscape("email");
  assert.deepEqual(flashed, []);

  // 4. Reverting an edit back to `began.over` after v2 removes a paragraph closes without posting.
  const countBefore = app.actionValues().length;
  await app.publish({ email: PRICE_EMAIL, walk: "Authored words." });
  await app.undo();
  await app.undo();
  await app.openEdit("email");
  await app.write("email", PRICE_EMAIL.replace("training", "trainingx"));
  await app.publish({
    email: PRICE_EMAIL.replace(BOARD, ""),
    walk: "Authored words.",
  });
  await app.write("email", PRICE_EMAIL);
  await app.pressEscape("email");
  assert.equal(app.editorEl("email"), null);
  assert.equal(app.bodyEl("email").textContent?.includes("training board"), false);
  assert.equal(app.actionValues().length, countBefore);

  // 5. Open edit typed back to authored text (differing from saved) survives reload.
  await app.openEdit("walk");
  await app.write("walk", "Saved words.");
  await app.pressTool("walk", "save");
  assert.equal(app.bodyEl("walk").textContent?.trim(), "Saved words.");
  await app.openEdit("walk");
  await app.write("walk", "Authored words.");
  await app.reopen();
  assert.equal(app.editorEl("walk")?.value, "Authored words.");
  assert.equal(app.bodyEl("walk").textContent?.trim(), "Saved words.");
});

test("undone saves wait across reload, stay out of Edit, re-typing saves, merge on resume, deduplicate double-undo, open LIFO, and rebase over undone prior saves", async (t) => {
  const app = await mountDraftApp(t, { email: "Open Monday." });

  // 1. Undone save waits across reload; Edit + leave (away/Escape/Save/Cancel) leaves it untouched; Resume opens & survives reload.
  await app.openEdit("email");
  await app.write("email", "Open Tuesday.");
  await app.pressAway();
  assert.equal(app.bodyEl("email").textContent?.trim(), "Open Tuesday.");
  await app.undo();
  assert.equal(app.bodyEl("email").textContent?.trim(), "Open Monday.");
  await app.reopen();
  assert.equal(app.bodyEl("email").textContent?.trim(), "Open Monday.");
  assert.equal(app.editorEl("email"), null);
  await app.pressAway();

  for (const leave of [
    () => app.pressAway(),
    () => app.pressEscape("email"),
    () => app.pressTool("email", "save"),
    () => app.pressTool("email", "cancel"),
  ]) {
    const ed = await app.openEdit("email");
    assert.equal(ed.value, "Open Monday.");
    await leave();
    assert.equal(app.editorEl("email"), null);
    assert.equal(app.bodyEl("email").textContent?.trim(), "Open Monday.");
  }
  assert.deepEqual(app.actionValues(), ["Open Tuesday."]);

  await app.resume();
  assert.equal(app.editorEl("email")?.value, "Open Tuesday.");
  await app.reopen();
  assert.equal(app.editorEl("email")?.value, "Open Tuesday.");
  await app.pressTool("email", "save");
  assert.deepEqual(app.actionValues(), ["Open Tuesday.", "Open Tuesday."]);

  // 2. Undone words stay out of next Edit, and typing in Edit leaves undone words to Resume writing.
  await app.undo();
  assert.equal(app.bodyEl("email").textContent?.trim(), "Open Monday.");
  const nextEd = await app.openEdit("email");
  assert.equal(nextEd.value, "Open Monday.");
  await app.write("email", "Open Monday. Ask for Mel.");
  await app.pressAway();
  assert.equal(app.actionValues().at(-1), "Open Monday. Ask for Mel.");
  // The undone "Open Tuesday." is STILL waiting for Resume writing!
  await app.resume();
  assert.equal(app.editorEl("email")?.value, "Open Tuesday.");
  await app.pressTool("email", "cancel");

  // 3. Undone words typed again are saved.
  const retypeApp = await mountDraftApp(t, { email: "Open Monday" });
  for (let pass = 0; pass < 2; pass += 1) {
    assert.equal(retypeApp.bodyEl("email").textContent?.trim(), "Open Monday");
    await retypeApp.openEdit("email");
    await retypeApp.write("email", "Open Monday.");
    await retypeApp.pressTool("email", "save");
    assert.equal(retypeApp.bodyEl("email").textContent?.trim(), "Open Monday.");
    if (pass === 0) await retypeApp.undo();
  }
  assert.deepEqual(retypeApp.actionValues(), ["Open Monday.", "Open Monday."]);

  // 4. Undone edit resumed after a version adds a paragraph merges that addition.
  const mergeApp = await mountDraftApp(t, { email: PRICE_EMAIL });
  const own = PRICE_EMAIL.replace("late", "till six").replace(BOARD, "");
  await mergeApp.openEdit("email");
  await mergeApp.write("email", own);
  await mergeApp.pressAway();
  await mergeApp.undo();
  await mergeApp.publish({ email: `Ask us anything.\n\n${PRICE_EMAIL}` });
  await mergeApp.reopen();
  assert.equal(mergeApp.editorEl("email"), null);
  await mergeApp.resume();
  assert.equal(mergeApp.editorEl("email")?.value, own);
  await mergeApp.appendText("email", " and Mel");
  await mergeApp.pressAway();
  assert.equal(mergeApp.actionValues().at(-1), `Ask us anything.\n\n${own} and Mel`);

  // 5. Two undone saves leave the newest words once (saved and typed-on variants).
  for (const typed of ["", " Bring a coat."]) {
    const dupApp = await mountDraftApp(t, { email: "Open Monday." });
    for (const words of ["Open Tuesday.", "Open Wednesday."]) {
      await dupApp.openEdit("email");
      await dupApp.write("email", words);
      await dupApp.pressAway();
    }
    if (typed) {
      await dupApp.openEdit("email");
      await dupApp.appendText("email", typed);
    }
    await dupApp.undo();
    await dupApp.undo();
    await dupApp.reopen();
    assert.equal(dupApp.bodyEl("email").textContent?.trim(), "Open Monday.");
    assert.equal(Boolean(dupApp.editorEl("email")), Boolean(typed));
    if (!typed) {
      await dupApp.pressAway();
      assert.equal(dupApp.actionValues().length, 2);
      await dupApp.resume();
    }
    const newest = `Open Wednesday.${typed}`;
    assert.equal(dupApp.editorEl("email")?.value, newest);
    await dupApp.pressTool("email", "save");
    assert.equal(dupApp.actionValues().at(-1), newest);
  }

  // 6. LIFO order: Resume writing opens each undone letter on its own, newest first.
  const lifoApp = await mountDraftApp(t, { email: "Open Monday." });
  for (const words of ["Open Tuesday.", "Open Friday."]) {
    await lifoApp.openEdit("email");
    await lifoApp.write("email", words);
    await lifoApp.pressTool("email", "save");
    await lifoApp.undo();
  }
  for (const words of ["Open Friday.", "Open Tuesday."]) {
    await lifoApp.resume();
    assert.equal(lifoApp.editorEl("email")?.value, words);
    await lifoApp.pressTool("email", "save");
  }

  // 7. Rebase (`moveEditOver`): undone letters stand over what the save they began from replaced -> unmerged: [].
  const rebaseApp = await mountDraftApp(t, { email: "Open Monday." });
  await rebaseApp.openEdit("email");
  await rebaseApp.write("email", "Open Tuesday.");
  await rebaseApp.pressTool("email", "save");
  for (const words of ["Open Friday.", "Open Sunday."]) {
    await rebaseApp.openEdit("email");
    await rebaseApp.write("email", words);
    await rebaseApp.pressTool("email", "save");
    await rebaseApp.undo();
  }
  await rebaseApp.undo(); // undoes "Open Tuesday." -> rebases waiting undone drafts to "Open Monday."
  assert.equal(rebaseApp.bodyEl("email").textContent?.trim(), "Open Monday.");
  await rebaseApp.resume();
  assert.equal(rebaseApp.editorEl("email")?.value, "Open Sunday.");
  await rebaseApp.pressTool("email", "save");
  assert.deepEqual(rebaseApp.actionUnmerged().at(-1), []);
});

test("kept words wait across versions, Resume writing saves on press-away, offers notice press across double-undo, focuses caret at end, and preserves undone words from reopened editor", async (t) => {
  // 1. Kept words from an earlier visit over an older version wait on pressAway, close keeping draft on Escape, and save after typing.
  const keptApp = await mountDraftApp(t, { email: "Open Monday." });
  await keptApp.openEdit("email");
  await keptApp.write("email", "Open Tuesday, and");
  await keptApp.publish({ email: "Open Monday at nine." });
  await keptApp.reopen();
  assert.equal(keptApp.editorEl("email")?.value, "Open Tuesday, and");
  await keptApp.pressAway();
  assert.equal(keptApp.editorEl("email")?.value, "Open Tuesday, and");
  await keptApp.pressEscape("email");
  assert.equal(keptApp.editorEl("email"), null);
  assert.equal(keptApp.bodyEl("email").textContent?.trim(), "Open Monday at nine.");
  assert.deepEqual(keptApp.actionValues(), []);
  await keptApp.openEdit("email");
  assert.equal(keptApp.editorEl("email")?.value, "Open Tuesday, and");
  await keptApp.appendText("email", " Friday.");
  await keptApp.pressAway();
  assert.deepEqual(keptApp.actionValues(), ["Open Tuesday, and Friday."]);

  // 2. Press-away saves undone words Resume writing brought back; double-undo keeps offering RESUME_WRITING; Resume focuses caret at end so typing appends.
  const resApp = await mountDraftApp(t, { email: "Open Monday." });
  for (const words of ["Open Tuesday.", "Dear all.\n\nOpen Wednesday."]) {
    await resApp.openEdit("email");
    await resApp.write("email", words);
    await resApp.pressAway();
  }
  for (const shown of ["Open Tuesday.", "Open Monday."]) {
    await resApp.undo();
    assert.equal(resApp.bodyEl("email").textContent?.trim(), shown);
    const notice = readAtom(noticeReadingAtom);
    assert.match(wordsText(notice.message), /Undone: Edited the draft/);
    assert.equal(notice.press?.action, RESUME_WRITING.action);
    assert.equal(notice.press?.command, RESUME_WRITING.command);
  }
  // Resume focuses editor with caret at end so appending adds to the end.
  await resApp.resume();
  const ed = resApp.editorEl("email");
  assert.equal(document.activeElement, ed);
  assert.equal(ed.value, "Dear all.\n\nOpen Wednesday.");
  assert.deepEqual(
    [ed.selectionStart, ed.selectionEnd],
    [ed.value.length, ed.value.length],
  );
  await resApp.appendText("email", " Ask Mel.");
  assert.equal(ed.value, "Dear all.\n\nOpen Wednesday. Ask Mel.");
  await resApp.pressAway();
  assert.equal(resApp.editorEl("email"), null);
  assert.equal(resApp.actionValues().at(-1), "Dear all.\n\nOpen Wednesday. Ask Mel.");

  // 3. Undoing a save while its reopened editor stands keeps words in editor until Escape, leaving them to Resume writing.
  const reopApp = await mountDraftApp(t, { email: "Open Monday." });
  await reopApp.openEdit("email");
  await reopApp.write("email", "Open Tuesday.");
  await reopApp.pressAway();
  await reopApp.reopen();
  const reopEd = await reopApp.openEdit("email");
  reopEd.focus();
  await reopApp.undo();
  assert.equal(document.activeElement, reopEd);
  assert.equal(reopEd.value, "Open Tuesday.");
  await reopApp.pressEscape("email");
  assert.equal(reopApp.bodyEl("email").textContent?.trim(), "Open Monday.");
  await reopApp.resume();
  assert.equal(document.activeElement, reopApp.editorEl("email"));
  assert.equal(reopApp.editorEl("email")?.value, "Open Tuesday.");
});

test("unmerged agent changes propagate across undo/resume, reload, double-undo, re-edit, and second-device open boxes", async (t) => {
  /** @param {string} name @param {(app: Awaited<ReturnType<typeof mountDraftApp>>) => Promise<void>} afterConflict */
  const verifyUnmerged = async (name, afterConflict) => {
    const app = await mountDraftApp(t, { email: COAT });
    await app.openEdit("email");
    await app.write("email", COAT.replace("nine", "noon"));
    await app.publish({ email: AGENTS });
    await app.pressTool("email", "save");
    assert.ok(app.actionUnmerged()[0].length > 0, `${name}: initial conflict missing`);
    await afterConflict(app);
    const last = JSON.stringify(app.actionUnmerged().at(-1));
    assert.match(last, /We meet at ten\./, name);
    assert.match(last, /Bring a hat\./, name);
  };

  await verifyUnmerged("undone and taken up again", async (app) => {
    await app.undo();
    await app.resume();
    await app.pressTool("email", "save");
  });

  await verifyUnmerged("undone, resumed after reload and typed on", async (app) => {
    await app.undo();
    await app.reopen();
    await app.resume();
    await app.appendText("email", " Ask Mel.");
    await app.pressTool("email", "save");
  });

  await verifyUnmerged("undone, saved again and undone again", async (app) => {
    await app.undo();
    await app.resume();
    await app.pressTool("email", "save");
    await app.undo();
    await app.resume();
    await app.pressTool("email", "save");
  });

  await verifyUnmerged("typed on and saved again", async (app) => {
    const ed = await app.openEdit("email");
    ed.setSelectionRange(ed.value.length, ed.value.length);
    await app.appendText("email", " Ask Mel.");
    await app.pressTool("email", "save");
  });

  await verifyUnmerged("undone under a box another device types on in", async (app) => {
    const ed = await app.openEdit("email");
    ed.focus();
    // Simulate another device undoing the save while this box stays open on "noon".
    await app.remoteUndo(app.actionEvents()[0]);
    assert.match(app.bodyEl("email").textContent ?? "", /hat/);
    ed.setSelectionRange(ed.value.length, ed.value.length);
    await app.appendText("email", " Ask Mel.");
    await app.pressTool("email", "save");
  });

  // Box open BEFORE another device's conflicting save lists what that save left out.
  const openUnderApp = await mountDraftApp(t, { email: COAT });
  const noon = COAT.replace("nine", "noon");
  await openUnderApp.remoteWriteDraft(widgetDraft("email", "edit"), noon, {
    over: COAT,
  });
  await openUnderApp.reopen(); // opens on shared draft
  const ed = openUnderApp.editorEl("email");
  assert.ok(ed);
  ed.focus();
  await openUnderApp.publish({ email: AGENTS });
  const { unmerged } = joined(COAT, noon, AGENTS);
  await openUnderApp.remoteSave("email", noon, { unmerged });
  assert.match(openUnderApp.bodyEl("email").textContent ?? "", /noon/);
  ed.setSelectionRange(ed.value.length, ed.value.length);
  await openUnderApp.appendText("email", " Ask Mel.");
  await openUnderApp.pressTool("email", "save");
  const last = JSON.stringify(openUnderApp.actionUnmerged().at(-1));
  assert.match(last, /We meet at ten\./);
  assert.match(last, /Bring a hat\./);
});

test("multi-device & offline races: typed words survive remote save/undo, concurrent undos stay closed, remote undo waits beside newer edits, and Resume writing never joins undone with unsent", async (t) => {
  // 1. Save AND click-away keep typed words another device saved and undid.
  for (const mode of ["save", "away"]) {
    const app = await mountDraftApp(t, { email: "Open Monday." });
    const ed = await app.openEdit("email");
    await app.write("email", "Open Tuesday.");
    ed.focus();
    const ev = await app.remoteSave("email", "Open Tuesday.");
    await app.remoteUndo(ev, {
      storeUndone: { text: "Open Tuesday.", over: "Open Monday." },
    });
    assert.equal(app.bodyEl("email").textContent?.trim(), "Open Monday.");
    assert.equal(app.editorEl("email")?.value, "Open Tuesday.");
    if (mode === "save") await app.pressTool("email", "save");
    else await app.pressAway();
    assert.equal(app.editorEl("email"), null);
    assert.equal(app.bodyEl("email").textContent?.trim(), "Open Tuesday.");
  }

  // 2. Offline typed cut ("One.") and same words ("One. Two. Three.") outlast remote save+undo.
  for (const typed of ["One.", "One. Two. Three."]) {
    const app = await mountDraftApp(t, { email: "One. Two." });
    app.setOffline(true);
    const ed = await app.openEdit("email");
    await app.write("email", typed);
    const ev = await app.remoteSave("email", "One. Two. Three.");
    await app.remoteUndo(ev, {
      storeUndone: { text: "One. Two. Three.", over: "One. Two." },
    });
    app.setOffline(false);
    await app.syncDraftsFromServer();
    assert.equal(ed.value, typed);
    await app.pressTool("email", "save");
    assert.deepEqual(app.actionValues(), ["One. Two. Three.", typed]);
    const waiting = undoneDrafts(widgetDraft("email", "edit")).filter(
      (u) => loadDraft(u) !== null,
    );
    assert.equal(waiting.length, 1);
    await app.resume(waiting[0]);
    assert.equal(app.editorEl("email")?.value, "One. Two. Three.");
  }

  // 3. Two saves undone at once while /api/drafts read is held stay out of the letter unasked.
  const concApp = await mountDraftApp(t, { email: "Open Monday." });
  for (const words of ["Open Tuesday.", "Open Tuesday. Bring a coat."]) {
    await concApp.openEdit("email");
    await concApp.write("email", words);
    await concApp.pressTool("email", "save");
  }
  const [ev1] = concApp.actionEvents();
  concApp.setHoldDraftReads(true);
  await concApp.undo(); // undoes ev2 ("Open Tuesday. Bring a coat.")
  await concApp.remoteUndo(ev1, {
    storeUndone: { text: "Open Tuesday.", over: "Open Monday." },
  });
  concApp.setHoldDraftReads(false);
  await concApp.flushAll();
  await concApp.reopen();
  assert.equal(concApp.bodyEl("email").textContent?.trim(), "Open Monday.");
  assert.equal(concApp.editorEl("email"), null);
  await concApp.pressAway();
  assert.equal(concApp.actionValues().length, 2);
  await concApp.resume();
  assert.equal(concApp.editorEl("email")?.value, "Open Tuesday. Bring a coat.");

  // 4. One undo shows the letter another device's save replaced.
  const prevApp = await mountDraftApp(t, { email: "Open Monday." });
  await prevApp.openEdit("email");
  await prevApp.write("email", "Open Tuesday.");
  await prevApp.pressTool("email", "save");
  await prevApp.remoteSave("email", "Open Wednesday.");
  assert.equal(prevApp.bodyEl("email").textContent?.trim(), "Open Wednesday.");
  await prevApp.undo();
  assert.equal(prevApp.bodyEl("email").textContent?.trim(), "Open Tuesday.");

  // 5. Words another device takes back wait in `undone:` beside newer typed words (overwriting or sharing prefix).
  for (const [first, typed] of [
    ["Open Tuesday.", "Open Friday."],
    ["No", "Not yet"],
  ]) {
    const waitApp = await mountDraftApp(t, { email: "Open Monday." });
    await waitApp.openEdit("email");
    await waitApp.write("email", first);
    await waitApp.pressTool("email", "save");
    const firstEv = waitApp.actionEvents()[0];
    const ed = await waitApp.openEdit("email");
    await waitApp.write("email", typed);
    ed.focus();
    await waitApp.remoteUndo(firstEv, {
      storeUndone: { text: first, over: "Open Monday." },
    });
    assert.equal(waitApp.bodyEl("email").textContent?.trim(), "Open Monday.");
    assert.equal(waitApp.editorEl("email")?.value, typed);
    await waitApp.pressTool("email", "save");
    const waiting = undoneDrafts(widgetDraft("email", "edit")).filter(
      (u) => loadDraft(u) !== null,
    );
    assert.equal(waiting.length, 1);
    await waitApp.resume(waiting[0]);
    assert.equal(waitApp.editorEl("email")?.value, first);
  }

  // 6. Resume writing never joins an undone letter to an unsent one (one device and two devices).
  for (const twoDevices of [false, true]) {
    const sepApp = await mountDraftApp(t, { email: "Open Monday." });
    await sepApp.openEdit("email");
    await sepApp.write("email", "Open Tuesday.");
    await sepApp.pressTool("email", "save");
    if (twoDevices) {
      await sepApp.remoteWriteDraft(widgetDraft("email", "edit"), "Open Friday.", {
        over: "Open Tuesday.",
      });
    } else {
      await sepApp.openEdit("email");
      await sepApp.write("email", "Open Friday.");
      await sepApp.reopen();
      await sepApp.pressEscape("email");
    }
    assert.equal(sepApp.editorEl("email"), null);
    await sepApp.undo();
    assert.equal(sepApp.bodyEl("email").textContent?.trim(), "Open Monday.");
    const notice = readAtom(noticeReadingAtom);
    assert.match(wordsText(notice.message), /Undone: Edited the draft/);
    assert.equal(notice.press, null);

    await sepApp.resume();
    assert.equal(sepApp.editorEl("email")?.value, "Open Friday.");
    await sepApp.pressTool("email", "save");
    assert.equal(sepApp.bodyEl("email").textContent?.trim(), "Open Friday.");
    await sepApp.resume();
    assert.equal(sepApp.editorEl("email")?.value, "Open Tuesday.");
  }
});

test("unsent taken-back words and in-flight save words outlive their tab via pagehide storage recovery", async (t) => {
  // 1. Letter taken back unsent while offline persists via pagehide -> recovers closed -> Resume opens it.
  const app1 = await mountDraftApp(t, { email: "Open Monday." });
  app1.setOffline(true);
  await app1.openEdit("email");
  await app1.write("email", "Open Tuesday.");
  await app1.pressTool("email", "save");
  assert.equal(app1.bodyEl("email").textContent?.trim(), "Open Tuesday.");
  await app1.undo();
  assert.equal(app1.bodyEl("email").textContent?.trim(), "Open Monday.");
  window.dispatchEvent(new Event("pagehide"));
  await settled();
  const kept1 = [...keptInBrowser().entries()];
  assert.equal(
    kept1.some(
      ([ctx, rec]) => ctx.startsWith("widget:undone ") && rec.text === "Open Tuesday.",
    ),
    true,
  );
  await app1.reopen();
  assert.equal(app1.bodyEl("email").textContent?.trim(), "Open Monday.");
  assert.equal(app1.editorEl("email"), null);
  await app1.resume();
  assert.equal(app1.editorEl("email")?.value, "Open Tuesday.");

  // 2. Words of a save in flight survive a press to edit (announces wait) and tab close -> reopen open on those words.
  const app2 = await mountDraftApp(t, { email: "Open Monday." });
  app2.setOffline(true);
  await app2.openEdit("email");
  await app2.write("email", "Open Tuesday.");
  await app2.pressTool("email", "save");
  assert.equal(app2.bodyEl("email").textContent?.trim(), "Open Tuesday.");
  // Pressing to edit while save is in flight keeps the editor closed and announces wait.
  app2.draftEl("email").dispatchEvent(
    new MouseEvent("mousedown", {
      bubbles: true,
      composed: true,
      button: 0,
      metaKey: MAC,
      ctrlKey: !MAC,
    }),
  );
  await app2.flushAll();
  assert.equal(app2.editorEl("email"), null);
  assert.equal(
    wordsText(readAtom(noticeReadingAtom).message),
    "Wait for the current edit to finish saving",
  );
  window.dispatchEvent(new Event("pagehide"));
  await settled();
  assert.equal(
    keptInBrowser().get(widgetDraft("email", "edit"))?.text,
    "Open Tuesday.",
  );
  await app2.reopen();
  assert.equal(app2.editorEl("email")?.value, "Open Tuesday.");
});
