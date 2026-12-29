/* Compiled from layout-names.ts by build/typescript.mjs; edit that file. */ /* The page Layouts a `class` attribute names, read alike by server delivery
   (`server/serving/delivery.ts`) and the browser's declared-mark pass
   (`browser/runtime/readings/declared-marks.ts`). */

const LAYOUTS                      = new Set(["column", "workspace"]);

/** The page Layout names carried by `classAttr`, each without its `layout-` prefix. */
export const layoutNames = (classAttr                    )           =>
  (classAttr ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => token.startsWith("layout-"))
    .map((token) => token.slice("layout-".length))
    .filter((name) => LAYOUTS.has(name));
