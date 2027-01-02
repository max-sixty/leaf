/* A failure of an element: an `error` event its host hears, and the box that shows it.

   `reportFailure` dispatches the event. A widget's view draws its own box
   (`/runtime/leaf.js`, `Tell`; `failureView`), and `failureBox` is the same box for
   code outside a view (host/pending-tasks.js). The box names the element and the
   failure, with `source` beneath it when given.

   The event is an `ErrorEvent` named `error`, bubbling and composed, on the element. An
   element out of the document, such as a cached message body while its thread is shut,
   has no way out to the window, so its failure is dispatched there directly. Every
   listener gets an Error: a reason thrown as something else is wrapped. A Leaf page
   reports the failure to the agent as the page's error, naming the widget (`failureOf`,
   `failureContext`), which `page check` fails on. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import { describeFailure, exceptionError } from "./exception.js";

type FailureRecord = { element: Element; reason: unknown };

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

/** The box that shows `<tag>` failed with `err`, and `source` beneath it where there is
 *  any. Marked `data-lf-gen="1"` so reading-face rules skip it, matching `failureView`. */
export function failureBox(tag: string, err: unknown, source = ""): HTMLDivElement {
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
  body.textContent = describeFailure(err);
  box.append(head, body);
  if (source) {
    const pre = document.createElement("pre");
    pre.className = "lf-error-source";
    pre.textContent = source;
    box.append(pre);
  }
  return box;
}

/** Declarative `.lf-error` view for a failure of `<tag>`, matching `failureBox`, with
 *  optional `source` and trailing view `below` inside the box. The words `instead`, where
 *  given, stand for the failure, in Leaf's voice and without the danger tone. */
export const failureView = <Msg, R = never>(
  h: Html.H<Msg>,
  tag: string,
  reason: unknown,
  {
    source = "",
    below = null,
    instead = null,
  }: {
    source?: string | undefined;
    below?: View.Input<Msg, R> | undefined;
    instead?: string | null | undefined;
  } = {},
) =>
  h.div
    .class("lf-callout lf-error")
    .attr("data-lf-tone", instead ? undefined : "danger")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false")
    .children(
      ...(instead
        ? [h.span.attr("data-lf-voice", "leaf").children(instead)]
        : [
            h.div
              .class("lf-error-head")
              .children(h.code.class("lf-error-tag").children(`<${tag}>`), " failed"),
            h.div.class("lf-error-reason").children(describeFailure(reason)),
          ]),
      source ? h.pre.class("lf-error-source").children(source) : null,
      below,
    );
