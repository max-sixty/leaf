/* Compiled from surfaces.ts by build/typescript.mjs; edit that file. */ /* Threads drawn in the outlets widgets offer (`ThreadCards` in `runtime/threads.js`).

   Which outlet draws a thread is state (outlets.js): each widget's seat holds the outlets
   its view draws, and a thread stands in the one that offers its target where placement
   finds that target exactly. The thread pass draws each outlet's threads, and the comment
   box being written on its target, where that state says (`seatThreads`), finding the
   outlet by the id its element wears; it decides nothing of where. An outlet that goes
   hands back what Leaf drew in it as its element leaves (`releaseOutlet`): the comment box
   goes home, and each thread releases its reply, so the words being written go on where
   the thread is drawn next.

   A thread an outlet seats is the page's drawing of it beside its target, so a node inside
   an outlet stands at the thread's place, and the comment box's while it stands there
   (`declareOutletSide`). */
import { offlineInteractive } from "../../state/context.js";
import {
  aimTargetAt,
  datumAimTarget,
  projectedDatum,
} from "../../readings/anchor-resolution.js";
import { elementById } from "../../readings/passages.js";
import { drawnThreadId, drawnThreadsWithId } from "./selectors.js";
import {
  clearSeatsBut,
  clearThreadSurface,
  renderThreadSurface,
  seatsDrawnAtom,

} from "./inline.js";
import {                        threadIdNamed, threadStateAtom } from "./state.js";
import { threadFocusDestination } from "./focus.js";
import { under, closestAcross } from "../../lib/shadow-tree.js";
import { declareSide } from "../current-target.js";
import {               } from "../../base/state-atom.js";
import { seatedThreadsAtom,                } from "./outlets.js";


import { pendingPlacement, placedThread } from "./placement.js";


import { drawnWidget } from "../../readings/references.js";
















// The mark an outlet's element wears (`ThreadCards`), which the stylesheets dress as a
// surface of threads.
const OUTLET = "[data-lf-thread-surface]";

/** The element of the outlet `offer` names, where it stands in the page. */
export const outletNode = (offer                              ) =>
  offer ? elementById(offer.outlet) : null;

/** Hand back what Leaf drew in `outlet` as it leaves: the comment box standing in it goes
 *  home, and each thread drawn in it releases its reply. */
export function releaseOutlet(outlet         , composition                    ) {
  if (composition.outlet() === outlet) composition.restore();
  clearThreadSurface(outlet);
}

/** A node inside an outlet stands at the place of the thread drawn there, or of the
 *  comment box while it stands there. */
export const declareOutletSide = (composition                                    ) =>
  declareSide((get, node) => {
    const outlet = closestAcross(node, OUTLET);
    if (!outlet) return null;
    const thread = closestAcross(node, ".lf-page-thread");
    if (thread && under(thread, outlet))
      return placedThread(get, drawnThreadId(thread))?.place ?? null;
    return outlet === composition.outlet(get)
      ? (pendingPlacement(get)?.place ?? null)
      : null;
  });

// What a comment the widget `caller` asks for stands on: the widget, or the one row it
// draws for `datum`; null where it draws none, or several alike. An anchor names its
// section by an id of the page, so a widget in a message has no place of its own for
// one to name, and a page element with its id would take the comment.
function commentTarget(caller                , datum                    ) {
  const widget = caller.scope.kind === "page" ? drawnWidget(caller) : null;
  if (!widget) return null;
  return datum === undefined
    ? aimTargetAt(widget)
    : datumAimTarget(projectedDatum(widget, datum));
}

/** Open Leaf's comment box on the widget `caller`, or on the row it draws for `datum`;
 *  false offline, and where that isn't there to comment on (`commentTarget`). */
export function composeThread(
  caller                ,
  datum                    ,
  commands                                                   ,
)          {
  if (offlineInteractive) return false;
  const target = commentTarget(caller, datum);
  if (target?.anchor.section !== caller.id) return false;
  commands.composition.open(target);
  return true;
}

/** The anchor a thread the widget `caller` starts on `datum` takes: that of the row it
 *  draws for it. */
export const datumAnchorFor = (caller                , datum        )                =>
  commentTarget(caller, datum)?.anchor ?? null;

/** Draw each seated thread of `collection` in the outlet `seated` says draws it, and the
 *  comment box in `composing`, the outlet it stands in, where those outlets stand; every
 *  other outlet draws no thread. Each draws its threads by `context` (inline.js). */
export function seatThreads(
  collection                                   ,
  seated                                ,
  composing                  ,
  context             ,
  commands


   ,
) {
  const byOutlet = new Map                         ();
  for (const thread of collection.threads) {
    const outlet = outletNode(seated.get(thread.id));
    if (!outlet) continue;
    const threads = byOutlet.get(outlet);
    if (threads) threads.push(thread);
    else byOutlet.set(outlet, [thread]);
  }
  const box = outletNode(composing);
  if (box && !byOutlet.has(box)) byOutlet.set(box, []);

  const previousComposition = commands.composition.outlet();
  try {
    if (!box || !commands.composition.seat(box, composing?.hold ?? null))
      commands.composition.restore();
    clearSeatsBut(byOutlet);
    for (const [outlet, threads] of byOutlet) {
      const response =
        outlet === commands.composition.outlet() ? commands.composition.node() : null;
      renderThreadSurface(outlet, threads, commands, context, response);
    }
  } catch (error) {
    if (
      !previousComposition?.isConnected ||
      !commands.composition.seat(previousComposition, composing?.hold ?? null)
    )
      commands.composition.restore();
    throw error;
  }
}

// The node an outlet draws for a thread's part, read through `get`, which follows which
// outlet draws each thread and each draw of the outlets, or once with `readAtom`.
export function surfaceFocusTarget(
  get          ,
  name        ,
  { part = "reply" }                        = {},
) {
  const id = threadIdNamed(name, get(threadStateAtom));
  const outlet = outletNode(get(seatedThreadsAtom).get(id));
  get(seatsDrawnAtom);
  const thread = outlet
    ? [...drawnThreadsWithId(outlet, id)].find(
        (node) => closestAcross(node, OUTLET) === outlet,
      )
    : null;
  return thread ? threadFocusDestination(thread, { part, message: name }) : null;
}
