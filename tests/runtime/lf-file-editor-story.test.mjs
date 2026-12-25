import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { AtomRegistry, Component, Effect, Layer } from "/vendor/effect-ui.js";
import { Announce, ReadFile, SaveFile } from "/runtime/effect-widget.js";
import {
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

test("an empty reveal returns to the opening file and keeps drafts in both files", () =>
  Effect.gen(function* () {
    const valuesBase = { ...base, label: "values.yaml" };
    const alertsBase = { label: "alerts.yaml", revision: "a0", text: "alerts: 1\n" };
    const props = {
      bindings: ["values", "alerts"],
      labels: { values: "values.yaml", alerts: "alerts.yaml" },
      writable: true,
    };
    const story = yield* Story.make(FileEditor, props);
    const closeChoices = () => {
      const cmd = story.pending.find((p) => p.command.name === "CloseFileChoices");
      if (cmd) story.resolve(cmd.command, Component.noop);
    };

    story.resolve(ReadFile, valuesBase);
    story.send(Msg.Typed({ binding: "values", text: "Values draft\n" }));

    story.send(Msg.Asked({ id: 1, key: "alerts:22" }));
    assert.equal(story.model.open.binding, "alerts");
    assert.deepEqual(story.model.jump, { id: 1, line: 22 });
    const savedValues = { ...valuesBase, revision: "v1", text: "Values draft\n" };
    story.expectHas(
      SaveFile.make({
        binding: "values",
        revision: valuesBase.revision,
        text: "Values draft\n",
      }),
    );
    story.resolve(SaveFile, savedValues);
    story.resolve(ReadFile, alertsBase);
    closeChoices();
    story.send(Msg.Typed({ binding: "alerts", text: "Alerts draft\n" }));

    story.send(Msg.Asked({ id: 2, key: "" }));
    assert.equal(story.model.open.binding, "values");
    assert.deepEqual(story.model.jump, { id: 2, line: null });
    assert.equal(story.model.open.text, "Values draft\n");
    assert.equal(story.model.closed.alerts.text, "Alerts draft\n");
    story.expectHas(
      SaveFile.make({
        binding: "alerts",
        revision: alertsBase.revision,
        text: "Alerts draft\n",
      }),
    );
    story.resolve(SaveFile, { ...alertsBase, revision: "a1", text: "Alerts draft\n" });
    story.resolve(ReadFile, savedValues);
    closeChoices();
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
