/* The clock time behind an age or a time, as the tooltip of the element that shows it
   (lib/tooltip.js, the one face): resting the pointer on it, or a step onto it, as Go-to
   makes to an age (panel/page-keys/go-to-targets.ts, `pageAges`), shows when it was.

   The kit's tooltip stands on a button or a link alone, and a time is neither, so this
   hears the aim with `aims` and places the face as a widget does for a place of its own.
   An `<lf-age>` draws in a shadow root of its own, while the user points at and stands
   on the element, so there the aim is heard on the root's host. */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { contents } from "../lib/effect-helpers.js";
import { aims, placedTip } from "../lib/tooltip.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import { clockTime } from "../lib/clock-time.js";
import { Said } from "./clock.js";

const ClockMessage = UiSchema.TaggedEnum({ Opened: {}, Left: {} });
// The element the user points at: `node`, or the host whose shadow root it stands in.
const aimedAt = (node: Element) => {
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : node;
};
/** Hears the aim on the time, and describes it by `says` to a listener while that shows. */
const ObserveHoverFocus = Mount.makeStream(
  "ClockTooltip.observeHoverFocus",
  { args: { says: Schema.NullOr(Schema.String) } },
  (node: Element, _args, changes) => {
    const at = aimedAt(node);
    return Stream.merge(
      aims(at).pipe(
        Stream.map((aim) => (aim ? ClockMessage.Opened() : ClockMessage.Left())),
      ),
      Stream.drain(
        Stream.mapEffect(changes, ({ says }) =>
          Effect.sync(() => setAttrIfChanged(at, "aria-description", says)),
        ),
      ),
    );
  },
);

/** A `<time>` for the moment `datetime` names, its words in the slot, with its tooltip. */
const ClockTime = Html.component({
  name: "leaf/ClockTime",
  props: Schema.Struct({
    datetime: Schema.NullOr(Schema.String),
    className: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ClockMessage,
  slots: ["words"],
  restore: false,
}).make({
  init: () => ({ open: false }),
  update: {
    Opened: ($) => $.evolve({ open: true }),
    Left: ($) => ($.model.open ? $.evolve({ open: false }) : $),
  },
  view: (h, { open }) => {
    const { datetime, className } = h.props;
    const says = open ? clockTime(datetime) : "";
    const id = h.id("time");
    return contents(h, [
      h.time
        .class(className)
        .attr("datetime", datetime ?? undefined)
        .attr("dir", "auto")
        .attr("data-lf-clock", id)
        .onMount(ObserveHoverFocus({ says: says || null }))
        .children(h.slots.words),
      says
        ? placedTip(h, {
            at: `[data-lf-clock="${id}"]`,
            name: says,
            dismissed: ClockMessage.Left(),
          })
        : null,
    ]);
  },
});

/** When a moment was said (`state/clock.js`, `Said`). Reads only its own atom so a
 *  clock tick redraws only the timestamps whose words changed. With `tooltip: false`,
 *  renders a plain `<time>` for rows whose enclosing button owns the tooltip. */
export const SaidTime = Html.component({
  name: "SaidTime",
  props: Schema.Struct({
    ts: Schema.String,
    className: Schema.optional(Schema.String),
    tooltip: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    said: { provider: Said, select: (_model: null, props: { ts: string }) => props.ts },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { day, time } = h.reads.said;
    const words = [...(day ? [h.span.children(day), " "] : []), h.span.children(time)];
    if (h.props.tooltip === false) {
      return h.time
        .class(h.props.className)
        .attr("datetime", h.props.ts)
        .attr("dir", "auto")
        .children(words);
    }
    return clockTooltip(h, {
      datetime: h.props.ts,
      className: h.props.className,
      words,
    });
  },
});

/** `words` as the time `datetime` names, whose tooltip says the clock time. */
export const clockTooltip = <Msg, const W extends View.Input<Msg, unknown>>(
  h: Html.H<Msg>,
  {
    key = "",
    words,
    ...props
  }: {
    key?: string | undefined;
    datetime: string | null;
    className?: string | undefined;
    words: W;
  },
) => ClockTime(h, { key, props, slots: { words } });
