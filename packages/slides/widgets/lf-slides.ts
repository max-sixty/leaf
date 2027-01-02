/* lf-slides: a talk's slides, one on screen at a time. Each slide is an authored
 * `<section>`, a member of the widget's view (`views`), so Leaf opens the right one for a
 * link, a thread or a question's Show, and prints them all.
 *
 * The Model holds the slide shown by its Source `key`, which a revision keeps, so the
 * user stays on their slide when slides move and goes on to the next when theirs is cut
 * (lib/held-member.js).
 *
 * A slide that isn't shown is laid out, out of sight, until the page has presented with
 * it, and only then hidden. A chart draws once it has a box on screen, so one on a slide
 * that was never laid out would print blank.
 *
 * Present puts the widget's own element in full screen, which leaves out Leaf's panel
 * and margin, since they stand outside it. The stylesheet scales a slide to its room. */
import {
  Command,
  Component,
  Effect,
  Html,
  ListNavigation,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  afterPresentation,
  Focus,
  renderHost,
  renderSource,
  viewsOf,
  type WidgetComponent,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { heldMember } from "/runtime/lib/held-member.js";
import { isViewElement, viewChildren } from "/runtime/lib/source-nodes.js";

const Msg = UiSchema.TaggedEnum({
  Stepped: { by: Schema.Literals([-1, 1]) },
  Revealed: { at: Schema.Number },
  Revised: { before: Schema.Array(Schema.String) },
  Pressed: {},
  Presenting: { on: Schema.Boolean },
  Laid: { keys: Schema.Array(Schema.String) },
});
type Msg = typeof Msg.Type;

const Root = Renderer.ref<HTMLElement>("Slides.root");
const root = Effect.gen(function* () {
  return Option.getOrNull(yield* (yield* Renderer.Refs).lookup(Root));
});

const Show = Command.make("ShowSlide", { args: { at: Schema.Number } }, ({ at }) =>
  Effect.gen(function* () {
    const host = yield* root;
    if (host) yield* viewsOf(host).show(viewsOf(host).members[at] ?? null);
    return Component.noop;
  }),
);

// Waits for what the slides hold to draw (`aria-busy`). A widget that has just arrived
// says it is busy by the second frame.
const LayOut = Command.make(
  "LayOutSlides",
  { args: { keys: Schema.Array(Schema.String) } },
  ({ keys }) =>
    Effect.gen(function* () {
      const host = yield* root;
      yield* Effect.promise(() =>
        afterPresentation(async () => {
          const frame = () => new Promise(requestAnimationFrame);
          await frame();
          do await frame();
          while (host?.querySelector('[aria-busy="true"]'));
        }),
      );
      return Msg.Laid({ keys });
    }),
);

// Focus goes to the slides before the button that had it is hidden, so that the keys work.
const Present = Command.make("PresentSlides", {}, () =>
  Effect.gen(function* () {
    const host = yield* root;
    if (host) {
      Focus.to(host, "move");
      yield* Effect.promise(() => host.requestFullscreen().catch(() => undefined));
    }
    return Component.noop;
  }),
);

const Watch = Mount.makeStream("WatchSlides", {}, (host: HTMLElement) =>
  Stream.merge(
    viewsOf(host).reveals.pipe(
      Stream.map((slide) => Msg.Revealed({ at: viewsOf(host).members.indexOf(slide) })),
    ),
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        host.addEventListener(
          "fullscreenchange",
          () =>
            Queue.offerUnsafe(
              queue,
              Msg.Presenting({ on: document.fullscreenElement === host }),
            ),
          { signal },
        );
        // Leaf's own keys, such as the one that starts a comment, would open what full
        // screen hides.
        host.addEventListener(
          "keydown",
          (event) => {
            if (
              document.fullscreenElement === host &&
              event.target === host &&
              /^\S$/u.test(event.key)
            )
              event.preventDefault();
          },
          { signal },
        );
      }),
    ),
  ),
);

export const Slides = Html.component({
  name: "Slides",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    shown: Schema.NullOr(Schema.String),
    presenting: Schema.Boolean,
    /** The slides that have been laid out, by key. */
    laid: Schema.Array(Schema.String),
  }),
  message: Msg,
}).make({
  init: ($) => {
    const slides = viewChildren($.props.children);
    const at = Math.max(
      0,
      slides.findIndex(({ attrs }) => attrs.id && attrs.id === $.props.activeView),
    );
    return $.set({ shown: slides[at]?.key ?? null, presenting: false, laid: [] }).run(
      Show.make({ at }),
      LayOut.make({ keys: slides.map(({ key }) => key) }),
    );
  },
  onPropsChange: (props, previous) =>
    props.children === previous.children
      ? undefined
      : Msg.Revised({ before: viewChildren(previous.children).map(({ key }) => key) }),
  update: {
    Stepped: ($, { by }) => {
      const keys = viewChildren($.props.children).map(({ key }) => key);
      const from = keys.indexOf($.model.shown ?? "");
      const at = ListNavigation.step(from, keys.length - 1, by, "none");
      return at === from
        ? $.model
        : $.evolve({ shown: keys[at] ?? null }).run(Show.make({ at }));
    },
    Revealed: ($, { at }) =>
      $.evolve({ shown: viewChildren($.props.children)[at]?.key ?? $.model.shown }),
    Revised: ($, { before }) => {
      const keys = viewChildren($.props.children).map(({ key }) => key);
      const shown = heldMember($.model.shown, before, keys) ?? keys[0] ?? null;
      return $.evolve({ shown }).run(
        ...(shown === $.model.shown
          ? []
          : [Show.make({ at: keys.indexOf(shown ?? "") })]),
        ...(keys.every((key) => $.model.laid.includes(key))
          ? []
          : [LayOut.make({ keys })]),
      );
    },
    Pressed: ($) => $.run(Present.make()),
    Presenting: ($, { on }) => $.evolve({ presenting: on }),
    Laid: ($, { keys }) => $.evolve({ laid: [...keys] }),
  },
  view: (h, { shown, presenting, laid }) => {
    const slides = viewChildren(h.props.children);
    const at = slides.findIndex(({ key }) => key === shown);
    const live = !h.props.readonly;
    const steps = [
      {
        id: "slides.back",
        title: "Back",
        action: "previous",
        by: -1,
        keys: ["ArrowLeft", ...(presenting ? ["ArrowUp", "PageUp"] : [])],
        when: live && at > 0,
      },
      {
        id: "slides.next",
        title: "Next",
        action: "next",
        by: 1,
        keys: ["ArrowRight", ...(presenting ? ["ArrowDown", "PageDown", " "] : [])],
        when: live && at < slides.length - 1,
      },
    ] as const;
    const rows = steps.map(({ id, title, keys, when, by }) => ({
      id,
      title,
      keys: [...keys],
      when,
      message: Msg.Stepped({ by }),
    }));
    return withKeys(h, { title: "In the slides", at: "host", rows }, (keys) =>
      renderHost(h, (host) =>
        host
          .ref(Root)
          .attr("tabindex", "-1")
          .onMount(Watch())
          .children(
            h.div.attrs(offerAttributes("div", "lf-slides-bar")).children(
              steps.map(({ id, title, action, when, by }) =>
                actionPress(h, "symbol", "", title, { action, key: id }, (press) => {
                  const keyed = keys.control(press, id);
                  return when
                    ? keyed.on("click", Msg.Stepped({ by }))
                    : keyed.attr("aria-disabled", "true");
                }),
              ),
              h.span.attr("role", "status").children(`${at + 1} of ${slides.length}`),
              live &&
                document.fullscreenEnabled &&
                actionPress(h, "word", "", undefined, { key: "present" }, (press) =>
                  press.on("click", Msg.Pressed()).children("Present"),
                ),
            ),
            (h.props.children ?? []).map((child) =>
              isViewElement(child)
                ? renderSource(h, child, {
                    attrs: {
                      hidden:
                        child.key !== shown && laid.includes(child.key)
                          ? ""
                          : undefined,
                      inert: child.key !== shown ? "" : undefined,
                    },
                  })
                : renderSource(h, child),
            ),
          ),
      ),
    );
  },
});

export default Slides satisfies WidgetComponent;
