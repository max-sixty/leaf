/* The isolated child's explicit interface to its containing page. Values cross the
 * port (base/sample-port.js); documents, DOM nodes, functions and browser owners remain
 * in this realm. The document root (document-root.js) hears what the host sends through
 * `hostMessages` for as long as it stands: its head writes what the host has the page
 * wear (`appearanceHead`) and whether the page lays out as a block, while `HearHost`
 * answers window layout requests after the draw commits and passes the rest to
 * `hearHost`. `ready` announces the usable, upgraded interface. Commands that need the
 * page presented wait at their owning child capability. */
import {
  Command,
  Effect,
  HtmlHead,
  Layer,
  Schema,
  Stream,
  Subscription,
} from "/vendor/effect-ui.js";
import { onUserInput } from "../dom/user-inputs.js";
import { onLocationChange } from "../dom/focus.js";
import { declaresCustomProperty } from "../lib/css-property.js";
import { nextDraw } from "../lib/effect-helpers.js";
import { exceptionRecord } from "../shared/exception.js";
import { pagePresented, pageUpgraded } from "../base/page-readiness.js";
import { hearFrameNotice } from "../base/frame-visibility.js";
import { inSample, SamplePort, sendToHost } from "../base/sample-port.js";
import { startNearWork, whenArrived } from "../readings/presentation.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import type {
  ChildMessage,
  ParentMessage,
  SampleAppearance,
  SampleCommands,
  SampleHandlers,
  SampleMethod,
} from "../base/sample-protocol.js";

const commands: SampleHandlers = {};
const observers: Set<() => unknown> = new Set();
export function onSampleNotice(_type: "cancel-view", callback: () => unknown) {
  observers.add(callback);
  return () => observers.delete(callback);
}
export function registerSampleCommand<K extends SampleMethod>(
  name: K,
  callback: NonNullable<SampleHandlers[K]>,
) {
  commands[name] = callback;
  return () => {
    delete commands[name];
  };
}
async function execute<K extends SampleMethod>({
  method,
  detail,
}: {
  method: K;
  detail: SampleCommands[K]["detail"];
}) {
  const command = commands[method];
  if (!command) throw new Error(`Unknown sample command: ${method}`);
  return await command(detail);
}

/** Hears `message` from the host, other than what the root draws, and gives the reply a
 *  request asks for, or null for a notice. */
export async function hearHost(message: ParentMessage): Promise<ChildMessage | null> {
  if (message.type === "visibility" || message.type === "visibility-reading") {
    hearFrameNotice(message);
    return null;
  }
  if (message.type) {
    if (message.type === "cancel-view") for (const callback of observers) callback();
    return null;
  }
  try {
    return { id: message.id, result: await execute(message) };
  } catch (error) {
    return { id: message.id, error: exceptionRecord(error) };
  }
}

/** The height the host gives a block's frame: the body's, or `null` where the frame has
 *  no box, as in a shut tab, which gives this document a viewport of no width where the
 *  body's height is no height the page would take. The frame keeps the height it has
 *  until the document lays out at its width. */
const bodyHeight = () =>
  document.documentElement.clientWidth === 0
    ? null
    : Math.ceil(document.body.getBoundingClientRect().height);

export const Appearance = Schema.Struct({
  attributes: Schema.Record(Schema.String, Schema.String),
  properties: Schema.Record(Schema.String, Schema.String),
});

/** Head entries for a live sample's host-supplied `data-*` attributes and `--*` CSS
 *  custom properties. Effect's head drops non-`data-*` attribute names; non-custom
 *  properties and values that cannot stand as one non-empty CSS declaration are ignored. */
export function appearanceHead(
  appearance: SampleAppearance | null,
): readonly HtmlHead.Entry[] {
  if (!appearance) return [];
  const entries: HtmlHead.Entry[] = [];
  for (const [name, value] of Object.entries(appearance.attributes ?? {}))
    entries.push(HtmlHead.htmlData(name as `data-${string}`, String(value)));
  const declarations: string[] = [];
  for (const [name, value] of Object.entries(appearance.properties ?? {})) {
    const text = String(value);
    // `!important` gives `:root` overrides precedence over authored `:root` rules in
    // `<template data-sample>` `<style>` blocks inside `<body>`, while descendants can
    // still override inherited custom properties with ordinary rules.
    if (declaresCustomProperty(name, text))
      declarations.push(`${name}:${text} !important`);
  }
  if (declarations.length > 0)
    entries.push(HtmlHead.style(`:root{${declarations.join(";")}}`));
  return entries;
}

/** Tells the host `message` (base/sample-port.js). */
export class TellHost extends Command.Service<TellHost>()("leaf/TellHost", {
  args: { message: Schema.Unknown },
}) {}

/** Handles a host message that needs an async reply or side effect: answers `window`
 *  requests with `bodyHeight()` once the root's head flush commits, and passes every
 *  other non-head message to `hearHost`. */
export class HearHost extends Command.Service<HearHost>()("leaf/HearHost", {
  args: { message: Schema.Unknown },
}) {}

/** The port the handshake connected, or none in a document no host frames, with the
 *  Commands that talk to the host through it. */
export const hostedSampleLayer = (port: MessagePort | undefined) =>
  Layer.mergeAll(
    TellHost.toLayer(
      Effect.gen(function* () {
        const host = yield* SamplePort;
        return ({ message }) => host.send(message as ChildMessage);
      }),
    ),
    HearHost.toLayer(
      Effect.gen(function* () {
        const host = yield* SamplePort;
        return ({ message }) => {
          const parent = message as ParentMessage;
          if (parent.type === undefined && parent.method === "window") {
            return nextDraw.pipe(
              Effect.andThen(() =>
                host.send({ id: parent.id, result: { height: bodyHeight() } }),
              ),
            );
          }
          return Effect.promise(() => hearHost(parent)).pipe(
            Effect.flatMap((reply) => (reply ? host.send(reply) : Effect.void)),
          );
        };
      }),
    ),
  ).pipe(Layer.provideMerge(SamplePort.layer(port)));

/** Subscribes to messages the sample's host posts over its port. */
export const hostMessages = <Msg>(map: (message: ParentMessage) => Msg) =>
  Subscription.make(
    "leaf/Host",
    Stream.unwrap(
      Effect.gen(function* () {
        const { messages } = yield* SamplePort;
        return messages.pipe(Stream.map(map));
      }),
    ),
  );

if (inSample) {
  let upgraded = false;
  let arriving = false;
  // A parent cannot inspect focus in this opaque document, so report whether the user is
  // on one of its controls.
  onLocationChange((node) =>
    sendToHost({
      type: "current-location",
      detail: { focused: Boolean(node) && node !== document.body },
    }),
  );
  // The reader's own input here goes to the containing page by its event type, for its
  // focus (dom/focus.js, `inputInFrame`) and for whether the frame is theirs to move
  // (sample.js, `claim`). The inputs are the document's one reading of them
  // (dom/user-inputs.js, `onUserInput`). A click is input of its own, since by pointer or by
  // Enter or Space it lands after the press that began it.
  const input = (event: Event) => {
    if (event.type === "blur") return;
    sendToHost({ type: "input", detail: { type: event.type } });
  };
  onUserInput(input);
  window.addEventListener("click", (event) => event.isTrusted && input(event), {
    capture: true,
    passive: true,
  });
  // The containing page's check asks for all near work (readings/presentation.js,
  // `startNearWork`); this document starts its own and answers at once, and the check
  // waits for each document's readiness itself (`startNearWork` in
  // server/render/probes.ts).
  registerSampleCommand("near-work", () => {
    startNearWork();
    return null;
  });
  // The containing page's image shows this part of the viewport where the frame stands.
  registerSampleCommand("image", async ({ x, y, width, height }) => {
    const { pageImage } = await import("./page-image.js");
    return pageImage({ x: scrollX + x, y: scrollY + y, width, height });
  });
  // A block's initial height travels with `ready` so the parent fits the frame in the
  // task that completes its showing. Measure later heights as the body resizes and
  // when the page arrives, since a frame off screen may get no resize delivery (sample.js).
  let height: number | null = null;
  const measure = () => {
    const next = bodyHeight();
    if (next !== null && next !== height) {
      height = next;
      sendToHost({ type: "height", detail: { height } });
    }
  };
  // A fault that keeps the page from starting is the bootstrap's to report, since it
  // reports one whose entry module never loaded (bootstrap.js).
  const inspect = () => {
    // Presentation is not this document's whole arrival: work it deferred, its own
    // samples' children included, lands later, and the containing page reads as
    // arriving until it has.
    if (upgraded && !arriving && pagePresented()) {
      arriving = true;
      void whenArrived().then(() => {
        measure();
        sendToHost({ type: "arrived" });
      });
    }
    if (upgraded || !pageUpgraded()) return;
    upgraded = true;
    // The server delivers every child inert, so its startup cannot take focus from the
    // page (server/serving/assets.ts); it presents once it can be used.
    setRuntimeRootAttribute(document.documentElement, "inert", null);
    height = bodyHeight();
    sizeObserver(measure, { counted: false }).observe(document.body);
    sendToHost({
      type: "ready",
      detail: {
        height,
        block: document.documentElement.hasAttribute("data-lf-sample-block"),
      },
    });
    inspect();
  };
  const observer = new MutationObserver(inspect);
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-lf-upgraded", "data-lf-presented"],
  });
  inspect();
}
