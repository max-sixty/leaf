/* The page Layouts a `class` attribute names, read alike by server delivery
   (`server/serving/delivery.ts`), the stylesheet rules (`server/source/css-lint.ts`) and
   the browser's declared-mark pass (`browser/runtime/readings/declared-marks.ts`). */

const LAYOUTS: ReadonlySet<string> = new Set(["column", "workspace"]);

/** The page Layout names carried by `classAttr`, each without its `layout-` prefix. */
export const layoutNames = (classAttr: string | undefined): string[] =>
  (classAttr ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => token.startsWith("layout-"))
    .map((token) => token.slice("layout-".length))
    .filter((name) => LAYOUTS.has(name));
