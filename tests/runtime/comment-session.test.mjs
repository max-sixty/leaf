/* The comment's session across the boxes that draw it (annotations/composing/box.js,
   `CommentBox`): a box drawn afresh while the user writes takes them once it stands where
   they can, and a handoff that leaves them elsewhere ends their writing there, so a later
   box takes no focus from wherever they went. */
import assert from "node:assert/strict";
import test, { after } from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
globalThis.fetch = async () => new Response(null, { status: 204 });

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { usePageInputs } = await import("./page-inputs.mjs");
usePageInputs();
const { boxField, isBoxOpen, CommentBox, placedBy, takingFocus } =
  await import("/runtime/annotations/composing/box.js");
const { anchoredCommentBoxCtx } = await import("/runtime/records/drafts.js");
const { registerDraftEditor } = await import("/runtime/records/draft-editors.js");
const { EditorSessions, userInAtom } =
  await import("/runtime/records/editor-sessions.js");
const { createStateAtom, readAtom } = await import("/runtime/base/state-atom.js");
const { Effect, Exit, Scope } = await import("/vendor/effect-ui.js");
const { openLayer } = await import("./open-layer.mjs");

const servicesScope = openLayer(coreServicesLayer);
after(() => servicesScope.close());
const commentBox = servicesScope.get(CommentBox);
const editorSessions = servicesScope.get(EditorSessions);

// The overlay's placement of the floating box, which stands it once `placed`.
const placed = createStateAtom(null);
placedBy({ frame: () => null, placed });
const PASSAGE = { element: "session" };
const DRAFT = anchoredCommentBoxCtx(PASSAGE);
const PLACED = { by: DRAFT, at: "bottom-start" };
// The page keeps the last box's session (annotations/composing/comment-destination.js,
// `commentLayer`).
Effect.runSync(editorSessions.keep(DRAFT).pipe(Scope.provide(Scope.makeUnsafe())));

/** A bar drawn on the page, whose field presents the comment's editing session as the
 *  comment field's Mount does (records/comment-field.js, `AttachEditor`). What it gives
 *  back is the bar going. */
const bar = () => {
  const drawn = document.createElement("div");
  const input = Object.assign(document.createElement("textarea"), { value: "" });
  drawn.append(input);
  document.body.append(drawn);
  const unregister = registerDraftEditor(DRAFT, { input });
  const standing = Scope.makeUnsafe();
  Effect.runSync(
    editorSessions
      .attach(DRAFT, { field: input, blank: { text: "" }, land: () => {} })
      .pipe(Scope.provide(standing)),
  );
  return {
    input,
    go: () => {
      unregister();
      Effect.runSync(Scope.close(standing, Exit.void));
      drawn.remove();
    },
  };
};

test("a box whose handoff leaves the user elsewhere takes no focus from them as the next box stands", async () => {
  const writing = () => readAtom(userInAtom(DRAFT));
  commentBox.open(PASSAGE, { focus: false });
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
  placed.set(PLACED);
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

test("the box can take the user by its own field, not another editor of its draft", async () => {
  commentBox.open(PASSAGE, { focus: false });
  const elsewhere = bar();
  const own = bar();
  placed.set({ ...PLACED, by: anchoredCommentBoxCtx({ element: "last" }) });
  assert.equal(readAtom(isBoxOpen), false, "the last box's place isn't this one's");
  placed.set(PLACED);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(readAtom(boxField), own.input);
  assert.equal(readAtom(isBoxOpen), true);
  own.input.style.display = "none";
  elsewhere.input.dispatchEvent(new Event("toggle", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(readAtom(isBoxOpen), false);
  own.go();
  elsewhere.go();
  commentBox.putAway();
});

test("the box stops taking the user as they act, before it stands", async () => {
  placed.set(null);
  commentBox.open(PASSAGE);
  const { input, go } = bar();
  assert.equal(readAtom(takingFocus), true, "the user is on their way in");
  const elsewhere = document.createElement("leaf-text");
  document.body.append(elsewhere);
  elsewhere.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  assert.equal(readAtom(takingFocus), false, "they wrote elsewhere");
  placed.set(PLACED);
  await new Promise((resolve) => setTimeout(resolve));
  assert.notEqual(document.activeElement, input);
  go();
  commentBox.putAway();
});
