/* What another tab's change to the draft an open comment box shows does to what the
   page's threads read of the box (`composerDraft`; annotations/composing/selection.js,
   `adoptComposerDraft`): that reading moves where the change moves the box's place, what
   it is about or its drawing, and stays as it was for words alone, so words alone ask
   the thread presenter for no paint through it. The presenter also reads the drafts
   list (records/drafts.js, `draftsReading`), which changes on its own as a listed
   draft's drawing does. */
import assert from "node:assert/strict";
import test from "node:test";
import { effect } from "/vendor/signals-core.js";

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
const { composerDraft, createSelectionComposer } =
  await import("/runtime/annotations/composing/selection.js");

test("words another tab types in an open comment leave what the threads read of the box as it was; a stroke moves it once", () => {
  // A composer whose page answers nothing.
  const composer = createSelectionComposer(new Proxy({}, { get: () => () => null }));
  composer.mount();
  const anchor = { section: "remote-words" };
  composer.openComposer(anchor, "Words");
  const ctx = composerCtx(anchor);
  // Another tab's generation, as this document hears it: read from the server's
  // answer, so its anchor and drawing are new objects however little changed.
  const elsewhere = (words, drawing) => {
    const payload = composerPayload({
      anchor,
      revision: 1,
      suggest: false,
      about: null,
      drawing,
    });
    saveDraft(ctx, words, structuredClone(payload));
    tellDraft(ctx, words);
  };
  // Each change to what the threads read of the box, as the presenter hears it.
  let moved = -1;
  const stop = effect(() => {
    composerDraft();
    moved += 1;
  });
  for (const words of ["Words.", "Words..", "Words..."]) elsewhere(words, null);
  assert.equal(moved, 0);
  const stroke = { strokes: [[0, 0, 1, 1]] };
  elsewhere("Words...", stroke);
  assert.equal(moved, 1);
  elsewhere("Words....", stroke);
  assert.equal(moved, 1);
  stop();
});
