// The player for the Rust sort trace. Its Model owns the playback clock and trace.
// The view draws the whole frame, with each slice slot, scratch lane, run stack,
// collapse clause and moment marked as a Leaf visual part.
//
// After each changed source-line range commits, the film publishes it as playhead and
// says change, so each lf-code excerpt follows the slice.rs lines it holds. Following
// a moment thread restores its input and shuffle, then holds that step. A moment
// already on screen can be held as Leaf reads it; a moment in another frame travels
// through lfRevealDatum, which lets Leaf wait for the new drawing.
import {
  Component,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Keys, declare, defineWidget } from "/runtime/effect-widget.js";
import { frameFor } from "/runtime/widget-api.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import {
  INPUTS,
  LINES,
  frame,
  isInput,
  makeInput,
  plainMergeComparisons,
  stepAt,
  trace,
} from "../sort.js";
import type { Film, Input } from "../sort.js";
import { colors, drawSort } from "./sort-drawing.js";

const PHASE_NAME = {
  scan: "Finding a natural run",
  insert: "Extending a short run with insertion sort",
  stack: "Pushing the run and checking the stack",
  merge: "Merging two adjacent runs",
  done: "Sorted",
};
const PHASE_COLOR = {
  scan: colors.ink2,
  insert: colors.warn,
  stack: colors.mark,
  merge: colors.accent,
  done: colors.ok,
};
const SPEEDS = [1, 2, 4, 0.5];
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const AUTO_PLAY_DELAY = 1800;

const inputNames = Object.keys(INPUTS).filter(isInput);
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
});
type Message = typeof SortMessage.Type;

// The trace is built locally by the simulation, with no external input to decode.
const SortModel = Schema.Struct({
  input: InputName,
  seed: Schema.Int,
  film: Schema.Struct({
    steps: Schema.declare<Film["steps"]>(Array.isArray),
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
});
type Model = typeof SortModel.Type;

function moment(id: string) {
  const [, input, seedText, indexText] = /^moment:([a-z]+):(\d+):(\d+)$/.exec(id) ?? [];
  if (!input || !isInput(input)) return null;
  const seed = Number(seedText);
  const index = Number(indexText);
  return Number.isSafeInteger(seed) && Number.isSafeInteger(index)
    ? { input, seed, index }
    : null;
}

const momentLabel = ({ input, seed, index }: typeof Moment.Type) =>
  `${INPUTS[input]}, shuffle ${seed}, step ${index + 1}`;

const stop = (model: Model) => ({ ...model, playing: false, autoplay: false });
const play = (model: Model) => ({
  ...model,
  time: model.time >= model.film.total - 0.01 ? 0 : model.time,
  playing: true,
  autoplay: false,
});
const seek = (model: Model, time: number) => ({
  ...stop(model),
  time: Math.max(0, Math.min(model.film.total, time)),
});
const load = (input: Input, seed: number) => ({
  input,
  seed,
  film: trace(makeInput(input, seed)),
  time: 0,
});
const stepEnd = (step: Film["steps"][number]) => step.start + step.dur - 0.01;

const WatchStage = Mount.makeStream(
  "WatchStage",
  { args: { autoplay: Schema.Boolean } },
  (stage: HTMLDivElement, _initial, changes) =>
    Stream.callback<Message>((queue) =>
      Effect.gen(function* () {
        const element = stage.closest("lf-sort-film");
        if (!(element instanceof HTMLElement)) return;
        const send = (message: Message) => Queue.offerUnsafe(queue, message);
        const reveal = (id: string) => {
          const target = moment(id);
          if (target) send(SortMessage.RevealedMoment(target));
          return target;
        };
        declare(stage, {
          lfParts: {
            label: (id) => {
              const target = moment(id);
              return target ? momentLabel(target) : null;
            },
            reveal: (id) => {
              if (
                element.querySelector(".sort-moment")?.getAttribute("data-lf-part") ===
                id
              )
                reveal(id);
            },
          },
          lfRevealDatum: (id) =>
            reveal(id)
              ? new Promise<void>((resolve) => nextRender(() => resolve()))
              : null,
        });

        let timer: ReturnType<typeof setTimeout> | undefined;
        const controller = new AbortController();
        const measure = frameFor(stage, () =>
          send(SortMessage.Resized({ width: stage.clientWidth })),
        );
        const sizing = sizeObserver(measure);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            clearTimeout(timer);
            controller.abort();
            sizing.disconnect();
          }),
        );
        sizing.observe(stage);

        // The native radio group owns its arrows. Listeners on the generated controls
        // don't see the raw key target, so the scope's two arrows are read at the host.
        element.addEventListener(
          "keydown",
          (event) => {
            if (
              event.defaultPrevented ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            )
              return;
            if (
              event.target instanceof HTMLInputElement &&
              event.target.type === "radio"
            )
              return;
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            event.stopPropagation();
            send(SortMessage.Stepped({ by: event.key === "ArrowLeft" ? -1 : 1 }));
          },
          { signal: controller.signal },
        );

        yield* Stream.runForEach(changes, ({ autoplay }) =>
          Effect.sync(() => {
            clearTimeout(timer);
            if (autoplay && !matchMedia(REDUCED_MOTION).matches)
              timer = setTimeout(
                () =>
                  send(
                    SortMessage.AutoplayDue({
                      shown:
                        element.checkVisibility() &&
                        document.visibilityState === "visible",
                    }),
                  ),
                AUTO_PLAY_DELAY,
              );
          }),
        );
      }),
    ),
);

const SeekStrip = Mount.makeStream("SeekStrip", {}, (strip: SVGSVGElement) =>
  Stream.callback<Message>((queue) =>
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

const PublishStep = Mount.make(
  "PublishStep",
  {
    args: {
      lines: Schema.NullOr(Schema.String),
      moment: Schema.String,
      width: Schema.Number,
    },
  },
  (node: HTMLDivElement, _initial, changes) =>
    Stream.runForEach(changes, ({ lines }) =>
      Effect.callback<void>((resume) => {
        // The change belongs to the committed frame, including the part the moment now names.
        queueMicrotask(() =>
          resume(
            Effect.sync(() => {
              const element = node.closest("lf-sort-film");
              if (!element) return;
              if (Reflect.get(element, "playhead") !== lines) {
                Reflect.set(element, "playhead", lines);
                element.dispatchEvent(new Event("change"));
              }
              element.dispatchEvent(
                new CustomEvent("lf-layout", { bubbles: true, composed: true }),
              );
            }),
          ),
        );
      }),
    ).pipe(Effect.as(Component.noop)),
);

// The strip shows spans of one phase, with the time head over them.
function phaseSpans(steps: Film["steps"]) {
  const spans: { start: number; end: number; phase: Film["steps"][number]["phase"] }[] =
    [];
  for (const step of steps) {
    const last = spans.at(-1);
    if (last?.phase === step.phase) last.end = step.start + step.dur;
    else
      spans.push({ start: step.start, end: step.start + step.dur, phase: step.phase });
  }
  return spans;
}

export const SortFilm = Html.component({
  name: "SortFilm",
  props: Schema.Struct({ id: Schema.String }),
  model: SortModel,
  message: SortMessage,
}).make({
  init: () => ({
    ...load("random", 7),
    width: 0,
    speed: 2,
    playing: false,
    autoplay: true,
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
        return seek(model, stepEnd(film.steps[index]!));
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
          speed: SPEEDS[(SPEEDS.indexOf(model.speed) + 1) % SPEEDS.length]!,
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
        const time = model.time + (message.delta / 1000) * model.speed;
        return time >= model.film.total
          ? seek(model, model.film.total)
          : { ...model, time };
      }
      case "AutoplayDue":
        return model.autoplay && message.shown
          ? play(model)
          : { ...model, autoplay: false };
      case "RevealedMoment": {
        const next =
          model.input === message.input && model.seed === message.seed
            ? model
            : { ...model, ...load(message.input, message.seed) };
        const step = next.film.steps[message.index];
        return step ? seek(next, stepEnd(step)) : model;
      }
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
    return h.div
      .style({ display: "contents" })
      .onMount(
        Keys<Message>({
          scope: {
            title: "In the sort film",
            rows: [
              {
                id: "sort.play",
                title,
                keys: ["k"],
                control: ".sort-play",
                message: SortMessage.ToggledPlay(),
              },
              {
                id: "sort.previous",
                title: "Previous step",
                keys: [","],
                repeat: true,
                control: ".sort-previous",
                message: SortMessage.Stepped({ by: -1 }),
              },
              {
                id: "sort.next",
                title: "Next step",
                keys: ["."],
                repeat: true,
                control: ".sort-next",
                message: SortMessage.Stepped({ by: 1 }),
              },
              {
                id: "sort.restart",
                title: "Restart",
                keys: ["Home"],
                message: SortMessage.Restarted(),
              },
            ],
          },
        }),
      )
      .children(
        h.div
          .attrs({ class: "sort-stage", "data-lf-said": "" })
          .onMount(WatchStage({ autoplay: model.autoplay }))
          .children(drawSort(h, fr, film.n, model.width, SortMessage.Paused())),
        h.div.class("sort-controls").children(
          h.div
            .attrs({
              class: "sort-narration",
              "aria-live": "polite",
              "data-phase": step.phase,
              "data-lf-said": "",
            })
            .onMount(
              PublishStep({
                lines: step.line === null ? null : LINES[step.line],
                moment: id,
                width: model.width,
              }),
            )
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
                    .children(` of ${film.steps.length} · Option/Alt-click to comment`),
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
              phaseSpans(film.steps).map(({ start, end, phase }) =>
                h.rect.key(String(start)).attrs({
                  x: String((1000 * start) / film.total),
                  width: String(Math.max(0.6, (1000 * (end - start)) / film.total)),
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
              .children(title),
            h.button
              .attrs({
                ...offerAttributes("button", "sort-step-btn sort-previous"),
                "aria-label": "Previous step",
              })
              .children("‹"),
            h.button
              .attrs({
                ...offerAttributes("button", "sort-step-btn sort-next"),
                "aria-label": "Next step",
              })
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
      );
  },
});

defineWidget("lf-sort-film", SortFilm, { inputs: (element) => ({ id: element.id }) });
