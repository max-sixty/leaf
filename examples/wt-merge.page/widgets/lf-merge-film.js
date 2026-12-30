// The merge film's Model holds the run and its playback position. Both compositions
// draw the same frame. CSS picks the one that fits, keeping the phone's terminal nodes
// and its native disclosure in place when the film crosses that boundary.
//
// The film opens on the complete setup. Step buttons invoke --seek to hold a step's
// outcome. The outcome the view draws is the element's `frame` member, an output, which
// Steps follows.

import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  declare,
  defineWidget,
  renderHost,
  ScrollIntoView,
  WidgetOutput,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";

import { frameFor, shownWindow } from "/runtime/widget-api.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { contents, noop } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/dom-diff.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { computePosition, offset, shift } from "/vendor/floating-ui.esm.js";
import { DEFAULT_FLAGS, compile, frame, sceneAt } from "../film.js";

import { desktopFilm, parts, terminalLines, terminalLineRef } from "../film-view.js";
import { phoneFilm } from "../phone.js";

const Flag = Schema.Literals([
  "moved",
  "conflict",
  "hookFails",
  "squash",
  "rebase",
  "ff",
  "remove",
]);

const FLAG_LABELS = {
  moved: "main moved on",
  conflict: "main touched the same lines",
  hookFails: "a pre-merge test fails",
  squash: "--no-squash",
  rebase: "--no-rebase",
  ff: "--no-ff",
  remove: "--no-remove",
};
const SPEEDS = [1, 2, 0.5];
const HOLD_END = 0.01;

const RunData = Schema.declare(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "scenes" in value &&
    Array.isArray(value.scenes),
);
const Model = Schema.Struct({
  flags: Schema.Record(Flag, Schema.Boolean),
  run: RunData,
  time: Schema.Number,
  speed: Schema.Number,
  playing: Schema.Boolean,
  width: Schema.Number,
  inspected: Schema.NullOr(Schema.String),
});

const TerminalPosition = Schema.Struct({
  at: Schema.Number,
  layout: Schema.Literals(["desktop", "phone"]),
});

export const MergeMessage = UiSchema.TaggedEnum({
  Sized: { width: Schema.Number },
  PressedPlay: {},
  ChangedSpeed: {},
  Sought: { time: Schema.Number },
  HeldChapter: { chapter: Schema.String },
  Stepped: { direction: Schema.Number, line: Schema.optional(TerminalPosition) },
  WentToStart: {},
  Skipped: { seconds: Schema.Number },
  Ticked: { delta: Schema.Number },
  ChangedFlag: { key: Flag, enabled: Schema.Boolean },
  Aimed: { id: Schema.NullOr(Schema.String) },
  Inspected: { id: Schema.NullOr(Schema.String), alt: Schema.Boolean },
  PressedInspect: {},
  CycledInspection: { ids: Schema.Array(Schema.String) },
});

/** @param {ReturnType<typeof compile>} run @param {string} chapter */
const chapterEnd = (run, chapter) => {
  const last = run.scenes.findLast((scene) => scene.chapter === chapter);
  return last ? last.start + last.dur : run.total;
};

const heldTime = (run, chapter) => chapterEnd(run, chapter) - HOLD_END;

/** @param {{run: ReturnType<typeof compile>, time: number}} model */
const reading = ({ run, time }) => {
  const { chapter, caption, captionTone } = sceneAt(run, time);
  return { chapter, caption, captionTone, status: { ...run.status } };
};

// The film's own element, which a held step brings into view on a phone.
const FilmRoot = Renderer.ref("merge-film.root");
const Playing = Html.ref("merge-film.play", "button");
const Controls = Html.ref("merge-film.controls", "div");
const Settings = Html.ref("merge-film.settings", "details");
const Stage = Html.ref("merge-film.stage", "div");

/** @param {Element} stage */
const phoneLayout = (stage) => stage.querySelector(".film-phone")?.checkVisibility();

// Both drawings use the same part IDs. Leaf's inventory follows the one CSS shows.
/** @param {Element} stage */
function shownParts(stage) {
  if (!stage.checkVisibility()) return [];
  const selector = phoneLayout(stage) ? ".film-phone" : ".film-desktop";
  return [...stage.querySelectorAll(`${selector} [data-film-part]`)].map((element) => ({
    id: element.getAttribute("data-film-part"),
    label: element.getAttribute("data-label"),
    element,
  }));
}

const ReadInspectionOrder = Command.make("ReadMergeInspectionOrder", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const stage = Option.getOrNull(yield* refs.lookup(Stage));
    return MergeMessage.CycledInspection({
      ids: stage ? shownParts(stage).map(({ id }) => id) : [],
    });
  }),
);

export const RevealOnPhone = Command.make(
  "RevealMergeOnPhone",
  { args: { target: Schema.Literals(["film", "controls"]) } },
  ({ target }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const stage = Option.getOrNull(yield* refs.lookup(Stage));
      if (!stage || !phoneLayout(stage)) return Component.noop;
      const settings = Option.getOrNull(yield* refs.lookup(Settings));
      if (settings?.open) settings.open = false;
      if (target === "film") {
        ScrollIntoView.to(Option.getOrNull(yield* refs.lookup(FilmRoot)), {
          block: "start",
          behavior: "smooth",
        });
      } else {
        const controls = Option.getOrNull(yield* refs.lookup(Controls));
        if (controls)
          ScrollIntoView.to(controls, { block: "nearest", behavior: "instant" });
      }
      return Component.noop;
    }),
);

// A step button's --seek on the film's own element holds the chapter it names, and
// cancels the command where the run has no such chapter.
const HearSeek = Mount.makeStream(
  "HearMergeSeek",
  { args: { chapters: Schema.Array(Schema.String) } },
  (film, initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        let chapters = initial.chapters;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            film.addEventListener(
              "command",
              (event) => {
                if (event.command !== "--seek") return;
                const chapter = event.source?.value;
                if (chapters.includes(chapter))
                  Queue.offerUnsafe(queue, MergeMessage.HeldChapter({ chapter }));
                else event.preventDefault();
              },
              { signal: controller.signal },
            );
            return controller;
          }),
          (controller) => Effect.sync(() => controller.abort()),
        );
        yield* Stream.runForEach(changes, ({ chapters: next }) =>
          Effect.sync(() => {
            chapters = next;
          }),
        );
      }),
    ),
);

// Width is a diagram coordinate. The container query selects the composition.
const WatchStage = Mount.makeStream("WatchMergeStage", {}, (stage) =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        declare(stage, { lfParts: { read: () => shownParts(stage) } });
        const controller = new AbortController();
        const send = (message) => Queue.offerUnsafe(queue, message);
        let width = 0;
        const measure = () => {
          const next = stage.clientWidth;
          if (!next || next === width) return;
          width = next;
          send(MergeMessage.Sized({ width }));
        };
        const observer = sizeObserver(frameFor(stage, measure));
        observer.observe(stage);
        measure();
        // Touch leaves after a tap. Keep the inspection open in that case.
        stage.addEventListener(
          "pointerleave",
          ({ pointerType }) => {
            if (pointerType !== "touch") send(MergeMessage.Aimed({ id: null }));
          },
          { signal: controller.signal },
        );
        return () => {
          controller.abort();
          observer.disconnect();
        };
      }),
      (clean) => Effect.sync(clean),
    ),
  ),
);

const PublishFrame = Mount.make(
  "PublishMergeFrame",
  { args: { time: Schema.Number, width: Schema.Number, flags: Model.fields.flags } },
  (drawing, _, changes) =>
    Stream.runForEach(changes, () =>
      Effect.sync(() => {
        if (!drawing.isConnected) return;
        layoutChanged(drawing);
      }),
    ).pipe(Effect.as(Component.noop)),
);

// The inspector's content and selected part are drawn by the view. Only its measured
// position is a DOM effect: Floating UI places it against a rendered SVG or HTML part
// and within the part of the stage the reader can see.
const PlaceInspector = Mount.make(
  "PlaceMergeInspector",
  {
    args: {
      id: Schema.String,
      time: Schema.Number,
      width: Schema.Number,
      flags: Model.fields.flags,
    },
  },
  (inspector, _, changes) =>
    changes.pipe(
      Stream.switchMap((args) =>
        Stream.fromEffect(
          Effect.gen(function* () {
            const stage = inspector.parentElement;
            const part =
              stage && shownParts(stage).find(({ id }) => id === args.id)?.element;
            if (!stage || !part) return;
            const { x, y } = yield* Effect.promise(() =>
              computePosition(part, inspector, {
                placement: "right-start",
                middleware: [
                  offset(10),
                  shift({
                    boundary: stage,
                    rootBoundary: phoneLayout(stage) ? shownWindow() : "document",
                    padding: 10,
                    crossAxis: true,
                  }),
                ],
              }),
            );
            if (!inspector.isConnected || inspector.hidden) return;
            inspector.style.left = layoutPx(x);
            inspector.style.top = layoutPx(y);
          }),
        ),
      ),
      Stream.runDrain,
      Effect.as(Component.noop),
    ),
);

const ended = ({ time, run }) => time >= run.total - HOLD_END;

const actions = {
  seek: (time) => MergeMessage.Sought({ time }),
  step: (direction, at, layout) =>
    MergeMessage.Stepped({ direction, line: { at, layout } }),
  aim: (id) => MergeMessage.Aimed({ id }),
  inspect: (id, alt) => MergeMessage.Inspected({ id, alt }),
};

function filmKeys(word, inspected) {
  return [
    { id: "merge.play", title: word, keys: ["k"], message: MergeMessage.PressedPlay() },
    {
      id: "merge.previous",
      title: "Previous step",
      keys: ["ArrowLeft"],
      repeat: true,
      message: MergeMessage.Stepped({ direction: -1 }),
    },
    {
      id: "merge.next",
      title: "Next step",
      keys: ["ArrowRight"],
      repeat: true,
      message: MergeMessage.Stepped({ direction: 1 }),
    },
    {
      id: "merge.start",
      title: "Start of film",
      keys: ["Home"],
      message: MergeMessage.WentToStart(),
    },
    {
      id: "merge.back",
      title: "Back two seconds",
      keys: ["j"],
      repeat: true,
      message: MergeMessage.Skipped({ seconds: -2 }),
    },
    {
      id: "merge.forward",
      title: "Forward two seconds",
      keys: ["l"],
      repeat: true,
      message: MergeMessage.Skipped({ seconds: 2 }),
    },
    {
      id: "merge.inspect",
      title: "Inspect next element",
      keys: ["i"],
      message: MergeMessage.PressedInspect(),
    },
    {
      id: "merge.close-inspector",
      title: "Close inspection",
      keys: ["Escape"],
      when: inspected,
      message: MergeMessage.Aimed({ id: null }),
    },
  ];
}

const offer = offerAttributes;
const words = { "data-lf-gen": "1", "data-lf-said": "" };
const flagName = (key) => `film-flag-${key}`;
const flagsView = (h, flags) =>
  h.details
    .class("film-settings")
    .ref(Settings)
    .attr("data-lf-gen", "1")
    .children(
      h.summary.children("Change the run"),
      h.fieldset.attrs(offer("fieldset", "film-flags")).children(
        h.legend.children("Change the run"),
        Flag.literals.map((key) => {
          const text = FLAG_LABELS[key];
          const inverted = text.startsWith("--");
          const box = h.input
            .attrs(offer("input", "", { type: "checkbox" }))
            .attrs({ type: "checkbox", name: flagName(key) })
            .checked(inverted ? !flags[key] : flags[key])
            .on("change", ({ checked }) =>
              MergeMessage.ChangedFlag({
                key,
                enabled: inverted ? !checked : Boolean(checked),
              }),
            );
          return h.label
            .key(key)
            .children(box, (inverted ? h.code : h.span).children(text));
        }),
      ),
    );

export const MergeFilm = Html.component({
  name: "MergeFilm",
  props: Schema.Struct({ ...widgetProps, id: Schema.String }),
  model: Model,
  message: MergeMessage,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model) => ({ frame: reading(model) }),
    },
  },
}).make({
  init: () => {
    const run = compile(DEFAULT_FLAGS);
    return {
      flags: DEFAULT_FLAGS,
      run,
      time: (run.starts.commit ?? 0) - HOLD_END,
      speed: 1,
      playing: false,
      width: 390,
      inspected: null,
    };
  },
  update: ($, message) => {
    const { model } = $;
    const { run, time, inspected } = model;
    const { chapter } = sceneAt(run, time);
    const seek = (at, hold = true) => {
      const time = Math.max(0, Math.min(run.total, at));
      return $.evolve({ time, inspected: null, playing: !hold && model.playing });
    };
    switch (message._tag) {
      case "Sized":
        return $.evolve({ width: message.width });
      case "PressedPlay":
        return model.playing
          ? $.evolve({ playing: false })
          : ended(model)
            ? seek(0).evolve({ playing: true })
            : $.evolve({ playing: true });
      case "ChangedSpeed":
        return $.evolve({
          speed: SPEEDS[(SPEEDS.indexOf(model.speed) + 1) % SPEEDS.length] ?? 1,
        });
      case "Sought":
        return seek(message.time);
      case "HeldChapter":
        return Object.hasOwn(run.starts, message.chapter)
          ? seek(heldTime(run, message.chapter)).run(
              RevealOnPhone.make({ target: "film" }),
            )
          : $;
      case "Stepped": {
        const chapters = Object.keys(run.starts);
        const index = chapters.indexOf(chapter) + message.direction;
        const target = chapters[Math.max(0, Math.min(chapters.length - 1, index))];
        const nextTime = heldTime(run, target);
        const step = seek(nextTime);
        const line = message.line;
        if (!line) return step;
        const rows = terminalLines(frame(run, nextTime), line.layout);
        if (rows.some(({ at }) => at === line.at)) return step;
        const nearest = rows.reduce(
          (best, row) =>
            !best || Math.abs(row.at - line.at) < Math.abs(best.at - line.at)
              ? row
              : best,
          null,
        );
        return step.run(
          HtmlCommand.focus(
            nearest ? terminalLineRef(line.layout, nearest.at) : Playing,
            noop,
          ),
        );
      }
      case "Skipped":
        return seek(time + message.seconds, false);
      case "WentToStart":
        return seek(0, false);
      case "Ticked": {
        if (!model.playing) return $;
        const next = Math.min(
          run.total,
          time + (Math.min(message.delta, 100) / 1000) * model.speed,
        );
        const stillVisible =
          inspected === null ||
          parts(frame(run, next), true).some(({ id }) => id === inspected);
        return $.evolve({
          time: next,
          playing: next < run.total,
          inspected: stillVisible ? inspected : null,
        });
      }
      case "ChangedFlag": {
        const flags = { ...model.flags, [message.key]: message.enabled };
        const next = compile(flags);
        const start = run.starts[chapter] ?? 0;
        const progress = (time - start) / (chapterEnd(run, chapter) - start);
        const nextStart = next.starts[chapter];
        const timeInRun =
          nextStart === undefined
            ? Math.min(time, next.total)
            : nextStart + progress * (chapterEnd(next, chapter) - nextStart);
        return $.evolve({ flags, run: next, time: timeInRun, inspected: null });
      }
      case "Aimed":
        return inspected === message.id ? $ : $.evolve({ inspected: message.id });
      case "Inspected":
        return $.evolve({
          inspected: message.alt ? inspected : message.id,
          playing: message.id === null && model.playing,
        });
      case "PressedInspect":
        return $.run(ReadInspectionOrder.make());
      case "CycledInspection": {
        const { ids } = message;
        const current = ids.indexOf(inspected);
        return $.evolve({
          playing: false,
          inspected: ids[(current + 1) % ids.length] ?? null,
        }).run(RevealOnPhone.make({ target: "controls" }));
      }
    }
  },
  subscriptions: ({ model }) => [
    model.playing &&
      HtmlSubscription.onAnimationFrame((delta) => MergeMessage.Ticked({ delta })),
  ],
  view: (h, model) => {
    const { id } = h.props;
    const { run, time, width, inspected, flags } = model;
    const current = frame(run, time);
    const phonePart =
      inspected && parts(current, true).find(({ id }) => id === inspected);
    const desktopPart =
      inspected && parts(current, false).find(({ id }) => id === inspected);
    const part = desktopPart || phonePart;
    const word = model.playing ? "Pause" : ended(model) ? "Replay" : "Play";
    // The film's keys, on its own element, each sending what its button's click does.
    const keys = {
      title: "In the merge film",
      at: "host",
      rows: filmKeys(word, Boolean(part)),
    };
    return renderHost(h, (root) =>
      root
        .ref(FilmRoot)
        .onMount(HearSeek({ chapters: Object.keys(run.starts) }))
        .children(
          withKeys(h, keys, () =>
            contents(h, [
              h.p
                .class("film-caption")
                .attrs(words)
                .attr("data-tone", current.captionTone)
                .children(current.caption),
              h.div
                .class("film-stage")
                .attrs(words)
                .ref(Stage)
                .onMount(WatchStage())
                .on("click", ({ alt }) =>
                  alt ? undefined : MergeMessage.Inspected({ id: null, alt }),
                )
                .on("pointermove", ({ pointerType }) =>
                  pointerType === "touch"
                    ? undefined
                    : MergeMessage.Aimed({ id: null }),
                )
                .children(
                  h.div
                    .style({ display: "contents" })
                    .onMount(PublishFrame({ time, width, flags }))
                    .children(
                      desktopFilm(h, run, current, inspected, id, actions),
                      phoneFilm(h, run, current, inspected, width, actions),
                    ),
                  (part
                    ? h.div.onMount(PlaceInspector({ id: part.id, time, width, flags }))
                    : h.div
                  )
                    .class("film-inspect")
                    .attrs({
                      role: "status",
                      hidden: part ? undefined : "",
                      "data-phone-only": phonePart && !desktopPart ? "" : undefined,
                    })
                    .children(
                      h.strong.children(part ? part.label : ""),
                      h.span.children(part ? part.info : ""),
                    ),
                ),
              h.div
                .attrs(offer("div", "film-bar"))
                .ref(Controls)
                .children(
                  h.button
                    .attrs(offer("button", "film-play"))
                    .ref(Playing)
                    .attr(
                      "title",
                      "k play/pause · ←/→ steps · j/l ±2s · i inspect the next element · Esc close",
                    )
                    .on("click", MergeMessage.PressedPlay())
                    .children(word),
                  h.button
                    .attrs(offer("button", "film-previous"))
                    .attr("aria-label", "Previous step")
                    .disabled(current.chapter === "setup")
                    .on("click", MergeMessage.Stepped({ direction: -1 }))
                    .children("Previous"),
                  h.button
                    .attrs(offer("button", "film-next"))
                    .attr("aria-label", "Next step")
                    .disabled(current.chapter === "end")
                    .on("click", MergeMessage.Stepped({ direction: 1 }))
                    .children("Next"),
                  h.input
                    .attrs(offer("input", "film-scrub", { type: "range" }))
                    .attrs({
                      type: "range",
                      name: "film-position",
                      min: "0",
                      step: "0.01",
                      max: String(run.total),
                    })
                    .attr("aria-label", "Film position")
                    .value(String(time))
                    .on("input", ({ value }) =>
                      MergeMessage.Sought({ time: Number(value) }),
                    ),
                  h.button
                    .attrs(offer("button", "film-speed"))
                    .attr("aria-label", `Playback speed, ${model.speed}×`)
                    .on("click", MergeMessage.ChangedSpeed())
                    .children(`${model.speed}×`),
                  h.button
                    .attrs(offer("button", "film-inspect-next"))
                    .attr("aria-label", "Inspect next element")
                    .on("click", MergeMessage.PressedInspect())
                    .children("Inspect"),
                ),
              flagsView(h, flags),
            ]),
          ),
        ),
    );
  },
});

export default defineWidget("lf-merge-film", MergeFilm);
