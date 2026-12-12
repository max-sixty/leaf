/* The tooltip a view draws: what pointing at a control or a part of a widget says, in
   one face, placed by the kit (`effect/ui/kit`) in the top layer. It never repeats words
   its control shows whole; a control whose box cuts a line short says that line whole.

   - `tooltip` puts the kit's `Tooltip` on a button or a link the view draws. Resting the
     pointer on it, or a Tab onto it, shows its name, the keys that press it now and any
     lines of detail, and Escape, a press or moving on puts them away. A button built
     with `actionPress` (controls.js) draws its own, so a view calls `tooltip` only for a
     link or a row.
   - `placedTip` draws the same face at a place that is no control, such as a chart's
     point, while the view that knows the place draws it. It takes no pointer, which goes
     on reading what is under it, and asks to close on Escape and on a press with the
     message its drawer gives it.
   - `titleWhereCut` gives a line that is no button the browser's own tooltip while its box
     cuts it.
   - `placeLink` makes a link to a place on the page open the card that shows the place.

   A tooltip adds no element to the view beside its control (`contents`), so a style
   that reads a control's siblings or its parent meets the control itself; while it
   stands, its box is the control's next sibling.

   What the page knows of a control is asked as its tooltip opens (`TooltipReading`): the
   keys that press it now, and whether the user is pointing at it at all. The kit opens a
   tooltip on any focus that shows its ring, but focus a command placed, or a closing
   layer handed back, is where the user asked to be, so a tooltip there would cover what
   they came to and take their next Escape. A document that provides no reading refuses
   none and shows no keys. */
import {
  Command,
  Component,
  Context,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Positioning,
  PreviewCardTrigger,
  Renderer,
  Schema,
  Tooltip,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import type { PreviewCardTriggerElement } from "effect/ui/kit";
import { contents, listenEvents } from "./effect-helpers.js";
import { keeps } from "./keeps.js";
import { labelWords } from "./words.js";

// The presses that reach a control, each the chips of its steps, as `g` then `t`.
const Keys = Schema.Array(Schema.Array(Schema.String));
export type TooltipKeys = typeof Keys.Type;

/** What the page knows of `control` as its tooltip asks to open: the keys that press it
 *  now and that it doesn't already show, each as its chip spells it, or null where the
 *  user isn't pointing at it, with the pointer or by a Tab, so it stays closed. */
export class TooltipReading extends Context.Service<
  TooltipReading,
  { readonly read: (control: Element) => TooltipKeys | null }
>()("leaf/TooltipReading") {}
/** `TooltipReading` of `control`, or no keys where the document provides none. It is read
 *  in a task after the one that asks: the kit asks inside a `focus` event, which comes
 *  before the page has read what moved the user, and may be inside another layer's
 *  opening, where the browser refuses to show a second. */
export const readPointedAt = (control: Element) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve)));
    const reading = yield* Effect.serviceOption(TooltipReading);
    return Option.isSome(reading) ? reading.value.read(control) : [];
  });

// Whether `box` shows a line of its own words ending in an ellipsis.
const cuts = (box: Element) => {
  if (!box.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return false;
  const { textOverflow, webkitLineClamp } = getComputedStyle(box);
  return (
    (textOverflow === "ellipsis" && box.scrollWidth > box.clientWidth) ||
    (webkitLineClamp !== "none" && box.scrollHeight > box.clientHeight)
  );
};
/** The words `node` ends in an ellipsis, whole, or "" where it shows all it says. */
const cutWords = (node: Element) =>
  [node, ...node.querySelectorAll("*")]
    .filter(cuts)
    .map((box) =>
      labelWords([...box.childNodes].map((part) => part.textContent).join(" ")),
    )
    .join(" ");
/** Has `node` say the words it cuts as its `title` while the pointer is on it. */
export const titleWhereCut = (node: Element, signal?: AbortSignal) =>
  node.addEventListener(
    "pointerenter",
    () => keeps(node, "title", cutWords(node) || null),
    { passive: true, ...(signal && { signal }) },
  );
/** `titleWhereCut` for a line a view draws. */
export const TitleWhereCut = Mount.makeStream("TitleWhereCut", {}, (node: Element) =>
  listenEvents<never>((_send, signal) => titleWhereCut(node, signal)),
);

/** The kit's own wait before a resting pointer opens a tooltip. */
export const REST = 600;
/** Tells `rests` once a pointer has rested on `node` for the kit's own wait, and `left`
 *  as it leaves or presses, where the kit's trigger can't hear it: on a thing that is no
 *  button or link. A finger rests on nothing. */
export function hearRest(
  node: Element,
  { rests, left }: { rests: () => void; left: () => void },
  signal: AbortSignal,
) {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const options = { signal, passive: true };
  node.addEventListener(
    "pointerenter",
    (event) => {
      if ((event as PointerEvent).pointerType === "touch") return;
      clearTimeout(wait);
      wait = setTimeout(rests, REST);
    },
    options,
  );
  const leave = () => {
    clearTimeout(wait);
    left();
  };
  for (const type of ["pointerleave", "pointerdown"])
    node.addEventListener(type, leave, options);
  signal.addEventListener("abort", () => clearTimeout(wait));
}

/** Where every tooltip stands where it fits: under what it is about, from its start. */
export const TOOLTIP_PLACE = {
  side: "bottom",
  align: "start",
  sideOffset: 6,
} as const;

/** The one card a link to a place on the page opens (annotations/previews.js), as its
 *  triggers name it. */
export const LINK_PREVIEW = "lf-link-preview";
/** `link`, an `<a>` whose `href` is a fragment, opening the card that shows the place it
 *  names: that place's name and first lines. `key` tells the links one component's view
 *  draws apart. The kit's card finds a link by its `id`, so one without is given its own,
 *  under Leaf's prefix, which no reader of the author's ids takes for one. */
export const placeLink = <Msg, R = never>(
  h: Html.H<Msg>,
  link: PreviewCardTriggerElement<Msg, R>,
  key: string,
) =>
  PreviewCardTrigger(h, {
    element: Object.hasOwn(link.elementAttrs, "id")
      ? link
      : link.attr("id", `lf-link${h.id("link", key)}`),
    props: { open: false, popupId: LINK_PREVIEW },
  });

/** What a tooltip says: a name, and lines of detail under it, or `face`, a component that
 *  draws both with `tooltipFace`, reading what they say only while the tooltip stands. */
export type TooltipWords<Msg, R = never> = {
  name?: View.Input<Msg, R> | undefined;
  detail?: readonly View.Input<Msg, R>[] | undefined;
  face?: View.Input<Msg, R> | undefined;
};

/** The face every preview wears (styles/components/preview.css): its name with its key
 *  chips, then each line of detail. */
export const tooltipFace = <Msg, R = never>(
  h: Html.H<Msg>,
  {
    name,
    detail = [],
    face,
    keys = [],
  }: TooltipWords<Msg, R> & { keys?: TooltipKeys | undefined },
): View.Children<Msg, R> => [
  name || keys.length
    ? h.span
        .class("lf-preview-name")
        .attr("part", "lf-preview-name")
        .children(
          h.span.class("lf-preview-word").children(name),
          keys.map((steps) =>
            h.span
              .class("lf-preview-keys")
              .children(steps.map((key) => h.kbd.class("lf-key-badge").children(key))),
          ),
        )
    : null,
  ...detail.map((line) =>
    line ? h.span.class("lf-preview-detail").children(line) : null,
  ),
  ...(Array.isArray(face) ? face : [face]),
];

/** A tooltip's box. It stands in the view that draws it, inside the page's own content,
 *  and says it is Leaf's, so no reading of the page takes its words
 *  (readings/passages.js, `LEAF_SURFACE`). A rule for its parent's children reaches it
 *  there, as one that cuts a message head's parts short does, so it clears what the
 *  browser gives a popover inline, as the kit's own portals do (preview.css dresses the
 *  rest). */
const BOX = "padding:0;border:0;background:none;overflow:visible";
const tooltipBox = <Msg>(h: Html.H<Msg>) =>
  h.div.class("lf-ui lf-preview").attr("data-lf-runtime", "").attr("style", BOX);

const Control = Renderer.ref<any>("Tooltip.control");
const ControlTooltipMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Read: { keys: Keys, cut: Schema.String },
  LeftParent: {},
  Pressed: {},
  LeftControl: {},
});

/** Asks the page about the control, and opens its tooltip in the answer, so one refused
 *  shows for no frame. */
const ReadControl = Command.make("Tooltip.readControl", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const control = Option.getOrNull(yield* refs.lookup(Control));
    if (!control) return Component.noop;
    const keys = yield* readPointedAt(control);
    return keys
      ? ControlTooltipMessage.Read({ keys, cut: cutWords(control) })
      : Component.noop;
  }),
);

// Hears the control pressed, which puts its tooltip away, as a press with Enter or Space
// does, and keeps the one a resting pointer was waiting for closed until the pointer
// leaves. The kit's trigger would hear presses with handlers of its own (`closeOnClick`),
// which take a click from any box around the control that handles one, as a picture's
// frame does. With `forParent`, it opens the tooltip as the pointer rests on the
// control's parent, which the control stands for, unless what the control opens stands
// open already.
const HearControl = Mount.makeStream(
  "Tooltip.hearControl",
  { args: { forParent: Schema.Boolean } },
  (control: Element, { forParent }) =>
    listenEvents<typeof ControlTooltipMessage.Type>((send, signal) => {
      const options = { signal, passive: true };
      const on = (type: string, message: typeof ControlTooltipMessage.Type) =>
        control.addEventListener(type, () => send(message), options);
      on("pointerdown", ControlTooltipMessage.Pressed());
      on("pointerleave", ControlTooltipMessage.LeftControl());
      on("click", ControlTooltipMessage.RequestedClose());
      const parent = control.parentElement;
      if (!forParent || !parent) return;
      const rests = () => {
        if (control.getAttribute("aria-expanded") !== "true")
          send(ControlTooltipMessage.Read({ keys: [], cut: "" }));
      };
      hearRest(
        parent,
        { rests, left: () => send(ControlTooltipMessage.LeftParent()) },
        signal,
      );
    }),
);

const ControlTooltip = Html.component({
  name: "leaf/ControlTooltip",
  props: Schema.Struct({
    side: Schema.optional(Positioning.Side),
    forParent: Schema.Boolean,
    // Whether it says more than the control's name, so a listener hears it too.
    describes: Schema.Boolean,
    disabled: Schema.Boolean,
  }),
  // The keys the standing tooltip shows and the words its control cuts, or null while it
  // is closed, and whether the pointer on the control has pressed it.
  model: Schema.Struct({
    shown: Schema.NullOr(Schema.Struct({ keys: Keys, cut: Schema.String })),
    pressed: Schema.Boolean,
  }),
  message: ControlTooltipMessage,
  restore: false,
}).make({
  init: () => ({ shown: null, pressed: false }),
  update: {
    RequestedOpen: ($) => ($.model.pressed ? $ : $.run(ReadControl.make())),
    RequestedClose: ($) => $.evolve({ shown: null }),
    Read: ($, { keys, cut }) => $.evolve({ shown: { keys, cut } }),
    LeftParent: ($) => ($.model.shown ? $.evolve({ shown: null }) : $),
    Pressed: ($) => $.evolve({ shown: null, pressed: true }),
    LeftControl: ($) => ($.model.pressed ? $.evolve({ pressed: false }) : $),
  },
  parts: (p, { shown }) =>
    p.child(Tooltip, {
      props: {
        open: shown !== null,
        ...TOOLTIP_PLACE,
        ...(p.props.side && { side: p.props.side }),
        describesTrigger: shown !== null && p.props.describes,
        disabled: p.props.disabled,
        // One a parent opens describes what pressing the control pins, as a phrase's
        // explanation, and the pointer goes on to the parent's neighbours through it.
        disableHoverablePopup: p.props.forParent,
        // The control hears its own presses (`HearControl`).
        closeOnClick: false,
      },
      onEmit: {
        RequestedOpen: () => ControlTooltipMessage.RequestedOpen(),
        RequestedClose: () => ControlTooltipMessage.RequestedClose(),
      },
      parts: (tooltip) => ({
        ...tooltip,
        keys: shown?.keys ?? [],
        cut: shown?.cut ?? "",
        trigger: p.part(tooltip.trigger, (b) =>
          b.ref(Control).onMount(HearControl({ forParent: p.props.forParent })),
        ),
      }),
    }),
});

type Described = { readonly elementAttrs: Readonly<Record<string, string>> };
/** `control`, a button or a link, with a tooltip saying `name`, or the words its own box
 *  cuts, with the keys that press it, then each line of `detail`, which describe it to a
 *  listener too unless it names its own description. One with nothing to say draws none.
 *  `key` tells the tooltips of one component's view apart, as any child's does. `side` is
 *  where it stands first: below, unless the control stands in a column, as a list's row
 *  does, whose next one a tooltip below would cover. With `forParent`, it opens as the
 *  pointer rests anywhere on the control's parent, which the control stands for, as a
 *  phrase its explanation's. One `disabled` shows nothing, as the kit's does. */
export const tooltip = <Msg, B extends View.PartTarget<"button" | "a">, R = never>(
  h: Html.H<Msg>,
  control: B,
  {
    key = "",
    keys = [],
    side,
    forParent = false,
    disabled = false,
    ...words
  }: TooltipWords<Msg, R> & {
    key?: string | undefined;
    keys?: TooltipKeys | undefined;
    side?: Positioning.Side | undefined;
    forParent?: boolean | undefined;
    disabled?: boolean | undefined;
  },
): View.Child<Msg, R> =>
  ControlTooltip(h, {
    key,
    props: {
      ...(side && { side }),
      forParent,
      disabled,
      describes:
        Boolean(words.face || words.detail?.some(Boolean)) &&
        !Object.hasOwn((control as B & Described).elementAttrs, "aria-describedby"),
    },
    view: (tip) => {
      const chips = [
        ...new Map(
          [...keys, ...tip.keys].map((steps) => [steps.join(" "), steps]),
        ).values(),
      ];
      const name = words.name || tip.cut;
      const says = name || words.face || words.detail?.some(Boolean) || chips.length;
      return contents(h, [
        tip.trigger(control),
        tip.open && says
          ? tip
              .positioner(tooltipBox(h))
              .children(
                tip
                  .popup(h.div.class("lf-preview-face"))
                  .children(tooltipFace(h, { ...words, name, keys: chips })),
              )
          : null,
      ]);
    },
  });

const PlacedTooltipEvents = UiSchema.TaggedEnum({ Dismissed: {} });
const PlacedTooltip = Html.component({
  name: "leaf/PlacedTooltip",
  props: Schema.Struct({ at: Schema.Union([Schema.String, Positioning.Rect]) }),
  model: Schema.Null,
  message: PlacedTooltipEvents,
  events: PlacedTooltipEvents,
  slots: ["face"],
}).make({
  init: () => null,
  update: ($, event) => $.emit(event),
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      {
        key: "Escape",
        message: PlacedTooltipEvents.Dismissed(),
        whileTyping: true,
        whileModal: true,
      },
    ]),
  ],
  view: (h) => {
    const { at } = h.props;
    return (
      tooltipBox(h)
        // The age draws its tooltip in a shadow root of its own, which the sheet reaches by
        // part alone (preview.css, `::part(lf-preview)`).
        .attr("part", "lf-preview")
        .attr("data-lf-placed", "")
        .popover("manual", true)
        .attr("style", `${BOX};${Positioning.positionerStyle("fixed")}`)
        .onMount(
          Positioning.TrackPosition(
            Positioning.trackArgs(
              { ...TOOLTIP_PLACE, positionMethod: "fixed" },
              typeof at === "string"
                ? { side: TOOLTIP_PLACE.side, anchorSelector: at }
                : { side: TOOLTIP_PLACE.side, anchorSelector: ":root", anchorRect: at },
            ),
          ).pipe(Mount.map(() => Component.noop)),
        )
        .children(
          h.div
            .class("lf-preview-face")
            .attr("part", "lf-preview-face")
            .children(h.slots.face),
        )
    );
  },
});

/** A tooltip at `at`, an element of the view's tree by its selector, which it follows, or
 *  a box in the window, for as long as the view draws it. `dismissed` is the message its
 *  drawer hears as Escape asks it to close. */
export const placedTip = <Msg, R = never>(
  h: Html.H<Msg>,
  {
    key = "",
    at,
    dismissed,
    ...words
  }: TooltipWords<Msg, R> & {
    key?: string | undefined;
    at: string | Positioning.Rect;
    dismissed: Msg;
  },
): View.Child<Msg, R> =>
  PlacedTooltip(h, {
    key,
    props: { at },
    onEmit: { Dismissed: () => dismissed },
    slots: { face: tooltipFace(h, words) },
  });
