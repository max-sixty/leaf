/* The isolated child's explicit interface to its containing page. Values cross the
 * port (base/sample-port.js); documents, DOM nodes, functions and browser owners remain
 * in this realm. `HostedSample`, which the document root draws in a live sample
 * (document-root.js), hears what the host sends for as long as it stands: it draws
 * what the host has the page wear, tells the root when the host asks for a window or a
 * block, which the root's head writes, and passes the rest to `hearHost`. `ready`
 * announces the usable, upgraded interface, independently of saved state. Commands
 * that need history wait at their owning child capability. */
import {
  Command,
  Effect,
  Html,
  Layer,
  Mount,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { canPlaceFocus } from "../dom/focus-targets.js";
import { onUserInput } from "../dom/user-inputs.js";
import { focusDestination, onCurrentLocation } from "../dom/focus.js";
import { exceptionRecord } from "../lib/exception.js";
import { pagePresented, pageUpgraded } from "../base/page-paint.js";
import { hearFrameNotice } from "../base/frame-visibility.js";
import { inSample, SamplePort, sendToHost } from "../base/sample-port.js";
import { startNearWork, whenArrived } from "../readings/presentation.js";
import { sizeObserver } from "../lib/frame-pass.js";
import {
  removeRuntimeRootStyle,
  setRuntimeRootAttribute,
  setRuntimeRootStyle,
} from "../state/root-state.js";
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
const Asked = Schema.Struct({
  id: Schema.Union([Schema.Number, Schema.String]),
  window: Schema.Boolean,
});

const HostedMessage = UiSchema.TaggedEnum({
  // The host has the page wear `appearance`.
  Dressed: { appearance: Schema.NullOr(Appearance) },
  // The host asked, as a request, that the page lay out as a window or a block.
  Framed: { asked: Asked },
  // The page measured `height` for the requests `answered`, laid out as they asked.
  Measured: {
    answered: Schema.Array(Asked.fields.id),
    height: Schema.NullOr(Schema.Number),
  },
  // The host said something the page doesn't draw.
  Heard: { message: Schema.Unknown },
});
const HostedEvents = UiSchema.TaggedEnum({
  // The host asked that the page lay out as a window or a block.
  Framed: { window: Schema.Boolean },
});

/** Tells the host `message` (base/sample-port.js). */
export class TellHost extends Command.Service<TellHost>()("leaf/TellHost", {
  args: { message: Schema.Unknown },
}) {}

/** Passes what the host said that the page doesn't draw to `hearHost`, and tells the
 *  host the answer a request asks for. */
class HearHost extends Command.Service<HearHost>()("leaf/HearHost", {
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
        return ({ message }) =>
          Effect.promise(() => hearHost(message as ParentMessage)).pipe(
            Effect.flatMap((reply) => (reply ? host.send(reply) : Effect.void)),
          );
      }),
    ),
  ).pipe(Layer.provideMerge(SamplePort.layer(port)));

const heardFrom = (message: ParentMessage) =>
  message.type === "appearance"
    ? HostedMessage.Dressed({ appearance: message.detail ?? null })
    : message.type === undefined && message.method === "window"
      ? HostedMessage.Framed({
          asked: { id: message.id, window: message.detail.window },
        })
      : HostedMessage.Heard({ message });

const hearHostMessages = Subscription.make(
  "leaf/Host",
  Stream.unwrap(
    Effect.gen(function* () {
      const { messages } = yield* SamplePort;
      return messages.pipe(Stream.map(heardFrom));
    }),
  ),
);

const wear = (worn: SampleAppearance | null, next: SampleAppearance | null) => {
  const root = document.documentElement;
  const attributes = next?.attributes ?? {};
  const properties = next?.properties ?? {};
  for (const name of Object.keys(worn?.attributes ?? {}))
    if (!Object.hasOwn(attributes, name)) setRuntimeRootAttribute(root, name, null);
  for (const [name, value] of Object.entries(attributes))
    setRuntimeRootAttribute(root, name, value);
  for (const name of Object.keys(worn?.properties ?? {}))
    if (!Object.hasOwn(properties, name)) removeRuntimeRootStyle(root, name);
  // A style property set to the value it holds is no write (lib/keeps.js).
  for (const [name, value] of Object.entries(properties))
    setRuntimeRootStyle(root, name, value);
  root.toggleAttribute("data-lf-sample-connecting", false);
};

/** Works around Effect: a sample's appearance goes on `<html>` from a Mount.
 *  Leaf needs `<html>` to wear what a sample's host offers, attributes and CSS
 *  properties of any name (`skills/leaf/references/live-samples.md`), from the root's
 *  first draw, since the bootstrap holds the sample hidden until it does (bootstrap.js).
 *  Effect UI's head writes only `<html>`'s `lang`, `dir`, class and `data-*` attributes,
 *  so this Mount, on a `<template>` drawn to carry it, writes them through Leaf's root
 *  writers before the draw commits, and shows the sample. It also measures the page for
 *  the `window` requests not yet answered once the root lays it out as the latest asks
 *  (`window`): the root's head writes `data-lf-sample-block` in the flush that draws
 *  it, before this Mount hears its args (`effect/src/ui/internal/kernel.ts`,
 *  `flushNow`). Removed when the appearance
 *  contract takes only `data-*` attributes, which `HtmlHead.htmlData` writes, and CSS
 *  properties the page reads from a head style. */
const WearAppearance = Mount.makeStream(
  "leaf/WearAppearance",
  {
    args: {
      appearance: Schema.NullOr(Appearance),
      asked: Schema.Array(Asked),
      window: Schema.Boolean,
    },
    beforeCommit: true,
  },
  (_node, _args, changes) =>
    changes.pipe(
      Stream.mapAccum(
        (): SampleAppearance | null => null,
        (worn, { appearance, asked, window }) => {
          wear(worn, appearance);
          // A request a later one superseded is answered with the layout the latest
          // asked for, once the root has laid the page out so.
          const answered =
            asked.at(-1)?.window === window ? asked.map(({ id }) => id) : [];
          return [
            appearance,
            answered.length ? [{ answered, height: bodyHeight() }] : [],
          ];
        },
      ),
    ),
);

/** A live sample's page as its host frames it: what it wears and how it lays out, from
 *  the settings the host offered with the port (`appearance`, and the root's `window`)
 *  and what it sends since. */
export const HostedSample = Html.component({
  name: "leaf/HostedSample",
  props: Schema.Struct({
    appearance: Schema.NullOr(Appearance),
    window: Schema.Boolean,
  }),
  model: Schema.Struct({
    appearance: Schema.NullOr(Appearance),
    // The `window` requests the page has yet to answer.
    asked: Schema.Array(Asked),
  }),
  message: HostedMessage,
  events: HostedEvents,
}).make({
  init: ({ props }) => ({ appearance: props.appearance, asked: [] }),
  update: {
    Dressed: ($, { appearance }) => $.evolve({ appearance }),
    Framed: ($, { asked }) =>
      $.evolve({ asked: (all) => [...all, asked] }).emit(
        HostedEvents.Framed({ window: asked.window }),
      ),
    Measured: ($, { answered, height }) =>
      $.evolve({ asked: (all) => all.filter(({ id }) => !answered.includes(id)) }).run(
        ...$.model.asked
          .filter(({ id }) => answered.includes(id))
          .map(({ id }) => TellHost.make({ message: { id, result: { height } } })),
      ),
    Heard: ($, { message }) => $.run(HearHost.make({ message })),
  },
  subscriptions: () => [hearHostMessages],
  view: (h, { appearance, asked }) =>
    h
      .el("template")
      .onMount(
        WearAppearance({ appearance, asked, window: h.props.window }).pipe(
          Mount.map(HostedMessage.Measured),
        ),
      ),
});

if (inSample) {
  let upgraded = false;
  let arriving = false;
  // A parent cannot inspect focus in this opaque document. Report whether it holds a
  // control to return the user to: the last one they were on, while it stays in the
  // document. A parent control borrowing focus leaves this document on its body, which
  // is no leaving of that control: reported as one, the parent's next press would read
  // a stale `false` until the return's report crossed the port, and keep focus. The
  // user's own click here that leaves them on nothing, as one on the page's blank area
  // does, is a leaving: the parent's hold moves focus into this frame before it asks
  // for the control back, so only a click tells the two apart. The click is read a
  // task later, once the readers have heard where it left the user: a leaving for
  // nowhere reaches them a task after the blur (dom/focus.js, `readDeparture`), and a
  // tap, or a click whose release beats that task, blurs in the click's own task.
  let currentLocation: Element | null = null;
  let onNothing = true;
  const report = () =>
    sendToHost({
      type: "current-location",
      detail: { focused: Boolean(currentLocation?.isConnected) },
    });
  onCurrentLocation((node) => {
    onNothing = !node || node === document.body;
    if (!onNothing) currentLocation = node;
    report();
  });
  window.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      setTimeout(() => {
        if (!onNothing || !currentLocation) return;
        currentLocation = null;
        report();
      });
    },
    { passive: true },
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
  registerSampleCommand("restore-current-location", () => {
    if (!currentLocation?.isConnected || !canPlaceFocus()) return false;
    focusDestination(currentLocation, "return");
    return document.hasFocus();
  });
  // The containing page's check asks for all near work (readings/presentation.js,
  // `startNearWork`); this document starts its own and answers at once, and the check
  // waits for each document's readiness itself (render_probes.py, `start_near_work`).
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
    // page (http.py, `_delivery`); it presents once it can be used.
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
