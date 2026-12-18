/* Compiled from threads_seated_threads.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/threads/test_seated_threads.py does inside the page. */
import { growthAfterIsSeen, reveal } from "/runtime/check-api.js";

const frame = () => new Promise        (requestAnimationFrame);

/** Scroll the page so `grown`'s foot stands `foot` pixels below the window's top, and
 *  say whether growth after it is seen there (dom/geometry.ts, `growthAfterIsSeen`) and
 *  how far `grown` growing by 40 pixels moves the element after it, which the browser's
 *  scroll anchoring holds still where that growth is not seen. */
export async function growthAt(
  grown             ,
  foot        ,
)                                            {
  const next = grown.nextElementSibling;
  if (!next) throw new Error(`nothing follows #${grown.id}`);
  scrollBy({ top: grown.getBoundingClientRect().bottom - foot, behavior: "instant" });
  await frame();
  const seen = growthAfterIsSeen(grown);
  const before = next.getBoundingClientRect().top;
  grown.style.paddingBottom = "40px";
  await frame();
  const moved = next.getBoundingClientRect().top - before;
  grown.style.paddingBottom = "";
  await frame();
  return { seen, moved };
}

/** Reveal `target` as travel does (dom/widget-elements.ts, `reveal`), and say whether
 *  the view that shows it took the place of another (`replacedView`). */
export function revealReplaces(target         )          {
  return reveal(target, () => true).replacedView;
}
