/* The tooltip a view draws: what pointing at a control or a part of a widget says, in
   one face, placed by the kit (`effect/ui/kit`) in the top layer. It never repeats words
   its control shows whole; a control whose box cuts a line short says that line whole.

   - `tooltip` puts the kit's `Tooltip` on a button or a link the view draws. Resting the
     pointer on it, or a Tab onto it, shows its name, the keys that press it now and any
     lines of detail. Escape, a press, moving on or another tooltip opening puts them
     away. A button built with `actionPress` (controls.js) draws its own, so a view calls
     `tooltip` only for a link or a row.
   - `placedTip` draws the same face at a place that is no button or link, such as a
     chart's point or a radio's label, while the view that knows the place draws it. It
     takes no pointer, which goes on reading what is under it, unless the view lets the
     pointer onto it. It asks to close with the message its drawer gives it on Escape,
     on a press, and as another tooltip opens under its root. `aims` hears the user aim
     at such places, as the kit hears a control: resting the pointer, and a step of the
     keyboard onto one.
   - `titleWhereCut` gives a line that is no button the browser's own tooltip while its box
     cuts it.
   - `placeLink` makes a link to a place on the page open the card that shows the place.

   A tooltip adds no element to the view beside its control (`contents`), so a style
   that reads a control's siblings or its parent meets the control itself; while it
   stands, its box is the control's next sibling.

   What the page knows of a control is asked as its tooltip opens (`TooltipReading`):
   whether it may, and the keys that press it now. The kit opens a tooltip on any focus
   that shows its ring, but focus a command placed, or a closing layer handed back, is
   where the user asked to be, so a tooltip there would cover what they came to and take
   their next Escape. A pointer the user left still points at nothing new when a scroll
   or a change brings a control under it, though the browser tells it as a move there,
   so a rest there opens nothing either. Every opening asks, a rest on a widget's place
   (`aims`) included. A document that provides no reading refuses none and shows no
   keys.

   One tooltip stands at a time under a root: one that opens while another stands puts
   the other away, as a pointer on its way to a row's tooltip crosses a control of the
   row's own, or a Tab reaches a control while the pointer rests on another.

   While a tooltip stands it is Escape's first step, and Escape does nothing else
   (browser/AGENTS.md, "Pointing reads; pressing acts"). Each says it stands to the page
   (`StandingTooltips`), which takes that step in its one order of what closes next
   and tells every standing tooltip to close; under a root that provides none, as a
   story's, the kit's own Escape closes it. */
import {
  Command,
  Component,
  Context,
  Effect,
  Html,
  Mount,
  Option,
  Positioning,
  PreviewCardTrigger,
  Renderer,
  Schema,
  Stream,
  Subscription,
  Tooltip,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import type { PreviewCardTriggerElement } from "effect/ui/kit";
import { contents, listenEvents } from "./effect-helpers.js";
import {
  drawInline,
  inlineFromNodes,
  InlineSchema,
  inlineText,
  joinInline,
  type Inline,
} from "./inline.js";
import { keeps } from "./keeps.js";

// The presses that reach a control, each the chips of its steps, as `g` then `t`.
const Keys = Schema.Array(Schema.Array(Schema.String));
export type TooltipKeys = typeof Keys.Type;

/** What the page knows of `control` as its tooltip asks to open, which the document
 *  root provides: whether it may open, since focus a command placed opens none, and the
 *  keys that press the control now and that it doesn't already show, each as its chip
 *  spells it; and the keys that comment on what the user chose, while no box beside it
 *  says them. The library can't read the page itself, so it asks through this. */
export class TooltipReading extends Context.Service<
  TooltipReading,
  {
    readonly opens: (control: Element) => Promise<boolean>;
    readonly keys: (control: Element) => TooltipKeys;
    readonly commentKeys: Stream.Stream<TooltipKeys>;
  }
>()("leaf/TooltipReading") {}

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
const isQuiet = (el: Element) => el.classList.contains("lf-quiet");
// Read one truncated box while skipping `.lf-quiet` screen-reader suffixes. Boxes holding
// phrasing markup directly keep adjacent punctuation intact; multi-span labels such as
// `v1<span class="lf-fp-note">Initial draft</span>` join direct children with a space.
const cutBoxInline = (box: Element): Inline =>
  box.classList.contains("lf-phrasing")
    ? inlineFromNodes(box, { skip: isQuiet })
    : joinInline(
        [...box.childNodes].map((part) => inlineFromNodes([part], { skip: isQuiet })),
        " ",
      );
/** The inline markup `node` ends in an ellipsis, whole, or `""` where it shows all it
 *  says (skipping `.lf-quiet` suffixes). Preserves inline formatting (such as `<code>`
 *  and emphasis) inside truncated rows for HTML tooltips while `titleWhereCut` reads
 *  `inlineText` for native `title`. */
const cutInline = (node: Element): Inline =>
  joinInline([node, ...node.querySelectorAll("*")].filter(cuts).map(cutBoxInline), " ");
/** Has `node` say the words it cuts as its `title` while the pointer is on it. */
export const titleWhereCut = (node: Element, signal?: AbortSignal) =>
  node.addEventListener(
    "pointerenter",
    () => keeps(node, "title", inlineText(cutInline(node)) || null),
    { passive: true, ...(signal && { signal }) },
  );
/** `titleWhereCut` for a line a view draws. */
export const TitleWhereCut = Mount.makeStream("TitleWhereCut", {}, (node: Element) =>
  listenEvents<never>((_send, signal) => titleWhereCut(node, signal)),
);

/** The tooltips standing under a root, each of which reports its turn while it stands
 *  and 0 while it doesn't, and the turn below which they are put away: each standing
 *  one with an earlier turn closes (the header). The page's root provides it
 *  (dom/tooltip-keys.js). */
export const StandingTooltips = Component.sharedKey({
  name: "StandingTooltips",
  schema: Schema.Number,
  reports: Schema.Number,
});
/** A turn later than every tooltip's so far, which a tooltip takes as it opens. */
let turns = 0;
export const nextTurn = () => (turns += 1);

/** The kit's own waits: before a resting pointer opens a tooltip or card, and before one
 *  closes once the pointer has left what it stands for, so it can cross onto it. */
export const REST = 600;
export const LEAVE = 300;

/** What the pointer or the keyboard aims at, where the kit's trigger can't hear it: things
 *  that are no button or link. They are those under `node` that `things` selects, or
 *  `node` itself. `shown` says whether a tip of theirs stands, and `rest` is how long the
 *  pointer rests before one opens, the kit's own wait unless given. */
type Aimed = {
  things?: string | undefined;
  shown?: (() => boolean) | undefined;
  rest?: number | undefined;
};
// The thing under `node` that `target` stands in, if any.
const thingAt = (
  node: Element,
  things: string | undefined,
  target: EventTarget | null,
) => {
  if (!(target instanceof Element) || !node.contains(target)) return null;
  const thing = things ? target.closest(things) : node;
  return thing && node.contains(thing) ? thing : null;
};

/** Tells `rests` the thing the pointer rests on, once it has for the kit's wait, or at
 *  once while a tip of the things stands, as the pointer moves from one to the next. Tells
 *  `left` as it presses one, or leaves them and any tip under `node` for the kit's wait,
 *  so it can cross onto that tip. Focus landing on a thing ends the wait, since the
 *  keyboard aims there now. A finger rests on nothing. */
function hearRest(
  node: Element,
  {
    things,
    shown = () => false,
    rest = REST,
    rests,
    left,
  }: Aimed & { rests: (thing: Element) => void; left: () => void },
  signal: AbortSignal,
) {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const at = (target: EventTarget | null) => thingAt(node, things, target);
  const area = (target: EventTarget | null) =>
    at(target) ??
    (target instanceof Element && node.contains(target)
      ? target.closest(".lf-preview")
      : null);
  const options = { signal, passive: true };
  node.addEventListener(
    "pointerover",
    (event) => {
      const { pointerType, target, relatedTarget } = event as PointerEvent;
      const thing = at(target);
      if (pointerType === "touch" || !thing || thing === at(relatedTarget)) return;
      clearTimeout(wait);
      if (shown()) rests(thing);
      else wait = setTimeout(() => rests(thing), rest);
    },
    options,
  );
  node.addEventListener(
    "pointerout",
    (event) => {
      const { target, relatedTarget } = event as PointerEvent;
      if (!area(target) || area(relatedTarget)) return;
      clearTimeout(wait);
      wait = setTimeout(() => {
        const hovered = things
          ? node.querySelector(`:is(${things}, .lf-preview):hover`)
          : node.matches(":hover");
        if (!hovered) left();
      }, LEAVE);
    },
    options,
  );
  node.addEventListener(
    "pointerdown",
    (event) => {
      if (!at(event.target)) return;
      clearTimeout(wait);
      left();
    },
    options,
  );
  node.addEventListener("focusin", (event) => at(event.target) && clearTimeout(wait), {
    signal,
  });
  signal.addEventListener("abort", () => clearTimeout(wait));
}

/** The things under `node` the user aims at, each as they aim at it, and null as the aim
 *  leaves them: the pointer as `hearRest` hears it, and focus that shows its ring landing
 *  on one, as the kit's tooltip opens on its control. Each arrival is asked of the page
 *  as a control's is (`TooltipReading`): a Tab lands there, and so does a pointer the
 *  user moved there, but focus a command placed doesn't, nor a pointer the user left
 *  still while a scroll or a change brought the thing under it. Focus that moved there
 *  from elsewhere under `node`, as an arrow along radios moves it, needs no asking.
 *  Focus leaving the things is the aim leaving. */
export const aims = (node: Element, aimed: Aimed = {}): Stream.Stream<Element | null> =>
  listenEvents<{ thing: Element; asks?: Element } | null>((send, signal) => {
    const at = (target: EventTarget | null) => thingAt(node, aimed.things, target);
    hearRest(
      node,
      {
        ...aimed,
        rests: (thing) => send({ thing, asks: thing }),
        left: () => send(null),
      },
      signal,
    );
    node.addEventListener(
      "focusin",
      (event) => {
        const { target, relatedTarget } = event as FocusEvent;
        const thing = at(target);
        if (!thing || !(target as Element).matches(":focus-visible")) return;
        const along = node.contains(relatedTarget as Node | null);
        send(along ? { thing } : { thing, asks: target as Element });
      },
      { signal },
    );
    node.addEventListener(
      "focusout",
      (event) => {
        const { target, relatedTarget } = event as FocusEvent;
        if (at(target) && !at(relatedTarget)) send(null);
      },
      { signal },
    );
  }).pipe(
    Stream.mapEffect((aim) =>
      Effect.gen(function* () {
        if (!aim?.asks) return aim?.thing ?? null;
        return (yield* opensAt(aim.asks)) ? aim.thing : undefined;
      }),
    ),
    Stream.filter((thing) => thing !== undefined),
  );

/** How far a tooltip or card stands from what it is about, clear of its focus ring. It
 *  stands on the kit's own side unless its view passes another. */
export const TOOLTIP_GAP = 6;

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

/** What a tooltip says: a name, and lines of detail under it. */
export type TooltipWords<Msg, R = never> = {
  name?: View.Input<Msg, R> | undefined;
  detail?: readonly View.Input<Msg, R>[] | undefined;
};

// The chips of `keys`, one group for each press.
const keyChips = <Msg>(h: Html.H<Msg>, keys: TooltipKeys) =>
  keys.map((steps) =>
    h.span
      .class("lf-preview-keys")
      .children(steps.map((key) => h.kbd.class("lf-key-badge").children(key))),
  );

/** The face every preview wears (styles/components/preview.css): its name with its key
 *  chips, then each line of detail. */
export const tooltipFace = <Msg, R = never>(
  h: Html.H<Msg>,
  {
    name,
    detail = [],
    face,
    keys = [],
  }: TooltipWords<Msg, R> & {
    face?: View.Input<Msg, R> | undefined;
    keys?: TooltipKeys | undefined;
  },
): View.Children<Msg, R> => [
  name || keys.length
    ? h.span
        .class("lf-preview-name")
        .attr("part", "lf-preview-name")
        .children(
          h.span.class("lf-preview-word").children(name),
          keyChips(h, keys),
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
 *  rest). It carries the name of the keyboard's place for tooltips, so its Escape comes
 *  first in a modal it stands within (dom/keyboard/key-location.js, `KEY_SCOPE`). */
const BOX = "padding:0;border:0;background:none;overflow:visible";
const tooltipBox = <Msg>(h: Html.H<Msg>) =>
  h.div
    .class("lf-ui lf-preview")
    .attr("data-lf-runtime", "")
    .attr("data-lf-key-scope", "hint")
    .attr("style", BOX);

const Control = Renderer.ref<any>("Tooltip.control");
const ControlTooltipMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Read: { keys: Keys, cut: InlineSchema, turn: Schema.Number },
  PutAway: { below: Schema.Number },
});

// Whether the page lets a tooltip open on `target`, as `TooltipReading` answers; a
// document that provides no reading refuses none.
const opensAt = (target: Element) =>
  Effect.gen(function* () {
    const reading = yield* Effect.serviceOption(TooltipReading);
    return (
      Option.isNone(reading) ||
      (yield* Effect.promise(() => reading.value.opens(target)))
    );
  });

/** Asks the page whether the tooltip may open, and opens it in the answer, so one refused
 *  shows for no frame. */
const ReadControl = Command.make("Tooltip.readControl", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const control = Option.getOrNull(yield* refs.lookup(Control));
    if (!control) return Component.noop;
    const reading = yield* Effect.serviceOption(TooltipReading);
    const cut = cutInline(control);
    if (Option.isNone(reading))
      return ControlTooltipMessage.Read({ keys: [], cut, turn: nextTurn() });
    const opens = yield* Effect.promise(() => reading.value.opens(control));
    return opens
      ? ControlTooltipMessage.Read({
          keys: reading.value.keys(control),
          cut,
          turn: nextTurn(),
        })
      : Component.noop;
  }),
);

// Opens the tooltip of a control as the pointer rests on its parent, which the control
// stands for, unless what the control opens stands open already or the page refuses the
// rest, as it does a pointer the user left still (`TooltipReading`), and puts it away as
// the pointer presses the parent or leaves it, given time to cross onto the tooltip,
// whose box stands in the parent, so the two are one area to point at.
const RestOnParent = Mount.makeStream("Tooltip.restOnParent", {}, (control: Element) =>
  listenEvents<Element | null>((send, signal) => {
    const parent = control.parentElement;
    if (!parent) return;
    const rests = () => {
      if (control.getAttribute("aria-expanded") !== "true") send(parent);
    };
    hearRest(parent, { rests, left: () => send(null) }, signal);
  }).pipe(
    Stream.mapEffect((parent) =>
      Effect.gen(function* () {
        if (!parent) return ControlTooltipMessage.RequestedClose();
        return (yield* opensAt(parent))
          ? ControlTooltipMessage.Read({ keys: [], cut: "", turn: nextTurn() })
          : undefined;
      }),
    ),
    Stream.filter((message) => message !== undefined),
  ),
);

const ControlTooltipProps = Schema.Struct({
  side: Schema.optional(Positioning.Side),
  forParent: Schema.Boolean,
  // Whether it says more than the control's name, so a listener hears it too.
  describes: Schema.Boolean,
  // Whether it has words or keys to say beside the words its control cuts and the keys
  // the page reads for it, which its view's words decide as they change.
  says: Schema.Boolean,
  disabled: Schema.Boolean,
});
// The keys the opened tooltip shows, the words its control cuts and its turn, or null
// while it is closed.
const ControlTooltipModel = Schema.Struct({
  shown: Schema.NullOr(
    Schema.Struct({ keys: Keys, cut: InlineSchema, turn: Schema.Number }),
  ),
});
// Whether the tooltip stands: opened, held open by the kit (not `disabled`), and with
// something to say now. One whose view's words go while it is open, as a grip's do while
// its card is held, stands nowhere until they come back, so it shows no empty box and
// takes no Escape.
const stands = (
  { shown }: typeof ControlTooltipModel.Type,
  { says, disabled }: typeof ControlTooltipProps.Type,
) => shown !== null && !disabled && (says || shown.cut !== "" || shown.keys.length > 0);

const ControlTooltip = Html.component({
  name: "leaf/ControlTooltip",
  props: ControlTooltipProps,
  model: ControlTooltipModel,
  message: ControlTooltipMessage,
  reads: {
    putAway: {
      provider: StandingTooltips,
      optional: true,
      report: (model, props) => (stands(model, props) && model.shown?.turn) || 0,
      onChange: (below) => ControlTooltipMessage.PutAway({ below }),
    },
  },
  restore: false,
}).make({
  init: () => ({ shown: null }),
  update: {
    RequestedOpen: ($) => $.run(ReadControl.make()),
    RequestedClose: ($) => ($.model.shown ? $.evolve({ shown: null }) : $),
    Read: ($, { keys, cut, turn }) => $.evolve({ shown: { keys, cut, turn } }),
    PutAway: ($, { below }) =>
      $.model.shown && $.model.shown.turn < below ? $.evolve({ shown: null }) : $,
  },
  parts: (p, model) => {
    const open = stands(model, p.props);
    return p.child(Tooltip, {
      props: {
        open,
        sideOffset: TOOLTIP_GAP,
        ...(p.props.side && { side: p.props.side }),
        describesTrigger: open && p.props.describes,
        disabled: p.props.disabled,
        // A held-closed tooltip has nothing for a press to close, so its trigger takes
        // no press: the host gives a press to the innermost element that handles it,
        // and the control's parent may be the one that should hear it.
        closeOnClick: !p.props.disabled,
      },
      onEmit: (event) => event,
      parts: (tooltip) => ({
        ...tooltip,
        keys: model.shown?.keys ?? [],
        cut: model.shown?.cut ?? "",
        trigger: p.part(tooltip.trigger, (b) =>
          p.props.forParent ? b.ref(Control).onMount(RestOnParent({})) : b.ref(Control),
        ),
      }),
    });
  },
});

type Described = { readonly elementAttrs: Readonly<Record<string, string>> };
/** What a view says of a control's tooltip: its `key` among the tooltips the view draws,
 *  as any child's, and the `side` it stands on first, where the kit's own would cover
 *  what the user reaches for next, as a row's next row in a column. `forParent` opens it
 *  as the pointer rests anywhere on the control's parent, which the control stands for,
 *  as a phrase stands for its explanation. `keys` are the chips it shows, as Send names
 *  one of the keys that send; with none, it shows the keys the page's reading gives the
 *  control as it opens. `face` is a component that draws the whole face with
 *  `tooltipFace`, reading what it says only while the tooltip stands; and
 *  `disabled`, as the kit's, holds it closed, as while what it says stands beside it
 *  already, and leaves a press on the control to whatever else hears it. */
export type TooltipOptions<Msg, R = never> = TooltipWords<Msg, R> & {
  key?: string | undefined;
  side?: Positioning.Side | undefined;
  forParent?: boolean | undefined;
  keys?: TooltipKeys | undefined;
  face?: View.Input<Msg, R> | undefined;
  disabled?: boolean | undefined;
};
/** `control`, a button or a link, with a tooltip saying `name`, or the words its own box
 *  cuts, with the keys that press it, then each line of `detail`, which describe it to a
 *  listener too unless it names its own description. One with nothing to say draws none. */
export const tooltip = <Msg, B extends View.PartTarget<"button" | "a">, R = never>(
  h: Html.H<Msg>,
  control: B,
  {
    key = "",
    side,
    forParent = false,
    face,
    keys = [],
    disabled = false,
    ...words
  }: TooltipOptions<Msg, R>,
) =>
  ControlTooltip(h, {
    key,
    props: {
      ...(side && { side }),
      forParent,
      disabled,
      describes:
        Boolean(face || words.detail?.some(Boolean)) &&
        !Object.hasOwn((control as B & Described).elementAttrs, "aria-describedby"),
      says: Boolean(words.name || face || words.detail?.some(Boolean) || keys.length),
    },
    view: (tip) => {
      const chips = [
        ...new Map(
          [...(keys.length ? keys : tip.keys)].map((steps) => [steps.join(" "), steps]),
        ).values(),
      ];
      const name = words.name || drawInline(h, tip.cut);
      return contents(h, [
        tip.trigger(control),
        tip.open
          ? tip
              .positioner(tooltipBox(h))
              .children(
                tip
                  .popup(h.div.class("lf-preview-face"))
                  .children(tooltipFace(h, { ...words, name, face, keys: chips })),
              )
          : null,
      ]);
    },
  });

const PlacedTooltipEvents = UiSchema.TaggedEnum({ Dismissed: {} });
const PlacedTooltipMessage = UiSchema.TaggedEnum({
  PutAway: { below: Schema.Number },
  ReadKeys: { keys: Keys },
});
const CommentKeys = Subscription.make("comment-keys", null, () =>
  Stream.unwrap(
    Effect.map(
      Effect.serviceOption(TooltipReading),
      Option.match({
        onNone: () => Stream.empty,
        onSome: ({ commentKeys }) =>
          Stream.map(commentKeys, (keys) => PlacedTooltipMessage.ReadKeys({ keys })),
      }),
    ),
  ),
);
// Its turn, which it takes as its drawer draws it, and the keys that comment now.
const PlacedTooltip = Html.component({
  name: "leaf/PlacedTooltip",
  props: Schema.Struct({
    at: Schema.Union([Schema.String, Positioning.Rect]),
    side: Schema.optional(Positioning.Side),
    hoverable: Schema.optional(Schema.Boolean),
    comments: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ turn: Schema.Number, keys: Keys }),
  message: PlacedTooltipMessage,
  events: PlacedTooltipEvents,
  reads: {
    putAway: {
      provider: StandingTooltips,
      optional: true,
      report: ({ turn }) => turn,
      onChange: (below) => PlacedTooltipMessage.PutAway({ below }),
    },
  },
  slots: ["face"],
  restore: false,
}).make({
  init: () => ({ turn: nextTurn(), keys: [] }),
  subscriptions: ({ props }) => (props.comments ? [CommentKeys] : []),
  update: {
    PutAway: ($, { below }) =>
      $.model.turn < below ? $.emit(PlacedTooltipEvents.Dismissed()) : $,
    ReadKeys: ($, { keys }) => $.evolve({ keys }),
  },
  view: (h, { keys }) => {
    const { at, side = "top", hoverable = false, comments = false } = h.props;
    return (
      tooltipBox(h)
        // The age draws its tooltip in a shadow root of its own, which the sheet reaches by
        // part alone (preview.css, `::part(lf-preview)`).
        .attr("part", "lf-preview")
        .attr("data-lf-placed", hoverable ? undefined : "")
        .popover("manual", true)
        .attr("style", `${BOX};${Positioning.positionerStyle("fixed")}`)
        .onMount(
          Positioning.TrackPosition(
            Positioning.trackArgs(
              { sideOffset: TOOLTIP_GAP, positionMethod: "fixed" },
              typeof at === "string"
                ? { side, anchorSelector: at }
                : { side, anchorSelector: ":root", anchorRect: at },
            ),
          ).pipe(Mount.map(() => Component.noop)),
        )
        .children(
          h.div
            .class("lf-preview-face")
            .attr("part", "lf-preview-face")
            .children(
              h.slots.face,
              comments && keys.length
                ? h.span
                    .class("lf-preview-comment")
                    .children("Comment", keyChips(h, keys))
                : null,
            ),
        )
    );
  },
});

/** A tooltip at `at`, an element of the view's tree by its selector, which it follows, or
 *  a box in the window, for as long as the view draws it. It stands on the kit's own
 *  side, above, unless `side` names another, as `tooltip`'s does. It takes no pointer
 *  unless it is `hoverable`, as one a control opens is, which the pointer can move onto
 *  while its drawer keeps it. One that `comments` ends with the key that comments on
 *  what it is about, where the page shows keys. `dismissed` is the message its drawer hears as Escape, a
 *  press or another tooltip opening under its root puts it away (`StandingTooltips`). */
export const placedTip = <Msg, R = never>(
  h: Html.H<Msg>,
  {
    at,
    side,
    hoverable,
    comments,
    dismissed,
    ...words
  }: TooltipWords<Msg, R> & {
    at: string | Positioning.Rect;
    side?: Positioning.Side | undefined;
    hoverable?: boolean | undefined;
    comments?: boolean | undefined;
    dismissed: Msg;
  },
): View.Child<Msg, NoInfer<R>> =>
  PlacedTooltip(h, {
    props: {
      at,
      ...(side && { side }),
      ...(hoverable && { hoverable }),
      ...(comments && { comments }),
    },
    onEmit: { Dismissed: () => dismissed },
    slots: { face: tooltipFace(h, words) },
  });
