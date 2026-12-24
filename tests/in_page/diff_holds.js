/* Compiled from diff_holds.ts by build/typescript.mjs; edit that file. */ /* Holds on lf-diff's rendering, for a test that orders a diff's draw against something
   else: Pierre's own renderer, which the diff prepares once per file it draws, loaded
   through the page's import map, so this is the instance the widget renders with. The
   module wraps it once, as the page first imports the module; until `holdDiffs`, the
   wrapper holds nothing. */
import { DiffHunksRenderer } from "/vendor/pierre-diffs.esm.js";

const held                 = [];
let holding = false;

const load = DiffHunksRenderer.prototype.initializeHighlighter;
DiffHunksRenderer.prototype.initializeHighlighter = async function (langs) {
  // A file's lines are drawn as text; its colours come after them.
  if (holding && langs?.every((lang) => lang === "text")) {
    const { promise, resolve } = Promise.withResolvers      ();
    held.push(resolve);
    await promise;
  }
  return load.call(this, langs);
};

/** Hold the first drawing of each file from here on, until `releaseDiffs`. */
export function holdDiffs()       {
  holding = true;
}

/** Whether at least `count` files' drawings are held. */
export function holds(count        )          {
  return held.length >= count;
}

/** Let every held drawing go, and hold none from here on. */
export function releaseDiffs()       {
  holding = false;
  for (const release of held.splice(0)) release();
}
