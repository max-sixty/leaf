/* The comment's session across the boxes that draw it (annotations/composing/box-acts.js,
   `standBox`): a box drawn afresh while the user writes takes them once it stands where
   they can, and a handoff that leaves them elsewhere ends their writing there, so a later
   box takes no focus from wherever they went. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
globalThis.fetch = async () => new Response(null, { status: 204 });

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
await import("./page-inputs.mjs");
const { boxStands, openBox, standBox } =
  await import("/runtime/annotations/composing/box-acts.js");
const { placedBy } = await import("/runtime/annotations/composing/box.js");
const { anchoredCommentBoxCtx } = await import("/runtime/records/drafts.js");
const { EditorSessions } = await import("/runtime/records/editor-sessions.js");
const { Effect, Exit, Scope } = await import("/vendor/effect-ui.js");

// The overlay's placement of the floating box, which stands it once `placed`.
let placed = false;
placedBy({ place: () => {}, frame: () => null, ready: () => placed });
const PASSAGE = { element: "session" };
const DRAFT = anchoredCommentBoxCtx(PASSAGE);
// The page keeps the last box's session (annotations/composing/comment-destination.js,
// `commentLayer`).
Effect.runSync(
  getService(EditorSessions).keep(DRAFT).pipe(Scope.provide(Scope.makeUnsafe())),
);

/** A bar drawn on the page, whose field presents the comment's editing session as the
 *  comment field's Mount does (records/comment-field.js, `AttachEditor`), and stands as the
 *  bar's box (box-view.js, `StandBox`). What it gives back is the bar going. */
const bar = () => {
  const drawn = document.createElement("div");
  const input = Object.assign(document.createElement("textarea"), { value: "" });
  drawn.append(input);
  document.body.append(drawn);
  const standing = Scope.makeUnsafe();
  Effect.runSync(
    getService(EditorSessions)
      .attach(DRAFT, { field: input, blank: { text: "" }, land: () => {} })
      .pipe(Scope.provide(standing)),
  );
  const go = standBox(drawn, input, false);
  return {
    input,
    go: () => {
      go();
      Effect.runSync(Scope.close(standing, Exit.void));
      drawn.remove();
    },
  };
};

test("a box whose handoff leaves the user elsewhere takes no focus from them as the next box stands", async () => {
  const writing = () => getService(EditorSessions).userIn(DRAFT);
  openBox(PASSAGE, { focus: false });
  const a = bar();
  // The user comes into the field.
  a.input.focus();
  assert.equal(writing(), true, "the user writes in the box");
  a.go();
  // The page hands them to the next box once it stands, and they go on to something
  // else meanwhile.
  const b = bar();
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  elsewhere.focus();
  placed = true;
  boxStands();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(writing(), false, "they are writing in it no longer");
  b.go();
  bar();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(
    document.activeElement,
    elsewhere,
    "the next box leaves them where they went",
  );
});
