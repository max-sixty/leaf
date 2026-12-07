/* lf-motion: one transport for page-authored illustrations and compared video
 * recordings, drawn by an Effect UI component (runtime/effect-widget.js) in the page's
 * own tree: a transport above the authored previews, which the view holds in place
 * beneath it (`authored`).
 *
 * The Model is what the user does with the study: the clock's time, its speed and
 * whether it plays, and what it was told by the page around it (reduced motion, whether
 * any recording stands in the study, a failed playback or frame). The author's frame
 * function is a prop, `renderFrame`, which the page module assigns; `currentTime` reads
 * the Model's time and seeks it (`members`, effect-widget.js). Recordings and the
 * author's drawing are DOM work after each commit, done by one mount on the transport
 * (`DriveStudy`): it draws the frame at the clock's time, seeks, plays and pauses the
 * recordings, and reports what the page tells it back as messages.
 *
 * A synchronous `renderFrame(time)` paints illustrations from milliseconds, while
 * descendant videos play on their native media clocks. The study normalizes child
 * `<video>` elements for the shared transport (muted, inline, and without native
 * autoplay, looping or controls) so they cannot fight the clock. The furthest video
 * time drives the shared timeline; seeking and pausing align all views to that time. Videos are
 * never sought on animation frames: the browser owns decoding and playback. The author
 * owns geometry, duration and meaning. Assigning a renderer draws the current frame, so
 * either module may load first; assigning a new one draws again, which is how a page
 * redraws after its own layout changed.
 *
 * The transport reads nothing from the authored previews but which videos they hold,
 * so a revision edits inside the study in place, as the page's tree draws every
 * revision (effect-widget.js): the clock, its playback
 * and the page's `renderFrame` carry on, and the browser's scroll anchoring keeps the
 * reader's place among the previews. A recording a revision
 * adds joins the clock once its metadata loads. A renderer holding nodes the revision
 * replaced is the page module's to assign again when `lf-page-interface` fires.
 *
 * Playback, speed and scrubbing are local inspection, never page events: the clock's
 * time and speed are kept in the tab (`members`) whenever it comes to rest. The clock
 * starts still, stops on disconnect, inspection and the user's own input in the study
 * (a press, key or text in the previews (a scroll past them doesn't count), the window
 * losing focus, or the tab hiding), and resumes only on Play. Reduced motion turns Play into Show end, which
 * seeks to the end, and leaves manual seeking available. Author callbacks must draw a
 * complete frame, including when seeking backward.
 *
 * It imports only helpers that load in any document, so a plain HTML page that maps
 * `/runtime/` and `/vendor/` plays it too, by its own controls. Play is the widget's own
 * button: its click plays, and the transport draws it `aria-disabled` while there is
 * nothing to play. Leaf reads the Play command, which binds no key, from the
 * `lfCommands` the view draws, and names the button by it in its command reference. A playback failure says so in
 * the clock's place and reaches Leaf as the element's `error` event. A frame that
 * throws shows the failure box under the transport, with the study still standing, and
 * stops the clock: the box stays until a frame draws. */
import {
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Contribute,
  authored,
  authoredProps,
  defineWidget,
  Members,
  MemberSets,
  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import { keeps } from "/runtime/lib/keeps.js";

const RATES = [1, 0.5, 0.25];
// The input that pauses playback is the user's own, inside the previews. Scrolling
// (`wheel` or touch-scroll `pointerdown`) reads stacked previews rather than taking
// control of one, so touch pauses on `click` while mouse/pen still pause on `pointerdown`.
const INPUTS = ["click", "keydown", "input"];
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

// The clock at rest, as the tab keeps it.
const Clock = Schema.Struct({ time: Schema.Number, rate: Schema.Number });
const decodeClock = Schema.decodeUnknownOption(Clock);

const MotionProps = Schema.Struct({
  ...widgetProps,
  ...authoredProps,
  duration: Schema.NullOr(Schema.Number),
  label: Schema.String,
  renderFrame: Schema.optional(Schema.Any),
});

const MotionModel = Schema.Struct({
  time: Schema.Number,
  rate: Schema.Number,
  playing: Schema.Boolean,
  reduced: Schema.Boolean,
  videos: Schema.Boolean,
  inferredDuration: Schema.Number,
  // A playback the browser refused, which the clock's place says.
  failure: Schema.NullOr(Schema.String),
  // Why the last frame failed to draw, which the failure box says.
  broken: Schema.NullOr(Schema.String),
});
type MotionModel = typeof MotionModel.Type;

export const MotionMessage = UiSchema.TaggedEnum({
  ClickedPlay: {},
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
  FailedPlayback: {},
  FailedDraw: { message: Schema.String },
  Drew: {},
  ChangedMotion: { reduced: Schema.Boolean },
});
type MotionMessage = typeof MotionMessage.Type;

const playable = (
  model: { readonly videos: boolean },
  props: { readonly renderFrame?: unknown },
) => model.videos || typeof props.renderFrame === "function";

const clamp = (time: number, duration: number) => Math.max(0, Math.min(duration, time));

const durationOf = (
  props: { readonly duration: number | null },
  model: { readonly inferredDuration: number },
) => props.duration ?? model.inferredDuration;

// The study's Play command, named by the word its button says now. A row with no run
// names the press its control makes (dom/keyboard/bindings.js).
const motionKeys = (word: string) => ({
  title: "In a motion study",
  rows: [{ id: "motion.play", title: word, control: ".lf-motion-play" }],
});

interface StudyArgs {
  readonly time: number;
  readonly duration: number;
  readonly rate: number;
  readonly playing: boolean;
  readonly draw: unknown;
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

// What the previews show, after each commit: the author's frame at the clock's time,
// and the recordings, which it seeks while the clock stands, plays while it runs and
// reads on every animation frame meanwhile. It reports what it read and what failed.
// It stands on the transport, and hears the previews where the view holds them, the
// transport's sibling (`authored`).
const DriveStudy = Mount.makeStream(
  "DriveStudy",
  {
    args: {
      time: Schema.Number,
      duration: Schema.Number,
      rate: Schema.Number,
      playing: Schema.Boolean,
      draw: Schema.Any,
    },
  },
  (controls: Element, _args, changes) =>
    Stream.callback<MotionMessage>((queue) =>
      Effect.gen(function* () {
        const send = (message: MotionMessage) => Queue.offerUnsafe(queue, message);
        const host = controls.closest("lf-motion")!;
        const previews = controls.parentElement!.querySelector(
          ":scope > [data-lf-authored]",
        )!;
        // The recordings the previews hold as drawn; the observer below hears any that
        // arrive later.
        const videos = (): HTMLVideoElement[] =>
          [...previews.querySelectorAll("video")].filter(
            (video) => video.closest("lf-motion") === host,
          );
        let last: StudyArgs | undefined;
        let frame: number | null = null;
        let failed = false;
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
          // A study a page's script took out of the document stops, as the browser
          // pauses its recordings there, though its seat stands (effect-widget.js).
          if (!host.isConnected) return interrupt();
          const list = videos();
          if (list.length) send(MotionMessage.ReadVideos(read(list)));
        };
        // The author's frame at `time`; whether it drew.
        const draw = (render: unknown, time: number) => {
          if (typeof render !== "function") return true;
          try {
            render(time);
          } catch (error) {
            failed = true;
            reportFailure(host, error);
            send(MotionMessage.FailedDraw({ message: describeFailure(error) }));
            return false;
          }
          if (failed) send(MotionMessage.Drew());
          failed = false;
          return true;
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
          if (
            typeof args.draw === "function" &&
            !videos().length &&
            args.duration <= 0
          ) {
            if (!failed) {
              failed = true;
              const message = "Give duration in milliseconds for illustrations";
              reportFailure(host, new Error(message));
              send(MotionMessage.FailedDraw({ message }));
            }
            return;
          }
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
          if (started) seek(args.time);
          const drew =
            moved ||
            started ||
            args.draw !== before?.draw ||
            args.duration !== before?.duration
              ? draw(args.draw, args.time)
              : true;
          if (started && drew) play();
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
        const interruptPointer = (event: Event) => {
          if (event instanceof PointerEvent && event.pointerType === "touch") return;
          interrupt();
        };
        yield* listen(previews, "pointerdown", interruptPointer, {
          capture: true,
          passive: true,
        });
        for (const type of INPUTS)
          yield* listen(previews, type, interrupt, {
            capture: true,
            passive: true,
          });
        yield* listen(host, "lf-inspect", interrupt);
        // A revision that adds or removes a preview says whether any recording stands.
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const changed = new MutationObserver(report);
            changed.observe(previews, { childList: true, subtree: true });
            return changed;
          }),
          (changed) => Effect.sync(() => changed.disconnect()),
        );
        // Media events don't bubble but do pass the previews on capture, so a recording
        // a revision adds joins the clock, and gives Play something to play.
        yield* listen(
          previews,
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

/** The clock's time and speed at rest, which the tab keeps (`members`), and nothing
 *  while it plays, so the tab keeps where the clock last came to rest. */
export const clockOf = ({ time, rate, playing }: MotionModel) =>
  playing ? undefined : { time, rate };

export const Motion = Html.component({
  name: "Motion",
  props: MotionProps,
  model: MotionModel,
  message: MotionMessage,
  reads: {
    members: {
      owner: Members,
      optional: true,
      report: (model) => ({ currentTime: model.time, clock: clockOf(model) }),
    },
  },
}).make({
  init: ({ props }) => {
    const kept = Option.getOrUndefined(decodeClock(props.kept?.clock));
    const initialTime = kept?.time ?? 0;
    return {
      time:
        props.duration === null
          ? Math.max(0, initialTime)
          : clamp(initialTime, props.duration),
      rate: kept?.rate ?? 1,
      playing: false,
      reduced: false,
      videos: false,
      inferredDuration: 0,
      failure: null,
      broken: null,
    };
  },
  update: {
    ClickedPlay: ($) => {
      const { model, props } = $;
      if (!playable(model, props)) return $;
      if (model.playing) return $.evolve({ playing: false });
      const duration = durationOf(props, model);
      if (model.reduced) return $.evolve({ time: duration, failure: null });
      return $.evolve({
        playing: true,
        failure: null,
        time: duration > 0 && model.time >= duration ? 0 : model.time,
      });
    },
    Sought: ($, { time }) => {
      const duration = durationOf($.props, $.model);
      return $.evolve({
        time: duration > 0 ? clamp(time, duration) : Math.max(0, time),
        playing: false,
        failure: null,
      });
    },
    ChoseRate: ($, { rate }) => $.evolve({ rate }),
    Interrupted: ($) => $.evolve({ playing: false }),
    // The illustrations' clock, while no recording keeps the time.
    TickedFrame: ($, { delta }) => {
      const { model, props } = $;
      if (!model.playing || model.videos) return $;
      const duration = durationOf(props, model);
      const time = Math.min(duration, model.time + delta * model.rate);
      return $.evolve({ time, playing: time < duration });
    },
    ReadVideos: ($, { time, ended }) => {
      const duration = durationOf($.props, $.model);
      if (duration <= 0)
        return $.evolve({
          time: Math.max(0, time),
          playing: $.model.playing && !ended,
        });
      const at = ended ? duration : Math.min(duration, time);
      return $.evolve({ time: at, playing: $.model.playing && at < duration });
    },
    FoundVideos: ($, { any, duration = 0, complete = true }) => {
      const effective = $.props.duration ?? duration;
      const shouldClamp = $.props.duration !== null || complete;
      return $.evolve({
        videos: any,
        inferredDuration: duration,
        ...(shouldClamp && effective > 0 && $.model.time > effective
          ? { time: effective }
          : {}),
      });
    },
    FailedPlayback: ($) => $.evolve({ failure: "Failed", playing: false }),
    FailedDraw: ($, { message: why }) => $.evolve({ broken: why, playing: false }),
    Drew: ($) => $.evolve({ broken: null }),
    ChangedMotion: ($, { reduced }) =>
      reduced && $.model.playing
        ? $.evolve({ reduced, time: durationOf($.props, $.model), playing: false })
        : $.evolve({ reduced }),
  },
  view: (h, model) => {
    const { label } = h.props;
    const duration = durationOf(h.props, model);
    const shownTime = duration > 0 ? Math.min(model.time, duration) : 0;
    const word = model.playing ? "Pause" : model.reduced ? "Show end" : "Play";
    return h.div
      .class("lf-motion-study")
      .attr("part", "study")
      .onMount(Contribute({ keys: motionKeys(word) }))
      .children(
        h.div
          .attrs(offerAttributes("div", "lf-motion-controls"))
          .attr("part", "controls")
          .attr("role", "group")
          .attr("aria-label", label)
          .onMount(
            DriveStudy({
              time: model.time,
              duration,
              rate: model.rate,
              playing: model.playing,
              draw: h.props.renderFrame,
            }),
          )
          .children(
            // The play button wears the symbol role's face and names its action, which
            // its state turns.
            actionPress(h, "symbol", "lf-motion-play", word, {
              action: model.playing ? "pause" : "play",
            })
              .attr("part", "play")
              .attr("aria-disabled", playable(model, h.props) ? undefined : "true")
              .on("click", MotionMessage.ClickedPlay()),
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
        model.broken
          ? h.div
              .class("lf-error")
              .attr("part", "error")
              .children(`<lf-motion> failed: ${model.broken}`)
          : null,
        // Keyed, so the failure box drawn before it never takes its place.
        authored(h).key("previews"),
      );
  },
  subscriptions: ({ model }) => [
    MemberSets(),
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

defineWidget("lf-motion", Motion, {
  properties: ["renderFrame"],
  members: {
    currentTime: {
      set: (time) => {
        if (typeof time !== "number" || !Number.isFinite(time))
          throw new TypeError("currentTime must be finite milliseconds");
        return MotionMessage.Sought({ time });
      },
    },
    clock: { kept: true },
  },
  inputs: (element) => {
    const raw = element.getAttribute("duration");
    return {
      duration: raw === null ? null : Number(raw),
      label: element.getAttribute("aria-label") ?? "",
    };
  },
});
