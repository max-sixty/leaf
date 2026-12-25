/* What tests/e2e/browser/render-drawing.spec.ts reads inside the page, and the moves of a
   drawing's target it makes, each said as a widget says its layout changed. */
import { elementFrame } from "/runtime/check-api.js";
import { layoutChanged } from "../../dev/leaf_dev/in_page/layout_passes.js";

// Each way of positioning an image's pixels the engine resolves in CSS math.
const POSITIONS = [
  "right 10px bottom 20px",
  "calc(100% - 10px) calc(100% - 20px)",
  "min(100%, 30px) max(0px, calc(100% - 20px))",
  "clamp(10px, 50%, 30px) clamp(-20px, 50%, 20px)",
];

type Reading = {
  fit: string;
  position: string;
  repeatMutations: number;
  origin: [number, number];
  scale: [number, number];
  size: [number, number];
};

/** The frame the runtime reads `image`'s pixels in (dom/element-frame.ts,
 *  `elementFrame`), under each `object-fit` and `object-position`: where its pixels
 *  start inside its box, their scale and their natural size, and how many mutations a
 *  second reading of the same frame makes. */
export async function frames(image: HTMLImageElement): Promise<Reading[]> {
  await image.decode();
  const readings: Reading[] = [];
  for (const fit of ["contain", "cover"]) {
    for (const position of POSITIONS) {
      image.style.objectFit = fit;
      image.style.objectPosition = position;
      const observer = new MutationObserver(() => {});
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      const frame = elementFrame(image);
      observer.takeRecords();
      elementFrame(image);
      const repeatMutations = observer.takeRecords().length;
      observer.disconnect();
      if (!frame) throw new Error(`the image has no frame under ${fit} ${position}`);
      readings.push({
        fit,
        position,
        repeatMutations,
        origin: [frame.matrix.e - frame.box.left, frame.matrix.f - frame.box.top],
        scale: [frame.matrix.a, frame.matrix.d],
        size: [frame.width, frame.height],
      });
    }
  }
  return readings;
}

/** Pan `svg`'s camera to the view box `viewBox`, and say its layout changed. */
export function panTo(svg: SVGSVGElement, viewBox: string): void {
  svg.setAttribute("viewBox", viewBox);
  layoutChanged(svg);
}

/** Transform `el` by `transform` from its top left corner, and say its layout
 *  changed. */
export function transformTo(el: HTMLElement | SVGElement, transform: string): void {
  el.style.transformOrigin = "0 0";
  el.style.transform = transform;
  layoutChanged(el);
}
