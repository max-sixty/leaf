/* Capture area: a bounded area of the window the user picks to attach as a picture.
 *
 * A page mode (dom/page-modes.js), opened by a press of its row in the panel's
 * Annotations, `?` or the page's search, which stands it in the press's own task, and
 * nested in Design mode where that stands, so it keeps Design mode's target set and
 * design intent. While it stands, its view (`CaptureArea`, which the chrome draws,
 * document-root.js) holds the user on its overlay, which its draw focuses, and its keys
 * claim every key but `?`; the page's pointer is the pointer claim's
 * (pointer-claim.js), which hands the view each event of the press it claims. The
 * overlay only paints: it never intercepts hit testing, so the targets a capture's anchor
 * is read from stay the page's own, and its outline leaves the selected content clear.
 *
 * A pointer drag draws a rectangle, and lifting the drag attaches it: the drag is a
 * pointer's whole gesture, so the panel's row offers no Attach step, and the
 * attachment's ✕ in the anchored comment box takes back a bad one, as a drawing's does.
 * The user chose this over drawing the area and then pressing Attach, which made one
 * intent two gestures; the cost is that neither a finger nor a mouse can adjust the area
 * before it attaches, only drag it again. A press that travels less than `MIN_SIZE`
 * along both axes is a tap, not a drag. A tap, or a pointer the browser cancels,
 * attaches nothing and puts back whatever rectangle stood before the press, with capture
 * still standing so the user can drag again or leave by its ✕.
 *
 * Capture opens on the dimmed page with no rectangle, and the field says "Drag an area
 * to capture". The first arrow key draws a preset rectangle in the middle of the window;
 * then arrows move it, Shift+arrows resize it and Enter attaches it, so capturing never
 * requires a drag. The user chose this over drawing the preset at open, which read as a
 * selection waiting for a press inside it, where a press did nothing.
 *
 * The selected pixels stay in window coordinates until confirmation, when `pageImage`
 * draws that document-coordinate crop, leaving out Leaf's chrome, the overlay and the
 * panel included, so it holds what the area shows of the page, threads drawn inline in it
 * included. The crop is approximate browser rendering, not privileged access to screen
 * pixels. The closest containing target at the rectangle's centre anchors its comment. A
 * resize interrupts a capture under way, which then attaches nothing.
 * Failed rasterization keeps capture standing over the same rectangle: Enter retries it,
 * and a pointer drags again. A part that could not be drawn attaches the image anyway,
 * with a notice naming what may be missing. Image upload and draft ownership remain the
 * anchored comment box's, including its protection against a draft changing mid-upload.
 *
 * Capture closes by its view, as Leaf's layers do (records/dialog-opening.js, `handOn`):
 * the update marks it closing, its draw takes the overlay away, and the update's Command
 * lands the user once that draw has committed: Escape and the row's ✕ hand them back
 * where they stood as it opened, and an attachment lands them in the comment box it
 * opens. Another mode taking its place, a reading or writing surface opening, or the user
 * choosing a native editor elsewhere ends it without a landing, since the user is
 * already where they went.
 *
 * The targets a capture reads and the box its picture lands in are the application's
 * (`CapturePage`). The view's Commands that reach them take them where the document's
 * root provides those Commands (`captureAreaCommands`), so a page whose application
 * leaves them out fails to type-check. */
import {
  Atom,
  Command,
  Component,
  Context,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Option,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { describeFailure } from "../../lib/exception.js";
import { clamp } from "../../lib/rect.js";
import { contents, listenEvents, noop } from "../../lib/effect-helpers.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { createStateAtom, readAtom } from "../../base/state-atom.js";
import { layoutWindow } from "../../dom/geometry.js";
import { focused, onCurrentLocation } from "../../dom/focus.js";
import { handBack } from "../../dom/focus-layers.js";
import { enterPageMode, leavePageMode, pageModeStands } from "../../dom/page-modes.js";
import { repaint } from "../../dom/repaint.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { handOn } from "../../records/dialog-opening.js";
import { pageImage } from "../../host/page-image.js";
import { anchoringIsReady, captured } from "../../readings/anchor-resolution.js";
import { offlineInteractive, runtime } from "../../state/context.js";
import { Errors } from "../../transport/errors.js";
import { Notifications } from "../../transport/notifications.js";
import { PointerClaim } from "./pointer-claim.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import type { EventMap } from "../../../types/contract.js";
import type { createSelectMode } from "./select-mode.js";

const MIN_SIZE = 8;
const STEP = 10;
const MOVES = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const firstKey = (command: string) =>
  command === "capture.area.resize" ? `Shift+${MOVES[0]}` : MOVES[0]!;

type Anchor = NonNullable<EventMap["comment"]["anchor"]>;

/** What a capture reads of the page and where its picture lands, which the application
 *  supplies from the owners it makes: the targets on screen (composing/select-mode.js)
 *  and the anchored comment box, opened on an anchor with pictures attached. */
export class CapturePage extends Context.Service<
  CapturePage,
  Readonly<{
    targets: ReturnType<typeof createSelectMode>["visibleTargets"];
    attach: (anchor: Anchor | null, images: Blob[]) => unknown;
  }>
>()("leaf/CapturePage") {}

// The capture standing: its key, which a new opening's view starts afresh from, and
// where the user stood as it opened, which Escape hands them back to.
const opening = createStateAtom<{ key: number; origin: Element | null } | null>(null);
let openings = 0;
const Opening = UiAtom.share(
  Atom.make((get) => get(opening.atom)?.key ?? null),
  { name: "CaptureArea.opening" },
);
const Openable = UiAtom.share(
  Atom.make(
    (get) =>
      anchoringIsReady(get) &&
      !offlineInteractive &&
      !pageModeStands(get, "capture-area"),
  ),
  { name: "CaptureArea.openable" },
);

// End the capture keyed `key`, whose view has drawn it closed, and leave its mode.
const ended = (key: number) => {
  if (opening.peek()?.key !== key) return;
  opening.set(null);
  leavePageMode("capture-area");
  repaint();
};

// Stand a capture: its mode first, which puts open views and comment boxes away, then
// its opening, from where the user then stands.
const Open = Command.make("CaptureArea.open", { args: {} }, () =>
  Effect.sync(() => {
    const key = ++openings;
    enterPageMode("capture-area", () => ended(key), { nestIn: "design" });
    const at = focused(readAtom);
    opening.set({ key, origin: at === document.body ? null : at });
    repaint();
    return Component.noop;
  }),
);

const OverlayRef = Html.ref("CaptureArea.overlay", "div");

// Land the user as the capture keyed `key` closes: back where they stood as it opened,
// or nowhere, where they already stand where they chose.
const Leave = Command.make(
  "CaptureArea.leave",
  { args: { key: Schema.Number, back: Schema.Boolean } },
  ({ key, back }) =>
    Effect.gen(function* () {
      const origin = opening.peek()?.origin ?? null;
      if (back) yield* handOn(readAtom, OverlayRef, () => handBack(origin));
      ended(key);
      return Component.noop;
    }),
);

// A capture's pixels, as the page's image hands them over.
const Picture = Schema.instanceOf(window.Blob);
const Region = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
type Region = typeof Region.Type;
const Window = Schema.Struct({ right: Schema.Number, bottom: Schema.Number });
type Window = typeof Window.Type;

// The target nearest the rectangle's centre, the smallest among equals, as the page
// stands at confirmation, revisions, widget updates and reflow made while the user
// selected included.
function anchorForBox(
  targets: ReturnType<ReturnType<typeof createSelectMode>["visibleTargets"]>,
  { x, y, width, height }: Region,
) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const winner = targets
    .filter(({ rect }) => rect.width && rect.height)
    .map((target) => ({
      ...target,
      distance: Math.hypot(
        Math.max(target.rect.left - cx, 0, cx - target.rect.right),
        Math.max(target.rect.top - cy, 0, cy - target.rect.bottom),
      ),
    }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.rect.width * a.rect.height - b.rect.width * b.rect.height,
    )[0];
  return captured(winner)?.anchor ?? null;
}

// The area kept inside the window, at least `MIN_SIZE` along each axis.
const fit = (box: Region | null, { right, bottom }: Window): Region | null => {
  if (!box) return null;
  const width = clamp(box.width, MIN_SIZE, right);
  const height = clamp(box.height, MIN_SIZE, bottom);
  return {
    width,
    height,
    x: clamp(box.x, 0, right - width),
    y: clamp(box.y, 0, bottom - height),
  };
};
// The area a drag from `from` to `to` draws.
const dragged = (from: { x: number; y: number }, to: { x: number; y: number }) => ({
  x: Math.round(Math.min(from.x, to.x)),
  y: Math.round(Math.min(from.y, to.y)),
  width: Math.max(MIN_SIZE, Math.round(Math.abs(to.x - from.x))),
  height: Math.max(MIN_SIZE, Math.round(Math.abs(to.y - from.y))),
});
// The area an arrow key leaves: the preset where there is none, else moved, or resized
// with Shift, `STEP` pixels.
function stepped(box: Region | null, binding: string, window: Window): Region {
  if (!box)
    return {
      x: Math.round(window.right * 0.2),
      y: Math.round(window.bottom * 0.2),
      width: Math.round(window.right * 0.6),
      height: Math.round(window.bottom * 0.5),
    };
  const key = binding.split("+").at(-1);
  const dx = key === "ArrowLeft" ? -STEP : key === "ArrowRight" ? STEP : 0;
  const dy = key === "ArrowUp" ? -STEP : key === "ArrowDown" ? STEP : 0;
  return binding.startsWith("Shift+")
    ? {
        ...box,
        width: clamp(box.width + dx, MIN_SIZE, window.right - box.x),
        height: clamp(box.height + dy, MIN_SIZE, window.bottom - box.y),
      }
    : { ...box, x: box.x + dx, y: box.y + dy };
}

const AreaModel = Schema.Struct({
  window: Schema.NullOr(Window),
  box: Schema.NullOr(Region),
  // The press drawing the area, from where it began, and the area before it.
  drag: Schema.NullOr(
    Schema.Struct({
      id: Schema.Number,
      x: Schema.Number,
      y: Schema.Number,
      from: Schema.NullOr(Region),
    }),
  ),
  busy: Schema.Boolean,
  failure: Schema.NullOr(Schema.String),
  closing: Schema.Boolean,
});
type AreaModel = typeof AreaModel.Type;

const AreaMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  Pointed: {
    type: Schema.Literals(["pointerdown", "pointermove", "pointerup", "pointercancel"]),
    id: Schema.Number,
    x: Schema.Number,
    y: Schema.Number,
  },
  Measured: { window: Window },
  Captured: {
    blob: Picture,
    anchor: Schema.NullOr(Schema.Unknown),
    warnings: Schema.Array(Schema.String),
  },
  Failed: { message: Schema.String },
  WentElsewhere: {},
});

// Draw the area the capture keyed `key` holds: read its anchor from the targets on screen
// and its pixels from the page, as they stand now.
class Capture extends Command.Service<Capture>()("CaptureArea.capture", {
  args: { box: Region },
  success: AreaMessage,
}) {}

// Attach the picture the capture keyed `key` drew, landing the user in the comment box
// it opens as the overlay goes; the notice says what it may be missing.
class Attach extends Command.Service<Attach>()("CaptureArea.attach", {
  args: {
    key: Schema.Number,
    blob: Picture,
    anchor: Schema.NullOr(Schema.Unknown),
    warnings: Schema.Array(Schema.String),
  },
}) {}

// Say why a capture failed, wherever the user is.
class Raise extends Command.Service<Raise>()("CaptureArea.raise", {
  args: { message: Schema.String },
}) {}

/** The Commands of Capture area's view that reach beyond its own nodes, which act
 *  through what the application supplies of the page (`CapturePage`) and the page's
 *  errors and notices. The document's root provides them (document-root.js,
 *  `mountDocument`). */
export const captureAreaCommands = Layer.mergeAll(
  Capture.toLayer(
    Effect.gen(function* () {
      const page = yield* CapturePage;
      return ({ box }) => {
        const revision = runtime.currentRevision;
        const anchor = anchorForBox(page.targets(), box);
        const clip = { ...box, x: box.x + scrollX, y: box.y + scrollY };
        return Effect.tryPromise({
          try: async () => {
            const { blob, warnings } = await pageImage(clip);
            if (revision !== runtime.currentRevision)
              throw new Error("The page changed. Select the area again.");
            return AreaMessage.Captured({ blob, anchor, warnings });
          },
          catch: (failure) => failure,
        }).pipe(
          Effect.catch((failure) =>
            Effect.succeed(
              AreaMessage.Failed({
                message: `Not captured — ${describeFailure(failure)}`,
              }),
            ),
          ),
        );
      };
    }),
  ),
  Attach.toLayer(
    Effect.gen(function* () {
      const page = yield* CapturePage;
      const notifications = yield* Notifications;
      return ({ key, blob, anchor, warnings }) =>
        Effect.gen(function* () {
          let adding: unknown;
          yield* handOn(readAtom, OverlayRef, () => {
            adding = page.attach(anchor as Anchor | null, [blob]);
          });
          ended(key);
          if (warnings.length)
            void Promise.resolve(adding).then(() =>
              notifications.notice(`Captured — ${warnings.join(" ")}`),
            );
        });
    }),
  ),
  Raise.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      return ({ message }) =>
        Effect.sync(() => {
          errors.raiseError(message);
        });
    }),
  ),
);

// The window's size as the view stands and as it resizes.
const measured = Subscription.make("CaptureArea.window", null, () =>
  listenEvents<typeof AreaMessage.Type>((send) => {
    const measure = () => {
      const { right, bottom } = layoutWindow();
      send(AreaMessage.Measured({ window: { right, bottom } }));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }),
);
// Each event of the press the pointer claim holds for the capture.
const pointed = Subscription.make("CaptureArea.pointer", null, () =>
  Stream.unwrap(
    Effect.map(Effect.serviceOption(PointerClaim), (claim) =>
      Option.match(claim, {
        onNone: () => Stream.empty,
        onSome: ({ area }) => Stream.map(area, (event) => AreaMessage.Pointed(event)),
      }),
    ),
  ),
);
// The user choosing a native editor elsewhere starts a new task, which ends the capture
// without taking that focus back.
const elsewhere = Subscription.make("CaptureArea.elsewhere", null, () =>
  listenEvents<typeof AreaMessage.Type>((send) =>
    onCurrentLocation((node: Element | null) => {
      if (
        node &&
        node !== document.body &&
        !closestAcross(
          node,
          ".lf-floating-panel, .lf-command-reference, .lf-capture-area",
        )
      )
        send(AreaMessage.WentElsewhere());
    }),
  ),
);

// The capture's keys, from what they read of it: whether the area takes a key, and
// whether there is an area to attach. A press `?` asks for without its key is the row's
// first key's (`firstKey`).
function areaKeys({ busy, drag, box }: AreaModel): KeyScope {
  const steers = !busy && !drag;
  const whileSteering = steers ? "runs" : "unavailable";
  const rows: KeyRow[] = [
    {
      command: "capture.area.attach",
      keys: ["Enter"],
      title: "Attach capture",
      does: steers && box ? "runs" : "unavailable",
    },
    // A pointer drags the area it wants instead.
    {
      command: "capture.area.move",
      keys: MOVES,
      title: "move area",
      repeat: true,
      does: whileSteering,
    },
    {
      command: "capture.area.resize",
      keys: MOVES.map((key) => `Shift+${key}`),
      title: "resize area",
      repeat: true,
      does: whileSteering,
    },
    {
      command: "capture.area.cancel",
      keys: ["Escape"],
      title: "Cancel capture",
      does: "runs",
    },
  ];
  return {
    scope: "capture-area",
    stands: "over",
    title: "Drag an area to capture",
    claims: "all",
    mode: { says: "Capture", exit: "capture.area.cancel" },
    rows,
  };
}

// The capture standing, keyed by its opening: the overlay over the dimmed window, the
// area drawn, and what the area says, for as long as it stands.
const Area = Html.component({
  name: "CaptureArea.area",
  props: Schema.Struct({ key: Schema.Number }),
  model: AreaModel,
  message: AreaMessage,
}).make({
  init: ($) =>
    $.set({
      window: null,
      box: null,
      drag: null,
      busy: false,
      failure: null,
      closing: false,
    }).run(HtmlCommand.focus(OverlayRef, noop)),
  update: {
    Pressed: ($, { command, binding }) => {
      const model = $.model;
      if (model.closing) return model;
      if (command === "capture.area.cancel")
        return $.evolve({ closing: true }).run(
          Leave.make({ key: $.props.key, back: true }),
        );
      if (model.busy || model.drag || !model.window) return model;
      if (command === "capture.area.attach") {
        if (!model.box) return model;
        const { patch, run } = capturing(model.box);
        return $.evolve(patch).run(run);
      }
      const box = stepped(model.box, binding ?? firstKey(command), model.window);
      return $.evolve({ box: fit(box, model.window), failure: null });
    },
    Pointed: ($, event) => {
      const model = $.model;
      if (model.closing || !model.window) return model;
      if (event.type === "pointerdown") {
        if (model.busy || model.drag) return model;
        return $.evolve({
          drag: { id: event.id, x: event.x, y: event.y, from: model.box },
          box: fit(
            { x: event.x, y: event.y, width: MIN_SIZE, height: MIN_SIZE },
            model.window,
          ),
          failure: null,
        });
      }
      const { drag } = model;
      if (!drag || drag.id !== event.id) return model;
      if (event.type === "pointermove")
        return $.evolve({ box: fit(dragged(drag, event), model.window) });
      const drew =
        event.type === "pointerup" &&
        (Math.abs(event.x - drag.x) >= MIN_SIZE ||
          Math.abs(event.y - drag.y) >= MIN_SIZE);
      if (!drew) return $.evolve({ drag: null, box: fit(drag.from, model.window) });
      const box = fit(dragged(drag, event), model.window)!;
      const { patch, run } = capturing(box);
      return $.evolve({ ...patch, drag: null, box }).run(run);
    },
    // A resize puts the area back in the window, and interrupts a capture under way.
    Measured: ($, { window }) => {
      const resized = $.evolve({
        window,
        box: fit($.model.box, window),
        drag: null,
        busy: false,
      });
      return $.model.busy ? resized.run(Command.interrupt(Capture)) : resized;
    },
    Captured: ($, { blob, anchor, warnings }) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            Attach.make({ key: $.props.key, blob, anchor, warnings }),
          ),
    Failed: ($, { message }) =>
      $.model.closing
        ? $.model
        : $.evolve({ busy: false, failure: message }).run(Raise.make({ message })),
    WentElsewhere: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            Leave.make({ key: $.props.key, back: false }),
          ),
  },
  subscriptions: ({ model }) => (model.closing ? [] : [measured, pointed, elsewhere]),
  view: (h, model) => {
    const { box, busy, failure, closing } = model;
    if (closing) return contents(h, []);
    const status =
      failure ??
      (busy ? "Capturing…" : box ? `${box.width} × ${box.height} pixels` : "");
    return h.div
      .ref(OverlayRef)
      .attrs({
        class: "lf-ui lf-capture-area",
        role: "region",
        "aria-label": "Capture area",
        tabindex: "-1",
        "aria-busy": busy ? "true" : undefined,
      })
      .children(
        h.div
          .attrs({
            class: "lf-region-selection",
            "aria-hidden": "true",
            hidden: box ? undefined : "",
          })
          .style(
            box
              ? {
                  left: `${box.x}px`,
                  top: `${box.y}px`,
                  width: `${box.width}px`,
                  height: `${box.height}px`,
                }
              : {},
          ),
        h.p
          .attrs({ class: "lf-live lf-region-status", role: "status" })
          .children(status),
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: areaKeys(model) },
          onEmit: {
            Pressed: ({ command, binding }) =>
              AreaMessage.Pressed({ command, binding }),
          },
        }),
      );
  },
});

// A capture of `box` under way.
const capturing = (box: Region) => ({
  patch: { busy: true, failure: null },
  run: Capture.make({ box }),
});

// The way in, which the page's scope holds.
const doorKeys = (openable: boolean): KeyScope => ({
  scope: "page",
  stands: "page",
  title: null,
  rows: [
    {
      command: "capture.area.open",
      title: "Capture area",
      keys: [],
      touch: { words: "Capture area", group: "annotate", retains: true },
      does: openable ? "runs" : "unavailable",
    },
  ],
});

const CaptureMessage = UiSchema.TaggedEnum({ Opened: {} });

/** Capture area's way in, and the capture standing, which the chrome draws
 *  (document-root.js). */
export const CaptureArea = Html.component({
  name: "leaf/CaptureArea",
  model: Schema.Null,
  message: CaptureMessage,
  reads: { opening: Opening, openable: Openable },
}).make({
  init: () => null,
  update: { Opened: ($) => $.run(Open.make({})) },
  view: (h) =>
    contents(h, [
      KeyScopeRows(h, {
        key: "door",
        props: { scope: doorKeys(h.reads.openable) },
        onEmit: { Pressed: () => CaptureMessage.Opened() },
      }),
      h.reads.opening === null
        ? null
        : Area(h, { key: String(h.reads.opening), props: { key: h.reads.opening } }),
    ]),
});

/** Whether a capture stands, from its press until it ends or another mode takes its
 *  place, read through `get` or once. */
export const captureStands = (get = readAtom) => pageModeStands(get, "capture-area");
