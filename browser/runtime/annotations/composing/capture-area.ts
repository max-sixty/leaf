/* Capture area: a page mode in which the user picks an area of the window to attach to a
 * comment as a picture (dom/page-modes.js). It nests in Design mode, so a capture there
 * is a remark on the design.
 *
 * A drag draws the area, and lifting it attaches the picture: the maintainer chose this
 * over an Attach step, which made one intent two gestures. Arrow keys draw an area in the
 * middle of the window, move it and, with Shift, resize it, and Enter attaches it. No area
 * stands until then, since one drawn at the start read as a selection waiting for a press.
 * A tap attaches nothing.
 *
 * The press that attaches the area opens the comment box with the user in its field. The
 * capture stands on, taking no keys and dimming nothing, until the picture is drawn, so
 * the page it draws shows nothing of the box: until then the box takes no widget's outlet
 * and leaves its target unmarked (box.js, `boxDraftOnPage`). Putting the box away ends the
 * capture, and the picture still joins the draft. One that fails to draw says so over the
 * box.
 *
 * The overlay only paints. The page's pointer is the pointer claim's (pointer-claim.js),
 * and a comment's target is read from the page beneath: the one nearest the middle of the
 * area. The picture is the page as the browser can redraw it (host/page-image.js), without
 * Leaf's chrome.
 *
 * Escape hands the user back where they stood, an attachment lands them in the comment
 * box, and choosing a text field elsewhere ends the capture where they went. */
import {
  Atom,
  Command,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Layer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { describeFailure } from "../../lib/exception.js";
import { clamp } from "../../lib/rect.js";
import { contents, noop } from "../../lib/effect-helpers.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { eventInvalidation } from "../../base/state-atom.js";
import { layoutWindow } from "../../dom/geometry.js";
import { focused } from "../../dom/focus.js";
import { PageModes, pageModeStands, type PageMode } from "../../dom/page-modes.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { pageImage } from "../../host/page-image.js";
import { anchoringIsReady, captured } from "../../readings/anchor-resolution.js";
import { offlineInteractive } from "../../state/context.js";
import { Notifications } from "../../transport/notifications.js";
import { PointerClaim } from "./pointer-claim.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { CommentBox } from "./box.js";
import { BoxStands } from "./box-view.js";
import { nearestTarget } from "./select-mode.js";

const MIN_SIZE = 8;
const STEP = 10;
const MOVES = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const firstKey = (command: string) =>
  command === "capture.area.resize" ? `Shift+${MOVES[0]}` : MOVES[0]!;

const captureMode: PageMode = { id: "capture-area", nestsIn: ["design"] };
const Stands = UiAtom.share(
  Atom.make((get) => pageModeStands(get, "capture-area")),
  { name: "CaptureArea.stands" },
);
const Openable = UiAtom.share(
  Atom.make((get) => anchoringIsReady(get) && !offlineInteractive),
  { name: "CaptureArea.openable" },
);
const resized = eventInvalidation(window, "resize");
const WindowShare = UiAtom.share(
  Atom.make((get) => {
    get(resized);
    const { right, bottom } = layoutWindow();
    return { right, bottom };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "CaptureArea.window" },
);
type Point = { readonly x: number; readonly y: number };
type Window = { readonly right: number; readonly bottom: number };

const Region = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
type Region = typeof Region.Type;

class Open extends Command.Service<Open>()("CaptureArea.open", { args: {} }) {}
// Ends the capture, handing the user back where they stood as it began, or leaving them
// where they went.
class Leave extends Command.Service<Leave>()("CaptureArea.leave", {
  args: { back: Schema.Boolean },
}) {}
// Opens a comment on what `box` stands over, adds a picture of `box` to it, and ends the
// capture once the picture is drawn.
class Attach extends Command.Service<Attach>()("CaptureArea.attach", {
  args: { box: Region },
}) {}

/** What Capture area's view does beyond its own nodes, which the document's root provides
 *  (document-root.js, `chromeCommands`). */
export const captureAreaCommands = Layer.mergeAll(
  Open.toLayer(
    Effect.map(PageModes, (modes) => () => Effect.sync(() => modes.enter(captureMode))),
  ),
  Leave.toLayer(
    Effect.map(
      PageModes,
      (modes) =>
        ({ back }) =>
          Effect.sync(() => modes.leave("capture-area", { back })),
    ),
  ),
  Attach.toLayer(
    Effect.gen(function* () {
      const modes = yield* PageModes;
      const comment = yield* CommentBox;
      const notifications = yield* Notifications;
      return ({ box }) =>
        Effect.gen(function* () {
          const target = captured(
            nearestTarget({ x: box.x + box.width / 2, y: box.y + box.height / 2 }),
          );
          const drawing = pageImage({
            ...box,
            x: box.x + scrollX,
            y: box.y + scrollY,
          });
          const adding = comment.openWithMedia(
            target?.anchor ?? null,
            Effect.tryPromise({
              try: async () => [(await drawing).blob],
              catch: (failure) => `Not captured — ${describeFailure(failure)}`,
            }),
          );
          void adding.then(async (added) => {
            const warnings = added ? (await drawing).warnings : [];
            if (warnings.length)
              notifications.notice(`Captured — ${warnings.join(" ")}`);
          });
          yield* Effect.promise(() => Promise.allSettled([drawing]));
          modes.leave("capture-area");
        });
    }),
  ),
);

// The area kept inside the window, at least `MIN_SIZE` along each axis.
const fit = (box: Region, { right, bottom }: Window): Region => {
  const width = clamp(box.width, MIN_SIZE, right);
  const height = clamp(box.height, MIN_SIZE, bottom);
  return {
    width,
    height,
    x: clamp(box.x, 0, right - width),
    y: clamp(box.y, 0, bottom - height),
  };
};
// The area a drag from `from` to `to`, which may be past the window's edge, draws.
const dragged = (from: Point, to: Point, window: Window) => {
  const x = clamp(to.x, 0, window.right);
  const y = clamp(to.y, 0, window.bottom);
  const box = {
    x: Math.round(Math.min(from.x, x)),
    y: Math.round(Math.min(from.y, y)),
    width: Math.round(Math.abs(x - from.x)),
    height: Math.round(Math.abs(y - from.y)),
  };
  return fit(box, window);
};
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
  box: Schema.NullOr(Region),
  // Where the press drawing the area began.
  drag: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
  // Whether its picture is being drawn.
  busy: Schema.Boolean,
});
type AreaModel = typeof AreaModel.Type;

const AreaMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  Pointed: {
    type: Schema.Literals(["pointerdown", "pointermove", "pointerup", "pointercancel"]),
    x: Schema.Number,
    y: Schema.Number,
  },
  WentElsewhere: {},
  PutAway: {},
});

// Each event of the press the pointer claim holds for the capture.
const pointed = Subscription.make("CaptureArea.pointer", null, () =>
  Stream.unwrap(
    Effect.map(PointerClaim, ({ area }) =>
      Stream.map(area, (event) => AreaMessage.Pointed(event)),
    ),
  ),
);
// Whether the user is in a control elsewhere, as one who chose a native editor is. That
// starts a new task, which ends the capture without taking that focus back.
const Elsewhere = UiAtom.share(
  Atom.make((get) => {
    const node = focused(get);
    return Boolean(
      node &&
      node !== document.body &&
      !closestAcross(
        node,
        ".lf-floating-panel, .lf-command-reference, .lf-capture-area",
      ),
    );
  }),
  { name: "CaptureArea.elsewhere" },
);

// The capture's keys, from what they read of it: whether a drag is drawing the area, and
// whether there is an area to attach. A press `?` asks for without its key is the row's
// first key's (`firstKey`).
function areaKeys({ drag, box }: AreaModel): KeyScope {
  const whileSteering = drag ? "unavailable" : "runs";
  const rows: KeyRow[] = [
    {
      command: "capture.area.attach",
      keys: ["Enter"],
      title: "Attach capture",
      does: box && !drag ? "runs" : "unavailable",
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

const OverlayRef = Html.ref("CaptureArea.overlay", "div");
// The capture standing: the overlay over the dimmed window, and the area drawn.
const Area = Html.component({
  name: "CaptureArea.area",
  model: AreaModel,
  message: AreaMessage,
  reads: {
    window: WindowShare,
    elsewhere: {
      provider: Elsewhere,
      onChange: (went) => (went ? AreaMessage.WentElsewhere() : undefined),
    },
    boxStands: {
      provider: BoxStands,
      onChange: (stands) => (stands ? undefined : AreaMessage.PutAway()),
    },
  },
}).make({
  init: ($) =>
    $.set({ box: null, drag: null, busy: false }).run(
      HtmlCommand.focus(OverlayRef, noop),
    ),
  update: {
    Pressed: ($, { command, binding }) => {
      const { box, busy, drag } = $.model;
      if (command === "capture.area.cancel") return $.run(Leave.make({ back: true }));
      if (busy || drag) return $.model;
      if (command !== "capture.area.attach") {
        const { window } = $.reads;
        return $.evolve({
          box: fit(stepped(box, binding ?? firstKey(command), window), window),
        });
      }
      return box ? $.evolve({ busy: true }).run(Attach.make({ box })) : $.model;
    },
    Pointed: ($, { type, x, y }) => {
      const { busy, drag } = $.model;
      if (busy) return $.model;
      const from = type === "pointerdown" ? { x, y } : drag;
      if (!from) return $.model;
      const box = dragged(from, { x, y }, $.reads.window);
      if (type === "pointerdown" || type === "pointermove")
        return $.evolve({ drag: from, box });
      const drew =
        type === "pointerup" &&
        Math.max(Math.abs(x - from.x), Math.abs(y - from.y)) >= MIN_SIZE;
      return drew
        ? $.evolve({ drag: null, box, busy: true }).run(Attach.make({ box }))
        : $.evolve({ drag: null, box: null });
    },
    WentElsewhere: ($) => ($.model.busy ? $.model : $.run(Leave.make({ back: false }))),
    PutAway: ($) => ($.model.busy ? $.run(Leave.make({ back: false })) : $.model),
  },
  subscriptions: () => [pointed],
  view: (h, model) => {
    const { box, busy } = model;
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
        busy
          ? null
          : h.div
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
          .children(
            busy ? "Capturing…" : box ? `${box.width} × ${box.height} pixels` : "",
          ),
        busy
          ? null
          : KeyScopeRows(h, {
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
  reads: { stands: Stands, openable: Openable },
}).make({
  init: () => null,
  update: { Opened: ($) => $.run(Open.make({})) },
  view: (h) =>
    contents(h, [
      KeyScopeRows(h, {
        key: "door",
        props: { scope: doorKeys(h.reads.openable && !h.reads.stands) },
        onEmit: { Pressed: () => CaptureMessage.Opened() },
      }),
      h.reads.stands ? Area(h, { key: "area" }) : null,
    ]),
});
