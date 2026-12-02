/* What another tab's change to the draft an open comment box shows asks of the page's
   threads (annotations/composing/selection.js, `watchComposer`): a new presentation
   where the change moves what they draw of the box, its place, what it is about or its
   drawing, and none for its words. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
globalThis.fetch = async () => new Response(null, { status: 204 });
const tabMemory = new Map();
window.lfStorage.tabStore = {
  read: (key) => ({ available: true, value: tabMemory.get(key) ?? null }),
  get: (key) => tabMemory.get(key) ?? null,
  set: (key, value) => {
    if (value === null) tabMemory.delete(key);
    else tabMemory.set(key, value);
    return true;
  },
  where: (key) => ({ store: "session", key }),
  keys: () => [...tabMemory.keys()],
};

const { saveDraft, tellDraft, composerCtx, composerPayload } =
  await import("/runtime/records/drafts.js");
const { createSelectionComposer } =
  await import("/runtime/annotations/composing/selection.js");

test("words another tab types in an open comment present no thread; a stroke presents them once", () => {
  let presented = 0;
  // A composer whose page answers nothing but counts each presentation it asks for.
  const composer = createSelectionComposer(
    new Proxy(
      { refreshThread: async () => void (presented += 1) },
      { get: (given, key) => given[key] ?? (() => null) },
    ),
  );
  composer.mount();
  const anchor = { section: "remote-words" };
  composer.openComposer(anchor, "Words");
  const ctx = composerCtx(anchor);
  // Another tab's generation, as this document hears it.
  const elsewhere = (words, drawing) => {
    saveDraft(
      ctx,
      words,
      composerPayload({ anchor, revision: 1, suggest: false, about: null, drawing }),
    );
    tellDraft(ctx, words);
  };
  presented = 0;
  for (const words of ["Words.", "Words..", "Words..."]) elsewhere(words, null);
  assert.equal(presented, 0);
  elsewhere("Words...", { strokes: [[0, 0, 1, 1]] });
  assert.equal(presented, 1);
});
