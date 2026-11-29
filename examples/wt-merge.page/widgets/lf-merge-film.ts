// The merge film's Model holds the run and its position. The active composition
// draws its own visual parts and terminal lines from that position. Drawing either
// composition keeps the run, and a reflow carries focus by terminal line identity.
//
// The film opens paused on the complete setup. Each step route holds the result
// before Play continues. The page's step list asks with the --seek invoker command
// and reads the film's frame property when the component emits change.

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
import { defineWidget, Keys } from "/runtime/effect-widget.js";
import type { DrawnRow } from "/runtime/effect-widget.js";
import {
  preserveReadingRegions,
  scrollIntoView,
  shownWindow,
} from "/runtime/widget-api.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { computePosition, offset, shift } from "/vendor/floating-ui.esm.js";
import { DEFAULT_FLAGS, compile, frame, sceneAt } from "../film.js";
import type { MergeFilm as Run } from "../film.js";
import { desktopFilm, parts, terminalLine } from "../film-view.js";
import { phoneFilm, TerminalLog } from "../phone.js";

const Flag = Schema.Literals([
  "moved",
  "conflict",
  "hookFails",
  "squash",
  "rebase",
  "ff",
  "remove",
]);
type Flag = typeof Flag.Type;
const FLAG_LABELS: Record<Flag, string> = {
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
const NARROW = 560;
const narrow = (width: number) => width > 0 && width < NARROW;

const Host = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);
const RunData = Schema.declare(
  (value): value is Run =>
    typeof value === "object" &&
    value !== null &&
    "scenes" in value &&
    Array.isArray(value.scenes),
);
const TerminalReading = Schema.Struct({ open: Schema.Boolean, top: Schema.Number });
const Model = Schema.Struct({
  flags: Schema.Record(Flag, Schema.Boolean),
  run: RunData,
  time: Schema.Number,
  speed: Schema.Number,
  playing: Schema.Boolean,
  width: Schema.Number,
  inspected: Schema.NullOr(Schema.String),
  terminal: TerminalReading,
});
type Model = typeof Model.Type;

const ReflowFocus = UiSchema.TaggedEnum({
  Line: { at: Schema.String },
  Settings: {},
  Flag: { key: Flag },
  PhoneControl: {},
  Outside: {},
});
export const MergeMessage = UiSchema.TaggedEnum({
  Measured: { width: Schema.Number },
  ReflowReady: {
    width: Schema.Number,
    focused: ReflowFocus,
    terminal: Schema.optional(TerminalReading),
  },
  Reflowed: { focused: ReflowFocus },
  LostLine: {},
  PressedPlay: {},
  ChangedSpeed: {},
  Sought: { time: Schema.Number, reveal: Schema.Boolean },
  HeldChapter: { chapter: Schema.String },
  Stepped: { direction: Schema.Number },
  WentToStart: {},
  Skipped: { seconds: Schema.Number },
  Ticked: { delta: Schema.Number },
  ChangedFlag: { key: Flag, enabled: Schema.Boolean },
  Aimed: { id: Schema.NullOr(Schema.String) },
  Inspected: { id: Schema.NullOr(Schema.String), alt: Schema.Boolean },
  CycledInspection: {},
  Ignored: {},
});
type Msg = typeof MergeMessage.Type;

const chapterEnd = (run: Run, chapter: string) => {
  const last = run.scenes.findLast((scene) => scene.chapter === chapter);
  return last ? last.start + last.dur : run.total;
};

const heldTime = (run: Run, chapter: string) => chapterEnd(run, chapter) - HOLD_END;

const reading = ({ run, time }: Model) => {
  const { chapter, caption, captionTone } = sceneAt(run, time);
  return { chapter, caption, captionTone, status: run.status };
};

const Playing = Html.ref("merge-film.play", "button");
const Controls = Html.ref("merge-film.controls", "div");
const Settings = Html.ref("merge-film.settings", "details");
const FlagControl = Html.ref("merge-film.flag", "input");

const noop = () => Component.noop;
const nearest = { block: "nearest", behavior: "instant" } satisfies Html.ScrollOptions;

const FoldSettings = Command.make(
  "FoldMergeSettings",
  { args: { open: Schema.Boolean } },
  ({ open }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const settings = Option.getOrNull(yield* refs.lookup(Settings));
      if (settings && settings.open !== open) settings.open = open;
      return Component.noop;
    }),
);

const Reflow = Command.make(
  "ReflowMergeFilm",
  {
    args: {
      host: Host,
      phone: Schema.Boolean,
      focused: ReflowFocus,
      top: Schema.Number,
    },
  },
  ({ host, phone, focused, top }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const settings = Option.getOrNull(yield* refs.lookup(Settings));
      host.toggleAttribute("data-phone", phone);
      const open = !phone || focused._tag === "Flag";
      if (settings && settings.open !== open) settings.open = open;
      if (phone && focused._tag === "Line") {
        const line = Option.getOrNull(yield* refs.lookup(terminalLine.at(focused.at)));
        const terminal = line?.closest("details");
        if (terminal && !terminal.open) terminal.open = true;
      }
      if (phone && top > 0) {
        const log = Option.getOrNull(yield* refs.lookup(TerminalLog));
        if (log && log.scrollTop !== top) log.scrollTo({ top, behavior: "instant" });
      }
      layoutChanged(host);
      return MergeMessage.Reflowed({ focused });
    }),
);

const Reveal = Command.make("RevealMergeFilm", { args: { host: Host } }, ({ host }) =>
  Effect.sync(() => {
    scrollIntoView(host, { block: "start", behavior: "smooth" });
    return Component.noop;
  }),
);

function reflowFocus(host: HTMLElement): typeof ReflowFocus.Type {
  const node = host.ownerDocument.activeElement;
  if (!node || !host.contains(node)) return ReflowFocus.Outside();
  const at = node.getAttribute("data-line");
  if (at !== null) return ReflowFocus.Line({ at });
  if (node.matches(".film-settings summary")) return ReflowFocus.Settings();
  const key = Flag.literals.find((key) => node.getAttribute("name") === flagName(key));
  if (key) return ReflowFocus.Flag({ key });
  if (node.matches(".film-previous, .film-next, .film-phone-terminal summary"))
    return ReflowFocus.PhoneControl();
  return ReflowFocus.Outside();
}

// A width crossing replaces the stage's composition. Hold the old reading before
// sending the new width to the view, and release after its microtask draw.
const PrepareReflow = Command.make(
  "PrepareMergeReflow",
  { args: { host: Host, width: Schema.Number } },
  ({ host, width }) =>
    Effect.sync(() => {
      const terminal = host.querySelector<HTMLDetailsElement>(".film-phone-terminal");
      const log = terminal?.querySelector("[data-lf-scroll=terminal]");
      const focused = reflowFocus(host);
      void preserveReadingRegions(
        host,
        () =>
          new Promise<void>((resolve) => {
            nextFrame(() => resolve());
          }),
      );
      return MergeMessage.ReflowReady({
        width,
        focused,
        ...(terminal && {
          terminal: { open: terminal.open, top: log?.scrollTop ?? 0 },
        }),
      });
    }),
);

// The surrounding page invokes seek or sends a native command to the film itself.
// Resize observation reports the stage's width, independent of its content height.
const ReadStage = Mount.makeStream(
  "ReadMergeStage",
  { args: { host: Host } },
  (stage: HTMLElement, { host }) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          const controller = new AbortController();
          const { signal } = controller;
          let width: number | undefined;
          const measure = () => {
            const next = stage.clientWidth;
            if (next === 0 || next === width) return;
            width = next;
            send(MergeMessage.Measured({ width }));
          };
          const observer = sizeObserver(measure);
          observer.observe(stage);
          measure();
          const seek = (time: number) => {
            send(MergeMessage.Sought({ time, reveal: true }));
          };
          Object.assign(host, { seek });
          host.addEventListener(
            "command",
            (event) => {
              if (
                "command" in event &&
                event.command === "--seek" &&
                "source" in event &&
                event.source instanceof HTMLButtonElement
              )
                send(MergeMessage.HeldChapter({ chapter: event.source.value }));
            },
            { signal },
          );
          // Effect UI's HTML events do not expose pointerleave. A touch's pointer
          // leaves immediately after its tap, which should leave the details open.
          stage.addEventListener(
            "pointerleave",
            ({ pointerType }) => {
              if (pointerType !== "touch") send(MergeMessage.Aimed({ id: null }));
            },
            { signal },
          );
          return () => {
            controller.abort();
            observer.disconnect();
            Reflect.deleteProperty(host, "seek");
          };
        }),
        (clean) => Effect.sync(clean),
      ),
    ),
);

const afterCommit = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

const WatchParts = Mount.make(
  "WatchMergeParts",
  {
    args: {
      host: Host,
      time: Schema.Number,
      width: Schema.Number,
      flags: Model.fields.flags,
      playing: Schema.Boolean,
      inspected: Model.fields.inspected,
    },
  },
  (_bar, { host }, changes) =>
    changes.pipe(
      Stream.runForEach(() =>
        Effect.andThen(
          afterCommit,
          Effect.sync(() => {
            layoutChanged(host);
            host.dispatchEvent(new Event("change"));
          }),
        ),
      ),
      Effect.as(Component.noop),
    ),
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
  (inspector: HTMLElement, _, changes) =>
    changes.pipe(
      Stream.switchMap((args) =>
        Stream.fromEffect(
          Effect.gen(function* () {
            yield* afterCommit;
            const stage = inspector.parentElement;
            const part = stage?.querySelector(
              `[data-lf-part="${CSS.escape(args.id)}"]`,
            );
            if (!stage || !part) return;
            const { x, y } = yield* Effect.promise(() =>
              computePosition(part, inspector, {
                placement: "right-start",
                middleware: [
                  offset(10),
                  shift({
                    boundary: stage,
                    rootBoundary: narrow(args.width) ? shownWindow() : "document",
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

const ended = ({ time, run }: Model) => time >= run.total - HOLD_END;

const actions = {
  seek: (time: number) => MergeMessage.Sought({ time, reveal: false }),
  aim: (id: string | null) => MergeMessage.Aimed({ id }),
  inspect: (id: string | null, alt: boolean) => MergeMessage.Inspected({ id, alt }),
};

function filmKeys(word: string, inspected: boolean): DrawnRow<Msg>[] {
  return [
    { id: "merge.play", title: word, keys: ["k"], control: ".film-play" },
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
      control: ".film-inspect-next",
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
const flagName = (key: Flag) => `film-flag-${key}`;
const flagsView = (h: Html.H<Msg>, flags: Model["flags"]) =>
  h.details
    .class("film-settings")
    .ref(Settings)
    .attrs({ open: "", "data-lf-gen": "1" })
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
            .ref(FlagControl.at(key))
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
  props: Schema.Struct({ host: Host, id: Schema.String }),
  model: Model,
  message: MergeMessage,
}).make({
  init: () => {
    const run = compile(DEFAULT_FLAGS);
    return {
      flags: DEFAULT_FLAGS,
      run,
      time: (run.starts.commit ?? 0) - HOLD_END,
      speed: 1,
      playing: false,
      width: 0,
      inspected: null,
      terminal: { open: false, top: 0 },
    };
  },
  update: ($, message) => {
    const { model, props } = $;
    const { run, time, width, inspected } = model;
    const { chapter } = sceneAt(run, time);
    const phone = narrow(width);
    const seek = (at: number, hold = true) => {
      const time = Math.max(0, Math.min(run.total, at));
      return $.evolve({ time, inspected: null, playing: !hold && model.playing });
    };
    const reveal = (step: ReturnType<typeof seek>) =>
      phone
        ? step.run(
            FoldSettings.make({ open: false }),
            Reveal.make({ host: props.host }),
          )
        : step;

    switch (message._tag) {
      case "Measured": {
        const width = message.width;
        return phone === narrow(width)
          ? $.evolve({ width })
          : $.run(PrepareReflow.make({ host: props.host, width }));
      }
      case "ReflowReady": {
        const { width, focused } = message;
        const terminal = message.terminal ?? model.terminal;
        return $.evolve({
          width,
          terminal,
        }).run(
          Reflow.make({
            host: props.host,
            phone: narrow(width),
            focused,
            top: terminal.top,
          }),
        );
      }
      case "Reflowed": {
        const { focused } = message;
        const refocus = <N extends HTMLElement>(destination: Renderer.Ref<N>) =>
          $.run(
            HtmlCommand.focus(destination, noop),
            HtmlCommand.scrollIntoView(destination, noop, nearest),
          );
        if (focused._tag === "Line") {
          const line = terminalLine.at(focused.at);
          return $.run(
            HtmlCommand.focus(line, ({ found }) =>
              found ? Component.noop : MergeMessage.LostLine(),
            ),
            HtmlCommand.scrollIntoView(line, noop, nearest),
          );
        }
        if (!phone && focused._tag === "Settings")
          return refocus(FlagControl.at("moved"));
        if (!phone && focused._tag === "PhoneControl") return refocus(Playing);
        if (focused._tag === "Flag")
          return $.run(
            HtmlCommand.scrollIntoView(FlagControl.at(focused.key), noop, nearest),
          );
        return $;
      }
      case "LostLine":
        return $.run(
          HtmlCommand.focus(Playing, noop),
          HtmlCommand.scrollIntoView(Playing, noop, nearest),
        );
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
      case "Sought": {
        const step = seek(message.time);
        return message.reveal ? reveal(step) : step;
      }
      case "HeldChapter":
        return run.starts[message.chapter] === undefined
          ? $
          : reveal(seek(heldTime(run, message.chapter)));
      case "Stepped": {
        const chapters = Object.keys(run.starts);
        const index = chapters.indexOf(chapter) + message.direction;
        const target = chapters[Math.max(0, Math.min(chapters.length - 1, index))];
        return target === undefined ? $ : seek(heldTime(run, target));
      }
      case "Skipped":
        return seek(time + message.seconds, false);
      case "WentToStart":
        return seek(0, false);
      case "Ticked": {
        if (!model.playing) return $;
        const next = Math.min(run.total, time + (message.delta / 1000) * model.speed);
        const stillVisible =
          inspected === null ||
          parts(frame(run, next), phone).some(({ id }) => id === inspected);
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
      case "CycledInspection": {
        const visible = parts(frame(run, time), phone);
        const current = visible.findIndex(({ id }) => id === inspected);
        const step = $.evolve({
          playing: false,
          inspected: visible[(current + 1) % visible.length]?.id ?? null,
        });
        return phone
          ? step.run(
              FoldSettings.make({ open: false }),
              HtmlCommand.scrollIntoView(Controls, noop, nearest),
            )
          : step;
      }
      case "Ignored":
        return $;
    }
  },
  subscriptions: ({ model }) => [
    model.playing &&
      HtmlSubscription.onAnimationFrame((delta) => MergeMessage.Ticked({ delta })),
  ],
  view: (h, model) => {
    const { host, id } = h.props;
    const { run, time, width, inspected, flags } = model;
    const phone = narrow(width);
    const current = frame(run, time);
    const part = inspected && parts(current, phone).find(({ id }) => id === inspected);
    const word = model.playing ? "Pause" : ended(model) ? "Replay" : "Play";
    return h.div
      .style({ display: "contents" })
      .onMount(
        Keys({
          scope: {
            title: "In the merge film",
            escape: "inner",
            rows: filmKeys(word, Boolean(part)),
          },
        }),
      )
      .children(
        h.p
          .class("film-caption")
          .attrs(words)
          .attr("data-tone", current.captionTone)
          .children(current.caption),
        h.div
          .class("film-stage")
          .attrs(words)
          .onMount(ReadStage({ host }))
          .on("click", ({ alt }) =>
            alt ? undefined : MergeMessage.Inspected({ id: null, alt }),
          )
          .on("pointermove", ({ pointerType }) =>
            pointerType === "touch" ? undefined : MergeMessage.Aimed({ id: null }),
          )
          .children(
            phone
              ? phoneFilm(
                  h,
                  run,
                  current,
                  inspected,
                  width,
                  actions,
                  model.terminal.open,
                )
              : desktopFilm(h, run, current, inspected, id, actions),
            (part
              ? h.div.onMount(PlaceInspector({ id: part.id, time, width, flags }))
              : h.div
            )
              .class("film-inspect")
              .attrs({ role: "status", hidden: part ? undefined : "" })
              .children(
                h.strong.children(part ? part.label : ""),
                h.span.children(part ? part.info : ""),
              ),
          ),
        h.div
          .attrs(offer("div", "film-bar"))
          .ref(Controls)
          .onMount(
            WatchParts({ host, time, width, flags, playing: model.playing, inspected }),
          )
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
                MergeMessage.Sought({ time: Number(value), reveal: false }),
              ),
            h.button
              .attrs(offer("button", "film-speed"))
              .attr("aria-label", `Playback speed, ${model.speed}×`)
              .on("click", MergeMessage.ChangedSpeed())
              .children(`${model.speed}×`),
            h.button
              .attrs(offer("button", "film-inspect-next"))
              .attr("aria-label", "Inspect next element")
              .on("click", MergeMessage.CycledInspection())
              .children("Inspect"),
          ),
        flagsView(h, flags),
      );
  },
});

defineWidget("lf-merge-film", MergeFilm, {
  inputs: (host) => ({ host, id: host.id }),
  members: {
    frame: { get: reading, set: () => MergeMessage.Ignored() },
  },
});
