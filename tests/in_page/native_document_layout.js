/* Compiled from native_document_layout.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/native-document-layout.spec.ts reads inside the page. */
import { proseRect } from "/runtime/check-api.js";

/** The sides of the prose track the runtime reads (readings/content-layout.ts,
 *  `proseRect`), beside those of `prose`, a paragraph on it. */
export function proseTrack(prose         )


  {
  const track = proseRect();
  if (!track) throw new Error("the page has no prose track");
  const { left, right } = prose.getBoundingClientRect();
  return {
    computed: { left: track.left, right: track.right },
    actual: { left, right },
  };
}
