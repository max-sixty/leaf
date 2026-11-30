import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { Announce, KeepInTab, ReadFile, SaveFile } from "/runtime/widget-services.js";
import {
  FileEditor,
  FileEditorMessage as Msg,
  SayPreview,
  WaitForFile,
} from "../../packages/file-editor/widgets/lf-file-editor.js";

const binding = "notes";
const base = { label: "notes.md", revision: "original", text: "Original\n" };

test("a lost receipt is settled by a read before sending later typing", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-file-editor"));
    const story = yield* Story.make(FileEditor, {
      host,
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
      initialDrafts: {},
    });
    const typed = (text) =>
      story.send(Msg.Typed({ binding, text })).resolve(KeepInTab, Component.noop);
    const submitted = "First draft\n";
    const later = "First draft with later typing\n";

    story.resolve(ReadFile, base);
    typed(submitted).send(Msg.Rested({ binding, generation: 1 }));
    assert.equal(story.model.heldText, submitted);
    story.resolve(KeepInTab, Component.noop);
    story.expectHas(
      SaveFile.make({ binding, revision: base.revision, text: submitted }),
    );
    story.keepPending(SaveFile).keepPending(WaitForFile);
    typed(later).fail(SaveFile, new Error("The response was lost."));
    story.resolve(KeepInTab, Component.noop).resolve(Announce, Component.noop);
    story.resolve(SayPreview, Component.noop);
    assert.equal(story.model.open.sent, submitted);
    assert.equal(story.model.open.text, later);
    assert.equal(story.model.heldText, submitted);

    const written = { ...base, revision: "written", text: submitted };
    story
      .send(Msg.RetryPressed())
      .expectHas(ReadFile.make({ binding }))
      .resolve(ReadFile, written);
    story
      .resolve(KeepInTab, Component.noop)
      .resolve(KeepInTab, Component.noop)
      .resolve(SayPreview, Component.noop);
    assert.deepEqual(story.model.open.base, written);
    assert.equal(story.model.open.latest, null);
    story.expectHas(
      SaveFile.make({ binding, revision: written.revision, text: later }),
    );
    story.resolve(SaveFile, { ...written, revision: "later", text: later });
    story
      .expectExact(KeepInTab.make({ name: binding, value: null }))
      .resolve(KeepInTab, Component.noop)
      .expectNone();
    assert.equal(story.model.open.sent, null);
  }).pipe(Effect.scoped, Effect.runSync));

test("returning focus after Retry tracks status button focus purely in the Model", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-file-editor"));
    const story = yield* Story.make(FileEditor, {
      host,
      bindings: [binding],
      labels: { [binding]: base.label },
      writable: true,
      initialDrafts: {},
    });
    story.resolve(ReadFile, base);

    // Fail a save so Retry stands visible.
    story
      .send(Msg.Typed({ binding, text: "Edited\n" }))
      .resolve(KeepInTab, Component.noop)
      .send(Msg.Rested({ binding, generation: 1 }))
      .resolve(KeepInTab, Component.noop)
      .keepPending(WaitForFile)
      .fail(SaveFile, new Error("Offline."));
    story
      .resolve(KeepInTab, Component.noop)
      .resolve(Announce, Component.noop)
      .resolve(SayPreview, Component.noop);

    // Focus Retry, press it, then blur before the read succeeds: Retry hides without
    // stealing focus back to the editor.
    story
      .send(Msg.FocusedStatus({ control: "retry" }))
      .send(Msg.RetryPressed())
      .keepPending(ReadFile)
      .send(Msg.BlurredStatus({ control: "retry" }))
      .resolve(ReadFile, base);
    story
      .resolve(KeepInTab, Component.noop)
      .resolve(KeepInTab, Component.noop)
      .resolve(SayPreview, Component.noop);
    assert.equal(story.model.returned, null);
    assert.equal(story.model.statusFocus, null);

    // Fail the follow-up save, keep focus on Retry until the next read succeeds:
    // returned advances and tracked focus clears.
    story.keepPending(WaitForFile).fail(SaveFile, new Error("Offline again."));
    story
      .resolve(KeepInTab, Component.noop)
      .resolve(Announce, Component.noop)
      .resolve(SayPreview, Component.noop);
    story
      .send(Msg.FocusedStatus({ control: "retry" }))
      .send(Msg.RetryPressed())
      .resolve(ReadFile, base);
    story
      .resolve(KeepInTab, Component.noop)
      .resolve(KeepInTab, Component.noop)
      .resolve(SayPreview, Component.noop);
    assert.notEqual(story.model.returned, null);
    assert.equal(story.model.statusFocus, null);
    story
      .keepPending(WaitForFile)
      .resolve(SaveFile, { ...base, revision: "saved", text: "Edited\n" })
      .resolve(KeepInTab, Component.noop)
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
