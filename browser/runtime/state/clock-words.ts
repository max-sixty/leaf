/* The clock time behind an age or a time, as the tooltip of the element that shows it
   (lib/tooltip.js, the one face): resting the pointer on it, or a step onto it, as Go-to
   makes to an age (panel/page-keys/go-to-sequence.js, `pageAges`), shows when it was.

   The kit's tooltip stands on a button or a link alone, and a time is neither, so this
   hears the aim itself and places the face as a widget does for a place of its own.
   An `<lf-age>` draws in a shadow root of its own, while the user points at and stands
   on the element, so there the aim is heard on the root's host. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { contents, listenEvents } from "../lib/effect-helpers.js";
import { hearRest, placedTip, TooltipReading } from "../lib/tooltip.js";
import { keeps } from "../lib/keeps.js";
import { clockTime } from "../lib/clock-time.js";

const ClockMessage = UiSchema.TaggedEnum({ Focused: {}, Opened: {}, Left: {} });
const Time = Html.ref("ClockWords.time", "time");
// The element the user points at: `node`, or the host whose shadow root it stands in.
const aimedAt = (node: Element) => {
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : node;
};
const ReadStep = Command.make("ClockWords.readStep", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const node = Option.getOrNull(yield* refs.lookup(Time));
    if (!node) return Component.noop;
    // Focus a Tab, or Go-to standing in for one, put on the time shows it.
    const reading = yield* Effect.serviceOption(TooltipReading);
    const opens =
      Option.isNone(reading) ||
      (yield* Effect.promise(() => reading.value.opens(aimedAt(node))));
    return opens ? ClockMessage.Opened() : Component.noop;
  }),
);
/** Hears the aim on the time, and describes it by `says` to a listener while that shows. */
const HearAim = Mount.makeStream(
  "ClockWords.hearAim",
  { args: { says: Schema.NullOr(Schema.String) } },
  (node: Element, _args, changes) => {
    const at = aimedAt(node);
    return Stream.merge(
      listenEvents<typeof ClockMessage.Type>((send, signal) => {
        const left = () => send(ClockMessage.Left());
        hearRest(at, { rests: () => send(ClockMessage.Opened()), left }, signal);
        at.addEventListener("focus", () => send(ClockMessage.Focused()), { signal });
        at.addEventListener("blur", left, { signal });
      }),
      Stream.drain(
        Stream.mapEffect(changes, ({ says }) =>
          Effect.sync(() => keeps(at, "aria-description", says)),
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
    Focused: ($) => $.run(ReadStep.make()),
    Opened: ($) => $.evolve({ open: true }),
    Left: ($) => ($.model.open ? $.evolve({ open: false }) : $),
  },
  view: (h, { open }) => {
    const { datetime, className } = h.props;
    const says = open ? clockTime(datetime) : "";
    const id = h.id("time");
    return contents(h, [
      h.time
        .ref(Time)
        .class(className)
        .attr("datetime", datetime ?? undefined)
        .attr("data-lf-clock", id)
        .onMount(HearAim({ says: says || null }))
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

/** `words` as the time `datetime` names, whose tooltip says the clock time. */
export const clockWords = <Msg>(
  h: Html.H<Msg>,
  {
    key = "",
    words,
    ...props
  }: {
    key?: string | undefined;
    datetime: string | null;
    className?: string | undefined;
    words: View.Input<Msg>;
  },
) => ClockTime(h, { key, props, slots: { words } });
