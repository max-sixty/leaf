import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { AtomRegistry, Component, Effect, Layer } from "/vendor/effect-ui.js";
import { Announce, ReadFile, SaveFile } from "/runtime/effect-widget.js";
import {
  CloseChoices,
  FileEditor,
  FileEditorMessage as Msg,
  WaitForFile,
  draftsOf,
} from "../../packages/file-editor/widgets/lf-file-editor.js";

const binding = "notes";
const base = { label: "notes.md", revision: "original", text: "Original\n" };

test("a lost receipt is settled by a read before sending later typing", () =>
  Effect.gen(function* () {
    const props = {
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    };
    const story = yield* Story.make(FileEditor, props);
    const typed = (text) => story.send(Msg.Typed({ binding, text }));
    const submitted = "First draft\n";
    const later = "First draft with later typing\n";

    story.resolve(ReadFile, base);
    typed(submitted).send(Msg.Rested({ binding, generation: 1 }));
    assert.equal(story.model.heldText, submitted);
    // The tab keeps the words while they are not yet the file's own, with the words a
    // save sent.
    assert.deepEqual(draftsOf(story.model, props), {
      [binding]: { base, text: submitted, sent: submitted },
    });
    story.expectHas(
      SaveFile.make({ binding, revision: base.revision, text: submitted }),
    );
    story.keepPending(SaveFile).keepPending(WaitForFile);
    typed(later).fail(SaveFile, new Error("The response was lost."));
    story.resolve(Announce, Component.noop);
    assert.deepEqual(draftsOf(story.model, props), {
      [binding]: { base, text: later, sent: submitted },
    });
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
    story.expectNone();
    assert.equal(story.model.open.sent, null);
    // Saved words are the file's own, so the tab keeps none. A draft it kept for a
    // file this editor doesn't name stays as the tab had it.
    assert.deepEqual(draftsOf(story.model, props), {});
    const other = { base, text: "Elsewhere\n", sent: null };
    assert.deepEqual(
      draftsOf(story.model, {
        ...props,
        kept: { drafts: { other, [binding]: other } },
      }),
      { other },
    );
  }).pipe(Effect.scoped, Effect.runSync));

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
    Effect.gen(function* () {
      const props = {
        bindings: [binding],
        labels: { [binding]: base.label },
        writable: true,
      };
      const story = yield* Story.make(FileEditor, props);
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
    }).pipe(Effect.scoped, Effect.runSync),
  );

test("Save draft sends the reader's line over the newest file, with every other line of it", () =>
  Effect.gen(function* () {
    const props = {
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    };
    const file = (revision, ...lines) => ({
      ...base,
      revision,
      text: `${lines.join("\n")}\n`,
    });
    const mine = "pavement, kerb";
    const story = yield* Story.make(FileEditor, props);
    story
      .resolve(ReadFile, file("first", "gate", "signs", "pavement", "pump"))
      .send(Msg.Typed({ binding, text: file("", "gate", "signs", mine, "pump").text }))
      .send(Msg.FileChanged({ binding }))
      .resolve(ReadFile, file("second", "gate", "signs", "path", "pump on"))
      .resolve(Announce, Component.noop);
    // The other lines come in as the conflict stands, and so does a later tick.
    assert.equal(
      story.model.open.text,
      file("", "gate", "signs", mine, "pump on").text,
    );
    assert.equal(story.model.open.latest?.revision, "second");
    // A reload finds the same conflict from what the tab keeps.
    const again = yield* Story.make(FileEditor, {
      ...props,
      kept: { drafts: draftsOf(story.model, props) },
    });
    again.resolve(ReadFile, file("second", "gate", "signs", "path", "pump on"));
    again.resolve(Announce, Component.noop);
    assert.equal(again.model.open.latest?.revision, "second");
    assert.equal(again.model.open.text, story.model.open.text);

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
  }).pipe(Effect.scoped, Effect.runSync));

test("an editor that may not write leaves the tab the drafts it kept", () =>
  Effect.gen(function* () {
    const draft = { base, text: "Unsaved words\n", sent: null };
    const props = {
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: false,
      kept: { drafts: { [binding]: draft } },
    };
    const story = yield* Story.make(FileEditor, props);
    // It draws the file as it stands, and gives the draft as the tab holds it, so no
    // update takes the words from the tab.
    assert.deepEqual(draftsOf(story.model, props), { [binding]: draft });
    story.resolve(ReadFile, base);
    assert.equal(story.model.open.text, base.text);
    assert.deepEqual(draftsOf(story.model, props), { [binding]: draft });
  }).pipe(Effect.scoped, Effect.runSync));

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
      const kept = draftsOf(model, props)[binding];
      if (open.base !== null && open.text !== open.base.text) {
        assert.equal(kept?.text, open.text);
      }
    },
    depth: 5,
  });
  assert.ok(explored.states > 50, `explored ${explored.states} file-editor states`);
});

test("HtmlPlay drives pause and slow-save timing on TestClock and Retry over real service Layers", () =>
  Effect.gen(function* () {
    const props = {
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
    };
    let stored = base;
    let failNextSave = true;
    let releaseSave = null;

    const services = Layer.mergeAll(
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
      AtomRegistry.layer,
    ).pipe(Layer.provideMerge(TestHost.layer()), Layer.provideMerge(TestClock.layer()));

    yield* Effect.gen(function* () {
      const play = yield* HtmlPlay.make(FileEditor, props);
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
      yield* play.expect(Locator.text("Saving changes…")).toBeAbsent();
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
      yield* play.expect(Locator.text("Not saved")).toBeAbsent();
      yield* play.expect(status).toHaveText(/Auto-saves/);
      assert.equal(stored.text, "Updated notes\n");

      // A read-only editor shows no auto-save cue.
      const readOnlyPlay = yield* HtmlPlay.make(FileEditor, {
        ...props,
        writable: false,
      });
      yield* TestHost.settle;
      yield* readOnlyPlay.expect(Locator.text("Auto-saves")).toBeAbsent();
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.runPromise));
