/* Compiled from diff_holds.ts by build/typescript.mjs; edit that file. */ /* Holds on lf-diff's rendering, for a test that orders a diff's draw against something
   else: Pierre's own renderer, which the diff runs once per file it draws, loaded
   through the page's import map, so this is the instance the widget renders with. The
   module wraps it once, as the page first imports the module; until `holdDiffs`, the
   wrapper holds nothing. */
import { DiffHunksRenderer } from "/vendor/pierre-diffs.esm.js";

const held                                          = [];
// The files a render is held for, every file where null, or none where false.
let holding                                   = false;

const render = DiffHunksRenderer.prototype.asyncRender;
DiffHunksRenderer.prototype.asyncRender = async function (diff, ...rest) {
  if (holding !== false && (holding === null || holding.includes(diff.name))) {
    const { promise, resolve } = Promise.withResolvers      ();
    held.push({ name: diff.name, release: resolve });
    await promise;
  }
  return render.call(this, diff, ...rest);
};

/** Hold the rendering of each file `names` lists, or of every file where it is null,
 *  until `releaseDiffs`. */
export function holdDiffs(names                          )       {
  holding = names;
}

/** Whether a held render waits for the file `name`, or for any file where it is null. */
export function holds(name               )          {
  return held.some((one) => name === null || one.name === name);
}

/** Let every held render go, and hold none from here on. */
export function releaseDiffs()       {
  holding = false;
  for (const { release } of held.splice(0)) release();
}
