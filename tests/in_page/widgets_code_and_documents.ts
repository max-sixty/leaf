/* What tests/e2e/browser/widgets/code-and-documents.spec.ts reads inside the page. */
import { aimTargetAt, readApplication, resolveAnchor } from "/runtime/check-api.js";
import type { Anchor } from "../../browser/types/domain.js";

/** The element a comment aimed at `node` would be about (`aimTargetAt`), by id, or
 *  null where it would be about none. */
export function aimedSection(node: Element): string | null {
  return aimTargetAt(node)?.anchor.element ?? null;
}

/** The revision and run of the page source `name` as the page's reading holds it, or
 *  null before it holds the source. */
export function sourceReading(name: string): { revision: string; run: string } | null {
  const source = readApplication().data.sources[name];
  return source ? { revision: source.revision, run: source.run } : null;
}

/** Whether the page's reading holds the run `run` of the page source `name`. */
export function holdsRun(name: string, run: string): boolean {
  return sourceReading(name)?.run === run;
}

/** The lines of `lf-code` (`data-lf-line`) each piece of the passage `anchor` stands
 *  exactly on lies in, or null where it stands on no passage exactly. */
export function passageLines(anchor: Anchor): (string | null)[] | null {
  const target = resolveAnchor(anchor);
  if (target?.status !== "exact" || target.kind !== "passage") return null;
  return target.segments.map(
    ({ node }) =>
      node.parentElement?.closest<HTMLElement>(".lf-code-line")?.dataset.lfLine ?? null,
  );
}
