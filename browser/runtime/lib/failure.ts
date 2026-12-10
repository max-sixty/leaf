/* A widget's failure: a box where the user is looking, and an `error` event its host
   hears.

   A widget calls `failSoft(el, err, source)` for an upgrade or a part of one that
   failed, which does both, so the rest of the page stays usable rather than blank. A
   widget that shows a failure its own way dispatches the event itself
   (extending-leaf.md, "Connection and Effect lifetimes"). `showFailure` and `reportFailure`, the box
   alone and the event alone, are for a host that catches a failure on an element it
   drives, as Leaf does for a setter that threw.

   The box names the widget and the failure, with `source` beneath it when given. Where
   it goes is `placesFailure`'s, below; by default it replaces the element's children,
   and the widget's next draw of them replaces it, a template render into the element
   included.

   The event is an `ErrorEvent` named `error`, bubbling and composed, on the element. An
   element out of the document, such as a cached message body while its thread is shut,
   has no way out to the window, so its failure is dispatched there directly. Every
   listener gets an Error: a reason thrown as something else is wrapped. A Leaf page
   reports the failure to the agent as the page's error, naming the widget (`failureOf`,
   `failureContext`), which `page check` fails on; a page that hears nothing still shows
   the box. */
import { describeFailure, exceptionError } from "./exception.js";

export type FailureDetails = Readonly<{ message: string; source: string }>;
type FailurePlacer = (failure: FailureDetails) => void;
type StageFailurePlacer = (box: HTMLDivElement) => boolean;
type FailureRecord = { element: Element; reason: unknown };

/** Format a widget failure heading identically across declarative and imperative boxes. */
export const failureMessage = (tag: string, err: unknown) =>
  `<${tag}> failed: ${describeFailure(err)}`;

/** Plain failure data for `el`, shared by declarative hosts and fallback DOM boxes. */
export const failureDetails = (
  el: Element,
  err: unknown,
  source?: string,
): FailureDetails => ({
  message: failureMessage(widgetOf(el).localName, err),
  source: source || "",
});

/** Show `err` where `el` stands and dispatch it as `el`'s `error` event. */
export function failSoft(el: Element, err: unknown, source?: string) {
  showFailure(el, err, source);
  reportFailure(el, err);
}

// The reasons a widget has reported, which no later report of the same failure repeats
// (base/effect-runtime.js).
const reported = new WeakSet<object>();
/** Whether `reason` is one a widget has reported (`reportFailure`). */
export const reportedFailure = (reason: unknown) =>
  typeof reason === "object" && reason !== null && reported.has(reason);

/** Dispatch `err` as `el`'s `error` event, on the window while `el` stands in no
 * document. */
export function reportFailure(el: Element, err: unknown) {
  if (typeof err === "object" && err !== null) reported.add(err);
  const event = Object.assign(
    new ErrorEvent("error", {
      error: exceptionError(err),
      message: describeFailure(err),
      bubbles: true,
      composed: true,
    }),
    { [FAILURE]: { element: el, reason: err } },
  );
  (el.isConnected ? el : window).dispatchEvent(event);
}

// The element and reason a failure event of `reportFailure`'s carries, the reason as
// thrown.
const FAILURE = Symbol("failure");

/** The failure an `error` event reports: the element and reason `reportFailure` gave
 * it, or, for one an element dispatched, that element, where the event began rather
 * than the shadow host it reached the document by, and the event's error, or its
 * message where it carries no error. Null for an error that is the window's own, such as
 * an exception. A package may send a plain `Event` named `error`, which has neither. */
export function failureOf(
  event: Event & Partial<ErrorEvent> & { [FAILURE]?: FailureRecord },
): FailureRecord | null {
  if (event[FAILURE]) return event[FAILURE];
  const [origin] = event.composedPath();
  return origin instanceof Element
    ? { element: origin, reason: event.error ?? event.message }
    : null;
}

/** How a failure names its widget to the agent: by tag and id, since that is how the
 * agent finds it. */
export function failureContext(el: Element) {
  const owner = widgetOf(el);
  return `<${owner.localName}${owner.id ? ` id="${owner.id}"` : ""}> failed`;
}

const widgetOf = (el: Element) => {
  let owner = el;
  while (owner.parentElement && !owner.localName.includes("-"))
    owner = owner.parentElement;
  return owner.localName.includes("-") ? owner : el;
};

// Where a failure renders, in this order. A declarative host such as `Seat` registers
// `placesFailure` and receives plain `FailureDetails` to draw inside its own Effect UI
// tree, leaving nodes it drew intact and replacing the failure automatically on the next
// draw. Next, a shadow host shows only what its stage holds (`stagesFailure`, which only
// Leaf's shadow stage registers), and the widget's next stage replaces it. Otherwise an
// imperative `.lf-error` box replaces the element's children.
const placers = new WeakMap<Element, FailurePlacer>();
export const placesFailure = (el: Element, place: FailurePlacer) => {
  placers.set(el, place);
  return () => {
    if (placers.get(el) === place) placers.delete(el);
  };
};
const stages = new WeakMap<Element, StageFailurePlacer>();
export const stagesFailure = (host: Element, place: StageFailurePlacer) =>
  stages.set(host, place);

type ShownFailure = {
  box: HTMLDivElement;
  message: string;
  source: string;
  placer: StageFailurePlacer | null;
  parent: Node | null;
};
const shown = new WeakMap<Element, ShownFailure>();

/** Whether `prior`'s box still stands where `showFailure` placed it. */
const stillShown = (el: Element, prior: ShownFailure) => {
  if (!prior.parent || prior.box.parentNode !== prior.parent) return false;
  return prior.placer ? true : el.childNodes.length === 1;
};

/** Show `err` where `el` stands, with `source` beneath it when given, and dispatch
 * nothing. Repeating the same failure while its box still stands leaves the box in
 * place so a re-running failure does not produce unchanged DOM writes. */
export function showFailure(el: Element, err: unknown, source?: string) {
  const details = failureDetails(el, err, source);
  const placer = placers.get(el);
  if (placer) {
    placer(details);
    shown.delete(el);
    return;
  }
  const { message, source: detail } = details;
  const stage = stages.get(el) ?? null;
  const prior = shown.get(el);
  if (
    prior &&
    prior.message === message &&
    prior.source === detail &&
    prior.placer === stage &&
    stillShown(el, prior)
  )
    return;
  const box = document.createElement("div");
  box.className = "lf-error";
  box.textContent = message;
  if (detail) {
    const pre = document.createElement("pre");
    pre.textContent = detail;
    box.append(pre);
  }
  const placedBy = stage?.(box) ? stage : (el.replaceChildren(box), null);
  shown.set(el, {
    box,
    message,
    source: detail,
    placer: placedBy,
    parent: box.parentNode,
  });
}
