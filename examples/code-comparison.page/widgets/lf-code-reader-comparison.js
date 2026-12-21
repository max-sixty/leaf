import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const DEFAULT_COMPARISON = {
  candidateA: { density: "compact", wrap: false },
  candidateB: { density: "comfortable", wrap: true },
};

const CandidateKey = Schema.Literals(["candidateA", "candidateB"]);
const Msg = UiSchema.TaggedEnum({
  ToggleDensity: { candidate: CandidateKey },
  Copy: { from: CandidateKey, to: CandidateKey },
  Measured: { a: Schema.String, b: Schema.String },
  SyncInstruction: {},
});

const InitSync = Command.make("CodeComparison.initSync", {}, () =>
  Effect.succeed(Msg.SyncInstruction()),
);

function instructionOf(comparison, chosenKey, width) {
  const chosen = comparison[chosenKey === "A" ? "candidateA" : "candidateB"];
  const wrapping = chosen.wrap ? "wrap long lines" : "keep horizontal scrolling";
  return `Update the built Leaf code reader in packages/default/widgets/lf-code.ts to use the ${chosen.density} reading density and ${wrapping} at a ${width}px comparison viewport. Preserve syntax and line anchors, then show the focused browser measurement test.`;
}

// On `<lf-code-reader-comparison>` itself: measures each candidate's reader.
const MeasureCandidates = Mount.makeStream(
  "MeasureCodeCandidates",
  { args: { key: Schema.String } },
  (host, _args, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        let frame = 0;
        let lastA = "";
        let lastB = "";
        const measure = () => {
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            const read = (name) => {
              const candidate = host.querySelector(`[data-candidate="${name}"]`);
              const pre = candidate?.querySelector("lf-code .lf-code-source");
              if (!pre) return null;
              return `${Math.round(pre.getBoundingClientRect().height)}px tall · ${pre.scrollWidth}px source width`;
            };
            const a = read("A");
            const b = read("B");
            if ((a && a !== lastA) || (b && b !== lastB)) {
              lastA = a ?? lastA;
              lastB = b ?? lastB;
              Queue.offerUnsafe(
                queue,
                Msg.Measured({ a: lastA || "Measuring…", b: lastB || "Measuring…" }),
              );
              host.dispatchEvent(
                new CustomEvent("lf-layout", { bubbles: true, composed: true }),
              );
            }
          });
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            host.addEventListener(
              "lf-layout",
              (event) => {
                if (event.target instanceof Element && event.target.matches("lf-code"))
                  measure();
              },
              { signal: controller.signal },
            );
            // A reader's `<lf-code>` is its loading view until lf-code's code arrives,
            // and the drawn widget's own element then replaces it. Each element the
            // host's subtree adds is watched as it arrives; a size observer's first
            // delivery for it measures the candidates again.
            const watching = sizeObserver(measure);
            const watched = new Set();
            const watch = () => {
              for (const reader of watched)
                if (!reader.isConnected) {
                  watching.unobserve(reader);
                  watched.delete(reader);
                }
              for (const reader of host.querySelectorAll(".code-candidate lf-code"))
                if (!watched.has(reader)) {
                  watched.add(reader);
                  watching.observe(reader);
                }
            };
            const replaced = new MutationObserver(watch);
            replaced.observe(host, { childList: true, subtree: true });
            watch();
            measure();
            return () => {
              controller.abort();
              replaced.disconnect();
              watching.disconnect();
              if (frame) cancelAnimationFrame(frame);
            };
          }),
          (stop) => Effect.sync(stop),
        );
        yield* Stream.runForEach(Stream.drop(changes, 1), () => Effect.sync(measure));
      }),
    ),
);

function drawCandidateNode(h, node, comparison, width, measurements, activeCandidate) {
  if (typeof node === "string") return node;
  if (node.tag === "section" && Object.hasOwn(node.attrs, "data-candidate")) {
    const name = node.attrs["data-candidate"];
    const setting = comparison[name === "A" ? "candidateA" : "candidateB"];
    if (setting) {
      return drawSource(h, node, {
        attrs: {
          "data-density": setting.density,
          "data-wrap": String(setting.wrap),
          style: `width: ${width}px`,
        },
        children: node.children.map((child) =>
          drawCandidateNode(h, child, comparison, width, measurements, name),
        ),
      });
    }
  }
  if (activeCandidate && node.attrs.class === "code-candidate-title") {
    const setting = comparison[activeCandidate === "A" ? "candidateA" : "candidateB"];
    return drawSource(h, node, {
      attrs: { "data-lf-gen": "1", "data-lf-said": "" },
      children: `${setting.density} · ${setting.wrap ? "wrap" : "scroll"}`,
    });
  }
  if (activeCandidate && node.attrs.class === "code-measurement") {
    return drawSource(h, node, {
      attrs: { "data-lf-gen": "1", "data-lf-said": "" },
      children: activeCandidate === "A" ? measurements.a : measurements.b,
    });
  }
  if (!node.children.length || node.markup !== undefined || node.tag === "lf-code")
    return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) =>
      drawCandidateNode(h, child, comparison, width, measurements, activeCandidate),
    ),
  });
}

const CodeComparison = Html.component({
  name: "CodeComparison",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ a: Schema.String, b: Schema.String }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.SyncInstruction(),
      report: () => ({
        slices: {
          comparison: {
            default: DEFAULT_COMPARISON,
            editor: "code-comparison-toolbar",
          },
        },
      }),
    },
  },
}).make({
  init: ($) => $.set({ a: "Measuring…", b: "Measuring…" }).run(InitSync.make()),
  update: {
    ToggleDensity: ($, { candidate }) => {
      const state = $.reads.playground?.values?.comparison ?? DEFAULT_COMPARISON;
      const current = state[candidate];
      const comparison = {
        ...state,
        [candidate]: {
          ...current,
          density: current.density === "compact" ? "comfortable" : "compact",
        },
      };
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { comparison } }),
      );
    },
    Copy: ($, { from, to }) => {
      const state = $.reads.playground?.values?.comparison ?? DEFAULT_COMPARISON;
      const comparison = { ...state, [to]: state[from] };
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { comparison } }),
      );
    },
    Measured: ($, { a, b }) => $.evolve({ a, b }),
    SyncInstruction: ($) => {
      const shared = $.reads.playground;
      const values = shared?.values;
      if (
        !shared ||
        !values?.comparison ||
        values.chosen == null ||
        values.width == null
      )
        return $;
      const text = instructionOf(
        values.comparison,
        String(values.chosen),
        Number(values.width),
      );
      return text !== shared.instruction
        ? $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }))
        : $;
    },
  },
  view: (h, model) => {
    const values = h.reads.playground?.values;
    const comparison = values?.comparison ?? DEFAULT_COMPARISON;
    const width = Number(values?.width ?? 420);
    const measureKey = `${width}:${comparison.candidateA.density}:${comparison.candidateA.wrap}:${comparison.candidateB.density}:${comparison.candidateB.wrap}`;
    return drawRoot(h, (root) =>
      root.onMount(MeasureCandidates({ key: measureKey })).children(
        h.div
          .attrs(offerAttributes("div", "code-comparison-toolbar"))
          .attrs({
            id: "code-comparison-toolbar",
            "aria-label": "Candidate-specific controls",
          })
          .children(
            h.button
              .attrs(pressAttributes("word", "small"))
              .on("click", Msg.ToggleDensity({ candidate: "candidateA" }))
              .children("Toggle A density"),
            h.button
              .attrs(pressAttributes("word", "small"))
              .on("click", Msg.ToggleDensity({ candidate: "candidateB" }))
              .children("Toggle B density"),
            h.button
              .attrs(pressAttributes("word", "small"))
              .on("click", Msg.Copy({ from: "candidateA", to: "candidateB" }))
              .children("Copy A to B"),
            h.button
              .attrs(pressAttributes("word", "small"))
              .on("click", Msg.Copy({ from: "candidateB", to: "candidateA" }))
              .children("Copy B to A"),
          ),
        h.div
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(
            (h.props.children ?? []).map((child) =>
              drawCandidateNode(h, child, comparison, width, model, null),
            ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-code-reader-comparison", CodeComparison);
