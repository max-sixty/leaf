/* What tests/e2e/browser/native-document-layout.spec.ts reads inside the page. */
import { proseRect } from "/runtime/check-api.js";

/** The sides of the prose track the runtime reads (readings/content-layout.ts,
 *  `proseRect`), beside those of `prose`, a paragraph on it. */
export function proseTrack(prose: Element): {
  computed: { left: number; right: number };
  actual: { left: number; right: number };
} {
  const track = proseRect();
  if (!track) throw new Error("the page has no prose track");
  const { left, right } = prose.getBoundingClientRect();
  return {
    computed: { left: track.left, right: track.right },
    actual: { left, right },
  };
}
