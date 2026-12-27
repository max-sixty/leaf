/* The words of a file that two closed pages left in its draft, as the next opening of its
   editor takes them up (`keptWords`, packages/file-editor/widgets/lf-file-editor.js). */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
globalThis.fetch = async () => new Response(null, { status: 204 });

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const { Story } = await import("effect/ui/testing");
const { Component, Effect } = await import("/vendor/effect-ui.js");
const { Announce, ReadFile, SaveFile } = await import("/runtime/effect-widget.js");
const { draft } = await import("/runtime/widget-api.js");
const { FileEditor, KeepWords } =
  await import("../../packages/file-editor/widgets/lf-file-editor.js");

const id = "editor";
const binding = "notes";
const props = {
  id,
  bindings: [binding],
  labels: { [binding]: "a.md" },
  writable: true,
};
/** @param {string} revision @param {string[]} lines */
const file = (revision, ...lines) => ({
  label: "a.md",
  revision,
  text: `${lines.join("\n")}\n`,
});
const base = file("first", "One", "Two", "Three");
/** @param {string[]} lines */
const words = (...lines) => ({ base, text: file("", ...lines).text, sent: null });
/** @param {(story: any) => void} play */
const opened = (play) =>
  Effect.gen(function* () {
    play(yield* Story.make(FileEditor, props));
  }).pipe(Effect.scoped, Effect.runSync);

test("words two closed pages typed on one line are both there to choose from", () => {
  const bit = words("One", "Two and a bit", "Three");
  const kept = draft(id, "file", binding);
  kept.save("", {
    more: words("One and more", "Two", "Three"),
    bit,
    half: words("One", "Two and a half", "Three"),
  });
  const saved = file("saved", "One and more", "Two and a half", "Three");
  const own = { base, text: saved.text, sent: null };
  const from = ["half", "more"];
  // The last page's words come up with every other's that leave its lines alone, and go
  // to the file. The other's on its line stay in the draft.
  opened((story) => {
    assert.equal(story.model.open.text, saved.text);
    const take = KeepWords.make({ id, binding, words: own, from });
    story.expectHas(take);
    Effect.runSync(take.effect);
    story
      .resolve(KeepWords, Component.noop)
      .resolve(ReadFile, base)
      .resolve(KeepWords, Component.noop)
      .resolve(SaveFile, saved);
    const clear = KeepWords.make({ id, binding, words: null, from: [] });
    story.expectHas(clear);
    Effect.runSync(clear.effect);
    story.resolve(KeepWords, Component.noop);
  });
  assert.deepEqual(kept.read()?.payload, { bit });
  // The next opening asks about those.
  opened((story) => {
    story
      .resolve(KeepWords, Component.noop)
      .resolve(ReadFile, saved)
      .resolve(KeepWords, Component.noop)
      .resolve(Announce, Component.noop);
    assert.deepEqual(story.model.open.latest, saved);
    assert.equal(
      story.model.open.text,
      file("", "One and more", "Two and a bit", "Three").text,
    );
  });
});
