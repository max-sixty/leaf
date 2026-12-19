/* Compiled from failing-clock-probe.ts by build/typescript.mjs; edit that file. */ /* A widget reading a Clock-derived atom whose selector throws while
 * `window.__clockFail` is set, as on the server clock calibration after it. */
import { Atom, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import { Clock, defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const FailingClock = UiAtom.share(
  Atom.make((get) => {
    const now = get(Clock.atom);
    if ("__clockFail" in window && window.__clockFail)
      throw new Error("clock selector threw on calibration");
    return now;
  }),
  { name: "FailingClock" },
);

const Probe = Html.component({
  name: "FailingClockProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: { now: FailingClock },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.span.children(String(h.reads.now)))),
});

export default defineWidget("lf-failing-clock-probe", Probe);
