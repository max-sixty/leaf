/* lf-motion: one transport for page-authored illustrations and compared video
 * recordings, drawn by an Effect UI component (runtime/effect-widget.js) in the page's
 * own tree: `<lf-motion>`, which the view draws itself (`drawRoot`), holding a transport
 * above the authored previews it draws via `drawSource`.
 *
 * The Model is what the user does with the study: the clock's time, its speed and
 * whether it plays, and what it was told by the page around it (reduced motion, whether
 * any recording or subscribed drawing widget stands in the study, a failed playback or
 * frame). Descendant drawing widgets subscribe to `MotionClock` (`reads` + optional
 * `report` + `$.send(MotionClock, ...)`) to draw pure frames from `{ time, rate,
 * playing, duration, reduced }` and report readiness or draw failures. Recordings are
 * DOM work after each commit, done by one mount on `<lf-motion>` (`DriveStudy`): it
 * normalizes child `<video>` elements, seeks, plays and pauses them, and reports what
 * the page tells it back as messages.
 *
 * Descendant videos play on their native media clocks. The study normalizes child
 * `<video>` elements for the shared transport (muted, inline, and without native
 * autoplay, looping or controls) so they cannot fight the clock. The furthest video
 * time drives the shared timeline; seeking and pausing align all views to that time.
 * Videos are never sought on animation frames: the browser owns decoding and playback.
 * The author owns geometry, duration and meaning.
 *
 * The transport reads nothing from the authored previews beyond whether any video stands
 * in them, so a revision edits inside the study in place: the clock and its playback
 * carry on, and the browser's scroll anchoring keeps the reader's place among the
 * previews. A recording a revision adds joins the clock once its metadata loads.
 *
 * Playback, speed and scrubbing are local inspection, never page events: the clock's
 * time and speed are kept in the tab (`Kept`) whenever it comes to rest. The clock
 * starts still, stops on disconnect, inspection and the user's own input in the study
 * (a press, key or text in the previews — a scroll past them doesn't count — the window
 * losing focus, or the tab hiding), and resumes only on Play. Reduced motion turns Play
 * into Show end, which seeks to the end, and leaves manual seeking available.
 *
 * Play is the widget's own button: its click plays, and the transport draws it
 * `aria-disabled` while there is nothing to play. Its command binds no key, and Leaf's
 * command reference lists it for the study (`withKeys`) and runs it as the click does. A playback failure says so in
 * the clock's place and reaches Leaf as the element's `error` event. A frame that fails
 * shows the failure box under the transport, with the study still standing, and stops
 * the clock: the box stays until a frame draws. */
import {
  Command,
  Component,
  Effect,
  Html,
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
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  Kept,
  type SourceNode,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { failureView, reportFailure } from "/runtime/lib/failure.js";
import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import { keeps } from "/runtime/lib/keeps.js";

const RATES = [1, 0.5, 0.25];
// The input that pauses playback is the user's own, inside the previews. Scrolling
// (`wheel` or touch-scroll `pointerdown`) reads stacked previews rather than taking
// control of one, so touch pauses on `click` while mouse/pen still pause on `pointerdown`.
const INPUTS = ["click", "keydown", "input"];
// The class of the study's controls, which the view draws and the Mount tells apart.
const CONTROLS = "lf-motion-controls";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

// The clock at rest, as the tab keeps it.
const KeptClock = Schema.Struct({ time: Schema.Number, rate: Schema.Number });
const decodeClock = Schema.decodeUnknownOption(KeptClock);

const MotionClockState = Schema.Struct({
  time: Schema.Number,
  rate: Schema.Number,
  playing: Schema.Boolean,
  duration: Schema.Number,
  reduced: Schema.Boolean,
});
export type MotionClockState = typeof MotionClockState.Type;

const MotionReport = Schema.Struct({
  ready: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.NullOr(Schema.String)),
});
type MotionReport = typeof MotionReport.Type;

export const MotionClockMessage = UiSchema.TaggedEnum({
  Play: {},
  Pause: {},
  Seek: { time: Schema.Number },
  FailedDraw: { message: Schema.String },
  Drew: {},
});
export type MotionClockMessage = typeof MotionClockMessage.Type;

/** Shared clock key exposed by `<lf-motion>` to descendant drawing widgets:
 *  shares `{ time, rate, playing, duration, reduced }`, accepts `Play`, `Pause`, `Seek`,
 *  `FailedDraw`, and `Drew` via `$.send(MotionClock, ...)`, and collects `{ ready?,
 *  error? }` reports so Play enables when a descendant drawing widget subscribes. */
export const MotionClock = Component.sharedKey({
  name: "MotionClock",
  schema: MotionClockState,
  message: MotionClockMessage,
  receives: ["Play", "Pause", "Seek", "FailedDraw", "Drew"],
  reports: MotionReport,
});

const ScopeMessage = UiSchema.TaggedEnum({
  Play: {},
  Pause: {},
  Seek: { time: Schema.Number },
  FailedDraw: { message: Schema.String },
  Drew: {},
  Collected: { reports: Schema.Array(MotionReport) },
});

const MotionClockScope = Html.component({
  name: "MotionClock",
  props: MotionClockState,
  model: Schema.Null,
  message: ScopeMessage,
  events: ScopeMessage,
  shares: {
    key: MotionClock,
    schema: MotionClockState,
    value: ({ props }) => ({
      time: props.time,
      rate: props.rate,
      playing: props.playing,
      duration: props.duration,
      reduced: props.reduced,
    }),
    receives: ["Play", "Pause", "Seek", "FailedDraw", "Drew"],
    collects: {
      schema: MotionReport,
      onChange: (reports) => ScopeMessage.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Play: ($) => $.emit(ScopeMessage.Play()),
    Pause: ($) => $.emit(ScopeMessage.Pause()),
    Seek: ($, { time }) => $.emit(ScopeMessage.Seek({ time })),
    FailedDraw: ($, { message }) => $.emit(ScopeMessage.FailedDraw({ message })),
    Drew: ($) => $.emit(ScopeMessage.Drew()),
    Collected: ($, { reports }) => $.emit(ScopeMessage.Collected({ reports })),
  },
  parts: () => ({}),
});

const MotionProps = Schema.Struct({
  ...widgetProps,
  duration: Schema.optional(Schema.NullOr(Schema.Number)),
  label: Schema.optional(Schema.String),
});
type MotionProps = typeof MotionProps.Type;

const MotionModel = Schema.Struct({
  time: Schema.Number,
  rate: Schema.Number,
  playing: Schema.Boolean,
  reduced: Schema.Boolean,
  videos: Schema.Boolean,
  subscribers: Schema.Boolean,
  inferredDuration: Schema.Number,
  // A playback the browser refused, which the clock's place says.
  failure: Schema.NullOr(Schema.String),
  // Why the last frame failed to draw, which the failure box says.
  broken: Schema.NullOr(Schema.String),
});
type MotionModel = typeof MotionModel.Type;

export const MotionMessage = UiSchema.TaggedEnum({
  ClickedPlay: {},
  RequestedPlay: {},
  Sought: { time: Schema.Number },
  ChoseRate: { rate: Schema.Number },
  Interrupted: {},
  TickedFrame: { delta: Schema.Number },
  ReadVideos: { time: Schema.Number, ended: Schema.Boolean },
  FoundVideos: {
    any: Schema.Boolean,
    duration: Schema.optional(Schema.Number),
    complete: Schema.optional(Schema.Boolean),
  },
  CollectedReports: { reports: Schema.Array(MotionReport) },
  FailedPlayback: {},
  FailedDraw: { message: Schema.String },
  Drew: {},
  ChangedMotion: { reduced: Schema.Boolean },
});
type MotionMessage = typeof MotionMessage.Type;

const explicitDurationOf = (props: MotionProps): number | null => {
  if (props.duration !== undefined) {
    return props.duration !== null &&
      Number.isFinite(props.duration) &&
      props.duration > 0
      ? props.duration
      : null;
  }
  const attr = props.attrs?.duration;
  if (attr === undefined) return null;
  const parsed = Number(attr);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const durationOf = (
  props: MotionProps,
  model: { readonly inferredDuration: number },
): number => explicitDurationOf(props) ?? model.inferredDuration;

const labelOf = (props: MotionProps): string =>
  props.label ?? props.attrs?.["aria-label"] ?? "";

const motionIdOf = (props: MotionProps): string => props.id ?? props.attrs?.id ?? "";

const hasVideoInSource = (children: readonly SourceNode[] | undefined): boolean => {
  if (!children) return false;
  for (const child of children) {
    if (typeof child === "string") continue;
    if (child.tag === "video") return true;
    if (child.tag === "lf-motion" || child.tag === "template" || child.opaque) continue;
    if (hasVideoInSource(child.children)) return true;
  }
  return false;
};

const playable = (model: { readonly videos: boolean; readonly subscribers: boolean }) =>
  model.videos || model.subscribers;

const clamp = (time: number, duration: number) => Math.max(0, Math.min(duration, time));

// The study's own element, `<lf-motion>`, which its failures reach Leaf from.
const MotionRoot = Renderer.ref<HTMLElement>("Motion.root");

const ReportDrawFailure = Command.make(
  "MotionReportDrawFailure",
  { args: { message: Schema.String } },
  ({ message }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(MotionRoot));
      if (host) reportFailure(host, new Error(message));
      return Component.noop;
    }),
);

const persistClock = (
  props: MotionProps,
  model: Pick<MotionModel, "time" | "rate" | "playing">,
) => {
  const id = motionIdOf(props);
  if (!id || model.playing) return [];
  return [
    Kept.set(
      { id, name: "clock", scope: props.scope },
      { time: model.time, rate: model.rate },
    ),
  ];
};

// The study's Play command, named by the word its button says now. A row with no run
// names the press its control makes (dom/keyboard/bindings.js).
// Play binds no key; `?` lists it for the study, and runs it as a click does.
const motionKeys = (word: string, canPlay: boolean): DrawnKeys<MotionMessage> => ({
  title: "In a motion study",
  at: "host",
  rows: [
    {
      id: "motion.play",
      title: word,
      when: canPlay,
      message: MotionMessage.ClickedPlay(),
    },
  ],
});

interface StudyArgs {
  readonly time: number;
  readonly duration: number;
  readonly rate: number;
  readonly playing: boolean;
}

/** Put a child recording under the study's shared transport: muted and inline, with
 *  native autoplay, looping and controls off so they cannot fight the clock. */
export function normalizeVideo(video: HTMLVideoElement) {
  if (!video.muted) video.muted = true;
  if (!video.playsInline) video.playsInline = true;
  keeps(video, "playsinline", "");
  if (video.autoplay) video.autoplay = false;
  if (video.hasAttribute("autoplay")) video.removeAttribute("autoplay");
  if (video.loop) video.loop = false;
  if (video.hasAttribute("loop")) video.removeAttribute("loop");
  if (video.controls) video.controls = false;
  if (video.hasAttribute("controls")) video.removeAttribute("controls");
}

// What the previews show, after each commit: child recordings, which it normalizes,
// seeks while the clock stands, plays while it runs and reads on every animation frame
// meanwhile. It reports what it read and what failed, and pauses playback on user input
// inside the previews or on `lf-inspect`.
const DriveStudy = Mount.makeStream(
  "DriveStudy",
  {
    args: {
      time: Schema.Number,
      duration: Schema.Number,
      rate: Schema.Number,
      playing: Schema.Boolean,
    },
  },
  (host: HTMLElement, _args, changes) =>
    Stream.callback<MotionMessage>((queue) =>
      Effect.gen(function* () {
        const send = (message: MotionMessage) => Queue.offerUnsafe(queue, message);
        // The study's own controls, which the view draws as the host's child: input
        // there runs the clock rather than interrupting it. They are told apart by
        // their selector, as the kit's Dismissal tells its inside (`insideSelector`), and
        // a study a preview nests keeps its own.
        const inControls = (target: EventTarget | null) =>
          target instanceof Element &&
          target.closest(`.${CONTROLS}`)?.parentElement === host;
        // The recordings the previews hold as drawn; the observer below hears any that
        // arrive later.
        const videos = (): HTMLVideoElement[] =>
          [...host.querySelectorAll("video")].filter(
            (video) => video.closest("lf-motion") === host,
          );
        let last: StudyArgs | undefined;
        let frame: number | null = null;
        let found: boolean | undefined;
        let lastDuration: number | undefined;
        let lastComplete: boolean | undefined;

        const report = () => {
          const list = videos();
          let maxDuration = 0;
          let complete = true;
          for (const video of list) {
            normalizeVideo(video);
            if (!last?.playing && !video.paused) video.pause();
            if (Number.isFinite(video.duration) && video.duration > 0)
              maxDuration = Math.max(
                maxDuration,
                Math.max(1, Math.round(video.duration * 1000)),
              );
            else complete = false;
          }
          const any = list.length > 0;
          if (
            any !== found ||
            maxDuration !== lastDuration ||
            complete !== lastComplete
          )
            send(MotionMessage.FoundVideos({ any, duration: maxDuration, complete }));
          found = any;
          lastDuration = maxDuration;
          lastComplete = complete;
        };
        // Every video is sought once any is off the time: a seek lands on the media's
        // own precision (Chromium truncates to whole microseconds), so a video left
        // unsought could stand a microsecond from the ones moved to the same time.
        const seek = (time: number) => {
          const seeks = videos().map((video) => ({
            video,
            at: Math.min(time / 1000, video.duration || Infinity),
          }));
          if (seeks.every(({ video, at }) => video.currentTime === at)) return;
          for (const { video, at } of seeks) video.currentTime = at;
        };
        const read = (list: HTMLVideoElement[]) => ({
          time: Math.max(...list.map((video) => video.currentTime * 1000)),
          ended: list.every((video) => video.ended),
        });
        const stop = () => {
          if (frame !== null) cancelAnimation(frame);
          frame = null;
          for (const video of videos()) video.pause();
        };
        const tick = () => {
          frame = nextAnimation(tick);
          // A study detached from the document stops, as the browser pauses its
          // recordings there.
          if (!host.isConnected) return interrupt();
          const list = videos();
          if (list.length) send(MotionMessage.ReadVideos(read(list)));
        };
        const play = () => {
          for (const video of videos())
            video.play().catch((error: Error) => {
              // A pause or seek may interrupt the browser's pending play request.
              if (error.name === "AbortError") return;
              reportFailure(host, new Error(`Playback failed: ${error.message}`));
              send(MotionMessage.FailedPlayback());
            });
          frame = nextAnimation(tick);
        };

        const apply = (args: StudyArgs) => {
          const before = last;
          last = args;
          const moved = args.time !== before?.time;
          const started = args.playing && !before?.playing;
          for (const video of videos())
            if (video.playbackRate !== args.rate) video.playbackRate = args.rate;
          if (!args.playing && before?.playing) {
            stop();
            // Paused where the recordings stand rather than at the last frame read.
            const list = videos();
            if (!moved && list.length) {
              const { time } = read(list);
              seek(time);
              send(MotionMessage.ReadVideos({ time, ended: false }));
            }
          }
          if (!args.playing && moved) seek(args.time);
          if (started) {
            seek(args.time);
            play();
          }
        };

        const listen = (
          target: EventTarget,
          type: string,
          listener: (event: Event) => void,
          options: AddEventListenerOptions = {},
        ) =>
          Effect.acquireRelease(
            Effect.sync(() => target.addEventListener(type, listener, options)),
            () =>
              Effect.sync(() => target.removeEventListener(type, listener, options)),
          );
        const interrupt = () => {
          if (last?.playing) send(MotionMessage.Interrupted());
        };
        const interruptPreview = (event: Event) => {
          if (inControls(event.target)) return;
          interrupt();
        };
        const interruptPointer = (event: Event) => {
          if (
            inControls(event.target) ||
            (event instanceof PointerEvent && event.pointerType === "touch")
          )
            return;
          interrupt();
        };
        yield* listen(host, "pointerdown", interruptPointer, {
          capture: true,
          passive: true,
        });
        for (const type of INPUTS)
          yield* listen(host, type, interruptPreview, {
            capture: true,
            passive: true,
          });
        yield* listen(host, "lf-inspect", interrupt);
        // A revision that adds or removes a preview says whether any recording stands.
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const changed = new MutationObserver((records) => {
              if (records.some((record) => !inControls(record.target))) report();
            });
            changed.observe(host, { childList: true, subtree: true });
            return changed;
          }),
          (changed) => Effect.sync(() => changed.disconnect()),
        );
        // Media events don't bubble but do pass the host on capture, so a recording
        // a revision adds joins the clock, and gives Play something to play.
        yield* listen(
          host,
          "loadedmetadata",
          () => {
            if (last) seek(last.time);
            report();
          },
          { capture: true },
        );
        yield* Effect.addFinalizer(() => Effect.sync(stop));
        report();
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => apply(args)),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

export const Motion = Html.component({
  name: "Motion",
  props: MotionProps,
  model: MotionModel,
  message: MotionMessage,
}).make({
  init: ({ props }) => {
    const explicit = explicitDurationOf(props);
    const kept = Option.getOrUndefined(decodeClock(props.kept?.clock));
    const initialTime = kept?.time ?? 0;
    return {
      time: explicit === null ? Math.max(0, initialTime) : clamp(initialTime, explicit),
      rate: kept?.rate ?? 1,
      playing: false,
      reduced: false,
      videos: hasVideoInSource(props.children),
      subscribers: false,
      inferredDuration: 0,
      failure: null,
      broken: null,
    };
  },
  update: {
    ClickedPlay: ($) => {
      const { model, props } = $;
      const duration = durationOf(props, model);
      if (!playable(model) && !hasVideoInSource(props.children)) return $;
      if (model.playing) {
        const next = { ...model, playing: false };
        return $.set(next).run(...persistClock(props, next));
      }
      if (model.reduced) {
        const next = { ...model, time: duration, failure: null };
        return $.set(next).run(...persistClock(props, next));
      }
      return $.evolve({
        playing: true,
        failure: null,
        time: duration > 0 && model.time >= duration ? 0 : model.time,
      });
    },
    RequestedPlay: ($) => {
      const { model, props } = $;
      const duration = durationOf(props, model);
      if ((!playable(model) && !hasVideoInSource(props.children)) || model.playing)
        return $;
      if (model.reduced) {
        const next = { ...model, time: duration, failure: null };
        return $.set(next).run(...persistClock(props, next));
      }
      return $.evolve({
        playing: true,
        failure: null,
        time: duration > 0 && model.time >= duration ? 0 : model.time,
      });
    },
    Sought: ($, { time }) => {
      const duration = durationOf($.props, $.model);
      const next = {
        ...$.model,
        time: duration > 0 ? clamp(time, duration) : Math.max(0, time),
        playing: false,
        failure: null,
      };
      return $.set(next).run(...persistClock($.props, next));
    },
    ChoseRate: ($, { rate }) => {
      const next = { ...$.model, rate };
      return $.set(next).run(...persistClock($.props, next));
    },
    Interrupted: ($) => {
      const next = { ...$.model, playing: false };
      return $.set(next).run(...persistClock($.props, next));
    },
    // The illustrations' clock, while no recording keeps the time.
    TickedFrame: ($, { delta }) => {
      const { model, props } = $;
      if (!model.playing || model.videos) return $;
      const duration = durationOf(props, model);
      const time = Math.min(duration, model.time + delta * model.rate);
      const next = { ...model, time, playing: time < duration };
      return $.set(next).run(...persistClock(props, next));
    },
    ReadVideos: ($, { time, ended }) => {
      const duration = durationOf($.props, $.model);
      if (duration <= 0) {
        const next = {
          ...$.model,
          time: Math.max(0, time),
          playing: $.model.playing && !ended,
        };
        return $.set(next).run(...persistClock($.props, next));
      }
      const at = ended ? duration : Math.min(duration, time);
      const next = { ...$.model, time: at, playing: $.model.playing && at < duration };
      return $.set(next).run(...persistClock($.props, next));
    },
    FoundVideos: ($, { any, duration = 0, complete = true }) => {
      const explicit = explicitDurationOf($.props);
      const effective = explicit ?? duration;
      const shouldClamp = explicit !== null || complete;
      return $.evolve({
        videos: any,
        inferredDuration: duration,
        ...(shouldClamp && effective > 0 && $.model.time > effective
          ? { time: effective }
          : {}),
      });
    },
    CollectedReports: ($, { reports }) => {
      const subscribers = reports.some((report) => report.ready !== false);
      const reportedError =
        reports.find((report) => Boolean(report.error))?.error ??
        (subscribers &&
        !$.model.videos &&
        !hasVideoInSource($.props.children) &&
        durationOf($.props, $.model) <= 0
          ? "Give duration in milliseconds for illustrations"
          : null);
      if (reportedError && reportedError !== $.model.broken) {
        const next = {
          ...$.model,
          subscribers,
          broken: reportedError,
          playing: false,
        };
        return $.set(next).run(
          ...persistClock($.props, next),
          ReportDrawFailure.make({ message: reportedError }),
        );
      }
      const cleared =
        !reportedError &&
        $.model.broken !== null &&
        reports.some((report) => report.error === null);
      if (subscribers === $.model.subscribers && !cleared) return $;
      return $.evolve({
        subscribers,
        ...(cleared && { broken: null }),
      });
    },
    FailedPlayback: ($) => {
      const next = { ...$.model, failure: "Failed", playing: false };
      return $.set(next).run(...persistClock($.props, next));
    },
    FailedDraw: ($, { message: why }) => {
      const next = { ...$.model, broken: why, playing: false };
      return $.set(next).run(
        ...persistClock($.props, next),
        ReportDrawFailure.make({ message: why }),
      );
    },
    Drew: ($) => $.evolve({ broken: null }),
    ChangedMotion: ($, { reduced }) => {
      if (reduced && $.model.playing) {
        const next = {
          ...$.model,
          reduced,
          time: durationOf($.props, $.model),
          playing: false,
        };
        return $.set(next).run(...persistClock($.props, next));
      }
      return $.evolve({ reduced });
    },
  },
  view: (h, model) => {
    const duration = durationOf(h.props, model);
    const label = labelOf(h.props);
    const shownTime = duration > 0 ? Math.min(model.time, duration) : 0;
    const word = model.playing ? "Pause" : model.reduced ? "Show end" : "Play";
    const canPlay = playable(model) || hasVideoInSource(h.props.children);
    return drawRoot(h, (root) =>
      root
        .ref(MotionRoot)
        .onMount(
          DriveStudy({
            time: model.time,
            duration,
            rate: model.rate,
            playing: model.playing,
          }),
        )
        .children(
          withKeys(h, motionKeys(word, canPlay), () =>
            h.div
              .attrs(offerAttributes("div", CONTROLS))
              .attr("part", "controls")
              .attr("role", "group")
              .attr("aria-label", label)
              .children(
                // The play button wears the symbol role's face and names its action, which
                // its state turns.
                actionPress(
                  h,
                  "symbol",
                  "lf-motion-play",
                  word,
                  { key: "play", action: model.playing ? "pause" : "play" },
                  (press) =>
                    press
                      .attr("part", "play")
                      .attr("aria-disabled", canPlay ? undefined : "true")
                      .on("click", MotionMessage.ClickedPlay()),
                ),
                h.input
                  .attrs(offerAttributes("input", "lf-motion-time", { type: "range" }))
                  .attr("part", "time")
                  .attr("type", "range")
                  .attr("name", "time")
                  .attr("min", "0")
                  .attr("max", String(duration))
                  .attr("step", "1")
                  .attr("aria-label", "Time")
                  .attr("aria-valuetext", `${Math.round(model.time)} milliseconds`)
                  .value(String(shownTime))
                  .on("input", ({ value }) =>
                    MotionMessage.Sought({ time: Number(value) }),
                  ),
                h.span
                  .attrs(offerAttributes("span", "lf-motion-clock"))
                  .attr("part", "clock")
                  .children(model.failure ?? `${Math.round(model.time)} ms`),
                h.label
                  .attrs(offerAttributes("label", "lf-motion-speed"))
                  .attr("part", "speed")
                  .children(
                    "Speed",
                    h.select
                      .attrs(offerAttributes("select"))
                      .attr("part", "speed-select")
                      .attr("name", "speed")
                      .value(String(model.rate))
                      .on("change", ({ value }) =>
                        MotionMessage.ChoseRate({ rate: Number(value) }),
                      )
                      .children(
                        RATES.map((rate) =>
                          h.option.attr("value", String(rate)).children(`${rate}×`),
                        ),
                      ),
                  ),
              ),
          ),
          model.broken
            ? failureView(h, "lf-motion", model.broken).attr("part", "error")
            : null,
          MotionClockScope(h, {
            key: "clock",
            props: {
              time: model.time,
              rate: model.rate,
              playing: model.playing,
              duration,
              reduced: model.reduced,
            },
            onEmit: {
              Play: () => MotionMessage.RequestedPlay(),
              Pause: () => MotionMessage.Interrupted(),
              Seek: ({ time }) => MotionMessage.Sought({ time }),
              FailedDraw: ({ message }) => MotionMessage.FailedDraw({ message }),
              Drew: () => MotionMessage.Drew(),
              Collected: ({ reports }) => MotionMessage.CollectedReports({ reports }),
            },
            view: () => contents(h, drawSource(h, h.props.children ?? [])),
          }),
        ),
    );
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery(REDUCED_MOTION, (reduced) =>
      MotionMessage.ChangedMotion({ reduced }),
    ),
    model.playing &&
      !model.videos &&
      HtmlSubscription.onAnimationFrame((delta) =>
        MotionMessage.TickedFrame({ delta }),
      ),
    model.playing && HtmlSubscription.onWindow("blur", MotionMessage.Interrupted()),
    model.playing &&
      HtmlSubscription.onVisibility((visible) =>
        visible ? undefined : MotionMessage.Interrupted(),
      ),
  ],
});

export default defineWidget("lf-motion", Motion, {
  kept: ["clock"],
});
