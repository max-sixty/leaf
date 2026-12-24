/* Other responses on the anchored comment box (annotations/composing/box.js,
   `responseOffer`) stand open for as long as the box has any to offer. */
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
const { openBox, setDraftDrawing, toggleOptions } =
  await import("/runtime/annotations/composing/box-acts.js");
const { responseOffer } = await import("/runtime/annotations/composing/box.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");

test("a drawing that ends the offer of a suggestion closes it for good", () => {
  // The box's view follows the offer, as this reading does.
  const offer = Atom.make((get) => responseOffer(get));
  documentRuntime.registry.mount(offer);
  const read = () => {
    const { opens, open } = documentRuntime.registry.get(offer);
    return { opens, open: open !== null };
  };
  const anchor = { element: "passage", quote: "Words to replace" };
  openBox(anchor, { focus: false });
  assert.deepEqual(read(), { opens: true, open: false });
  toggleOptions();
  assert.deepEqual(read(), { opens: true, open: true });
  setDraftDrawing(anchor, { strokes: [[0, 0, 1, 1]] });
  assert.deepEqual(read(), { opens: false, open: false });
  setDraftDrawing(anchor, null);
  assert.deepEqual(read(), { opens: true, open: false });
});
