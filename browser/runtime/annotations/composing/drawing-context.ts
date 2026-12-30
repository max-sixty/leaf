/* An anchored comment box's drawing preview is a frozen picture of the page beneath its ink.
 *
 * The drawing record remains geometry, independent of this disposable local picture.
 * `pageImage` draws the crop, as Capture area does, leaving out Leaf's apparatus so
 * the preview cannot contain itself; a live sample beneath the ink draws its own part.
 * Rendering is requested only for a changed drawing, never on scroll or ordinary input
 * repaint. The compact thumbnail retains bounded native pixels for the shared image
 * inspector; opening it serializes this frozen canvas, never captures the current page
 * again. The renderer loads at the first preview, outside page presentation.
 *
 * The picture is data (`DrawingPicture`, records/comment-field.js): the ink's geometry
 * and the crop as the URL of its image, frozen together once the renderer arrives,
 * which the shelf's canvas paints (`PaintDrawing`), so each box that draws the drawing
 * shows the same crop. `drawingPicture` reads it for the atom it is given: the ink
 * alone at once, then the frozen picture as it settles, with how far it got with the
 * page behind the ink and any warning or failure reason; what the press holding it says
 * of that is its maker's to draw (records/field-frame.js). The crop's URL lasts as long
 * as that reading.
 */
import { describeFailure } from "../../lib/exception.js";
import { capitalized } from "../../lib/text-format.js";
import { LEAF_SURFACE } from "../../readings/passages.js";
import type { Atom } from "/vendor/effect-ui.js";
import type { DrawingPicture, ShelfDrawing } from "../../records/comment-field.js";
import { drawingGeometry } from "./drawing-geometry.js";
import { pageImage, pageRenderer } from "../../host/page-image.js";
import type { Drawing } from "./drawing-record.js";

const CONTEXT_PAD = 24;
const PREVIEW_WIDTH = 2048;
const PREVIEW_HEIGHT = 1536;

// The ink's strokes in the box of the page around them, at the preview's scale, with no
// crop yet, and the box of the subject they stand on, where it stands.
function readPicture(drawing: Drawing, target: Element | null) {
  const geometry = target && drawingGeometry(drawing, target);
  const strokes = geometry?.strokes ?? drawing.strokes;
  const points = strokes.flat();
  const left = Math.min(...points.map(([x]) => x)) - CONTEXT_PAD;
  const top = Math.min(...points.map(([, y]) => y)) - CONTEXT_PAD;
  const width = Math.max(...points.map(([x]) => x)) - left + CONTEXT_PAD;
  const height = Math.max(...points.map(([, y]) => y)) - top + CONTEXT_PAD;
  const scale = Math.min(1, PREVIEW_WIDTH / width, PREVIEW_HEIGHT / height);
  const picture: DrawingPicture = {
    strokes,
    left,
    top,
    width,
    height,
    scale,
    crop: null,
  };
  return { picture, box: geometry?.box };
}

export function drawingPicture(
  get: Atom.AtomContext,
  drawing: Drawing,
  target: Element | null,
): ShelfDrawing {
  let { picture } = readPicture(drawing, target);
  // The reading's end, which takes back the crop's URL and the image decoded from it.
  const making = new AbortController();
  get.addFinalizer(() => making.abort());

  // Freeze geometry and crop together once the renderer arrives. A transform during
  // its download changes the ink's projection as well as its origin.
  pageRenderer()
    .then(async () => {
      if (!target?.isConnected) throw new Error("the drawing's subject is absent");
      const frozen = readPicture(drawing, target);
      if (!frozen.box) throw new Error("the drawing's subject is absent");
      ({ picture } = frozen);
      const { box } = frozen;
      const { left, top, width, height } = picture;
      const { blob, warnings } = await pageImage(
        { x: scrollX + box.left + left, y: scrollY + box.top + top, width, height },
        { exclude: [LEAF_SURFACE] },
      );
      if (making.signal.aborted) return;
      const crop = URL.createObjectURL(blob);
      // Decoded once here and held while the URL lasts, so the canvas of each box that
      // paints it finds it ready.
      const image = document.createElement("img");
      making.signal.addEventListener("abort", () => {
        image.removeAttribute("src");
        URL.revokeObjectURL(crop);
      });
      image.src = crop;
      await image.decode();
      get.setSelf({
        picture: { ...picture, crop },
        context: "ready",
        ...(warnings.length ? { detail: warnings.join(" ") } : {}),
      } satisfies ShelfDrawing);
    })
    .catch((error) => {
      // Remote page assets can refuse embedding. The ink remains visible, and the
      // preview holds why the local picture could not be produced.
      get.setSelf({
        picture,
        context: "unavailable",
        detail: capitalized(describeFailure(error)),
      } satisfies ShelfDrawing);
    });
  return { picture, context: "pending" };
}
