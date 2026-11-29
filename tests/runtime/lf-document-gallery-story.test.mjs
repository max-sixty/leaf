import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import {
  DocumentGallery,
  Publish,
} from "../../examples/developer/feature-gallery.page/widgets/lf-document-gallery.js";

test("the gallery publishes its first edition and each update once", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-document-gallery"));
    const story = yield* Story.make(DocumentGallery, { host });
    assert.equal(story.model.edition, 1);
    story.expectExact(Publish);
    assert.equal(story.pending[0].command.args.host, host);
    story.resolve(Publish, Component.noop);
    for (const edition of [2, 3]) {
      story.send({ _tag: "Updated" }).expectExact(Publish);
      assert.equal(story.model.edition, edition);
      story.resolve(Publish, Component.noop);
    }
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
