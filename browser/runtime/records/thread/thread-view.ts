/* The view of a whole thread, which a thread card draws in its node, `.lf-page-thread`
   (card.ts), and the parts of it a surface stands apart.

   `ThreadCardView` draws the thread view's own box, `.lf-thread-view`, which lays out as
   what it holds (`display: contents`, surfaces.css), so the thread's grid places each
   part as before: the margin card's head line where it stands in the thread (`line`),
   the jumps to the messages' start and end where a box
   scrolls them, the words the thread is about (`quoteView`), the thread's messages
   (`ThreadMessages`, transcript.js) as a child, and, where no head line stands, the
   notice of held news and the resolution after them; then the reply box (replies.js,
   `ReplyBox`), which says the surface's words, where it says more than the thread's
   own.

   The resolution (`Resolution`), the notice (`newsNoticeView`, held-news.js) and Next
   unread (`nextUnreadView`) are drawn inline wherever the thread keeps them, and the
   thread's keys (thread-keys.ts, `ThreadKeys`) come from the same props that draw them.

   The owner gives what it sets as props, the thread's reading passed through as it is.
   The view keeps only what the user changes here alone: whether the quote stands open,
   and whether three lines cut it while it is shut, which it measures. Each press is an
   event the owner acts on. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { actionPress } from "../../lib/controls.js";
import { drawInline, inlineText, type Inline } from "../../lib/inline.js";
import { voicedNodes, wordsText } from "../../base/voice.js";
import { measure } from "../../lib/shown-box.js";
import { sizeObserver, nextRender } from "../../lib/frame-pass.js";
import { ReplyBox } from "./reply-box.js";
import { SendFootSchema } from "./reply-landing.js";
import { ThreadMessages, type TranscriptProps } from "./transcript.js";
import { viewHeadingNodes, type threadHeadingWords } from "./messages.js";
import {
  headControls,
  headNewsView,
  Resolution,
  nextUnreadView,
} from "./thread-head.js";
import { ThreadKeys, threadRows } from "./thread-keys.js";
import { newsNoticeView } from "./held-news.js";
import { IN_PANEL } from "./threads-in-panel.js";
import type { Said } from "../../base/voice.js";

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

// ---------------------------------------------------------------------------
// The thread's view
// ---------------------------------------------------------------------------

/** The margin card's head line (card.ts, `line`): the title words
 *  (messages.js, `threadHeadingWords`) and the thread's position in its row (`index` of
 *  `count`). */
export type HeadLine = {
  readonly title: ReturnType<typeof threadHeadingWords>;
  readonly index: number;
  readonly count: number;
};

/** What the words the thread is about read as (thread-card.js, `quoteReading`). */
export type QuoteReading = {
  readonly place: Inline;
  readonly words: string;
  readonly quoteInline: Inline;
  readonly detached: boolean;
  readonly status: Said | null;
  readonly localReading: boolean;
  readonly trail: Inline;
};

const ThreadCardProps = Schema.Struct({
  // The container's head line, where it stands in the thread, which holds the
  // notice, Next unread and the resolution.
  line: Schema.NullOr(Schema.declare((value): value is HeadLine => isObject(value))),
  // Whether a box scrolls the messages, which the jumps stand over.
  scrolls: Schema.Boolean,
  quote: Schema.NullOr(
    Schema.declare((value): value is QuoteReading => isObject(value)),
  ),
  // Whether the quote shows, and whether its label names the headings over words with
  // no place of their own (card.ts, the floating panel's view).
  quoteShown: Schema.Boolean,
  quoteTrail: Schema.Boolean,
  quoteId: Schema.String,
  transcript: Schema.declare((value): value is TranscriptProps => isObject(value)),
  ...headControls,
  // The thread's reply box, where it stands in the thread: what it says, and whether
  // the surface lets the thread go on elsewhere as it stops drawing the card.
  reply: Schema.NullOr(
    Schema.Struct({ hint: Schema.String, releases: Schema.Boolean }),
  ),
  // The scope the thread's own keys report under and the thread they act on, and
  // whether Enter there goes to the thread's reply.
  keys: Schema.Struct({
    scope: Schema.String,
    of: Schema.String,
    replies: Schema.Boolean,
  }),
});
export type ThreadCardProps = (typeof ThreadCardProps)["Type"];

const ThreadCardMessage = UiSchema.TaggedEnum({
  PressedNewReply: {},
  ClickedNextUnread: {},
  ClickedNews: {},
  ClickedJump: { to: Schema.Literals(["start", "end"]) },
  ClickedStep: { delta: Schema.Literals([-1, 1]) },
  ClickedOpenInPanel: {},
  ClickedDismiss: {},
  ClickedQuoteLabel: {},
  // Whether three lines cut the shut quote, as the quote's size says.
  MeasuredQuote: { cut: Schema.Boolean },
  PressedResolution: {},
  // A key, or a pick from `?`, asked for one of the thread's commands.
  PressedKey: { command: Schema.String },
  ReplyChanged: {},
  EditLast: { id: Schema.String },
  ReplySent: { foot: SendFootSchema },
});
export const ThreadCardEvent = UiSchema.TaggedEnum({
  PressedNewReply: {},
  RequestedFirstUnread: {},
  RequestedJump: { to: Schema.Literals(["start", "end"]) },
  RequestedStep: { delta: Schema.Literals([-1, 1]) },
  RequestedOpenInPanel: {},
  RequestedDismiss: {},
  RequestedReply: {},
  RequestedNews: {},
  RequestedAlreadyResolved: {},
  // A press of the resolution, by pointer or key, which means what it drew: Reopen where
  // it drew `reopen`.
  RequestedResolution: { reopen: Schema.Boolean },
  // The words in the reply box changed, ↑ from it asked to rewrite the message `id`
  // names, and a send went from it, from where it stood (reply-box.js, `ReplyBox`).
  ReplyChanged: {},
  RequestedEditLast: { id: Schema.String },
  ReplySent: { foot: SendFootSchema },
});
export type ThreadCardEvent = (typeof ThreadCardEvent)["Type"];
type Msg = (typeof ThreadCardMessage)["Type"];
type H = Html.H<Msg>;

// The label opens the quote only where three lines cut the words, which is read while
// the quote is shut, as it first stands and again as its size changes; a change of its
// size resizes the view its container's observers watch, so the reading follows in the
// next frame rather than inside the observer's delivery. A change of size misses two
// cases, so a change of its words or of whether it stands open is read too: new words
// in a shut quote keep its height of three lines, and a quote that fits whole once
// open, as after the window widens, folds back to the height it had.
const MeasureQuote = Mount.makeStream(
  "ThreadCardView.quote",
  { args: { open: Schema.Boolean, words: Schema.String } },
  (quote: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        let drawn = args;
        const fit = () => {
          if (!drawn.open)
            Queue.offerUnsafe(
              queue,
              ThreadCardMessage.MeasuredQuote({
                cut: quote.scrollHeight > quote.clientHeight,
              }),
            );
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const sizes = sizeObserver(() => nextRender(fit));
            sizes.observe(quote);
            measure(quote, fit);
            return sizes;
          }),
          (sizes) => Effect.sync(() => sizes.disconnect()),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.open === drawn.open && next.words === drawn.words) return;
            drawn = next;
            nextRender(fit);
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// The words the thread is about, ahead of its messages. The label says the quote's
// status and where its words stand, and where three lines cut words the page no longer
// shows, it is the press that opens them whole: one line over the quote, its disclosure
// arrow hanging on the quote's rule so its words keep the quote's edge. Its words say
// the quote's state rather than the press's act, so the press names that act after them
// to a listener, and its tooltip names what a press does now, as an own task's word
// naming where it opens does (records/thread/messages.js). Rejected: a Full quote press
// on a line of its own under the label, which the user read as a second label, set in
// from the quote's edge. Quoted words with no place of their own stand under the headings
// over them, so a status arriving, as a revision that rewrites them while the thread is
// open sends, takes a line the label already holds rather than growing the head under
// the user's controls. A container standing beside the words, as a margin card's bracket
// does, already shows where they stand, so there they go unnamed.
function quoteView(
  h: H,
  props: ThreadCardProps,
  model: { quoteOpen: boolean; quoteCut: boolean },
) {
  const { quote, quoteShown, quoteTrail, quoteId } = props;
  const head = h.header
    .key("quote")
    .class("lf-thread-quote-head")
    .attr("hidden", quoteShown ? undefined : "")
    .attr("data-lf-detached", quote?.detached ? "" : undefined);
  if (!quote) return head;
  const expanded = quote.localReading && model.quoteOpen;
  const opens = model.quoteOpen || model.quoteCut;
  const where = quote.place || (quoteTrail ? quote.trail : "");
  const said =
    where || quote.status
      ? [
          quote.status
            ? h.span
                .key("status")
                .class("lf-anchor-status")
                .children(voicedNodes(h, quote.status))
            : null,
          where && quote.status ? " · " : null,
          where ? drawInline(h, where) : null,
        ]
      : null;
  const saidText = [quote.status && wordsText(quote.status), inlineText(where)]
    .filter(Boolean)
    .join(" · ");
  const act = expanded ? "Collapse quote" : "Show full quote";
  const detail = quote?.place && quote.trail ? [drawInline(h, quote.trail)] : undefined;
  const line =
    quote.words && quote.localReading && opens
      ? [
          actionPress(
            h,
            "inline",
            "lf-quote-expand lf-disclosure-marker",
            undefined,
            { key: "open", name: act, detail },
            (press) =>
              press
                .attr("data-lf-hint", "")
                .attr("aria-label", saidText ? `${saidText}, ${act}` : act)
                .attr("aria-expanded", `${expanded}`)
                .attr("aria-controls", quoteId)
                .on("click", ThreadCardMessage.ClickedQuoteLabel())
                .children(said ?? [act]),
          ),
        ]
      : said;
  return head.children(
    line
      ? h.p
          .key("label")
          .class("lf-quote-label")
          .attr("data-lf-opens", quote.localReading ? "" : undefined)
          .attr(
            "title",
            quote.place && quote.trail && !(quote.words && quote.localReading && opens)
              ? inlineText(quote.trail)
              : undefined,
          )
          .children(line)
      : null,
    quote.words
      ? h.blockquote
          .key("words")
          .attr("id", quoteId)
          .class("lf-thread-quote")
          .attr("data-lf-expanded", String(expanded))
          .onMount(MeasureQuote({ open: model.quoteOpen, words: quote.words }))
          .children(drawInline(h, quote.quoteInline))
      : null,
  );
}

// The jumps to the start and the end of the messages, where a box scrolls them
// (thread-card.js, the header). The start's comes before the quote and the transcript
// in the thread's body and the end's after them, so in a box that scrolls the whole
// thread, the start's sticks from the box's first scroll.
const jump = (h: H, to: "start" | "end") =>
  actionPress(
    h,
    "mark",
    "lf-thread-jump",
    undefined,
    {
      action: to === "start" ? "first-message" : "latest-message",
      key: `jump-${to}`,
    },
    (press) =>
      press
        .attr("data-lf-bar", "")
        .attr("data-lf-jump", to)
        .on("click", ThreadCardMessage.ClickedJump({ to })),
  );

export const ThreadCardView = Html.component({
  name: "ThreadCardView",
  props: ThreadCardProps,
  model: Schema.Struct({ quoteOpen: Schema.Boolean, quoteCut: Schema.Boolean }),
  message: ThreadCardMessage,
  events: ThreadCardEvent,
}).make({
  init: () => ({ quoteOpen: false, quoteCut: false }),
  update: {
    PressedNewReply: ($) => $.emit(ThreadCardEvent.PressedNewReply()),
    ClickedNextUnread: ($) => $.emit(ThreadCardEvent.RequestedFirstUnread()),
    ClickedNews: ($) => $.emit(ThreadCardEvent.RequestedNews()),
    ClickedJump: ($, { to }) => $.emit(ThreadCardEvent.RequestedJump({ to })),
    ClickedStep: ($, { delta }) => $.emit(ThreadCardEvent.RequestedStep({ delta })),
    ClickedOpenInPanel: ($) => $.emit(ThreadCardEvent.RequestedOpenInPanel()),
    ClickedDismiss: ($) => $.emit(ThreadCardEvent.RequestedDismiss()),
    ClickedQuoteLabel: ($) => $.evolve({ quoteOpen: (open) => !open }),
    MeasuredQuote: ($, { cut }) => $.evolve({ quoteCut: () => cut }),
    ReplyChanged: ($) => $.emit(ThreadCardEvent.ReplyChanged()),
    EditLast: ($, { id }) => $.emit(ThreadCardEvent.RequestedEditLast({ id })),
    ReplySent: ($, { foot }) => $.emit(ThreadCardEvent.ReplySent({ foot })),
    // A press of the resolution asks the owner to resolve or reopen the thread as it drew it.
    PressedResolution: ($) =>
      $.props.resolution
        ? $.emit(
            ThreadCardEvent.RequestedResolution({
              reopen: $.props.resolution.reopen,
            }),
          )
        : $.model,
    PressedKey: ($, { command }) => {
      switch (command) {
        case "thread.primary":
          return $.emit(ThreadCardEvent.RequestedReply());
        case "thread.resolution.resolve":
        case "thread.resolution.reopen":
          return $.props.resolution
            ? $.emit(
                ThreadCardEvent.RequestedResolution({
                  reopen: $.props.resolution.reopen,
                }),
              )
            : $.model;
        case "thread.resolution.already-resolved":
          return $.emit(ThreadCardEvent.RequestedAlreadyResolved());
        case "thread.move":
          return $.emit(ThreadCardEvent.RequestedOpenInPanel());
        case "thread.news":
          return $.emit(ThreadCardEvent.RequestedNews());
        default:
          return $.model;
      }
    },
  },
  view: (h, model) => {
    const props = h.props;
    const transcript = ThreadMessages(h, {
      props: props.transcript,
      onEmit: () => ThreadCardMessage.PressedNewReply(),
    });
    const { news, resolution, line, keys } = props;
    const resolutionControl = resolution
      ? Resolution(h, {
          key: "resolution",
          props: {
            at: { scope: keys.scope, of: keys.of },
            reopen: resolution.reopen,
            label: resolution.label,
          },
          onEmit: { Pressed: () => ThreadCardMessage.PressedResolution() },
        })
      : null;
    const reports = ThreadKeys(h, {
      key: "keys",
      props: {
        scope: keys.scope,
        of: keys.of,
        at: keys.scope,
        rows: threadRows({
          reply: keys.replies ? "runs" : null,
          resolution: resolution && { reopen: resolution.reopen, drawn: true },
          move: line ? "Open in panel" : null,
          news: Boolean(news),
        }),
      },
      onEmit: {
        Pressed: ({ command }) => ThreadCardMessage.PressedKey({ command }),
      },
    });
    const body = [
      props.scrolls ? jump(h, "start") : null,
      quoteView(h, props, model),
      transcript,
      props.scrolls ? jump(h, "end") : null,
      // Beside the first header the notice stands in a fixed slot before the message's
      // own controls, anchored to the header (surfaces.css,
      // `.lf-thread-content > .lf-thread-news`), so arrival moves neither words nor
      // controls.
      !line && news
        ? newsNoticeView(h, {
            news,
            pressed: ThreadCardMessage.ClickedNews(),
            primary: false,
            reflows: true,
          })
        : null,
      !line && resolution
        ? h.div
            .key("controls")
            .class("lf-thread-controls")
            .attr("data-lf-reflow", "text")
            .children(
              h.span.class("lf-thread-meta-actions").children(resolutionControl),
            )
        : null,
    ];
    // A head line standing in the thread stands over its messages in the card's grid
    // (annotation-chrome.css), so the two stand as the view's own children rather than
    // in a content region. Its title and its own controls are the container's, each in
    // a box laid out as what it holds; the notice, Next unread and the resolution stand
    // among them, first the notice, held news taking its room from the title.
    return h.div.class("lf-thread-view").children(
      reports,
      line
        ? [
            h.div
              .key("line")
              .class("lf-thread-line")
              .children(
                h.div.class("lf-margin-thread-controls").children(
                  h.h2
                    .class("lf-margin-thread-title")
                    .children(viewHeadingNodes(h, line.title)),
                  h.span.class("lf-thread-meta-actions").children(
                    news
                      ? headNewsView(h, news, ThreadCardMessage.ClickedNews())
                      : null,
                    nextUnreadView(
                      h,
                      props.unread,
                      ThreadCardMessage.ClickedNextUnread(),
                    ),
                    line.count >= 2
                      ? h.span
                          .key("nav")
                          .class("lf-margin-preview-nav")
                          .children(
                            actionPress(
                              h,
                              "symbol",
                              "lf-margin-preview-step",
                              "Previous thread",
                              { action: "previous", key: "previous" },
                              (press) =>
                                press
                                  .attr("data-lf-carry", "previous")
                                  .attr("disabled", line.index === 0 ? "" : undefined)
                                  .on(
                                    "click",
                                    ThreadCardMessage.ClickedStep({ delta: -1 }),
                                  ),
                            ),
                            h.span
                              .key("position")
                              .class("lf-margin-preview-position")
                              .children(`${line.index + 1}/${line.count}`),
                            actionPress(
                              h,
                              "symbol",
                              "lf-margin-preview-step",
                              "Next thread",
                              { action: "next", key: "next" },
                              (press) =>
                                press
                                  .attr("data-lf-carry", "next")
                                  .attr(
                                    "disabled",
                                    line.index === line.count - 1 ? "" : undefined,
                                  )
                                  .on(
                                    "click",
                                    ThreadCardMessage.ClickedStep({ delta: 1 }),
                                  ),
                            ),
                          )
                      : null,
                    actionPress(
                      h,
                      "symbol",
                      "lf-margin-preview-expand lf-thread-move",
                      undefined,
                      {
                        action: "open-in-panel",
                        key: "expand",
                        detail: [`${IN_PANEL} from now on`],
                      },
                      (press) =>
                        press
                          .attr("data-lf-carry", "expand")
                          .on("click", ThreadCardMessage.ClickedOpenInPanel()),
                    ),
                    resolutionControl,
                    actionPress(
                      h,
                      "symbol",
                      "lf-margin-preview-close",
                      "Close thread card",
                      { action: "close", key: "dismiss" },
                      (press) =>
                        press
                          .attr("data-lf-carry", "dismiss")
                          .on("click", ThreadCardMessage.ClickedDismiss()),
                    ),
                  ),
                ),
              ),
            ...body,
          ]
        : [h.div.key("content").class("lf-thread-content").children(body)],
      props.reply
        ? h.div
            .key("reply")
            .class("lf-thread-reply-box")
            .children(
              ReplyBox(h, {
                key: props.transcript.thread,
                props: {
                  thread: props.transcript.thread,
                  hint: props.reply.hint,
                  releases: props.reply.releases,
                },
                onEmit: {
                  Changed: () => ThreadCardMessage.ReplyChanged(),
                  EditLast: ({ id }) => ThreadCardMessage.EditLast({ id }),
                  Sent: ({ foot }) => ThreadCardMessage.ReplySent({ foot }),
                  PressedRest: () => undefined,
                  PressedStop: () => undefined,
                },
              }),
            )
        : null,
    );
  },
});
