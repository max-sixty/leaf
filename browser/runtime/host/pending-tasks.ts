/* The page's wait for the drawing of an element Leaf's tree doesn't draw: a page's
   custom element, an iframe a live sample loads, or whatever else says with
   `pending-task` that its drawing is under way (lib/pending-task.ts). Such an element has
   no component to hold a claim for it (presentation-claims.ts), so this module hears the
   event at the document and reads what it needs off the element's place in the page. A
   widget's own work doesn't need it: its view holds the page with `HoldPresentation`.

   Each task holds a region of its own and the page's rendering until it settles or its
   element leaves the document, whichever comes first. The region is named under the
   widget the element stands in, where that widget has an id, so a wait on the widget's
   drawing includes it. It also holds the data version (host/data.ts) while any element
   around it declares inputs, since what it draws may come from them. Neither asks which
   seat drew the widget, so a task is held alike in a widget with no id, in each drawing of
   a message shown twice, and as its element first connects, before any Mount has run.

   A task that fails shows its failure where it happened, in its custom element, until the
   element announces another task. The box stands after the element's children rather than
   in their place, since a view may have drawn them and will patch them. A task the
   element began before its latest shows nothing, since the element has moved on, and
   neither does one an element that is no custom element announced, whose children are
   its drawer's. The agent hears of each failure of an element still in the page. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { holdRendering } from "../base/rendering.js";
import { watchOwner } from "../dom/arrivals.js";
import { failureBox, failureMessage, reportFailure } from "../lib/failure.js";
import { PENDING_TASK, type PendingTaskEvent } from "../lib/pending-task.js";
import { isElement } from "../lib/shadow-tree.js";
import { declarationFor } from "../state/registry.js";
import {
  attachApplicationPresentation,
  widgetRegion,
} from "../state/semantic-state.js";
import { joinDataDelivery } from "./data.js";

// Hears each task an element announces, knowing each element's latest and the box its
// failure left.
const hearTasks = () => {
  const latest = new WeakMap<
    Element,
    { readonly complete: Promise<unknown>; box: HTMLElement | null }
  >();
  let tasks = 0;
  return (event: PendingTaskEvent) => {
    const { complete } = event;
    const path = event.composedPath().filter(isElement);
    const custom = path.find(({ localName }) => localName.includes("-"));
    const drawsItself = custom !== undefined && !declarationFor(custom);
    const element = drawsItself ? custom : path[0];
    if (!element) return;
    const before = latest.get(element);
    if (before?.complete === complete) return;
    before?.box?.remove();
    const task = { complete, box: null as HTMLElement | null };
    latest.set(element, task);

    const widget = path.find((around) => declarationFor(around));
    const place =
      widget?.id && !widget.matches("[data-lf-exhibit] *")
        ? widgetRegion(widget.id)
        : `element:${element.localName}`;
    const name = `${place}:task:${++tasks}`;
    const region = attachApplicationPresentation(name);
    const ticket = region.present();
    const rendered = holdRendering();
    const leaveData = path.some((around) => declarationFor(around)?.inputs)
      ? joinDataDelivery(name)
      : null;
    let standing = true;
    // Whether the task still stood, and its element with it.
    const end = () => {
      if (!standing) return false;
      standing = false;
      stopWatch();
      const landed = element.isConnected;
      ticket.resolve();
      rendered(landed ? "settle" : "cancel");
      leaveData?.();
      region.disconnect();
      return landed;
    };
    const stopWatch = watchOwner(element, { disconnect: end });
    complete.then(end, (reason: unknown) => {
      if (!end()) return;
      if (drawsItself && latest.get(element) === task) {
        task.box = failureBox(failureMessage(element.localName, reason));
        (element.shadowRoot ?? element).append(task.box);
      }
      reportFailure(element, reason);
    });
  };
};

/** Holds the page for each task announced in the document. */
export const pendingTasksLayer = Layer.effectDiscard(
  Effect.acquireRelease(
    Effect.sync(() => {
      const hear = hearTasks();
      document.addEventListener(PENDING_TASK, hear);
      return hear;
    }),
    (hear) => Effect.sync(() => document.removeEventListener(PENDING_TASK, hear)),
  ),
);
