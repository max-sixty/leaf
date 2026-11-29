import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { DocumentGallery } from "../../examples/developer/feature-gallery.page/widgets/lf-document-gallery.js";

test("each update advances the gallery document's edition once", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(DocumentGallery, {
      host: document.createElement("lf-document-gallery"),
    });
    assert.equal(story.model.edition, 1);
    story.send({ _tag: "Updated" });
    assert.equal(story.model.edition, 2);
    story.send({ _tag: "Updated" });
    assert.equal(story.model.edition, 3);
  }).pipe(Effect.scoped, Effect.runSync));
