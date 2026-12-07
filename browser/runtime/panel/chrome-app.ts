/* The single top-level Effect UI root for Leaf's foreground chrome (`:root > .lf-chrome
   > .lf-foreground`), sharing the document's `AtomRegistry` (`readings/effect-root.ts`).

   `ChromeApp` renders `<leaf-floating-panel>` directly as an Effect UI element wrapping
   `FloatingPanelView`, retiring the empty `FloatingPanel extends HTMLElement` custom
   element and standalone panel root. Additional chrome surfaces fold into this root as
   Stage 2 expands. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { mountChrome } from "../readings/effect-root.js";
import {
  FloatingPanelEvents,
  FloatingPanelProps,
  FloatingPanelView,
} from "./panel-view.js";

export type ChromeAppProps = {
  readonly panel: FloatingPanelProps | null;
};

const ChromeAppPropsSchema = Schema.Struct({
  panel: Schema.NullOr(FloatingPanelProps),
});

const ChromeAppEvents = UiSchema.TaggedEnum({
  PanelEvent: { event: FloatingPanelEvents },
});
type ChromeAppEvents = (typeof ChromeAppEvents)["Type"];

const ChromeAppMessage = UiSchema.TaggedEnum({
  PanelEvent: { event: FloatingPanelEvents },
});

const ChromeApp = Html.component({
  name: "ChromeApp",
  props: ChromeAppPropsSchema,
  model: Schema.Null,
  message: ChromeAppMessage,
  events: ChromeAppEvents,
}).make({
  init: () => null,
  update: {
    PanelEvent: ($, { event }) => $.emit(ChromeAppEvents.PanelEvent({ event })),
  },
  view: (h) =>
    h.div
      .class("lf-chrome-app")
      .style({ display: "contents" })
      .children(
        h.props.panel
          ? h
              .el("leaf-floating-panel")
              .key("floating-panel")
              .attrs({
                class: "lf-ui lf-floating-panel",
                part: "panel",
                role: "region",
                "aria-label": "Leaf",
              })
              .children(
                FloatingPanelView(h, {
                  key: "panel",
                  props: h.props.panel,
                  onEmit: (event) => ChromeAppMessage.PanelEvent({ event }),
                }),
              )
          : null,
      ),
});

/** Mount the single foreground `ChromeApp` root inside an isolated `display: contents`
 *  wrapper owned by the caller. `beforeMount` runs on the container before `mountChrome`
 *  installs Effect UI's delegated capture listeners so capture guards (such as
 *  `runOfClicks`) run ahead of view handlers. */
export function mountChromeApp(
  initial: ChromeAppProps,
  {
    beforeMount,
    onPanelEvent,
    latest,
  }: {
    beforeMount?: (container: HTMLElement) => void;
    onPanelEvent?: (event: FloatingPanelEvents) => void;
    latest?: () => void;
  } = {},
) {
  const container = document.createElement("div");
  container.className = "lf-chrome-app-root";
  container.style.display = "contents";
  beforeMount?.(container);
  const view = mountChrome(ChromeApp, container, {
    ...(onPanelEvent && {
      onEmit: (event: ChromeAppEvents) => {
        if (event._tag === "PanelEvent") onPanelEvent(event.event);
      },
    }),
    ...(latest && { latest }),
  });
  void view.draw(initial);
  const panelHost = container.querySelector<HTMLElement>("leaf-floating-panel");
  if (!panelHost) throw new Error("ChromeApp failed to mount leaf-floating-panel");
  return {
    container,
    panelHost,
    drawPanel: (panel: FloatingPanelProps) => view.draw({ panel }),
    committed: view.committed,
    close: view.close,
  };
}
