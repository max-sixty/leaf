/* Compiled from projection_reading_position.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/projection/test_reading_position.py does inside the page. */
import {

  capturePlace,
  restorePlace,
  seenRect,
  stuckBox,
  tabEntryAt,
  watchReadingRegionTransitions,
} from "/runtime/check-api.js";
import { band } from "./landing.js";

const frames = async (count        ) => {
  for (let at = 0; at < count; at++) await new Promise(requestAnimationFrame);
};

/** The box standing still in the window that holds `target` (dom/geometry.ts,
 *  `stuckBox`), by its id, "" where it has none, or null where none holds it; and
 *  whether the window shows `target` (`seenRect`). */
export function stuckIn(target         )                                        {
  return {
    box: stuckBox(target)?.id ?? null,
    seen: Boolean(seenRect(target, new Map())),
  };
}

/** The words the page's place stood at and the element holding them, in the view the
 *  tab's storage holds of the page that left (features/version-continuity.ts). */
export function savedPlace()                                                   {
  const kept = sessionStorage.getItem(tabEntryAt("lf-view").key) ?? "null";
  const view = JSON.parse(kept)                       ;
  if (!view?.page) throw new Error("the tab saved no place on the page");
  const { element, quote } = view.page;
  return { element: element ?? null, quote: quote ?? null };
}

/** Scroll the page so the top of its landing band stands a third of the way down
 *  `line`, then wait for the scroll to draw. */
async function cutThrough(line         )                {
  document.scrollingElement?.scrollBy({
    top: line.top + line.height / 3 - band().top,
    behavior: "instant",
  });
  await frames(2);
}

/** Cut the last line of `cut`'s words at the landing band's top, then restore the
 *  place the page reads there at once (readings/reading-place.ts), and say how far
 *  that moved the page. */
export async function placeRoundTrip(cut         )                  {
  const words = document.createRange();
  words.selectNodeContents(cut);
  const last = [...words.getClientRects()].filter((rect) => rect.height).at(-1);
  if (!last) throw new Error(`#${cut.id} draws no line`);
  await cutThrough(last);
  const scroller = document.scrollingElement ?? document.documentElement;
  const before = scroller.scrollTop;
  restorePlace(capturePlace(null), null);
  await frames(1);
  return scroller.scrollTop - before;
}

/** Cut the line holding `words`, in `cut`'s first text, at the landing band's top,
 *  read the place there, let `cut` rewrap onto fewer lines, restore the place, and say
 *  how far `words` moved. */
export async function placeThroughRewrap(
  cut             ,
  words        ,
)                  {
  const text = cut.firstChild;
  if (!(text instanceof Text)) throw new Error(`#${cut.id} starts with no text`);
  const at = text.data.indexOf(words);
  if (at < 0) throw new Error(`#${cut.id} does not say “${words}”`);
  const tail = document.createRange();
  tail.setStart(text, at);
  tail.setEnd(text, at + words.length);
  const top = () => {
    const line = tail.getClientRects()[0];
    if (!line) throw new Error(`“${words}” draws no line`);
    return line;
  };
  await cutThrough(top());
  const before = top().top;
  const place = capturePlace(null);
  cut.style.maxWidth = "none";
  restorePlace(place, null);
  await frames(1);
  return top().top - before;
}

/** Scroll `subject`'s top 100px above the window's and read the place there; then
 *  grow the element `above` by 120px over the window and the element `below` by
 *  2000px under it, restore the place, and say how far `subject` moved. */
export function placeThroughGrowth(
  subject         ,
  above        ,
  below        ,
)         {
  const grown = (id        ) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`no #${id} on the page`);
    return element;
  };
  const [over, under] = [grown(above), grown(below)];
  scrollTo(0, subject.getBoundingClientRect().top + scrollY + 100);
  const before = subject.getBoundingClientRect().top;
  const place = capturePlace(null);
  over.style.paddingTop = "120px";
  under.style.paddingBottom = "2000px";
  restorePlace(place, null);
  return Math.round(subject.getBoundingClientRect().top - before);
}

let later                = null;

/** At the handover of the region `host` holds, as its shift is announced and before
 *  its deferred restoration, scroll the page to `top` by wheel, as a trackpad gesture
 *  does. `laterReading` says where that left the page. */
export function scrollAtHandover(host        , top        )       {
  later = null;
  const stop = watchReadingRegionTransitions((transition) => {
    if (
      transition.phase !== "shift" ||
      !transition.shifted.some(({ region }) => region?.host.id === host)
    )
      return;
    stop();
    document.body.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 500, bubbles: true }),
    );
    scrollTo({ top, behavior: "instant" });
    later = scrollY;
  });
}

/** Where the scroll `scrollAtHandover` armed left the page, or null before it ran. */
export function laterReading()                {
  return later;
}
