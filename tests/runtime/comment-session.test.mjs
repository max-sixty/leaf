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
const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const selection = await import("/runtime/annotations/composing/selection.js");

// The handoffs the page makes to a box drawn afresh, each settling as the page answers it,
// without landing.
const handoffs = [];
const composer = selection.createSelectionComposer(
  new Proxy(
    {
      landFabFocus: () => new Promise((settle) => handoffs.push(settle)),
      beginFabFocus: () => ({}),
    },
    { get: (given, key) => given[key] ?? (() => null) },
  ),
);
composer.mount();

/** A bar drawn on the page, with the composer its box stands in. */
const bar = () => {
  const drawn = document.createElement("div");
  const place = document.createElement("div");
  drawn.append(place);
  document.body.append(drawn);
  return { drawn, place };
};

test("a box whose handoff leaves the user elsewhere takes no focus from them as the next box stands", async () => {
  composer.openComposer({ section: "session" }, "", { focus: false });
  const first = bar();
  const a = composer.standBox(first.drawn, first.place);
  // The user comes into the field, which this world can't build an editor for.
  a.box.input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  assert.equal(composer.writing(), true, "the user writes in the box");
  a.go();
  first.drawn.remove();
  // The page hands them to the next box once it stands, and they go on to something
  // else meanwhile.
  const b = composer.standBox(bar().drawn, null);
  assert.equal(handoffs.length, 1);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  elsewhere.focus();
  handoffs.shift()(false);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(composer.writing(), false, "they are writing in it no longer");
  b.go();
  const third = bar();
  composer.standBox(third.drawn, third.place);
  assert.equal(
    document.activeElement,
    elsewhere,
    "the next box leaves them where they went",
  );
  assert.equal(handoffs.length, 0);
});
