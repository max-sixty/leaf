// The player for the Rust sort trace. Its Model owns the playback clock and trace.
// The view draws the whole frame, with each slice slot, scratch lane, run stack,
// collapse clause and moment marked as a Leaf visual part.
//
// The source-line range of the step the view draws is the element's `playhead` member,
// an output, so each lf-code excerpt follows the slice.rs lines it holds. Following
// a moment thread restores its input and shuffle, then holds that step. A moment
// already on screen can be held as Leaf reads it; Leaf's trip to a moment in another
// frame (`WidgetReveal`) draws that frame and answers once it stands.
import {
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  declare,
  defineWidget,
  renderHost,
  WidgetOutput,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { afterPresentation, frameFor } from "/runtime/widget-api.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import {
  INPUTS,
  LINES,
  frame,
  makeInput,
  plainMergeComparisons,
  stepAt,
  trace,
} from "../sort.js";

import { colors, drawSort } from "./sort-drawing.js";

const PHASE_NAME = {
  scan: "Finding a natural run",
  insert: "Extending a short run with insertion sort",
  stack: "Pushing the run and checking the stack",
  merge: "Merging two adjacent runs",
  done: "Sorted",
};
const PHASE_COLOR = {
  scan: colors.ink,
  insert: colors.warn,
  stack: colors.mark,
  merge: colors.accent,
  done: colors.ok,
};
const SPEEDS = [1, 2, 4, 0.5];
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const AUTO_PLAY_DELAY = 1800;
const MAX_FRAME_DELTA = 100;

const inputNames = Object.keys(INPUTS);
const InputName = Schema.Literals(inputNames);
const Moment = Schema.Struct({
  input: InputName,
  seed: Schema.Int,
  index: Schema.Int,
});

export const SortMessage = UiSchema.TaggedEnum({
  ToggledPlay: {},
  Paused: {},
  Stepped: { by: Schema.Literals([-1, 1]) },
  Restarted: {},
  Scrubbed: { time: Schema.Number },
  PressedStrip: { fraction: Schema.Number },
  ChangedSpeed: {},
  ChoseInput: { input: InputName },
  Shuffled: {},
  Resized: { width: Schema.Number },
  Ticked: { delta: Schema.Number },
  AutoplayDue: { shown: Schema.Boolean },
  ReducedMotion: {},
  RevealedMoment: Moment.fields,
  Travelled: { id: Schema.Number, key: Schema.String },
});

// The trace is built locally by the simulation, with no external input to decode.
const SortModel = Schema.Struct({
  input: InputName,
  seed: Schema.Int,
  film: Schema.Struct({
    steps: Schema.declare(Array.isArray),
    total: Schema.Number,
    val: Schema.Array(Schema.Number),
    n: Schema.Int,
    comparisons: Schema.Int,
    moves: Schema.Int,
  }),
  time: Schema.Number,
  speed: Schema.Number,
  playing: Schema.Boolean,
  autoplay: Schema.Boolean,
  width: Schema.Number,
  // What the last trip Leaf made to a moment came to.
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

// The model holding `target`'s input and shuffle, stopped at its step.
function reveal(model, target) {
  const next =
    model.input === target.input && model.seed === target.seed
      ? model
      : { ...model, ...load(target.input, target.seed) };
  const step = next.film.steps[target.index];
  return step ? seek(next, stepEnd(step)) : model;
}

function moment(id) {
  const [, input, seedText, indexText] = /^moment:([a-z]+):(\d+):(\d+)$/.exec(id) ?? [];
  if (!Object.hasOwn(INPUTS, input)) return null;
  const seed = Number(seedText);
  const index = Number(indexText);
  return Number.isSafeInteger(seed) && Number.isSafeInteger(index)
    ? { input, seed, index }
    : null;
}

const momentLabel = ({ input, seed, index }) =>
  `${INPUTS[input]}, shuffle ${seed}, step ${index + 1}`;

const stop = (model) => ({ ...model, playing: false, autoplay: false });
const play = (model) => ({
  ...model,
  time: model.time >= model.film.total - 0.01 ? 0 : model.time,
  playing: true,
  autoplay: false,
});
const seek = (model, time) => ({
  ...stop(model),
  time: Math.max(0, Math.min(model.film.total, time)),
});
const load = (input, seed) => ({
  input,
  seed,
  film: trace(makeInput(input, seed)),
  time: 0,
});
const stepEnd = (step) => step.start + step.dur - 0.01;

const arrowStep = ({ key, alt, ctrl, meta }) => {
  if (alt || ctrl || meta) return undefined;
  if (key === "ArrowLeft") return SortMessage.Stepped({ by: -1 });
  if (key === "ArrowRight") return SortMessage.Stepped({ by: 1 });
};

const WatchStage = Mount.makeStream(
  "WatchStage",
  { args: { autoplay: Schema.Boolean } },
  (/** @type {HTMLDivElement} */ stage, _initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const send = (message) => Queue.offerUnsafe(queue, message);
        let timer;
        const measure = () => send(SortMessage.Resized({ width: stage.clientWidth }));
        const sizing = sizeObserver(frameFor(stage, measure));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            clearTimeout(timer);
            sizing.disconnect();
          }),
        );
        sizing.observe(stage);
        measure();

        // Until the page presents, it hasn't moved to the place its address names.
        yield* Effect.promise(() => afterPresentation(() => {}));
        yield* Stream.runForEach(changes, ({ autoplay }) =>
          Effect.sync(() => {
            clearTimeout(timer);
            if (autoplay && !matchMedia(REDUCED_MOTION).matches)
              timer = setTimeout(() => {
                // Don't start once the reader has scrolled past the stage (e.g. to read source).
                const { top, bottom } = stage.getBoundingClientRect();
                send(
                  SortMessage.AutoplayDue({
                    shown:
                      stage.checkVisibility() &&
                      stage.ownerDocument.visibilityState === "visible" &&
                      top + bottom > 0,
                  }),
                );
              }, AUTO_PLAY_DELAY);
          }),
        );
      }),
    ),
);

const SeekStrip = Mount.makeStream("SeekStrip", {}, (strip) =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        strip.addEventListener(
          "click",
          (event) => {
            const box = strip.getBoundingClientRect();
            if (box.width > 0)
              Queue.offerUnsafe(
                queue,
                SortMessage.PressedStrip({
                  fraction: (event.clientX - box.left) / box.width,
                }),
              );
          },
          { signal: controller.signal },
        );
        return controller;
      }),
      (controller) => Effect.sync(() => controller.abort()),
    ),
  ),
);

const PublishFrame = Mount.makeStream(
  "PublishSortFrame",
  {
    args: {
      moment: Schema.String,
      width: Schema.Number,
    },
  },
  (/** @type {SVGSVGElement} */ drawing, _initial, changes) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof SortMessage.Type, import("effect/Cause").Done>} */ queue,
      ) =>
        Effect.gen(function* () {
          const reveal = (id) => {
            const target = moment(id);
            if (target) Queue.offerUnsafe(queue, SortMessage.RevealedMoment(target));
          };
          yield* Stream.runForEach(changes, ({ moment: shown }) =>
            Effect.sync(() => {
              // Declaring the committed part also announces its layout to Leaf.
              declare(drawing, {
                lfParts: {
                  label: (id) => {
                    const target = moment(id);
                    return target ? momentLabel(target) : null;
                  },
                  reveal: (id) => {
                    if (id === shown) reveal(id);
                  },
                },
              });
            }),
          );
        }),
    ),
);

const playhead = ({ film, time }) => LINES[film.steps[stepAt(film, time)].line] ?? null;

export const SortFilm = Html.component({
  name: "SortFilm",
  props: Schema.Struct({ ...widgetProps, id: Schema.String }),
  model: SortModel,
  message: SortMessage,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model) => ({ playhead: playhead(model) }),
    },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? SortMessage.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: () => ({
    ...load("random", 7),
    width: 0,
    speed: 2,
    playing: false,
    autoplay: true,
    shown: null,
  }),
  update: ({ model }, message) => {
    switch (message._tag) {
      case "ToggledPlay":
        return model.playing ? stop(model) : play(model);
      case "Paused":
      case "ReducedMotion":
        return stop(model);
      case "Stepped": {
        const { film } = model;
        const index = Math.max(
          0,
          Math.min(film.steps.length - 1, stepAt(film, model.time) + message.by),
        );
        return seek(model, stepEnd(film.steps[index]));
      }
      case "Restarted":
        return seek(model, 0);
      case "Scrubbed":
        return seek(model, message.time);
      case "PressedStrip":
        return seek(model, message.fraction * model.film.total);
      case "ChangedSpeed":
        return {
          ...model,
          speed: SPEEDS[(SPEEDS.indexOf(model.speed) + 1) % SPEEDS.length],
        };
      case "ChoseInput":
        return { ...stop(model), ...load(message.input, model.seed) };
      case "Shuffled":
        return model.input === "random"
          ? { ...stop(model), ...load(model.input, model.seed + 1) }
          : model;
      case "Resized":
        return model.width === message.width
          ? model
          : { ...model, width: message.width };
      case "Ticked": {
        if (!model.playing) return model;
        const time =
          model.time + (Math.min(message.delta, MAX_FRAME_DELTA) / 1000) * model.speed;
        return time >= model.film.total
          ? seek(model, model.film.total)
          : { ...model, time };
      }
      case "AutoplayDue":
        return model.autoplay && message.shown
          ? play(model)
          : { ...model, autoplay: false };
      case "Travelled": {
        const target = moment(message.key);
        const shown = { id: message.id, at: target ? message.key : null };
        return { ...(target ? reveal(model, target) : model), shown };
      }
      case "RevealedMoment":
        return reveal(model, message);
    }
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery(REDUCED_MOTION, (reduced) =>
      reduced ? SortMessage.ReducedMotion() : undefined,
    ),
    model.playing &&
      HtmlSubscription.onAnimationFrame((delta) => SortMessage.Ticked({ delta })),
  ],
  view: (h, model) => {
    const { film, time, input, seed, speed } = model;
    const fr = frame(film, time);
    const { step } = fr;
    const shownMoment = { input, seed, index: fr.i };
    const id = `moment:${input}:${seed}:${fr.i}`;
    const title = model.playing
      ? "Pause"
      : time >= film.total - 0.01
        ? "Replay"
        : "Play";
    // The film's keys, on its own element, each sending what its button's click does.
    const keys = {
      title: "In the sort film",
      at: "host",
      rows: [
        { id: "sort.play", title, keys: ["k"], message: SortMessage.ToggledPlay() },
        {
          id: "sort.previous",
          title: "Previous step",
          keys: [",", "ArrowLeft"],
          repeat: true,
          message: SortMessage.Stepped({ by: -1 }),
        },
        {
          id: "sort.next",
          title: "Next step",
          keys: [".", "ArrowRight"],
          repeat: true,
          message: SortMessage.Stepped({ by: 1 }),
        },
        {
          id: "sort.restart",
          title: "Restart",
          keys: ["Home"],
          message: SortMessage.Restarted(),
        },
      ],
    };
    return renderHost(h, (root) =>
      root.children(
        withKeys(h, keys, () =>
          contents(h, [
            h.div
              .attrs({ class: "sort-stage", "data-lf-said": "" })
              .onMount(WatchStage({ autoplay: model.autoplay }))
              .children(
                drawSort(h, fr, film.n, model.width, SortMessage.Paused()).onMount(
                  PublishFrame({ moment: id, width: model.width }),
                ),
              ),
            h.div.class("sort-controls").children(
              h.div
                .attrs({
                  class: "sort-narration",
                  "aria-live": "polite",
                  "data-phase": step.phase,
                  "data-lf-said": "",
                })
                .children(
                  h.strong(PHASE_NAME[step.phase]),
                  h.span
                    .class("sort-note")
                    .children(
                      typeof step.note === "string"
                        ? step.note
                        : step.note.map((part) =>
                            typeof part === "string"
                              ? part
                              : part.tag === "code"
                                ? h.code(part.text)
                                : h.strong(part.text),
                          ),
                    ),
                  h.span
                    .attrs({
                      class: "sort-moment",
                      "data-lf-part": id,
                      "aria-label": momentLabel(shownMoment),
                    })
                    .on("click", SortMessage.Paused())
                    .children(
                      "Step ",
                      h.span
                        .class("sort-moment-count")
                        .style({ width: `${String(film.steps.length).length}ch` })
                        .children(String(fr.i + 1)),
                      h.span
                        .class("sort-moment-tail")
                        .children(
                          ` of ${film.steps.length}`,
                          h.span
                            .class("sort-moment-hint")
                            .children(" · Option/Alt-click to comment"),
                        ),
                    ),
                ),
              h.svg
                .attrs({
                  class: "sort-timeline",
                  preserveAspectRatio: "none",
                  viewBox: "0 0 1000 10",
                  "aria-hidden": "true",
                })
                .onMount(SeekStrip())
                .children(
                  film.steps.map(({ start, dur, phase }) =>
                    h.rect.key(String(start)).attrs({
                      x: String((1000 * start) / film.total),
                      width: String(Math.max(0.6, (1000 * dur) / film.total)),
                      height: "10",
                      fill: PHASE_COLOR[phase],
                    }),
                  ),
                  h.rect.attrs({
                    x: String((1000 * time) / film.total - 1.5),
                    width: "3",
                    height: "10",
                    fill: colors.ink,
                  }),
                ),
              h.div.attrs(offerAttributes("div", "sort-bar")).children(
                h.button
                  .attrs({
                    ...offerAttributes("button", "sort-play"),
                    title: "k play/pause · ← → or , . one step · Home restart",
                  })
                  .on("click", SortMessage.ToggledPlay())
                  .children(title),
                h.button
                  .attrs({
                    ...offerAttributes("button", "sort-step-btn sort-previous"),
                    "aria-label": "Previous step",
                  })
                  .on("click", SortMessage.Stepped({ by: -1 }))
                  .children("‹"),
                h.button
                  .attrs({
                    ...offerAttributes("button", "sort-step-btn sort-next"),
                    "aria-label": "Next step",
                  })
                  .on("click", SortMessage.Stepped({ by: 1 }))
                  .children("›"),
                h.input
                  .attrs({
                    ...offerAttributes("input", "sort-scrub", { type: "range" }),
                    type: "range",
                    name: "sort-position",
                    "aria-label": "Position in the sort",
                    min: "0",
                    step: "0.01",
                    max: String(film.total),
                  })
                  .value(String(time))
                  .on("keydown", arrowStep, { preventDefault: true })
                  .on("input", ({ value }) =>
                    SortMessage.Scrubbed({ time: Number(value) }),
                  ),
                h.button
                  .attrs({
                    ...offerAttributes("button", "sort-speed"),
                    "aria-label": `Playback speed, ${speed}×`,
                  })
                  .on("click", SortMessage.ChangedSpeed())
                  .children(`${speed}×`),
              ),
              h.fieldset.attrs(offerAttributes("fieldset", "sort-inputs")).children(
                h.legend("Input"),
                inputNames.map((key) =>
                  h.label.key(key).children(
                    h.input
                      .attrs({
                        ...offerAttributes("input", "", { type: "radio" }),
                        type: "radio",
                        name: `sort-input-${h.props.id}`,
                      })
                      .value(key)
                      .checked(key === input)
                      .on("change", ({ checked }) =>
                        checked ? SortMessage.ChoseInput({ input: key }) : undefined,
                      ),
                    h.span(INPUTS[key]),
                  ),
                ),
                h.button
                  .attrs(offerAttributes("button", "sort-shuffle"))
                  .disabled(input !== "random")
                  .on("click", SortMessage.Shuffled())
                  .children("Shuffle"),
              ),
              h.p
                .attrs({ class: "sort-stats", "data-lf-said": "" })
                .children(
                  `${step.cmp} comparisons and ${step.moves} element moves so far` +
                    (step.kind === "done"
                      ? `. A plain top-down merge sort needs ${plainMergeComparisons(film.val)} comparisons on this input.`
                      : `, of ${film.comparisons} in all.`),
                ),
            ),
          ]),
        ),
      ),
    );
  },
});

export default defineWidget("lf-sort-film", SortFilm);
