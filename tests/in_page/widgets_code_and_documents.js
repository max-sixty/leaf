/* Compiled from widgets_code_and_documents.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/widgets/code-and-documents.spec.ts reads inside the page. */
import { aimTargetAt, readApplication, resolveAnchor } from "/runtime/check-api.js";


/** The element a comment aimed at `node` would be about (`aimTargetAt`), by id, or
 *  null where it would be about none. */
export function aimedSection(node         )                {
  return aimTargetAt(node)?.anchor.element ?? null;
}

/** The revision and run of the page source `name` as the page's reading holds it, or
 *  null before it holds the source. */
export function sourceReading(name        )                                           {
  const source = readApplication().data.sources[name];
  return source ? { revision: source.revision, run: source.run } : null;
}

/** Whether the page's reading holds the run `run` of the page source `name`. */
export function holdsRun(name        , run        )          {
  return sourceReading(name)?.run === run;
}

/** The lines of `lf-code` (`data-lf-line`) each piece of the passage `anchor` stands
 *  exactly on lies in, or null where it stands on no passage exactly. */
export function passageLines(anchor        )                           {
  const target = resolveAnchor(anchor);
  if (!target?.exact || target.kind !== "passage") return null;
  return target.segments.map(
    ({ node }) =>
      node.parentElement?.closest             (".lf-code-line")?.dataset.lfLine ?? null,
  );
}
