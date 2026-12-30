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
 * driven after commit by one mount on `<lf-motion>` (`DriveStudy`), which seeks, plays
 * and pauses them, and reports what the page tells it back as messages.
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
  SourceNodes,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { failureView, reportFailure } from "/runtime/lib/failure.js";
import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import { clamp } from "/runtime/lib/rect.js";
import { walkSourceElements } from "/runtime/lib/source-nodes.js";

const RATES = [1, 0.5, 0.25];
// The input that pauses playback is the user's own, inside the previews. Scrolling
// (`wheel` or touch-scroll `pointerdown`) reads stacked previews rather than taking
// control of one, so touch pauses on `click` while mouse/pen still pause on `pointerdown`.
const INPUTS = ["pointerdown", "click", "keydown", "input"];
// The class of the study's controls, which the view draws and the Mount tells apart.
const CONTROLS = "lf-motion-controls";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

// The clock at rest, as the tab keeps it.
const KeptClock = Schema.Struct({ time: Schema.Number, rate: Schema.Number });
export const MotionKept = Kept.atom({
  key: "clock",
  schema: KeptClock,
  defaultValue: () => ({ time: 0, rate: 1 }),
});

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

const CLOCK_MESSAGES = {
  Play: {},
  Pause: {},
  Seek: { time: Schema.Number },
  FailedDraw: { message: Schema.String },
  Drew: {},
};
export const MotionClockMessage = UiSchema.TaggedEnum(CLOCK_MESSAGES);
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
  ...CLOCK_MESSAGES,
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
    value: ({ props }) => props,
    receives: ["Play", "Pause", "Seek", "FailedDraw", "Drew"],
    collects: {
      schema: MotionReport,
      onChange: (reports) => ScopeMessage.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

const MotionProps = Schema.Struct({
  ...widgetProps,
  initialClock: Schema.optional(KeptClock),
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
    duration: Schema.Number,
    complete: Schema.Boolean,
  },
  CollectedReports: { reports: Schema.Array(MotionReport) },
  FailedPlayback: {},
  FailedDraw: { message: Schema.String },
  Drew: {},
  ChangedMotion: { reduced: Schema.Boolean },
});
type MotionMessage = typeof MotionMessage.Type;

const explicitDurationOf = (props: MotionProps): number | null => {
  const duration = Number(props.attrs?.duration);
  return duration > 0 ? duration : null;
};

const durationOf = (
  props: MotionProps,
  model: { readonly inferredDuration: number },
): number => explicitDurationOf(props) ?? model.inferredDuration;

const hasVideoInSource = (children: readonly SourceNode[] | undefined): boolean => {
  for (const node of walkSourceElements(children, ({ tag }) => tag === "lf-motion"))
    if (node.tag === "video") return true;
  return false;
};

const playable = (model: { readonly videos: boolean; readonly subscribers: boolean }) =>
  model.videos || model.subscribers;

// `time` within a study `duration` long, or non-negative while nothing says how long it is.
const clampTime = (time: number, duration: number) =>
  clamp(time, 0, duration > 0 ? duration : Infinity);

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

type MotionUpdate = Component.Update<MotionModel, MotionMessage, never, MotionProps>;

// Makes `change` to the study, whose clock the tab keeps wherever it comes to rest.
const setClock = ($: MotionUpdate, change: Partial<MotionModel>) => {
  const next = { ...$.model, ...change };
  const { id } = $.props;
  const { time, rate, playing } = next;
  return $.set(next).run(
    ...(id && !playing ? [MotionKept.set($.props, { time, rate })] : []),
  );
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

const NO_CHILDREN: readonly SourceNode[] = [];

const StudyArgs = {
  time: Schema.Number,
  rate: Schema.Number,
  playing: Schema.Boolean,
  children: SourceNodes,
};
type StudyArgs = Schema.Struct.Type<typeof StudyArgs>;

// What the previews show, after each commit: child recordings, which it seeks while the
// clock stands, plays while it runs and reads on every animation frame meanwhile. It
// reports what it read and what failed, and pauses playback on user input inside the
// previews or on `lf-inspect`.
const DriveStudy = Mount.makeStream(
  "DriveStudy",
  { args: StudyArgs },
  (host: HTMLElement, _args, changes) =>
    Stream.callback<MotionMessage>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const send = (message: MotionMessage) => Queue.offerUnsafe(queue, message);
        // The study's own controls, which the view draws as the host's child: input
        // there runs the clock rather than interrupting it. They are told apart by
        // their selector, as the kit's Dismissal tells its inside (`insideSelector`), and
        // a study a preview nests keeps its own.
        const inControls = (target: EventTarget | null) =>
          target instanceof Element &&
          target.closest(`.${CONTROLS}`)?.parentElement === host;
        // The recordings owned by this study, queried live so late-inserted videos join too.
        const videos = (): HTMLVideoElement[] =>
          [...host.querySelectorAll("video")].filter(
            (video) => video.closest("lf-motion") === host,
          );
        let last: StudyArgs | undefined;
        let frame: number | null = null;

        const report = () => {
          const list = videos();
          let maxDuration = 0;
          let complete = true;
          for (const video of list) {
            // A recording the page or a widget in it draws keeps to the study's clock.
            for (const name of ["autoplay", "loop", "controls"])
              video.toggleAttribute(name, false);
            for (const name of ["muted", "playsinline"])
              video.toggleAttribute(name, true);
            // The attribute mutes a recording only as it is created.
            if (!video.muted) video.muted = true;
            if (!last?.playing && !video.paused) video.pause();
            if (Number.isFinite(video.duration) && video.duration > 0)
              maxDuration = Math.max(
                maxDuration,
                Math.max(1, Math.round(video.duration * 1000)),
              );
            else complete = false;
          }
          send(
            MotionMessage.FoundVideos({
              any: list.length > 0,
              duration: maxDuration,
              complete,
            }),
          );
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
          const revised = before !== undefined && args.children !== before.children;
          if (revised) report();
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

        const interrupt = () => {
          if (last?.playing) send(MotionMessage.Interrupted());
        };
        const interruptPreview = (event: Event) => {
          const scrolls =
            event.type === "pointerdown" &&
            (event as PointerEvent).pointerType === "touch";
          if (!scrolls && !inControls(event.target)) interrupt();
        };
        for (const type of INPUTS)
          host.addEventListener(type, interruptPreview, {
            capture: true,
            passive: true,
            signal,
          });
        host.addEventListener("lf-inspect", interrupt, { signal });
        // Media events don't bubble but do pass the host on capture, so a recording
        // a revision adds joins the clock, and gives Play something to play.
        host.addEventListener(
          "loadedmetadata",
          ({ target }) => {
            if (
              !(target instanceof HTMLVideoElement) ||
              target.closest("lf-motion") !== host
            )
              return;
            if (last && !last.playing) seek(last.time);
            report();
          },
          { capture: true, signal },
        );
        yield* Effect.addFinalizer(() => Effect.sync(stop));
        report();
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => apply(args)),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

const startPlayback = ($: MotionUpdate) => {
  const duration = durationOf($.props, $.model);
  if ($.model.reduced) return setClock($, { time: duration, failure: null });
  return $.evolve({
    playing: true,
    failure: null,
    time: duration > 0 && $.model.time >= duration ? 0 : $.model.time,
  });
};

export const Motion = Html.component({
  name: "Motion",
  props: MotionProps,
  model: MotionModel,
  message: MotionMessage,
}).make({
  init: ({ props }) => {
    const explicit = explicitDurationOf(props);
    const kept = props.initialClock;
    return {
      time: clampTime(kept?.time ?? 0, explicit ?? 0),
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
      if (!playable($.model)) return $;
      return $.model.playing ? setClock($, { playing: false }) : startPlayback($);
    },
    RequestedPlay: ($) =>
      !playable($.model) || $.model.playing ? $ : startPlayback($),
    Sought: ($, { time }) =>
      setClock($, {
        time: clampTime(time, durationOf($.props, $.model)),
        playing: false,
        failure: null,
      }),
    ChoseRate: ($, { rate }) => setClock($, { rate }),
    Interrupted: ($) => setClock($, { playing: false }),
    // The illustrations' clock, while no recording keeps the time.
    TickedFrame: ($, { delta }) => {
      const { model, props } = $;
      if (!model.playing || model.videos) return $;
      const duration = durationOf(props, model);
      const time = Math.min(duration, model.time + delta * model.rate);
      return setClock($, { time, playing: time < duration });
    },
    ReadVideos: ($, { time, ended }) => {
      const duration = durationOf($.props, $.model);
      const at = ended && duration > 0 ? duration : clampTime(time, duration);
      const over = ended || (duration > 0 && at >= duration);
      return setClock($, { time: at, playing: $.model.playing && !over });
    },
    FoundVideos: ($, { any, duration, complete }) => {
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
        (subscribers && !$.model.videos && durationOf($.props, $.model) <= 0
          ? "Give duration in milliseconds for illustrations"
          : null);
      if (reportedError && reportedError !== $.model.broken) {
        return setClock($, {
          subscribers,
          broken: reportedError,
          playing: false,
        }).run(ReportDrawFailure.make({ message: reportedError }));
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
    FailedPlayback: ($) => setClock($, { failure: "Failed", playing: false }),
    FailedDraw: ($, { message: why }) =>
      setClock($, { broken: why, playing: false }).run(
        ReportDrawFailure.make({ message: why }),
      ),
    Drew: ($) => $.evolve({ broken: null }),
    ChangedMotion: ($, { reduced }) =>
      reduced && $.model.playing
        ? setClock($, {
            reduced,
            time: durationOf($.props, $.model),
            playing: false,
          })
        : $.evolve({ reduced }),
  },
  view: (h, model) => {
    const duration = durationOf(h.props, model);
    const shownTime = duration > 0 ? Math.min(model.time, duration) : 0;
    const word = model.playing ? "Pause" : model.reduced ? "Show end" : "Play";
    const canPlay = playable(model);
    const children = h.props.children ?? NO_CHILDREN;
    return drawRoot(h, (root) =>
      root
        .ref(MotionRoot)
        .onMount(
          DriveStudy({
            time: model.time,
            rate: model.rate,
            playing: model.playing,
            children,
          }),
        )
        .children(
          withKeys(h, motionKeys(word, canPlay), () =>
            h.div
              .attrs(offerAttributes("div", CONTROLS))
              .attr("part", "controls")
              .attr("role", "group")
              .attr("aria-label", h.props.attrs?.label ?? "")
              .attr("dir", "ltr")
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
                  .attr("form", "")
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
                      .attr("form", "")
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
            view: () =>
              contents(
                h,
                children.map((node) => drawSource(h, node)),
              ),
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

const MotionHost = Html.component({
  name: "MotionHost",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    clock: {
      provider: MotionKept,
      select: (_model, props) => props,
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    Motion(h, {
      key: "motion",
      props: {
        ...h.props,
        initialClock: h.reads.clock,
      },
    }),
});

export default defineWidget("lf-motion", MotionHost);
