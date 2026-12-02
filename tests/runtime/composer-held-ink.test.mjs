/* What news of a passage's draft repaints of the ink the page shows for every draft
   (annotations/composing/selection.js, `watchHeldDrawings`): a change to where a
   draft is or what it draws, and not a word another tab types in it. */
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

// A composer that asks nothing of the page it would stand on.
const composer = createSelectionComposer(new Proxy({}, { get: () => () => null }));
/** @param {{section: string}} anchor @param {number[][]} strokes */
const drawn = (anchor, strokes, words = "Words") =>
  saveDraft(
    composerCtx(anchor),
    words,
    composerPayload({
      anchor,
      revision: 1,
      suggest: false,
      about: null,
      drawing: { strokes },
    }),
  );

test("words typed elsewhere repaint no ink, and a stroke repaints it once, however many drafts hold ink", () => {
  for (const drafts of [8, 64]) {
    const anchors = Array.from({ length: drafts }, (_, index) => ({
      section: `ink-${drafts}-${index}`,
    }));
    for (const anchor of anchors) drawn(anchor, [[0, 0, 1, 1]]);
    let repaints = 0;
    const stop = composer.watchHeldDrawings(() => (repaints += 1));
    const ctx = composerCtx(anchors[0]);
    for (const words of ["Words.", "Words..", "Words..."]) tellDraft(ctx, words);
    assert.equal(repaints, 0);
    drawn(anchors[0], [
      [0, 0, 1, 1],
      [1, 1, 2, 2],
    ]);
    tellDraft(ctx, "Words...");
    assert.equal(repaints, 1);
    stop();
  }
});
