/* A failure of an element that draws itself, such as a page's custom element: a box
   where the user is looking, and an `error` event its host hears.

   The element calls `failSoft(el, err, source)` for an upgrade or a part of one that
   failed, which does both, so the rest of the page stays usable rather than blank. One
   that shows a failure its own way dispatches the event itself (extending-leaf.md,
   "Connection and Effect lifetimes"). `showFailure` and `reportFailure` are the box
   alone and the event alone. A widget's view draws its elements, so it shows a failure
   from the view instead (effect-widget.js, `ShowFailure`): `failSoft` would
   take out nodes the view still draws.

   The box names the element and the failure, with `source` beneath it when given. It
   replaces the element's children, or what its shadow stage holds (`stagesFailure`), and
   the element's next draw of them replaces it, a template render into the element
   included.

   The event is an `ErrorEvent` named `error`, bubbling and composed, on the element. An
   element out of the document, such as a cached message body while its thread is shut,
   has no way out to the window, so its failure is dispatched there directly. Every
   listener gets an Error: a reason thrown as something else is wrapped. A Leaf page
   reports the failure to the agent as the page's error, naming the widget (`failureOf`,
   `failureContext`), which `page check` fails on; a page that hears nothing still shows
   the box. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { describeFailure, exceptionError } from "./exception.js";

type StageFailurePlacer = (box: HTMLDivElement) => boolean;
type FailureRecord = { element: Element; reason: unknown };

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

// Where a shadow host shows a failure: in what its stage holds, which the host's next
// stage replaces. Only Leaf's shadow stage registers one.
const stages = new WeakMap<Element, StageFailurePlacer>();
export const stagesFailure = (host: Element, place: StageFailurePlacer) =>
  stages.set(host, place);

const buildFailureBox = (
  tag: string,
  reason: string,
  source: string,
): HTMLDivElement => {
  const box = document.createElement("div");
  box.className = "lf-callout lf-error";
  box.setAttribute("data-lf-tone", "danger");
  box.setAttribute("data-lf-gen", "1");
  box.setAttribute("role", "alert");
  box.setAttribute("contenteditable", "false");
  const head = document.createElement("div");
  head.className = "lf-error-head";
  const tagEl = document.createElement("code");
  tagEl.className = "lf-error-tag";
  tagEl.textContent = `<${tag}>`;
  head.append(tagEl, " failed");
  const body = document.createElement("div");
  body.className = "lf-error-reason";
  body.textContent = reason;
  box.append(head, body);
  if (source) {
    const pre = document.createElement("pre");
    pre.className = "lf-error-source";
    pre.textContent = source;
    box.append(pre);
  }
  return box;
};

/** The box that shows `<tag>` failed with `err`, and `source` beneath it where there is
 *  any. Marked `data-lf-gen="1"` so reading-face rules skip it, matching `failureView`. */
export const failureBox = (tag: string, err: unknown, source = ""): HTMLDivElement =>
  buildFailureBox(tag, describeFailure(err), source);

/** Declarative `.lf-error` view for a failure of `<tag>`, matching `failureBox`, with
 *  optional `source` and trailing view `below` inside the box. */
export const failureView = <Msg, R = never>(
  h: Html.H<Msg>,
  tag: string,
  reason: unknown,
  {
    source = "",
    below = null,
  }: { source?: string | undefined; below?: View.Input<Msg, R> | undefined } = {},
) =>
  h.div
    .class("lf-callout lf-error")
    .attr("data-lf-tone", "danger")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false")
    .children(
      h.div
        .class("lf-error-head")
        .children(h.code.class("lf-error-tag").children(`<${tag}>`), " failed"),
      h.div.class("lf-error-reason").children(describeFailure(reason)),
      source ? h.pre.class("lf-error-source").children(source) : null,
      below,
    );

type ShownFailure = {
  box: HTMLDivElement;
  tag: string;
  reason: string;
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
export function showFailure(el: Element, err: unknown, source = "") {
  const tag = widgetOf(el).localName;
  const reason = describeFailure(err);
  const stage = stages.get(el) ?? null;
  const prior = shown.get(el);
  if (
    prior &&
    prior.tag === tag &&
    prior.reason === reason &&
    prior.source === source &&
    prior.placer === stage &&
    stillShown(el, prior)
  )
    return;
  const box = buildFailureBox(tag, reason, source);
  const placedBy = stage?.(box) ? stage : (el.replaceChildren(box), null);
  shown.set(el, {
    box,
    tag,
    reason,
    source,
    placer: placedBy,
    parent: box.parentNode,
  });
}
