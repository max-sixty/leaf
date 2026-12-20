/* The comment's session across the boxes that draw it (annotations/composing/selection.js,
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
const selection = await import("/runtime/annotations/composing/selection.js");
const { COMMENT_SESSION } =
  await import("/runtime/annotations/composing/anchored-comment-box.js");
const { EditorSessions } = await import("/runtime/records/editor-sessions.js");
const { Effect, Exit, Scope } = await import("/vendor/effect-ui.js");

// The handoffs the page makes to a box drawn afresh, each settling as the page answers it,
// without landing.
const handoffs = [];
const anchoredCommentBox = selection.createAnchoredCommentBox(
  new Proxy(
    {
      landBoxFocus: () => new Promise((settle) => handoffs.push(settle)),
      beginBoxFocus: () => ({}),
    },
    { get: (given, key) => given[key] ?? (() => null) },
  ),
);
// The surface keeps the comment's session for the page's life
// (annotations/composing/surface.js, `layer`).
Effect.runSync(
  getService(EditorSessions)
    .keep(COMMENT_SESSION)
    .pipe(Scope.provide(Scope.makeUnsafe())),
);

/** A bar drawn on the page, whose field presents the comment's editing session as the
 *  comment field's Mount does (records/comment-field.js, `AttachEditor`), and stands as the
 *  bar's box (anchored-comment-box.js, `StandBox`). What it gives back is the bar going. */
const bar = () => {
  const drawn = document.createElement("div");
  const input = Object.assign(document.createElement("div"), { value: "" });
  const trigger = document.createElement("span");
  drawn.append(input, trigger);
  document.body.append(drawn);
  const standing = Scope.makeUnsafe();
  Effect.runSync(
    getService(EditorSessions)
      .attach(COMMENT_SESSION, { field: input, draft: null, land: () => {} })
      .pipe(Scope.provide(standing)),
  );
  const go = anchoredCommentBox.standBox({ bar: drawn, input, trigger });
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
  anchoredCommentBox.openAnchoredCommentBox({ element: "session" }, "", {
    focus: false,
  });
  const a = bar();
  // The user comes into the field.
  a.input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  assert.equal(anchoredCommentBox.writing(), true, "the user writes in the box");
  a.go();
  // The page hands them to the next box once it stands, and they go on to something
  // else meanwhile.
  const b = bar();
  assert.equal(handoffs.length, 1);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  elsewhere.focus();
  handoffs.shift()(false);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(anchoredCommentBox.writing(), false, "they are writing in it no longer");
  b.go();
  bar();
  assert.equal(
    document.activeElement,
    elsewhere,
    "the next box leaves them where they went",
  );
  assert.equal(handoffs.length, 0);
});
