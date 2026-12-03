/* The plan names its hierarchy as one group, and wires the authored overview's Show
 * latest button, which stands outside the plan, to the workers and worktrees inside
 * it: the button is enabled while one of them holds a newer reading back, and a press
 * asks each to release its own. The plan finds the button by the overview's address
 * each time it acts, and sets the button's `disabled` again after each in-place
 * revision (`lf-page-interface`), since a revision can replace the overview with one
 * at the same address, which moves no prop. */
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
import { defineWidget } from "/runtime/effect-widget.js";
import { elementById, readAtom } from "/runtime/widget-api.js";
import { keeps } from "/runtime/lib/keeps.js";

const Props = Schema.Struct({
  label: Schema.String,
  // The overview's address, once it holds a Show latest button.
  overview: Schema.NullOr(Schema.String),
});

/** The Show latest button in the region `overview` names, or null.
 * @param {Element} host @param {string | null} overview */
const buttonOf = (host, overview) => {
  const button = elementById(readAtom, overview, host)?.querySelector(".atlas-refresh");
  return button instanceof HTMLElement ? button : null;
};

// The marker the view draws, from which the Command finds the plan.
const Marker = Html.ref("AtlasPlan.marker", "span");

const Message = UiSchema.TaggedEnum({
  PressedLatest: {},
});

export const ShowAtlasChildren = Command.make("ShowAtlasChildren", { args: {} }, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const host = Option.getOrNull(yield* refs.lookup(Marker))?.closest("lf-atlas-plan");
    for (const child of host?.querySelectorAll("lf-atlas-worker, lf-atlas-tree") ?? [])
      child.dispatchEvent(new Event("atlas-show-latest"));
    return Component.noop;
  }),
);

const WatchLatest = Mount.makeStream(
  "WatchAtlasLatest",
  { args: Props.fields },
  (marker, _args, changes) => {
    const host = /** @type {HTMLElement} */ (marker.closest("lf-atlas-plan"));
    const writes = Stream.zipLatestWith(
      changes.pipe(
        Stream.tap(({ label }) =>
          Effect.sync(() => {
            keeps(host, "role", "group");
            keeps(host, "aria-label", label);
          }),
        ),
      ),
      Stream.merge(
        Stream.fromEventListener(host, "atlas-reading"),
        Stream.fromEventListener(document, "lf-page-interface"),
      ).pipe(Stream.prepend([undefined])),
      ({ overview }) =>
        buttonOf(host, overview)?.toggleAttribute(
          "disabled",
          !host.querySelector("[data-atlas-pending]"),
        ),
    ).pipe(Stream.drain);
    const presses = changes.pipe(
      Stream.map(({ overview }) => overview),
      Stream.changesWith((a, b) => a === b),
      Stream.switchMap((overview) =>
        overview === null
          ? Stream.empty
          : Stream.fromEventListener(document, "click").pipe(
              Stream.filter(
                (event) =>
                  event.target instanceof Node &&
                  Boolean(buttonOf(host, overview)?.contains(event.target)),
              ),
              Stream.as(Message.PressedLatest()),
            ),
      ),
    );
    return Stream.merge(writes, presses);
  },
);

export const AtlasPlan = Html.component({
  name: "AtlasPlan",
  props: Props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    PressedLatest: ($) => $.run(ShowAtlasChildren.make({})),
  },
  view: (h) => h.span.ref(Marker).attr("hidden", "").onMount(WatchLatest(h.props)),
});

defineWidget("lf-atlas-plan", AtlasPlan, {
  inputs: (host, { get }) => {
    const overview = host.getAttribute("overview");
    const button = elementById(get, overview, host)?.querySelector(".atlas-refresh");
    return {
      label: host.getAttribute("label") ?? "Plan",
      overview: button instanceof HTMLElement ? overview : null,
    };
  },
});
