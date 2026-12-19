/* Compiled from presentation.ts by build/typescript.mjs; edit that file. */ /* Page-level projection coverage stamp and authored DOM signature helper.

   Each widget's `Seat` computes its settlement marks (`data-lf-state`, `data-lf-retired`)
   and provenance origin marks (`data-lf-restated`, `data-lf-user-override`,
   `data-lf-reported`), which the widget's `<tag>` draws inside its Effect UI tree. This
   module stamps `document.body` with how many log events the projection covers once every
   widget they touch has painted; a waiter outside the page reads that stamp to know the
   page has caught up. */
import {
  applicationState,
  selectPart,
  whenProjectionRegionsPresented,
} from "../../state/semantic-state.js";
import { authored } from "../../readings/passages.js";
import { isPagePaint } from "../../readings/declared-marks.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { keeps } from "../../lib/keeps.js";
import { registered } from "../../lib/effect-helpers.js";
import { Effect, Layer } from "/vendor/effect-ui.js";

/** The coverage stamp, kept for as long as the document's root stands. */
export const projectionStamp = Layer.effectDiscard(
  Effect.gen(function* () {
    // The stamp keeps the last complete coverage. It waits only for the widgets whose
    // events it covers (both owner and member unit) to paint. A seat that stands settled
    // claims nothing and draws its origin marks in the root's flush, which the publication
    // queues as the seat's reads hear it, in the task this subscriber hears it in; the
    // wait's answer reaches the stamp a microtask after its look, so behind that flush.
    // A live revision keeps that reading until its next projection completes. Current
    // document readiness belongs to the presentation coordinator, whose document:revision
    // region holds the revision (features/version.js), rather than to erasing and
    // restoring this count. The selection compares coverage records structurally
    // (`Equal.equals`), so a presentation that moves no widget event, such as a thread's
    // repaint, waits for nothing and walks no log.
    const covered = selectPart((root) =>
      root.phase === "waiting" || root.authoritative === null
        ? null
        : root.effective.coverage,
    );
    // The coverage a stamp waits on; none once the scope closes, so a wait still out
    // stamps nothing.
    let latest          = null;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        latest = null;
      }),
    );
    yield* registered(() =>
      covered.subscribe((records) => {
        latest = records;
        if (records === null) return;
        const projection = applicationState.peek().effective.projection;
        const widgets = records.flatMap((record) => {
          if (record.coordinate === null) return [];
          const e = record.event;
          const target = projection.classified.get(e.kind === "undo" ? e.undoes : e.id);
          return !target || target.terminal ? [] : record.coordinate.slice(0, 2);
        });
        void whenProjectionRegionsPresented(widgets, () => latest === records).then(
          (outcome) => {
            if (outcome === "presented" && latest === records)
              keeps(
                document.body,
                PAGE_PAINT_ATTRIBUTE.applied,
                String(records.length),
              );
          },
        );
      }),
    );
  }),
);

export function shallowSigs(root         ) {
  const sigs = new Map();
  const siblingPositions = new Map                                      ();
  const isAuthored = (node         ) => Boolean(node.id) && authored(node)(node);
  for (const node of [root, ...root.querySelectorAll("[id]")]) {
    if (!isAuthored(node)) continue;
    const attrs = Object.fromEntries(
      [...node.attributes]
        .filter((attribute) => !isPagePaint(attribute.name))
        .map((attribute) => ({ name: attribute.name, value: attribute.value }))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map(({ name, value }) => [name, value]),
    );
    const parent = node.parentElement;
    let positions = siblingPositions.get(parent);
    if (!positions) {
      positions = new Map();
      for (const sibling of parent?.children ?? [])
        if (isAuthored(sibling)) positions.set(sibling, positions.size);
      siblingPositions.set(parent, positions);
    }
    sigs.set(
      node.id,
      JSON.stringify({
        tag: node.tagName,
        attrs,
        parent: parent && isAuthored(parent) ? parent.id : "",
        index: positions.get(node) ?? -1,
      }),
    );
  }
  return sigs;
}
