import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { Announce, ReadFile, SaveFile } from "/runtime/effect-widget.js";
import {
  FileEditor,
  FileEditorMessage as Msg,
  SayPreview,
  WaitForFile,
  draftsOf,
} from "../../packages/file-editor/widgets/lf-file-editor.js";

const binding = "notes";
const base = { label: "notes.md", revision: "original", text: "Original\n" };

test("a lost receipt is settled by a read before sending later typing", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-file-editor"));
    const props = {
      host,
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
    story.resolve(SayPreview, Component.noop);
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
    story.resolve(SayPreview, Component.noop);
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
    const host = Equal.byReferenceUnsafe(document.createElement("lf-file-editor"));
    const draft = { base, text: "Unsaved words\n", sent: null };
    const props = {
      host,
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
