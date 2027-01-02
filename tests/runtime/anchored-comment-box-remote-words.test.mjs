/* What another tab's change to the draft an open comment box shows costs the page's
   threads, heard as a look hears it, by reading `/api/drafts` (records/drafts.js,
   `applyDraftsSnapshot`): the threads read the box's
   draft (`boxDraftAtom`) and the drafts list, and paint once where the change moves either,
   such as the box's drawing, and not for its words alone. The anchored comment box asks
   them for no paint of its own. Also which version the comment names once they arrive. */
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

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { openLayer } = await import("./open-layer.mjs");
const services = openLayer(coreServicesLayer);
const { Drafts, anchoredCommentBoxCtx, anchoredCommentBoxPayload, loadDraft } =
  await import("/runtime/records/drafts.js");
const { draftsAtom } = await import("/runtime/records/draft-editors.js");
const { boxDraftAtom, CommentBox } =
  await import("/runtime/annotations/composing/box.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { sameFields } = await import("/runtime/base/snapshot.js");

// A reader of the drafts as a surface drawing threads reads them: a reading that holds
// the drafts list and the comment box's draft, which records the box's drawing once for
// each task that moves it, as a draw does.
let paints = [];
const threads = Atom.make((get) => ({
  draft: get(boxDraftAtom),
  drafts: get(draftsAtom),
})).pipe(Atom.withEquality(sameFields));
let drawing = false;
documentRuntime.registry.subscribe(threads, () => {
  if (drawing) return;
  drawing = true;
  queueMicrotask(() => {
    drawing = false;
    paints.push(documentRuntime.registry.get(threads).draft?.drawing ?? null);
  });
});

/** Another tab's generations, by context, as this document hears them at its next look.
 * @param {Record<string, {words: string, anchor: object, drawing?: object, revision?: number}>} drafts */
const elsewhere = async (drafts) => {
  const version = served.version + 1;
  served = {
    store: "store",
    version,
    drafts: Object.fromEntries(
      Object.entries(drafts).map(
        ([ctx, { words, anchor, drawing = null, revision = 1 }]) => [
          ctx,
          {
            attempt: `elsewhere-${version}`,
            text: words,
            payload: anchoredCommentBoxPayload({
              anchor,
              revision,
              suggest: false,
              about: null,
              drawing,
            }),
            version,
          },
        ],
      ),
    ),
  };
  services.get(Drafts).syncDrafts({ store: "store", version });
  // The read answers in its own microtasks and the threads paint in the pass after it.
  await new Promise((resolve) => setTimeout(resolve, 0));
};

test("words another tab types in an open comment paint no thread; a stroke or the box closing paints them once", async () => {
  const anchor = { element: "remote-words" };
  const comment = services.get(CommentBox);
  comment.open(anchor, { focus: false });
  const ctx = anchoredCommentBoxCtx(anchor);
  await elsewhere({ [ctx]: { words: "Words", anchor } });
  paints = [];
  for (const words of ["Words.", "Words..", "Words..."])
    await elsewhere({ [ctx]: { words, anchor } });
  assert.deepEqual(paints, []);
  const stroke = (end) => ({ strokes: [[0, 0, end, end]] });
  await elsewhere({ [ctx]: { words: "Words....", anchor, drawing: stroke(1) } });
  assert.deepEqual(paints, [stroke(1)]);
  // A reading that also lists another passage's draft still paints them once.
  paints = [];
  const other = { element: "remote-other" };
  await elsewhere({
    [ctx]: { words: "Words....", anchor, drawing: stroke(2) },
    [anchoredCommentBoxCtx(other)]: { words: "Elsewhere", anchor: other },
  });
  assert.deepEqual(paints, [stroke(2)]);
  // The box going down takes its mark off the page's threads, which paint once.
  paints = [];
  comment.dismiss();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(paints, [null]);
});

test("words another tab wrote on an older version leave an open comment on the version it opened on", async () => {
  const anchor = { element: "remote-version" };
  const comment = services.get(CommentBox);
  const ctx = anchoredCommentBoxCtx(anchor);
  const aimedAt = () => documentRuntime.registry.get(boxDraftAtom)?.revision;
  comment.open(anchor, { focus: false, revision: 2 });
  await elsewhere({ [ctx]: { words: "Late words", anchor, revision: 1 } });
  assert.equal(aimedAt(), 2);
  comment.saveWords(ctx, "Late words, written on");
  assert.equal(loadDraft(ctx)?.payload?.revision, 2);
  comment.dismiss();

  // Another tab that has gone on to a newer version takes the comment there.
  const next = { element: "remote-newer-version" };
  comment.open(next, { focus: false, revision: 2 });
  await elsewhere({
    [anchoredCommentBoxCtx(next)]: { words: "Newer words", anchor: next, revision: 3 },
  });
  assert.equal(aimedAt(), 3);
  comment.dismiss();
});
