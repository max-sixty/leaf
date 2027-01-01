/* The last half minute, played back: the page as it was, with the user's pointer on it,
   over a strip that says what the user and Leaf did and when. It fills the box its owner
   draws it in, and takes the recording the owner took as it opened (host/recorder.ts,
   `recorderAtom`).

   The strip's playhead is a native range input's thumb, as tall as the rows, so pressing
   or dragging anywhere on the strip scrubs, and the arrow keys step a tenth of a second.
   Space plays and pauses from anywhere in the view.

   The view is left out of the recording under way, which would otherwise hold every frame
   of its own playing. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { Player } from "/vendor/rrweb-replay.esm.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { actionPress, buttonAttributes, offerAttributes } from "../lib/controls.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { type Mark, NOT_RECORDED, RecordingSchema, ROWS } from "../shared/recording.js";
import { downloadPlayback, withSheets } from "./playback-file.js";

const STEP_MS = 100;

const PlaybackMessage = UiSchema.TaggedEnum({
  Opened: {},
  Failed: {},
  Ticked: { time: Schema.Number },
  Ended: {},
  Scrubbed: { time: Schema.Number },
  PressedPlay: {},
  PressedDownload: {},
  Downloaded: { saved: Schema.Boolean },
});
type Message = typeof PlaybackMessage.Type;
type H = Html.H<Message>;

const Scrub = Schema.Struct({ count: Schema.Number, time: Schema.Number });
const PlaybackModel = Schema.Struct({
  state: Schema.Literals(["opening", "ready", "failed"]),
  time: Schema.Number,
  playing: Schema.Boolean,
  /** Where the user last put the playhead. The count tells it from the time playing
   *  reached. */
  scrub: Scrub,
  saving: Schema.Boolean,
  unsaved: Schema.Boolean,
});

const DrivePlayer = Mount.makeStream(
  "Playback.player",
  { args: { events: Schema.String, playing: Schema.Boolean, scrub: Scrub } },
  (box: HTMLElement, first, changes) =>
    Stream.callback<Message>((queue) =>
      Effect.gen(function* () {
        const send = (message: Message) => Queue.offerUnsafe(queue, message);
        const opened = yield* Effect.acquireRelease(
          Effect.tryPromise(async () => {
            const [{ openPlayer }, events] = await Promise.all([
              import("/vendor/rrweb-replay.esm.js"),
              withSheets(JSON.parse(first.events)),
            ]);
            return openPlayer(box, events, {
              onTime: (time) => send(PlaybackMessage.Ticked({ time })),
              onEnd: () => send(PlaybackMessage.Ended()),
            });
          }),
          (player: Player) => Effect.sync(player.close),
        ).pipe(Effect.option);
        if (opened._tag === "None") {
          send(PlaybackMessage.Failed());
          return;
        }
        const player = opened.value;
        send(PlaybackMessage.Opened());
        // A drag asks for more places than a large page can be drawn at, so each frame
        // draws the latest.
        let wanted: number | null = null;
        let frame = 0;
        yield* Effect.addFinalizer(() => Effect.sync(() => cancelRender(frame)));
        const draw = () => {
          if (wanted !== null) player.stand(wanted);
          wanted = null;
        };
        let last = { ...first, playing: false };
        yield* changes.pipe(
          Stream.runForEach((args) =>
            Effect.sync(() => {
              if (args.scrub.count !== last.scrub.count) {
                if (wanted === null) frame = nextRender(draw);
                wanted = args.scrub.time;
              }
              if (args.playing && !last.playing) {
                cancelRender(frame);
                draw();
                player.play();
              } else if (!args.playing && last.playing && wanted === null)
                player.pause();
              last = args;
            }),
          ),
          Effect.forkScoped,
        );
      }),
    ),
);

const ViewRef = Html.ref("Playback.view", "div");

const Download = Command.make(
  "Playback.download",
  { args: { recording: RecordingSchema } },
  ({ recording }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const view = yield* Effect.fromOption(yield* refs.lookup(ViewRef));
      yield* Effect.tryPromise(() => downloadPlayback(recording, view));
    }).pipe(
      Effect.match({
        onSuccess: () => PlaybackMessage.Downloaded({ saved: true }),
        onFailure: () => PlaybackMessage.Downloaded({ saved: false }),
      }),
    ),
);

const keysOf = (playing: boolean): KeyScope => ({
  scope: "playback",
  title: "In a playback",
  stands: "around",
  rows: [
    {
      command: "playback.play",
      title: playing ? "pause" : "play",
      keys: [" "],
      does: "runs",
    },
  ],
});

const seconds = (ms: number) => (ms / 1000).toFixed(1);

// A mark's words stop where the row's next mark starts.
const markView = (
  h: H,
  { at, until, label, row }: Mark,
  next: number,
  length: number,
  index: number,
) =>
  h.span
    .key(String(index))
    .class("lf-playback-mark")
    .attr("data-lf-point", row === "pointer" && label ? "" : undefined)
    .style({
      "--at": String(at / length),
      "--for": String((until - at) / length),
      "--room": String((next - at) / length),
    })
    .children(row === "pointer" ? "" : label);

/** Plays `recording`. */
export const PlaybackView = Html.component({
  name: "PlaybackView",
  props: Schema.Struct({ recording: RecordingSchema }),
  model: PlaybackModel,
  message: PlaybackMessage,
}).make({
  init: () => ({
    state: "opening" as const,
    time: 0,
    playing: false,
    scrub: { count: 0, time: 0 },
    saving: false,
    unsaved: false,
  }),
  update: {
    Opened: ($) => $.evolve({ state: "ready" }),
    Failed: ($) => $.evolve({ state: "failed" }),
    Ticked: ($, { time }) =>
      $.model.playing
        ? $.evolve({ time: Math.min(time, $.props.recording.length) })
        : $.model,
    Ended: ($) => $.evolve({ playing: false, time: $.props.recording.length }),
    Scrubbed: ($, { time }) =>
      $.evolve({
        time,
        playing: false,
        scrub: { count: $.model.scrub.count + 1, time },
      }),
    PressedPlay: ($) => {
      const { state, playing, time, scrub } = $.model;
      if (state !== "ready") return $.model;
      if (playing || time < $.props.recording.length)
        return $.evolve({ playing: !playing });
      return $.evolve({
        playing: true,
        time: 0,
        scrub: { count: scrub.count + 1, time: 0 },
      });
    },
    PressedDownload: ($) =>
      $.model.saving
        ? $.model
        : $.evolve({ saving: true, unsaved: false }).run(
            Download.make({ recording: $.props.recording }),
          ),
    Downloaded: ($, { saved }) => $.evolve({ saving: false, unsaved: !saved }),
  },
  view: (h, { state, time, playing, scrub, unsaved }) => {
    const { recording } = h.props;
    const { events, length, marks } = recording;
    return h.div
      .ref(ViewRef)
      .class("lf-playback")
      .attr(KEY_SCOPE, "playback")
      .attr(NOT_RECORDED, "")
      .attr("role", "group")
      .attr("aria-label", "Playback")
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: keysOf(playing) },
          onEmit: { Pressed: () => PlaybackMessage.PressedPlay() },
        }),
        h.div
          .class("lf-playback-stage")
          .attr("data-lf-state", state)
          .onMount(DrivePlayer({ events, playing, scrub })),
        h.div.class("lf-playback-controls").children(
          actionPress(
            h,
            "symbol",
            "lf-playback-play",
            playing ? "Pause" : "Play",
            { key: "play", action: playing ? "pause" : "play" },
            (press) => press.on("click", PlaybackMessage.PressedPlay()),
          ),
          h.span
            .class("lf-playback-clock")
            .children(`${seconds(time)} / ${seconds(length)} s`),
          h.span
            .class("lf-playback-says")
            .attr("role", "status")
            .attr("data-lf-voice", "leaf")
            .children(
              state === "failed"
                ? "Couldn’t play this recording"
                : unsaved
                  ? "Couldn’t make the file"
                  : "The file holds everything shown here, with what you typed",
            ),
          h.button
            .attrs(buttonAttributes("word", "lf-playback-download"))
            .on("click", PlaybackMessage.PressedDownload())
            .children("Download"),
        ),
        h.div.class("lf-playback-strip").children(
          Object.entries(ROWS).map(([row, name]) =>
            h.div
              .key(row)
              .class("lf-playback-row")
              .attr("data-lf-row", row)
              .children(
                h.span.class("lf-playback-name").children(name),
                h.div
                  .class("lf-playback-lane")
                  .children(
                    marks
                      .filter((mark) => mark.row === row)
                      .map((mark, index, all) =>
                        markView(h, mark, all[index + 1]?.at ?? length, length, index),
                      ),
                  ),
              ),
          ),
          h.input
            .attrs(offerAttributes("input", "lf-playback-time", { type: "range" }))
            .attr("type", "range")
            .attr("min", "0")
            // Its steps reach the very end.
            .attr("max", String(Math.ceil(length / STEP_MS) * STEP_MS))
            .attr("step", String(STEP_MS))
            .attr("aria-label", "Time")
            .attr("aria-valuetext", `${seconds(time)} seconds`)
            .value(String(Math.round(time)))
            .on("input", ({ value }) =>
              PlaybackMessage.Scrubbed({ time: Math.min(Number(value), length) }),
            ),
        ),
      );
  },
});
