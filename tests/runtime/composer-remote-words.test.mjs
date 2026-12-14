/* What another tab's change to the draft an open comment box shows costs the page's
   threads, heard as a look hears it, by reading `/api/drafts` (records/drafts.js,
   `hearReading`; annotations/composing/selection.js, `watchComposer`): the threads read
   the box's draft (`composerDraft`) and the drafts list, and paint once where the change
   moves either, such as the box's drawing, and not for its words alone. The composer
   asks them for no paint of its own. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
// The server's drafts as another tab left them, which a read of `/api/drafts` answers.
let served = { store: "store", version: 0, drafts: {} };
globalThis.fetch = async (url) =>
  String(url).endsWith("/api/drafts")
    ? Response.json(served)
    : new Response(null, { status: 204 });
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

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const { Drafts, composerCtx, composerPayload, draftsAtom } =
  await import("/runtime/records/drafts.js");
const selection = await import("/runtime/annotations/composing/selection.js");
const { composerDraft } = await import("/runtime/annotations/composing/comment-bar.js");
const { documentStage } = await import("/runtime/state/semantic-state.js");

// The threads as their presenter reads the drafts: a region whose reading holds the
// drafts list and each part of the comment box's draft, and whose paint records the
// box's drawing, which it draws on the page.
let paints = [];
const threads = documentStage({
  region: "thread",
  reading: (get) => {
    const draft = composerDraft(get);
    return {
      open: draft.open,
      anchor: draft.anchor,
      about: draft.about,
      drawing: draft.drawing,
      drafts: get(draftsAtom),
    };
  },
  paint: (value) => void paints.push(value.drawing),
});
// A composer whose page answers nothing and counts each time the composer asks the
// threads to paint, which it never should for a draft: each paint counted is one the
// presenter's own reading claimed.
let asked = 0;
const composer = selection.createSelectionComposer(
  new Proxy(
    { refreshThread: () => void (asked += 1) },
    { get: (given, key) => given[key] ?? (() => null) },
  ),
);
composer.mount();

/** Another tab's generations, by context, as this document hears them at its next look.
 * @param {Record<string, {words: string, anchor: object, drawing?: object}>} drafts */
const elsewhere = async (drafts) => {
  const version = served.version + 1;
  served = {
    store: "store",
    version,
    drafts: Object.fromEntries(
      Object.entries(drafts).map(([ctx, { words, anchor, drawing = null }]) => [
        ctx,
        {
          attempt: `elsewhere-${version}`,
          text: words,
          payload: composerPayload({
            anchor,
            revision: 1,
            suggest: false,
            about: null,
            drawing,
          }),
          version,
        },
      ]),
    ),
  };
  getService(Drafts).hearDrafts({ store: "store", version });
  // The read answers in its own microtasks and the threads paint in the pass after it.
  await new Promise((resolve) => setTimeout(resolve, 0));
};

test("words another tab types in an open comment paint no thread; a stroke or the box closing paints them once", async () => {
  const anchor = { section: "remote-words" };
  composer.openComposer(anchor, "Words");
  const ctx = composerCtx(anchor);
  await elsewhere({ [ctx]: { words: "Words", anchor } });
  // The threads as the page drew them, following what that paint read.
  await threads.present();
  paints = [];
  for (const words of ["Words.", "Words..", "Words..."])
    await elsewhere({ [ctx]: { words, anchor } });
  assert.deepEqual(paints, []);
  const stroke = (end) => ({ strokes: [[0, 0, end, end]] });
  await elsewhere({ [ctx]: { words: "Words....", anchor, drawing: stroke(1) } });
  assert.deepEqual(paints, [stroke(1)]);
  // A reading that also lists another passage's draft still paints them once.
  paints = [];
  const other = { section: "remote-other" };
  await elsewhere({
    [ctx]: { words: "Words....", anchor, drawing: stroke(2) },
    [composerCtx(other)]: { words: "Elsewhere", anchor: other },
  });
  assert.deepEqual(paints, [stroke(2)]);
  // The box going down takes its mark off the page's threads, which paint once.
  paints = [];
  composer.hideComposer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(paints, [stroke(2)]);
  assert.equal(asked, 0);
});
