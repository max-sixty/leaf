/* Projected data: the third kind of page word, and the seat that holds it.

   The page has three kinds of visible words:

   - authored prose is in both `says` and `wrote`;
   - runtime apparatus is in neither reading;
   - projected external or derived data is in `says` and not in `wrote`.

   A widget whose tag declares `inputs` names the items it drew from its bound value
   with plain attributes, and Leaf stamps them (`projectMarked`) once the widget
   reports the value it drew (host/widget-seat.js, `handleDrawn`):

   - `data-lf-datum`, the key: a non-empty string unique within the seat, which core
     never interprets;
   - `data-lf-identity`, optional: a durable subject across source replacements,
     independently of its key. Without it a source-backed datum belongs to the
     observed revision;
   - `data-lf-datum-label`, optional: the human coordinate thread chrome reads;
   - `data-lf-origin-path`, optional: a JSON array naming the exact place in the value
     the datum shows, such as `["files", 0, "patch"]`, which only its producer knows.
     No reader infers a source path from a key or displayed words.

   A mark belongs to the nearest element up the composed tree whose tag declares
   bound data, so a widget drawn inside another marks only its own. The widget alone
   owns its nodes and their marks, removing a mark from a node it keeps that no longer
   shows data; this owner never changes layout. It validates the marks, and writes the
   stamp that makes them readable data rather than authored prose: the seat's and each
   datum's source and revision, and the datum's origin, the snapshot's origin with the
   mark's path. A stamp without a snapshot, for words no bound value supplied, carries
   neither. The widget commits visible words and their marks synchronously together,
   before awaiting any later resource settlement. Accepted data alone does not change
   the provenance of words still showing an earlier snapshot.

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
   outdated; a duplicate key detaches rather than guessing. A selection running from one
   datum into a later one the widget drew from the same value, as a drag across lines of a
   diff does, names the datum it ends in as `datum`, beside which a widget that seats
   threads by its data seats the thread, and the one it starts in as `from`. Its
   `prefix` is read from the first datum's words and its `suffix` from the last's, and it
   is found again in the words from the one to the other. Any other selection
   crossing a datum's edge is kept as a detached quote (`{section, quote, detached:
   true}`): each datum is fenced in the page's reading, so no search could find those
   words together.

   `data-lf-projection`, `data-lf-origin`, `data-lf-source` and
   `data-lf-source-revision` are written here alone, never authored in a version, and a
   datum is a node carrying both `data-lf-projection` and `data-lf-datum` (`DATUM`,
   readings/passages.js). `data-lf-projection` keeps projected words out of authored
   `wrote` text (`GENERATED`, base/ui-marks.js) without stamping widget chrome
   (`data-lf-gen`), so theme typography reaches projected content unless the widget wraps
   it in `data-lf-gen` chrome of its own.
   No consumer names a widget's tag. Export preserves the rendered elements and their
   labels as a snapshot, while dropping the scripts that could refresh them. Print
   preserves the same readable words. Neither medium claims that the snapshot remains
   live.

   The application constructs this owner with its semantic invalidation command.
   Each instance batches changed roots until the next microtask; the renderer never
   imports application coordination to discover how a changed datum is presented.
   host/widget-seat.js, which may not import the application, stamps a widget's marks
   through the module's `projectMarked`, which reaches the owner the application
   constructed.

   A stamp inside a closed box (`closedOver`), such as a tab nobody opened, is presented
   once the page's arrivals have landed (`afterArrival`), together with every other such
   stamp made meanwhile; any other stamp is presented at once. Each presentation reads
   the whole page, and the documents in a page's closed tabs each draw in a task of
   their own after the page presents, so presenting each of their stamps made the
   page's arrival grow with the number of documents times the page's size. Until the
   arrivals land, a comment on a closed tab's words stands on its widget, also in a tab
   the user opens meanwhile, and the page's other arrivals, such as an image
   comparison, can make that wait longer than the documents' draws. The user chose that
   wait over presenting each draw. */

import { registry } from "../../state/registry.js";
import { reachScrollers } from "../../dom/reach.js";
import { queryAllUnder } from "../../dom/shadow.js";
import { closedOver, composedParentNode } from "../../lib/shadow-tree.js";
import { keeps } from "../../lib/keeps.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { dataStamped } from "../../readings/anchor-resolution.js";
import { afterArrival } from "../../readings/presentation.js";

// The nodes a projection stamped under its root, in the trees that hold the page's
// words: the ones anchor resolution can find (`pageQueryAll`), so what a replacement
// clears and what a thread resolves to are one set. A marking widget may already have
// dropped the key from a node it retired, so this reads Leaf's own stamp.
const projectedDescendants = (root: Element) =>
  queryAllUnder(root, "[data-lf-projection]").filter(
    (element) => element.getAttribute("data-lf-projection") === root.id,
  );

const markOwner = (node: Element) => {
  for (let at = composedParentNode(node); at; at = composedParentNode(at))
    if (at instanceof Element && registry[at.localName]?.inputs) return at;
  return null;
};

// The items a widget marked under `root`. An attribute is always a string, so the
// stamp's refusals reduce to emptiness, duplicates and a malformed path.
const markedDatums = (root: Element) =>
  queryAllUnder(root, "[data-lf-datum]")
    .filter((node) => markOwner(node) === root)
    .map((node) => ({
      node,
      key: node.getAttribute("data-lf-datum") ?? undefined,
      label: node.getAttribute("data-lf-datum-label") ?? undefined,
      identity: node.getAttribute("data-lf-identity") ?? undefined,
      path: node.getAttribute("data-lf-origin-path") ?? undefined,
    }));

// A mark's origin path, a JSON array of field names and indices.
const originPath = (who: string, key: string, text: string) => {
  let path: unknown;
  try {
    path = JSON.parse(text);
  } catch {
    path = null;
  }
  if (
    !Array.isArray(path) ||
    !path.every(
      (step: unknown): step is string | number =>
        typeof step === "string" ||
        (typeof step === "number" && Number.isInteger(step) && step >= 0),
    )
  )
    throw new TypeError(
      `${who} datum ${key} data-lf-origin-path must be a JSON array of field names and indices`,
    );
  return path;
};

/** Where a drawn value came from, which a stamp writes as `data-lf-origin`: the input,
 * source, contract and revision a source's value came through, or the widgets whose
 * output it is (host/data.js builds it). */
export type DataOrigin =
  | { input: string; source: string; contract: string; revision: string }
  | { derived: readonly { widget: string }[] };
/** What a stamp reads of the snapshot that supplied a drawn value (host/data.js,
 * `DataSnapshot`): the source and revision it came from, and its origin. */
type DrawnSnapshot = { source?: string; revision?: string; origin: DataOrigin };
let constructed: {
  projectMarked: (root: Element, snapshot: DrawnSnapshot | null) => void;
} | null = null;
/** Stamp the items a widget marked under `root` (`createDataProjection`). */
export function projectMarked(root: Element, snapshot: DrawnSnapshot | null) {
  if (!constructed) throw new Error("Leaf's data projection has not been constructed");
  constructed.projectMarked(root, snapshot);
}

export function createDataProjection({ invalidateDom }: { invalidateDom: () => void }) {
  let dataPaintQueued = false;
  const changedRoots = new Set<Element>();
  // Whether a presentation waits for the page's arrivals (the header's last paragraph).
  let closedPaintOwed = false;
  // The label Leaf last mirrored into each datum's aria-description, so a new label
  // replaces only what Leaf wrote, whoever wrote `data-lf-datum-label`.
  const mirrored = new WeakMap<Element, string>();
  function applyProjection(root: Element) {
    changedRoots.add(root);
    if (dataPaintQueued) return;
    dataPaintQueued = true;
    queueMicrotask(() => {
      dataPaintQueued = false;
      const shown = [...changedRoots].some((changed) => !closedOver(changed));
      for (const changed of changedRoots)
        if (changed.isConnected) reachScrollers(changed);
      changedRoots.clear();
      if (shown) void invalidateDom();
      else if (!closedPaintOwed) {
        closedPaintOwed = true;
        afterArrival(() => {
          closedPaintOwed = false;
          return invalidateDom();
        });
      }
    });
  }

  /** Stamp the items a widget marked under `root` with the snapshot that supplied the
   *  value it drew, or null for words no bound value supplied; host/widget-seat.js has
   *  matched the value to the snapshot. */
  function projectMarked(root: Element, snapshot: DrawnSnapshot | null) {
    if (!root.id)
      throw new TypeError(`<${root.localName}> needs an id to name its drawn data`);
    // Readers of the widget's data find it afresh once the stamp ends, however it ends:
    // one a write of it woke, as a datum's own attribute callback is, read a stamp half
    // made, and a duplicate key cuts one short (readings/anchor-resolution.js,
    // `dataStamped`).
    try {
      stamp(root, snapshot);
    } finally {
      dataStamped(root);
    }
    applyProjection(root);
  }

  function stamp(root: Element, snapshot: DrawnSnapshot | null) {
    const who = `<${root.localName} id=${root.id}>`;
    const stampBasis = (node: Element) => {
      keeps(node, PAGE_PAINT_ATTRIBUTE.source, snapshot?.source ?? null);
      keeps(node, PAGE_PAINT_ATTRIBUTE.sourceRevision, snapshot?.revision ?? null);
    };
    stampBasis(root);
    keeps(root, PAGE_PAINT_ATTRIBUTE.drawReported, "");
    const projected = projectedDescendants(root);
    const keys = new Set();
    const identities = new Set();
    const nodes = new Set();
    for (const { node, key, label, identity, path } of markedDatums(root)) {
      // A key and an identity become a comment's anchor, so a duplicate would let a
      // comment follow an unrelated datum.
      if (!key) throw new TypeError(`${who} keys must be non-empty strings`);
      if (keys.has(key)) throw new Error(`${who} received duplicate key ${key}`);
      keys.add(key);
      if (identity !== undefined) {
        if (!identity)
          throw new TypeError(`${who} identity for ${key} must be a non-empty string`);
        if (identities.has(identity))
          throw new Error(`${who} received duplicate identity ${identity}`);
        identities.add(identity);
      }
      nodes.add(node);
      if (label !== undefined) {
        const prior = mirrored.get(node);
        if (
          !node.hasAttribute("aria-label") &&
          (!node.hasAttribute("aria-description") ||
            node.getAttribute("aria-description") === prior)
        ) {
          keeps(node, "aria-description", label);
          mirrored.set(node, label);
        }
      } else unmirror(node);
      keeps(node, "data-lf-projection", root.id);
      stampBasis(node);
      // The emitter knows which part of the value it drew. Keep that construction
      // fact, never recover a source path by interpreting its opaque key or words.
      const origin = snapshot?.origin
        ? {
            ...snapshot.origin,
            ...(path === undefined ? {} : { path: originPath(who, key, path) }),
          }
        : null;
      keeps(node, "data-lf-origin", origin === null ? null : JSON.stringify(origin));
    }

    for (const node of projected)
      if (!nodes.has(node)) {
        node.removeAttribute("data-lf-projection");
        node.removeAttribute(PAGE_PAINT_ATTRIBUTE.source);
        node.removeAttribute(PAGE_PAINT_ATTRIBUTE.sourceRevision);
        node.removeAttribute("data-lf-origin");
        unmirror(node);
      }
  }

  function unmirror(node: Element) {
    const label = mirrored.get(node);
    if (label === undefined) return;
    if (node.getAttribute("aria-description") === label)
      node.removeAttribute("aria-description");
    mirrored.delete(node);
  }

  constructed = { projectMarked };
  return constructed;
}
