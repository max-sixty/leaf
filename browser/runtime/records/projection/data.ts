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
     independently of its key. Without it a datum a source supplied belongs to the value
     it shows;
   - `data-lf-datum-label`, optional: the human coordinate thread chrome reads, which
     the item's `aria-description` also says unless the item gives one of its own;
   - `data-lf-source`, the page source the value came from, where one supplied it, with
     what a comment on the item is held to: `data-lf-source-revision`, the revision of
     the source the item was drawn from, beside an identity; `data-lf-value`, the digest
     of the part of the value the item shows, on any other item (lib/digest.js). Only the
     widget knows which part a key names, so it takes that digest as the value arrives,
     and an item that gives none shows the whole of its reading's value.

   An item belongs to the nearest element up the composed tree whose tag declares bound
   data (`dataOwner`, readings/anchor-resolution.js), so a widget drawn inside another
   marks only its own. A widget that shows values of several readings at once, such as
   a diff whose files finish parsing at different times, draws each item with the
   digest of what the item shows, and a widget that draws a value later than it receives
   it keeps the reading whole until then, so accepted data alone never changes the
   provenance of words still showing an earlier value. Words no page source supplied
   carry no source.

   This identity contract is experimental and open to change as more producers establish
   what persists through a replacement.

   A selection wholly inside a derived datum captures `{section, datum, quote}`, with a
   `prefix` and `suffix` read from the datum's own words, never its neighbours', and
   detaches where those can't tell the quote from another copy in the datum. A datum
   projected from a bound input also captures `source`, with `source_revision` or `value`
   as it wears them. A datum whose
   emitter supplies an identity follows that subject across value replacements, even if
   its rendering key changes. Other keys may name locations within one value, so a
   comment on one is outdated once the datum at its key shows another value, whatever
   else its source has changed, and exact again if the value returns. An anchor that
   holds neither an identity nor a value names its key alone, and is never outdated while
   a datum stands there. If the original words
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

   Until the readings of item 4 index a widget's data, readers find it in the page as
   they ask (readings/anchor-resolution.js, `drawnData`), so one in the task that drew
   the data finds it as it now stands, as travel to a datum a widget has just revealed
   does. The page's walk tells where an item changed (readings/passages.js,
   `PageWalk`, `changes`): one of its marks, or an item coming or going, in the light
   tree or a declared shadow stage. Each such change asks for the page to be presented
   again once it has presented, batched until the next microtask. A draw whose items
   can't each anchor a comment to one datum, as placement groups them (`dataRefusal`),
   fails its widget softly for as long as its data stands that way: the seat that drew
   it is told why, or that each item can be named, as each change is read (`refuse`),
   and it shows the failure and tells the agent. The application constructs this owner with its semantic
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

import type { DataOrigin } from "../../../types/domain.js";
import { closedOver } from "../../lib/shadow-tree.js";
import { PAGE_PAINT_ATTRIBUTE, pagePresented } from "../../base/page-paint.js";
import { dataOwner, dataRefusal } from "../../readings/anchor-resolution.js";
import { Effect, Layer, Scheduler, Stream } from "/vendor/effect-ui.js";
import { syncScheduler } from "../../base/effect-runtime.js";
import { PageWalk } from "../../readings/passages.js";
import { afterArrival } from "../../readings/presentation.js";
import { registry } from "../../state/registry.js";

/** The attributes that make an element a widget draws an item of its data: `key`, the
 *  item's key; `origin`, where the value it shows came from, as the input's reading
 *  carries it, or with the digest of the part it shows as `value` (lib/digest.js) where
 *  it shows less than the whole, or null for words no page source supplied; and
 *  optionally the item's `label` and its `identity`. Spread them in the same `.attrs()`
 *  as the item's other attributes, before any `aria-description` the item gives itself,
 *  which takes precedence over the label's. */
export function datumMarks(
  key: string,
  origin: (Pick<DataOrigin, "source"> & Partial<DataOrigin>) | null,
  {
    label,
    identity,
  }: {
    readonly label?: string | undefined;
    readonly identity?: string | undefined;
  } = {},
): Readonly<Record<string, string | undefined>> {
  return {
    "data-lf-datum": key,
    "data-lf-projection": "",
    "data-lf-datum-label": label,
    "aria-description": label,
    "data-lf-identity": identity,
    [PAGE_PAINT_ATTRIBUTE.source]: origin?.source,
    [PAGE_PAINT_ATTRIBUTE.sourceRevision]:
      origin && identity ? origin.revision : undefined,
    [PAGE_PAINT_ATTRIBUTE.drawnValue]: identity ? undefined : origin?.value,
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

/** The data projection's hearing of the page's walk (readings/passages.js,
 *  `PageWalk`): a Layer whose scope keeps it hearing where widgets' data changed, in the
 *  microtask after the walk hears it, on the scheduler Leaf's roots draw with. */
export function createDataProjection({
  invalidateDom,
  refuse,
}: {
  invalidateDom: () => void;
  refuse: (widget: Element, reason: string | null) => void;
}) {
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
        refuse(changed, dataRefusal(changed));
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
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const walk = yield* PageWalk;
      yield* Stream.runForEach(walk.changes, ({ data }) =>
        Effect.sync(() => {
          for (const node of data) {
            const owner = ownerAt(node);
            if (owner) present(owner);
          }
        }),
      ).pipe(
        Effect.provideService(Scheduler.Scheduler, syncScheduler),
        Effect.forkScoped({ startImmediately: true }),
      );
    }),
  );
}
