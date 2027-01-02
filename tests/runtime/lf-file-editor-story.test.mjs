import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { HtmlLocator } from "effect/ui/html/testing";
import { Component, Effect, Layer } from "/vendor/effect-ui.js";
import { Announce, ReadFile, SaveFile } from "/runtime/leaf.js";
import {
  CloseChoices,
  FileEditor,
  FileEditorMessage as Msg,
  KeepWords,
  WaitForFile,
} from "../../packages/file-editor/widgets/lf-file-editor.js";
import { playTest, storyTest } from "./effect-test.mjs";

const binding = "notes";
const base = { label: "notes.md", revision: "original", text: "Original\n" };

test("a lost receipt is settled by a read before sending later typing", () =>
  storyTest(
    FileEditor,
    { bindings: [binding], labels: { [binding]: base.label }, writable: true },
    (story) => {
      const typed = (text) => story.send(Msg.Typed({ binding, text }));
      const submitted = "First draft\n";
      const later = "First draft with later typing\n";

      story.resolve(ReadFile, base);
      typed(submitted).send(Msg.Rested({ binding, generation: 1 }));
      assert.equal(story.model.heldText, submitted);
      story.expectHas(
        SaveFile.make({ binding, revision: base.revision, text: submitted }),
      );
      story.keepPending(SaveFile).keepPending(WaitForFile);
      typed(later).fail(SaveFile, new Error("The response was lost."));
      story.resolve(Announce, Component.noop);
      assert.equal(story.model.open.sent, submitted);
      assert.equal(story.model.open.text, later);
      assert.equal(story.model.heldText, submitted);

      const written = { ...base, revision: "written", text: submitted };
      story
        .send(Msg.RetryPressed())
        .expectHas(ReadFile.make({ binding }))
        .resolve(ReadFile, written);
      assert.deepEqual(story.model.open.base, written);
      assert.equal(story.model.open.latest, null);
      story.expectHas(
        SaveFile.make({ binding, revision: written.revision, text: later }),
      );
      story.resolve(SaveFile, { ...written, revision: "later", text: later });
      story.resolve(Announce, Component.noop);
      story.expectNone();
      assert.equal(story.model.open.sent, null);
    },
  ));

for (const [name, end, left] of [
  [
    "a save that landed without its answer settles as the page hears of the file",
    (story) => story.fail(SaveFile, new Error("The response was lost.")),
    (text) => ({ ...base, revision: "written", text }),
  ],
  [
    "a refused save is sent once more as the page hears of the file, then waits",
    (story) => story.resolve(SaveFile, { refused: "The file is read-only." }),
    () => base,
  ],
])
  test(name, () =>
    storyTest(
      FileEditor,
      { bindings: [binding], labels: { [binding]: base.label }, writable: true },
      (story) => {
        const text = "First draft\n";
        story
          .resolve(ReadFile, base)
          .send(Msg.Typed({ binding, text }))
          .send(Msg.Rested({ binding, generation: 1 }))
          .keepPending(SaveFile)
          .keepPending(WaitForFile)
          .send(Msg.FileChanged({ binding }));
        end(story).resolve(Announce, Component.noop);
        story.expectHas(ReadFile.make({ binding })).resolve(ReadFile, left(text));
        if (left(text) === base) end(story).resolve(Announce, Component.noop);
        story.expectNone();
        assert.equal(story.model.open.failure === null, left(text) !== base);
        assert.equal(story.model.open.text, text);
      },
    ),
  );

test("Save draft sends the reader's line over the newest file, with every other line of it", () =>
  storyTest(
    FileEditor,
    { bindings: [binding], labels: { [binding]: base.label }, writable: true },
    (story) => {
      const file = (revision, ...lines) => ({
        ...base,
        revision,
        text: `${lines.join("\n")}\n`,
      });
      const mine = "pavement, kerb";
      story
        .resolve(ReadFile, file("first", "gate", "signs", "pavement", "pump"))
        .send(
          Msg.Typed({ binding, text: file("", "gate", "signs", mine, "pump").text }),
        )
        .send(Msg.FileChanged({ binding }))
        .resolve(ReadFile, file("second", "gate", "signs", "path", "pump on"))
        .resolve(Announce, Component.noop);
      // The other lines come in as the conflict stands, and so does a later tick.
      assert.equal(
        story.model.open.text,
        file("", "gate", "signs", mine, "pump on").text,
      );
      assert.equal(story.model.open.latest?.revision, "second");
      // Pressed while the file is being read again, it waits for that answer.
      story
        .send(Msg.FileChanged({ binding }))
        .keepPending(ReadFile)
        .send(Msg.SaveDraft())
        .resolve(CloseChoices, Component.noop)
        .resolve(ReadFile, file("third", "gate", "signs up", "path", "pump on"));
      const { text } = file("", "gate", "signs up", mine, "pump on");
      story
        .expectHas(SaveFile.make({ binding, revision: "third", text }))
        .resolve(SaveFile, { ...base, revision: "saved", text });
      assert.equal(story.model.open.latest, null);
    },
  ));

test("a save and a choice during a conflict leave every line but the one it stands on", () =>
  storyTest(
    FileEditor,
    {
      id: "editor",
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    },
    (story) => {
      const file = (
        /** @type {string} */ revision,
        /** @type {string[]} */ ...lines
      ) => ({
        ...base,
        revision,
        text: `${lines.join("\n")}\n`,
      });
      const typed = (/** @type {string[]} */ ...lines) =>
        story.send(Msg.Typed({ binding, text: file("", ...lines).text }));
      story.resolve(ReadFile, file("first", "gate", "signs", "pump"));
      typed("gate mine", "signs", "pump")
        .send(Msg.FileChanged({ binding }))
        .resolve(KeepWords, Component.noop)
        .resolve(ReadFile, file("second", "gate theirs", "signs", "pump"))
        .resolve(KeepWords, Component.noop)
        .resolve(Announce, Component.noop);
      typed("gate mine", "signs", "pump on").send(
        Msg.Rested({ binding, generation: story.model.open.generation }),
      );
      const { text } = file("", "gate theirs", "signs", "pump on");
      story
        .expectHas(SaveFile.make({ binding, revision: "second", text }))
        // Were the save's text kept as what the draft stands over, the next opening would
        // put the reader's line over the other's without asking.
        .expectHas(
          KeepWords.make({
            id: "editor",
            binding,
            words: {
              base: file("second", "gate", "signs", "pump"),
              text: story.model.open.text,
              sent: null,
            },
            from: [],
          }),
        )
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .resolve(SaveFile, { ...base, revision: "saved", text })
        .resolve(KeepWords, Component.noop);
      assert.equal(story.model.open.latest?.revision, "saved");
      assert.equal(
        story.model.open.text,
        file("", "gate mine", "signs", "pump on").text,
      );
      // The next save reaches the file with its answer lost. A choice made then keeps what
      // was typed since, and takes the save for the reader's own.
      typed("gate mine", "signs up", "pump on")
        .send(Msg.Rested({ binding, generation: story.model.open.generation }))
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .fail(SaveFile, new Error("The response was lost."))
        .resolve(Announce, Component.noop);
      typed("gate mine", "signs up now", "pump on")
        .send(Msg.UseFile())
        .resolve(CloseChoices, Component.noop)
        .resolve(KeepWords, Component.noop);
      const chosen = file("", "gate theirs", "signs up now", "pump on").text;
      assert.equal(story.model.open.text, chosen);
      story
        .resolve(ReadFile, file("lost", "gate theirs", "signs up", "pump on"))
        .resolve(KeepWords, Component.noop)
        .expectHas(SaveFile.make({ binding, revision: "lost", text: chosen }))
        .keepPending(WaitForFile)
        .resolve(SaveFile, { ...base, revision: "chosen", text: chosen })
        .resolve(KeepWords, Component.noop);
      assert.equal(story.model.open.latest, null);
    },
  ));

test("words a save hasn't put in the file are kept until one has", () =>
  storyTest(
    FileEditor,
    {
      id: "editor",
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    },
    (story) => {
      const words = { base, text: "Unsaved words\n", sent: null };
      const keep = (/** @type {typeof words | null} */ kept) =>
        KeepWords.make({ id: "editor", binding, words: kept, from: [] });
      story
        .resolve(ReadFile, base)
        .send(Msg.Typed({ binding, text: words.text }))
        .send(Msg.Rested({ binding, generation: 1 }))
        .expectHas(keep({ ...words, sent: words.text }))
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .fail(SaveFile, new Error("No signal."))
        .resolve(Announce, Component.noop);

      // One that reads the file first and saves again keeps them as it does.
      story
        .send(Msg.RetryPressed())
        .resolve(ReadFile, base)
        .expectHas(
          SaveFile.make({ binding, revision: base.revision, text: words.text }),
        );
      assert.ok(!story.pending.some(({ command }) => command.name === KeepWords.key));

      // A save that lands takes them off again.
      story
        .resolve(SaveFile, { ...base, revision: "written", text: words.text })
        .expectHas(keep(null))
        .resolve(KeepWords, Component.noop)
        .resolve(Announce, Component.noop);
    },
  ));

test("a refused save sent again as the file changes on disk keeps the text it sent", () =>
  storyTest(
    FileEditor,
    {
      id: "editor",
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    },
    (story) => {
      const text = "Unsaved words\n";
      const keep = (/** @type {string | null} */ sent) =>
        KeepWords.make({
          id: "editor",
          binding,
          words: { base, text, sent },
          from: [],
        });
      story
        .resolve(ReadFile, base)
        .send(Msg.Typed({ binding, text }))
        .send(Msg.Rested({ binding, generation: 1 }))
        .expectHas(keep(text))
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .resolve(SaveFile, { refused: "The file is read-only." })
        .expectHas(keep(null))
        .resolve(KeepWords, Component.noop)
        .resolve(Announce, Component.noop);

      // The change on disk sends the words again, so the draft records them as sent.
      story
        .send(Msg.FileChanged({ binding }))
        .expectHas(SaveFile.make({ binding, revision: base.revision, text }))
        .expectHas(keep(text))
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .resolve(SaveFile, { ...base, revision: "written", text })
        .expectHas(KeepWords.make({ id: "editor", binding, words: null, from: [] }))
        .resolve(KeepWords, Component.noop);
    },
  ));

test("Retry settles a lost save the reader typed away, leaving nothing unsaved", () =>
  storyTest(
    FileEditor,
    {
      id: "editor",
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    },
    (story) => {
      story
        .resolve(ReadFile, base)
        .send(Msg.Typed({ binding, text: "Original\nDraft\n" }))
        .send(Msg.Rested({ binding, generation: 1 }))
        .resolve(KeepWords, Component.noop)
        .keepPending(WaitForFile)
        .fail(SaveFile, new Error("The response was lost."))
        .resolve(Announce, Component.noop)
        .send(Msg.Typed({ binding, text: base.text }));
      // The save may have reached the file, so the failure stands until a read says.
      assert.notEqual(story.model.open.failure, null);

      story
        .send(Msg.RetryPressed())
        .resolve(KeepWords, Component.noop)
        .resolve(ReadFile, base)
        .expectHas(KeepWords.make({ id: "editor", binding, words: null, from: [] }))
        .resolve(KeepWords, Component.noop)
        .expectNone();
      const { failure, sent, text } = story.model.open;
      assert.deepEqual(
        { failure, sent, text },
        { failure: null, sent: null, text: base.text },
      );
    },
  ));

test("words kept after a failed save send on further typing or coming online, even in a file left behind", () => {
  const props = {
    bindings: ["a", "b"],
    labels: { a: "a.md", b: "b.md" },
    writable: true,
  };
  const aBase = { label: "a.md", revision: "a1", text: "Notes.\n" };
  const bBase = { label: "b.md", revision: "b1", text: "Notes.\n" };

  // Further typing after a failed save settles by reading, then saves the combined text.
  storyTest(FileEditor, props, (story) => {
    story
      .resolve(ReadFile.make({ binding: "a" }), aBase)
      .resolve(ReadFile.make({ binding: "b" }), bBase)
      .send(Msg.Typed({ binding: "a", text: "Notes. Lost\n" }))
      .send(Msg.Rested({ binding: "a", generation: 1 }))
      .keepPending(WaitForFile)
      .fail(SaveFile, new Error("No signal."))
      .resolve(Announce, Component.noop)
      .send(Msg.Typed({ binding: "a", text: "Notes. Lost and found\n" }))
      .send(Msg.Rested({ binding: "a", generation: 2 }))
      .expectHas(ReadFile.make({ binding: "a" }))
      .resolve(ReadFile, aBase)
      .expectHas(
        SaveFile.make({
          binding: "a",
          revision: aBase.revision,
          text: "Notes. Lost and found\n",
        }),
      )
      .resolve(SaveFile, { ...aBase, revision: "a2", text: "Notes. Lost and found\n" })
      .resolve(Announce, Component.noop);
    assert.equal(story.model.open.failure, null);
    assert.equal(story.model.open.text, "Notes. Lost and found\n");
  });

  // Coming online without another key retries the open file and any failed closed file.
  storyTest(FileEditor, props, (story) => {
    story
      .resolve(ReadFile.make({ binding: "a" }), aBase)
      .resolve(ReadFile.make({ binding: "b" }), bBase)
      .send(Msg.Typed({ binding: "a", text: "Notes. Lost\n" }))
      .send(Msg.Rested({ binding: "a", generation: 1 }))
      .keepPending(WaitForFile)
      .fail(SaveFile, new Error("No signal."))
      .resolve(Announce, Component.noop)
      // Leaving `a` while POSTs are still failing retries `a` in the background, which
      // fails again while `b` opens cleanly.
      .send(Msg.Asked({ id: 1, key: "b" }))
      .resolve(CloseChoices, Component.noop)
      .resolve(ReadFile.make({ binding: "a" }), aBase)
      .resolve(ReadFile.make({ binding: "b" }), bBase)
      .fail(SaveFile, new Error("No signal."))
      .resolve(Announce, Component.noop);
    assert.equal(story.model.open.binding, "b");
    assert.notEqual(story.model.closed.a.failure, null);

    story
      .send(Msg.CameOnline())
      .expectHas(ReadFile.make({ binding: "b" }))
      .expectHas(ReadFile.make({ binding: "a" }))
      .resolve(ReadFile.make({ binding: "b" }), bBase)
      .resolve(ReadFile.make({ binding: "a" }), aBase)
      .expectHas(
        SaveFile.make({
          binding: "a",
          revision: aBase.revision,
          text: "Notes. Lost\n",
        }),
      )
      .resolve(SaveFile, { ...aBase, revision: "a2", text: "Notes. Lost\n" });
    assert.equal(story.model.closed.a.failure, null);
    assert.equal(story.model.closed.a.base?.text, "Notes. Lost\n");
  });
});

test("back-to-back saves that lose their answers keep typing after them and clear once the file reports", () =>
  storyTest(
    FileEditor,
    { bindings: [binding], labels: { [binding]: base.label }, writable: true },
    (story) => {
      const start = { ...base, text: "Notes.\n\nEnd.\n" };
      const first = "Notes.\n\nEnd.\nDraft.\n";
      const last = "Added.\nNotes.\n\nEnd.\n";
      story
        .resolve(ReadFile, start)
        .send(Msg.Typed({ binding, text: first }))
        .send(Msg.Rested({ binding, generation: 1 }))
        .keepPending(WaitForFile)
        .fail(SaveFile, new Error("The response was lost."))
        .resolve(Announce, Component.noop)
        .send(Msg.Typed({ binding, text: last }))
        .send(Msg.Rested({ binding, generation: 2 }))
        .expectHas(ReadFile.make({ binding }))
        .resolve(ReadFile, { ...start, revision: "first", text: first })
        .expectHas(SaveFile.make({ binding, revision: "first", text: last }))
        .fail(SaveFile, new Error("The response was lost."))
        .resolve(Announce, Component.noop)
        .send(Msg.FileChanged({ binding }))
        .expectHas(ReadFile.make({ binding }))
        .resolve(ReadFile, { ...start, revision: "last", text: last })
        .expectNone();
      assert.equal(story.model.open.failure, null);
      assert.equal(story.model.open.text, last);
    },
  ));

test("a file returning on disk while focus stands on Retry returns focus to the editor", () => {
  let answer = null;
  const layer = Layer.mergeAll(
    ReadFile.toLayer(() =>
      Effect.callback((resume) => {
        answer = (result) => resume(result);
      }),
    ),
    Announce.toLayer(() => Effect.void),
  );
  return playTest(
    FileEditor,
    { bindings: [binding], labels: { [binding]: base.label }, writable: true },
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        answer(Effect.fail(new Error("The file is gone.")));
        yield* TestHost.settle;
        play.root.send(Msg.FocusedStatus({ on: "retry" }));
        yield* TestHost.settle;
        const { returned } = play.root.model();
        play.root.send(Msg.FileChanged({ binding }));
        yield* TestHost.settle;
        answer(Effect.succeed(base));
        yield* TestHost.settle;
        assert.equal(play.root.model().open.text, base.text);
        assert.equal(play.root.model().on, null);
        assert.notEqual(play.root.model().returned, returned);
      }),
    { layer },
  );
});

for (const [name, windowFocused] of [
  ["a retry answered while the window is away returns the reader to the editor", false],
  ["a retry answered after the reader left it leaves them where they went", true],
])
  test(name, (t) => {
    t.mock.method(document, "hasFocus", () => windowFocused);
    let answer = null;
    const layer = Layer.mergeAll(
      ReadFile.toLayer(() =>
        Effect.callback((resume) => {
          answer = (result) => resume(result);
        }),
      ),
      Announce.toLayer(() => Effect.void),
    );
    return playTest(
      FileEditor,
      { bindings: [binding], labels: { [binding]: base.label }, writable: true },
      (play) =>
        Effect.gen(function* () {
          yield* TestHost.settle;
          answer(Effect.fail(new Error("The file is gone.")));
          yield* TestHost.settle;
          play.root.send(Msg.FocusedStatus({ on: "retry" }));
          play.root.send(Msg.RetryPressed());
          // Focus leaves Retry as the window does, or as the reader goes elsewhere.
          play.root.send(Msg.LeftStatus());
          yield* TestHost.settle;
          const { returned } = play.root.model();
          answer(Effect.succeed(base));
          yield* TestHost.settle;
          assert.equal(play.root.model().open.text, base.text);
          assert.equal(play.root.model().returned !== returned, !windowFocused);
        }),
      { layer },
    );
  });

test("unsaved typed words survive every interleaving of reads, saves, conflicts and retries", () => {
  const props = {
    bindings: [binding],
    labels: { [binding]: base.label },
    writable: true,
  };
  const edited = "Edited draft\n";
  const editedAgain = "Second draft\n";
  const external = { ...base, revision: "external", text: "Changed on disk\n" };
  const explored = Story.explore(FileEditor, props, {
    messages: [
      Msg.Typed({ binding, text: edited }),
      Msg.Typed({ binding, text: editedAgain }),
      Msg.Rested({ binding, generation: 1 }),
      Msg.RetryPressed(),
    ],
    commands: [
      [
        ReadFile,
        {
          success: () => [base, external],
          error: () => [new Error("offline")],
        },
      ],
      [
        SaveFile,
        {
          success: ({ revision, text }) => [
            { ...base, revision: `${revision}+1`, text },
            { refused: "changed", current: external },
          ],
          error: () => [new Error("lost")],
        },
      ],
      [WaitForFile, { success: (args) => [Msg.Waited(args)] }],
      [Announce, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      // Because `external` conflicts on line 1 and `UseFile` is never sent, any
      // unsaved edit must survive every read, save, conflict, retry and failure.
      if (
        before.open.base !== null &&
        before.open.text !== before.open.base.text &&
        message._tag !== "Typed"
      ) {
        assert.equal(
          after.open.text,
          before.open.text,
          `unsaved typing survived ${message._tag}`,
        );
      }
    },
    invariant: ({ model, pending }) => {
      const { open } = model;
      const pendingRead = pending.some((p) => p.command.name === ReadFile.key);
      const pendingSave = pending.some((p) => p.command.name === SaveFile.key);
      assert.equal(
        open.request?.kind === "read",
        pendingRead,
        "in-flight read request matches pending ReadFile command",
      );
      assert.equal(
        open.request?.kind === "save",
        pendingSave,
        "in-flight save request matches pending SaveFile command",
      );
    },
    depth: 5,
  });
  assert.ok(explored.states > 50, `explored ${explored.states} file-editor states`);
});

test("HtmlPlay drives pause and slow-save timing on TestClock and Retry over real service Layers", () => {
  const props = {
    bindings: [binding],
    labels: { [binding]: base.label },
    writable: true,
  };
  let stored = base;
  let failNextSave = true;
  let releaseSave = null;

  const layer = Layer.mergeAll(
    ReadFile.toLayer(() => Effect.succeed(stored)),
    SaveFile.toLayer(({ text }) =>
      Effect.callback((resume) => {
        releaseSave = () => {
          if (failNextSave) {
            failNextSave = false;
            resume(Effect.fail(new Error("The response was lost.")));
          } else {
            stored = { ...stored, revision: "saved-1", text };
            resume(Effect.succeed(stored));
          }
        };
      }),
    ),
    Announce.toLayer(() => Effect.void),
  );

  return playTest(
    FileEditor,
    props,
    (play) =>
      Effect.gen(function* () {
        play.root.send(Msg.Typed({ binding, text: "Updated notes\n" }));
        yield* TestHost.settle;

        // Advancing TestClock by 500ms fires the real `file-editor-pause` subscription
        // and starts SaveFile; advancing another second fires WaitForFile and shows
        // "Saving changes…".
        const status = Locator.attr("class", /\blf-file-editor-status\b/);
        const retry = HtmlLocator.role("button", { name: "Retry" });
        yield* play.expect(status).toHaveText(/Auto-saves/);
        yield* TestClock.adjust("500 millis");
        yield* TestHost.settle;
        assert.ok(releaseSave !== null, "pause timer started SaveFile");
        yield* play
          .expect(Locator.text("Saving changes…", { exact: false }))
          .toBeAbsent();
        yield* play.expect(status).toHaveText(/Auto-saves/);
        yield* TestClock.adjust("1 second");
        yield* play.expect(status).toHaveText(/Saving changes…/);

        // Losing the first save response surfaces "Not saved" and reveals Retry.
        const finishFirstSave = releaseSave;
        releaseSave = null;
        finishFirstSave();
        yield* play.expect(status).toHaveText(/Not saved/);

        // Clicking Retry re-reads and starts a fresh SaveFile through the real Layers.
        yield* play.click(retry);
        assert.ok(releaseSave !== null, "Retry started a fresh SaveFile command");
        const finishRetrySave = releaseSave;
        releaseSave = null;
        finishRetrySave();
        yield* play.expect(Locator.text("Not saved", { exact: false })).toBeAbsent();
        yield* play.expect(status).toHaveText(/Auto-saves/);
        assert.equal(stored.text, "Updated notes\n");

        // A save that starts as the last one lands says it's slow after its own second.
        play.root.send(Msg.Typed({ binding, text: "Updated notes\nOne more\n" }));
        yield* TestHost.settle;
        yield* TestClock.adjust("500 millis");
        yield* TestHost.settle;
        play.root.send(Msg.Typed({ binding, text: "Updated notes\nOne more\nLast\n" }));
        yield* TestHost.settle;
        yield* TestClock.adjust("500 millis");
        const land = releaseSave;
        releaseSave = null;
        land();
        yield* TestHost.settle;
        assert.ok(releaseSave !== null, "the later words' save started");
        yield* play.expect(status).toHaveText(/Auto-saves/);
        yield* TestClock.adjust("1 second");
        yield* play.expect(status).toHaveText(/Saving changes…/);
        releaseSave();
      }),
    { layer },
  );
});

test("a read-only editor shows no auto-save cue", () =>
  playTest(
    FileEditor,
    { bindings: [binding], labels: { [binding]: base.label }, writable: false },
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        yield* play.expect(Locator.text("Auto-saves", { exact: false })).toBeAbsent();
      }),
    {
      layer: Layer.mergeAll(
        ReadFile.toLayer(() => Effect.succeed(base)),
        Announce.toLayer(() => Effect.void),
      ),
    },
  ));
