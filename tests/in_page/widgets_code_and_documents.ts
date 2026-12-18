/* What tests/browser/widgets/test_code_and_documents.py reads inside the page. */
import { aimTargetAt, readApplication, resolveAnchor } from "/runtime/check-api.js";
import type { Anchor } from "../../browser/types/domain.js";
import { selectedAnchor } from "./anchors.js";

/** The element a comment aimed at `node` would be about (`aimTargetAt`), by id, or
 *  null where it would be about none. */
export function aimedSection(node: Element): string | null {
  return aimTargetAt(node)?.anchor.element ?? null;
}

const sourceReading = (name: string) => readApplication().data.sources[name];

/** Whether the page's reading holds the run `run` of the page source `name`. */
export function holdsRun(name: string, run: string): boolean {
  return sourceReading(name)?.run === run;
}

/** What of a page source a comment on the user's selection would be about
 *  (`selectedAnchor`): the source, the datum drawn from it and the revision of it that
 *  datum shows, with the revision the page's reading holds (`read`). */
export function selectedSource(): {
  source: string;
  datum: string | null;
  revision: string | null;
  read: string | null;
} {
  const anchor = selectedAnchor();
  if (!anchor?.source) throw new Error("the selection captures no words of a source");
  return {
    source: anchor.source,
    datum: anchor.datum ?? null,
    revision: anchor.source_revision ?? null,
    read: sourceReading(anchor.source)?.revision ?? null,
  };
}

/** The lines of `lf-code` (`data-lf-line`) each piece of the passage `anchor` stands
 *  exactly on lies in, or null where it stands on no passage exactly. */
export function passageLines(anchor: Anchor): (string | null)[] | null {
  const target = resolveAnchor(anchor);
  if (!target?.exact || target.kind !== "passage") return null;
  return target.segments.map(
    ({ node }) =>
      node.parentElement?.closest<HTMLElement>(".lf-code-line")?.dataset.lfLine ?? null,
  );
}
