// Illustrative source timings and alternatives, not recordings. The optional
// motion package owns playback (`MotionClock`); these drawings are pure views
// of its shared clock and their measured SVG width.
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { renderHost, widgetProps } from "/runtime/leaf.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { MotionClock } from "/widgets/lf-motion.js";

const LEAF_STEM =
  "M5.99 25.01 Q4.74 27.05, 3.64 28.84 A0.72 0.72 0 0 0 4.84 29.63 Q6.04 27.9, 7.59 26.06 Q6.31 26.06, 5.99 25.01 Z";
const LEAF_LOBE_LEFT =
  "M5.61 25.42 C9.4 18.83, 16.27 8.86, 29.4 2.2 C16.5 2.4, 3.4 10.6, 5.8 25.3 Z";
const LEAF_LOBE_RIGHT =
  "M7.29 26.28 C10.3 19.57, 16.43 9.24, 29.4 2.2 C29.35 16.4, 19.9 30.2, 7.4 26.35 Z";
// The text lines, painted in the paper under the leaf rather than cut out of it.
const LEAF_LINES = "M18.82 10.36h6.07M13.4 16.3h9.06M9.35 22.24h3.78";

const clamp = (value) => Math.max(0, Math.min(1, value));

function curve(time, x1, y1, x2, y2) {
  const cubic = (p, a, b) =>
    3 * (1 - p) ** 2 * p * a + 3 * (1 - p) * p ** 2 * b + p ** 3;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 16; iteration += 1) {
    const midpoint = (low + high) / 2;
    if (cubic(midpoint, x1, x2) < time) low = midpoint;
    else high = midpoint;
  }
  return cubic((low + high) / 2, y1, y2);
}

function foldFigure(h, alternative, time, width) {
  const progress =
    time <= 0 ? 0 : time >= 300 ? 1 : curve(time / 300, 0.23, 1, 0.32, 1);
  const outlineX = 10 + (width - 62) * progress;
  const outlineW = width - 20 - (width - 62) * progress;
  const outlineH = 44 - 2 * progress;
  const wordsOpacity = time < 0 ? 1 : 0;
  const leafX = time < 0 ? 22 : alternative ? 22 + (width - 63) * progress : width - 41;
  const badgeTx = (alternative ? leafX + 41 : width) - 560;
  const opacity = time < 0 || alternative ? 1 : clamp((time - 140) / 160);
  const badgeOpacity = time < 0 ? 0 : opacity;
  const label = alternative ? "Alternative sketch for fold" : "Source timing for fold";
  return h.figure
    .key(alternative ? "fold-alternative" : "fold-source")
    .attr("id", alternative ? "fold-alternative" : "fold-source")
    .attr("aria-label", label)
    .attr("tabindex", "0")
    .children(
      h.figcaption.children(
        alternative ? "Alternative sketch" : "Source timing",
        h.span.children(
          alternative
            ? " Icon travels with the panel "
            : " 140 ms wait, then 160 ms fade ",
        ),
      ),
      h.svg
        .attr("aria-label", label)
        .attr("role", "img")
        .attr("viewBox", `0 0 ${width} 110`)
        .children(
          h.rect
            .attr("data-part", "outline")
            .attr("fill", "var(--lf-paper)")
            .attr("height", String(outlineH))
            .attr("rx", "12")
            .attr("stroke", "var(--lf-rule)")
            .attr("width", String(outlineW))
            .attr("x", String(outlineX))
            .attr("y", "32"),
          h.g
            .attr("data-part", "leaf")
            .attr("transform", `translate(${leafX} 43) scale(.625)`)
            .attr("opacity", String(opacity))
            .children(
              h.path.attr("d", LEAF_STEM).attr("fill", "var(--lf-accent)"),
              h.path.attr("d", LEAF_LOBE_RIGHT).attr("fill", "var(--lf-accent)"),
              h.path
                .attr("d", LEAF_LINES)
                .attr("stroke", "var(--lf-paper)")
                .attr("stroke-width", "2.52")
                .attr("stroke-linecap", "round"),
              h.path.attr("d", LEAF_LOBE_LEFT).attr("fill", "var(--lf-accent)"),
            ),
          h.svgText
            .class("quiet")
            .attr("data-part", "words")
            .attr("x", "56")
            .attr("y", "59")
            .attr("opacity", String(wordsOpacity))
            .children("Comment on the page"),
          h.g
            .attr("data-part", "badge")
            .attr("transform", `translate(${badgeTx} 0)`)
            .attr("opacity", String(badgeOpacity))
            .children(
              h.circle
                .attr("cx", "541")
                .attr("cy", "34")
                .attr("fill", "var(--lf-accent)")
                .attr("r", "8"),
              h.svgText
                .attr("fill", "var(--lf-paper)")
                .attr("font-size", "11")
                .attr("text-anchor", "middle")
                .attr("x", "541")
                .attr("y", "38")
                .children("2"),
            ),
        ),
    );
}

function arrivalFigure(h, alternative, time, width) {
  const progress = clamp(time / 520);
  const active = time >= 0 && time < 520;
  let ringR = 16;
  let ringStrokeWidth = 0;
  let ringOpacity = 1;
  let pinFill = "var(--lf-paper)";
  if (alternative) {
    pinFill = active
      ? `color-mix(in srgb, var(--lf-accent) ${18 * (1 - progress)}%, var(--lf-paper))`
      : "var(--lf-paper)";
  } else {
    const split = 0.58;
    const eased = curve(
      progress < split ? progress / split : (progress - split) / (1 - split),
      0,
      0,
      0.58,
      1,
    );
    const spread = progress < split ? 7 * eased : 7 + 3 * eased;
    ringR = 16 + spread / 2;
    ringStrokeWidth = active ? spread : 0;
    ringOpacity = progress < split ? 0.42 + (0.16 - 0.42) * eased : 0.16 * (1 - eased);
  }
  const label = alternative
    ? "Alternative sketch for arrival"
    : "Source timing for arrival";
  return h.figure
    .key(alternative ? "arrival-alternative" : "arrival-source")
    .attr("id", alternative ? "arrival-alternative" : "arrival-source")
    .attr("aria-label", label)
    .attr("tabindex", "0")
    .children(
      h.figcaption.children(
        alternative ? "Alternative sketch" : "Source timing",
        h.span.children(
          alternative
            ? " Tint in the existing pin · 520 ms "
            : " Expanding ring · 520 ms ",
        ),
      ),
      h.svg
        .attr("aria-label", label)
        .attr("role", "img")
        .attr("viewBox", `0 0 ${width} 110`)
        .children(
          h.svgText
            .class("quiet")
            .attr("x", "10")
            .attr("y", "23")
            .children("Thread in the margin"),
          h.circle
            .attr("cx", "40")
            .attr("cy", "65")
            .attr("data-part", "ring")
            .attr("fill", "none")
            .attr("r", String(ringR))
            .attr("stroke", "var(--lf-accent)")
            .attr("stroke-width", String(ringStrokeWidth))
            .attr("opacity", String(ringOpacity)),
          h.circle
            .attr("cx", "40")
            .attr("cy", "65")
            .attr("data-part", "pin")
            .attr("fill", pinFill)
            .attr("r", "16")
            .attr("stroke", "var(--lf-rule)"),
          h.g
            .attr("fill", "none")
            .attr("stroke", "var(--lf-accent)")
            .attr("stroke-width", "1.5")
            .attr("transform", "translate(32 57)")
            .children(h.path.attr("d", "M3 3.25h10v7H7.25L4 12.75v-2H3z")),
          h.circle
            .attr("cx", "53")
            .attr("cy", "52")
            .attr("fill", "var(--lf-accent)")
            .attr("r", "3"),
          h.svgText.attr("x", "74").attr("y", "70").children("New reply"),
          h.svgText
            .class("quiet")
            .attr("x", "74")
            .attr("y", "92")
            .children("Unread dot remains after the cue."),
        ),
    );
}

const Message = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
});

const MeasurePair = Mount.makeStream("MotionStudyMeasure", {}, (box) =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const read = () => {
          const svg = box.querySelector("figure svg");
          const measured = svg?.clientWidth ?? Math.min(560, box.clientWidth);
          if (measured > 0)
            Queue.offerUnsafe(queue, Message.Measured({ width: measured }));
        };
        const observer = sizeObserver(read);
        observer.observe(box);
        read();
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  ),
);

const MotionStudy = Html.component({
  name: "MotionStudy",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ width: Schema.Number }),
  message: Message,
  reads: {
    clock: {
      provider: MotionClock,
      optional: true,
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => ({ width: 560 }),
  update: {
    Measured: ($, { width }) => ($.model.width === width ? $ : $.evolve({ width })),
  },
  view: (h, model) => {
    const study = h.props.attrs?.study ?? "fold";
    const time = (h.reads.clock?.time ?? 0) - 250;
    const draw = study === "arrival" ? arrivalFigure : foldFigure;
    return renderHost(h, (root) =>
      root
        .class("study-pair")
        .onMount(MeasurePair())
        .children(draw(h, false, time, model.width), draw(h, true, time, model.width)),
    );
  },
});

export default MotionStudy;
