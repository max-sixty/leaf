/* Compiled from drift.ts by build/typescript.mjs; edit that file. */ /* A moving widget for readiness and covered-word checks.
 * Its offset is authoritative; deep stages animated words in a shadow root, and
 * bare deliberately omits their element so the page must refuse presentation. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { motion, mountShadowRoot } from "/runtime/widget-api.js";

const DriftMount = Mount.make(
  "test/Drift",
  {
    args: {
      offset: Schema.String,
      deep: Schema.Boolean,
      bare: Schema.Boolean,
    },
  },
  (host             , initial, changes) =>
    Effect.suspend(() => {
      let current = initial.offset;
      if (initial.deep) {
        // `deep` renders the same words from inside the widget's own root, and moves
        // them there: an animation a document-level reading cannot see.
        if (initial.bare) {
          // `bare` stages the words with no element over them — the page refuses that,
          // and the refusal is what one of the tests reads. `drawSource` sets each run
          // of the page's text in its own element, so the run is staged as its text.
          mountShadowRoot(
            host,
            [...host.childNodes].map((child) =>
              child instanceof HTMLElement && child.dataset.lfAuthored === "text"
                ? document.createTextNode(child.textContent ?? "")
                : child,
            ),
          );
        } else {
          const held = document.createElement("div");
          held.append(...host.childNodes);
          mountShadowRoot(host, [held]);
          held.animate([{ transform: "translateY(120px)" }, { transform: "none" }], {
            duration: 30000,
          });
        }
      }
      // The view places the widget at its new offset; the motion eases it there.
      return Stream.runForEach(Stream.drop(changes, 1), ({ offset }) =>
        Effect.sync(() => {
          if (offset === current) return;
          const from = current;
          current = offset;
          // Held at the old offset for nine tenths of the run, so the words are over
          // their neighbour's for as long as the motion lasts. A move that eased the
          // whole way would leave a last fifth of a second in which a reading taken
          // then happened to be clean, and the test would be measuring when the gate
          // looked rather than whether it waited.
          motion(
            host,
            [
              { transform: `translateY(${from}px)` },
              { transform: `translateY(${from}px)`, offset: 0.9 },
              { transform: "none" },
            ],
            1200,
          );
        }),
      ).pipe(Effect.as(Component.noop));
    }),
);

const Drift = Html.component({
  name: "Drift",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const offset = String(h.props.state?.settle?.value ?? attrs.offset ?? "0");
    const deep = Object.hasOwn(attrs, "deep");
    const bare = Object.hasOwn(attrs, "bare");
    // A bare stage stands unmoved; every other drift stands at its offset.
    return drawRoot(h, (root) =>
      (deep && bare ? root : root.style({ transform: `translateY(${offset}px)` }))
        .onMount(DriftMount({ offset, deep, bare }))
        .children(drawSource(h, h.props.children ?? [])),
    );
  },
});

export default defineWidget("lf-drift", Drift);
