/* `<lf-local>`: a page-owned widget whose drawing, delivery and asynchronous
 * preparation a test controls independently, for page and thread-message presentation
 * journeys. Its Choose button records a `choose` action and marks how its delivery went
 * (`data-delivery`), and its `<output>` shows the choice in force. On its element it
 * counts the presses on its buttons (`data-gestures`) and the readings it drew
 * (`data-readings`), and marks the choice it drew (`data-rendered-choice`).
 *
 * The page's script steers it through globals: `__heldLocalPresentations` maps a
 * widget's id to the preparation it says it has under way as it mounts
 * (tests/in_page/widget_preparation.ts, `prepareOnMount`), and `__failLocalRender`
 * makes each drawing throw, counted in `__failedLocalRenders`. With `startup-task`, it
 * says once, as it first mounts, that it has a preparation under way, one already
 * settled (`data-startup-invalidated`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  RecordAction,
  type WidgetState,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { keeps } from "/runtime/lib/keeps.js";

const LocalMessage = UiSchema.TaggedEnum({
  Choose: {},
  Delivered: { outcome: Schema.String },
});

/** The preparation the page's script says widget `id` has under way as it mounts. */
const heldPresentation = (id: string): unknown => {
  const held: unknown = Reflect.get(globalThis, "__heldLocalPresentations");
  return held instanceof Map ? held.get(id) : undefined;
};

const LocalHostSync = Mount.make(
  "test/LocalHostSync",
  { args: { state: Schema.Any, delivery: Schema.String } },
  (node: HTMLElement, initial, changes) =>
    Effect.suspend(() => {
      const host = node.closest("lf-local");
      if (!(host instanceof HTMLElement)) return Effect.succeed(Component.noop);
      keeps(host, "data-page-widget", "ready");
      if (host.hasAttribute("startup-task") && !host.dataset.startupInvalidated) {
        host.dataset.startupInvalidated = "1";
        node.dispatchEvent(new PendingTaskEvent(Promise.resolve()));
      }
      const held = heldPresentation(host.id);
      // Said from inside the widget, the work is its preparation, which holds the page
      // apart from the widget's own drawing.
      if (held instanceof Promise) node.dispatchEvent(new PendingTaskEvent(held));
      const onClick = (event: MouseEvent) => {
        if (event.target instanceof Element && event.target.closest("button")) {
          host.dataset.gestures = String(Number(host.dataset.gestures || 0) + 1);
        }
      };
      node.addEventListener("click", onClick, true);
      let prevState: WidgetState | undefined;
      const sync = ({
        state,
        delivery,
      }: {
        readonly state: WidgetState | undefined;
        readonly delivery: string;
      }) => {
        if (state && state !== prevState) {
          prevState = state;
          keeps(host, "data-rendered-choice", state.choose?.value);
          host.dataset.readings = String(Number(host.dataset.readings || 0) + 1);
        }
        if (delivery) keeps(host, "data-delivery", delivery);
      };
      sync(initial);
      return Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => sync(next)),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            node.removeEventListener("click", onClick, true);
          }),
        ),
        Effect.as(Component.noop),
      );
    }),
);

const LocalWidget = Html.component({
  name: "LocalWidget",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ delivery: Schema.String }),
  message: LocalMessage,
}).make({
  init: () => ({ delivery: "" }),
  update: {
    Choose: ($) =>
      $.evolve({ delivery: "pending" }).run(
        RecordAction.make({ verb: "choose", detail: { value: "chosen" } }).pipe(
          Command.map((outcome) => LocalMessage.Delivered({ outcome })),
        ),
      ),
    Delivered: ($, { outcome }) =>
      $.evolve({
        delivery:
          outcome === "admitted"
            ? "accepted"
            : outcome === "refused"
              ? "refused"
              : $.model.delivery,
      }),
  },
  view: (h, model) => {
    if (Reflect.get(globalThis, "__failLocalRender")) {
      const failed: unknown = Reflect.get(globalThis, "__failedLocalRenders");
      Reflect.set(globalThis, "__failedLocalRenders", Number(failed || 0) + 1);
      throw new Error("deliberate render failure");
    }
    const state = h.props.state;
    const chosen = state?.choose?.value;
    const choice = typeof chosen === "string" ? chosen : (h.props.attrs?.choice ?? "");
    const available = state?.choose?.available ?? true;
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(LocalHostSync({ state, delivery: model.delivery }))
          .children(
            h.button
              .attr("type", "button")
              .attr("disabled", !available ? "" : undefined)
              .on("click", LocalMessage.Choose())
              .children("Choose"),
            h.output.children(choice),
          ),
      ),
    );
  },
});

export default defineWidget("lf-local", LocalWidget);
