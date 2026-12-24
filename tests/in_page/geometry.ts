/* Compare the boxes Leaf reads with the ones the browser draws. */
import { shownBox } from "/runtime/check-api.js";

type Box = {
  width: number;
  height: number;
  visible: boolean;
  nativeWidth: number;
  nativeHeight: number;
};

/** Each element's box as the runtime reads it shown beside the browser's own box and
 *  visibility, by the element's id. */
export function shownBoxes(elements: Element[]): Record<string, Box> {
  return Object.fromEntries(
    elements.map((element) => {
      const box = shownBox(element);
      const native = element.getBoundingClientRect();
      return [
        element.id,
        {
          width: box.width,
          height: box.height,
          visible: element.checkVisibility(),
          nativeWidth: native.width,
          nativeHeight: native.height,
        },
      ];
    }),
  );
}
