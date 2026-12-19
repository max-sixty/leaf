/* What tests/browser/test_geometry.py reads inside the page: the box the runtime reads
   an element as showing (dom/geometry.ts, `shownBox`), and where it reads a node as
   seen once the glides under way land (readings/scroll-containers.ts, `seenLanded`). */
import {
  anchorName,
  glideTo,
  glideTravel,
  seenLanded,
  shownBox,
} from "/runtime/check-api.js";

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

/** Whether `target` reads as seen where the page stands, and once a glide of its
 *  scrolling region `region` to `regionTop` and a glide of the page to `pageTop`, both
 *  set off now, land. */
export function seenAsGlidesLand(
  target: Element,
  region: string,
  regionTop: number,
  pageTop: number,
): { atRest: boolean; ahead: boolean } {
  const scroller = document.getElementById(region);
  if (!scroller) throw new Error(`no region #${region}`);
  const atRest = seenLanded(target);
  glideTo(scroller, regionTop);
  glideTo(document.documentElement, pageTop);
  return { atRest, ahead: seenLanded(target) };
}

/** Fix a card over the window, anchored to `anchor` as a thread card is, holding a
 *  button `#held` its own scroll keeps out of view, and once it stands, set a glide of
 *  the page to 100px off. Whether the card, and the button, read as seen where the
 *  glide lands, and whether the glide carries the button through the card. */
export async function anchoredCardRide(
  anchor: Element,
): Promise<{ card: boolean; held: boolean; anchored: boolean }> {
  // Beside the body, as the chrome stands, so the window holds it.
  const card = document.createElement("div");
  card.style.cssText =
    "position: fixed; top: anchor(top); left: 400px;" +
    " width: 200px; height: 100px; overflow-y: auto";
  card.style.setProperty("position-anchor", anchorName(anchor));
  card.innerHTML =
    '<div style="height: 200px"></div>' +
    '<button id="held">Held</button><div style="height: 300px"></div>';
  document.documentElement.append(card);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  glideTo(document.documentElement, 100);
  const held = card.querySelector("#held");
  if (!held) throw new Error("the card holds no button");
  return {
    card: seenLanded(card),
    held: seenLanded(held),
    anchored: glideTravel(held)?.held?.fixed === card,
  };
}
