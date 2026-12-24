/* Compiled from landings.ts by build/typescript.mjs; edit that file. */ /* A widget draws its result, reveals the end, and reads where it stands. */
import { scrollIntoView } from "/runtime/widget-api.js";

/** Grow the result on the next click, on a page that prefers smooth scrolling. */
export function revealOnPress(press             )       {
  document.documentElement.style.scrollBehavior = "smooth";
  press.addEventListener(
    "click",
    () => {
      const result = document.getElementById("result") ;
      result.style.height = "340px";
      scrollIntoView(result, { block: "end" });
      press.dataset.at = String(scrollY);
      press.dataset.bottom = String(result.getBoundingClientRect().bottom);
    },
    { once: true },
  );
}
