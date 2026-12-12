/* Projected data: the third kind of page word, and the marks that make it data.

   The page has three kinds of visible words:

   - authored prose is in both `says` and `wrote`;
   - runtime apparatus is in neither reading;
   - projected external or derived data is in `says` and not in `wrote`.

   A widget whose tag declares `inputs` gets each input's reading, its value and where
   the value came from (host/data.js, `InputReading`), and draws each item it shows from
   a value with that item's marks (`datumMarks`), in the same draw as the item's words:

   - `data-lf-datum`, the key: a non-empty string unique within the widget, which core
     never interprets;
   - `data-lf-identity`, optional: a durable subject across source replacements,
     independently of its key. Without it a source-backed datum belongs to the
     observed revision;
   - `data-lf-datum-label`, optional: the human coordinate thread chrome reads, which
     the item's `aria-description` also says unless the item gives one of its own;
   - `data-lf-source` and `data-lf-source-revision`, the source and revision the value
     came from, where a source supplied it;
   - `data-lf-origin`, the value's origin with the place in it the item shows, such as
     `["files", 0, "patch"]` after the place the input selected. Only the widget knows
     which part of the value it drew, so no reader infers a path from a key or words.

   An item belongs to the nearest element up the composed tree whose tag declares bound
   data (`dataOwner`, readings/anchor-resolution.js), so a widget drawn inside another
   marks only its own. A widget that shows values of several readings at once, such as
   a diff whose files finish parsing at different times, draws each item with the
   origin of the reading the item was drawn from, and a widget that draws a value later
   than it receives it keeps the reading whole until then, so accepted data alone never
   changes the provenance of words still showing an earlier value. Words no bound value
   supplied carry no origin.

   This identity contract is experimental and open to change as more producers establish
   what persists through a replacement.

   A selection wholly inside a derived datum captures `{section, datum, quote}`, with a
   `prefix` and `suffix` read from the datum's own words, never its neighbours', and
   detaches where those can't tell the quote from another copy in the datum. A datum
   projected from a bound input also captures `{source, source_revision}`. A datum whose
   emitter supplies an identity follows that subject across value replacements, even if
   its rendering key changes. Other keys may name locations within one value, so their
   placements remain pinned to the captured revision. If the original words
   still stand, Leaf marks them. If their display changes, Leaf outlines the same datum
   and keeps the old quote in the thread, where the quote was all of the datum's words;
   a passage within a datum, captured with words of it around the quote, stands nowhere
   on the page once its words are gone. A different source makes the placement
   outdated. A key the widget draws twice fails it softly, naming the key, and names
   neither copy unless the rows' identities tell them apart, so a comment on it
   detaches rather than guessing; its other items stay data. A row with an empty key
   names no datum, so a comment on it keeps only its section and words. A selection running from one datum into a later one the widget drew
   from the same value, as a drag across lines of a diff does, names the datum it ends
   in as `datum`, beside which a widget that seats threads by its data seats the thread,
   and the one it starts in as `from`. Its `prefix` is read from the first datum's words
   and its `suffix` from the last's, and it is found again in the words from the one to
   the other. Any other selection crossing a datum's edge is kept as a detached quote
   (`{section, quote, detached: true}`): each datum is fenced in the page's reading, so
   no search could find those words together.

   A datum is a node carrying both `data-lf-projection` and `data-lf-datum` (`DATUM`,
   readings/passages.js). `data-lf-projection` keeps projected words out of authored
   `wrote` text (`GENERATED`, base/ui-marks.js) without stamping widget chrome
   (`data-lf-gen`), so theme typography reaches projected content unless the widget wraps
   it in `data-lf-gen` chrome of its own.
   No consumer names a widget's tag. Export preserves the rendered elements and their
   labels as a snapshot, while dropping the scripts that could refresh them. Print
   preserves the same readable words. Neither medium claims that the snapshot remains
   live.

   Until the readings of item 4 index a widget's data, readers find it in the page
   (readings/anchor-resolution.js, `drawnData`), and read it again once the page's
   reader hears an item change (readings/passages.js, `readsData`): one of its marks,
   or an item coming or going, in the light tree or a declared shadow stage. A reader
   takes the changes the reader holds first, so one in the task that drew the data
   finds it as it now stands, as travel to a datum a widget has just revealed does.
   Each such change asks for the page to be presented again once it has presented,
   batched until the next microtask. A draw whose items can't each anchor a comment to
   one datum, as placement groups them (`dataRefusal`), fails its widget softly for as
   long as its data stands that way: the widget's seat reads why (`dataRefusalAtom`) and
   shows it beside the drawing, and the agent is told once for each reason. The
   application constructs this owner with its semantic
   invalidation command; the renderer never imports application coordination to
   discover how a changed datum is presented.

   A change inside a closed box (`closedOver`), such as a tab nobody opened, is presented
   once the page's arrivals have landed (`afterArrival`), together with every other such
   change made meanwhile; any other change is presented at once. Each presentation reads
   the whole page, and the documents in a page's closed tabs each draw in a task of
   their own after the page presents, so presenting each of their draws made the
   page's arrival grow with the number of documents times the page's size. Until the
   arrivals land, a comment on a closed tab's words stands on its widget, also in a tab
   the user opens meanwhile, and the page's other arrivals, such as an image
   comparison, can make that wait longer than the documents' draws. The user chose that
   wait over presenting each draw. */

import { Atom } from "/vendor/effect-ui.js";
import type { DataOrigin } from "../../../types/domain.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { closedOver } from "../../lib/shadow-tree.js";
import { reportFailure } from "../../lib/failure.js";
import { PAGE_PAINT_ATTRIBUTE, pagePresented } from "../../base/page-paint.js";
import { dataOwner, dataRefusal } from "../../readings/anchor-resolution.js";
import { hearPageWords } from "../../readings/passages.js";
import { afterArrival } from "../../readings/presentation.js";
import type { SourceElement } from "../../state/page-source.js";
import { registry } from "../../state/registry.js";

/** Why no comment can name one item of the data the widget drawn from `source` shows
 *  (`dataRefusal`), or null where each item can be named. Drawings of one message share
 *  the widget's source and its data, so they share the answer. */
export const dataRefusalAtom = Atom.family((_source: SourceElement) =>
  Atom.make<string | null>(null),
);

/** The attributes that make an element a widget draws an item of its data: `key`, the
 *  item's key; `origin`, where the value it shows came from, as the input's reading
 *  carries it, or null for words no bound value supplied; and optionally the item's
 *  `label`, its `identity` and its `place` in that value. Spread them in the same
 *  `.attrs()` as the item's other attributes, before any `aria-description` the item
 *  gives itself, which takes precedence over the label's. */
export function datumMarks(
  key: string,
  origin: DataOrigin | null,
  {
    label,
    identity,
    place,
  }: {
    readonly label?: string | undefined;
    readonly identity?: string | undefined;
    readonly place?: readonly (string | number)[] | undefined;
  } = {},
): Readonly<Record<string, string | undefined>> {
  const source = origin && "source" in origin ? origin : null;
  const path = [...(origin?.path ?? []), ...(place ?? [])];
  return {
    "data-lf-datum": key,
    "data-lf-projection": "",
    "data-lf-datum-label": label,
    "aria-description": label,
    "data-lf-identity": identity,
    [PAGE_PAINT_ATTRIBUTE.source]: source?.source,
    [PAGE_PAINT_ATTRIBUTE.sourceRevision]: source?.revision,
    "data-lf-origin": origin
      ? JSON.stringify({ ...origin, ...(path.length > 0 ? { path } : {}) })
      : undefined,
  };
}

// The widget whose data `node` is part of, or holds where `node` is that widget: a
// change the page's reader hears stands on an item, or on the element its items come
// and go under.
const ownerAt = (node: Node) =>
  !(node instanceof Element)
    ? null
    : registry[node.localName]?.inputs
      ? node
      : dataOwner(node);

export function createDataProjection({ invalidateDom }: { invalidateDom: () => void }) {
  let dataPaintQueued = false;
  const changedRoots = new Set<Element>();
  // Whether a presentation waits for the page's arrivals (the header's last paragraph).
  let closedPaintOwed = false;
  function present(root: Element) {
    changedRoots.add(root);
    if (dataPaintQueued) return;
    dataPaintQueued = true;
    queueMicrotask(() => {
      dataPaintQueued = false;
      const roots = [...changedRoots];
      changedRoots.clear();
      for (const changed of roots) {
        if (!changed.isConnected) continue;
        const reason = dataRefusal(changed);
        const before = documentRuntime.registry.modify(
          dataRefusalAtom(changed.lfSourceNode as SourceElement),
          (before) => [before, reason],
        );
        if (reason !== null && reason !== before)
          reportFailure(changed, new Error(reason));
      }
      // The page's first presentation reads every widget's data as it then stands.
      if (!pagePresented()) return;
      if (roots.some((changed) => !closedOver(changed))) void invalidateDom();
      else if (!closedPaintOwed) {
        closedPaintOwed = true;
        afterArrival(() => {
          closedPaintOwed = false;
          return invalidateDom();
        });
      }
    });
  }
  hearPageWords(({ data }) => {
    for (const node of data) {
      const owner = ownerAt(node);
      if (owner) present(owner);
    }
  });
}
