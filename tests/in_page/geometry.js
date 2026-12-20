/* Compiled from geometry.ts by build/typescript.mjs; edit that file. */ /* Compare the boxes Leaf reads with the ones the browser draws. */
import { shownBox } from "/runtime/check-api.js";









/** Each element's box as the runtime reads it shown beside the browser's own box and
 *  visibility, by the element's id. */
export function shownBoxes(elements           )                      {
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
