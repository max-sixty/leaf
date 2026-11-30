/* The view of a whole thread, which its owner (thread-card.js, `ThreadView`) mounts into
   the node its container places, `.lf-page-thread`, and the parts of it a container
   stands apart.

   `ThreadCardView` draws the thread view's own box, `.lf-thread-view`, which lays out as
   what it holds (`display: contents`, surfaces.css), so the thread's grid places each
   part as before: the container's head line where it stands in the thread (`line`,
   thread-card.js, `CardOutlets`), the jumps to the messages' start and end where a box
   scrolls them, the words the thread is about (`quoteView`), the thread's messages
   (`ThreadMessages`, transcript.js) as a child, and, where no head line stands, the
   notice of held news and the settlement after them; then the room the reply keeps
   (reply-continuity.js) and the reply box. The head line and the reply box are nodes
   their owners keep, the container's and the composer's (replies.js), so each stands in
   a box drawn for it alone (readings/effect-root.js, `Adopt`).

   A part a container may stand apart, on a head line outside the thread, is a component
   of its own, which this view draws as a child and the owner mounts as a root in the
   container's place: the settlement (`ThreadSettlement`), the notice (`NewsNotice`,
   held-news.js) and Next unread (`NextUnread`), so both draw it alike.

   The owner gives what it sets as props, the thread's reading passed through as it is.
   The view keeps only what the user changes here alone: whether the quote stands open,
   and whether three lines cut it while it is shut, which it measures. Each press is an
   event the owner acts on. */
import {
  Component,
  Effect,
  Equivalence,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { iconAttributes, iconMarkup } from "../../lib/icon-paths.js";
import { voicedNodes, wordsText } from "../../base/voice.js";
import { measure } from "../../lib/shown-box.js";
import { sizeObserver, nextRender } from "../../lib/frame-pass.js";
import { Adopt } from "../../readings/effect-root.js";
import { DeclareKeys, DeclaredKeysSchema } from "../../dom/keyboard/scopes.js";
import {
  ThreadMessages,
  ThreadMessagesEvent,
  type TranscriptProps,
} from "./transcript.js";
import { viewHeadingNodes, type threadHeadingWords } from "./messages.js";
import { NewsHeader, NewsNotice, type NewsNoticeProps } from "./held-news.js";
import type { Said } from "../../base/voice.js";

const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === "function";
const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

// ---------------------------------------------------------------------------
// The settlement
// ---------------------------------------------------------------------------

// Resolve and Reopen are one toggle, so every surface draws it as one check, drawn
// done on a resolved thread (browser/AGENTS.md, "Controls are few and quiet"), in one
// corner: settling moves nothing beside it. Rejected: a margin card saying Reopen as a
// word. It is one element whichever it says, so the press that settles the thread keeps
// the user on it.
// Its press, by pointer or key, is the keys its owner declares on it (`keys`, as
// `DeclareKeys` stands them), which settle the thread.
const SettlementProps = Schema.Struct({
  reopen: Schema.Boolean,
  label: Schema.String,
  keys: DeclaredKeysSchema,
});
export type SettlementProps = (typeof SettlementProps)["Type"];

export const ThreadSettlement = Html.component({
  name: "ThreadSettlement",
  props: SettlementProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { reopen, label, keys } = h.props;
    return actionPress(h, "symbol", reopen ? "lf-reopen" : "lf-resolve", label, {
      action: reopen ? "reopen" : "resolve",
    })
      .attr("data-lf-carry", "settlement")
      .attr("data-lf-disc", "")
      .attr("data-lf-tone", reopen ? "positive" : "ink")
      .onMount(DeclareKeys({ declared: keys }));
  },
});

// ---------------------------------------------------------------------------
// Next unread
// ---------------------------------------------------------------------------

// Next unread, on a head line that holds a place for it (thread-card.js, the header):
// unoffered once no reply is left unread, so reading moves nothing beside it.
const NextUnreadMessage = UiSchema.TaggedEnum({ ClickedNextUnread: {} });
const NextUnreadEvent = UiSchema.TaggedEnum({ RequestedFirstUnread: {} });

export const NextUnread = Html.component({
  name: "NextUnread",
  props: Schema.Struct({ left: Schema.Boolean }),
  model: Schema.Struct({}),
  message: NextUnreadMessage,
  events: NextUnreadEvent,
}).make({
  init: () => ({}),
  update: {
    ClickedNextUnread: ($) => $.emit(NextUnreadEvent.RequestedFirstUnread()),
  },
  view: (h) => {
    const { left } = h.props;
    return h.button
      .attrs(pressAttributes("inline", "lf-next-unread"))
      .attr("disabled", left ? undefined : "")
      .attr("data-lf-unoffered", left ? undefined : "")
      .on("click", NextUnreadMessage.ClickedNextUnread())
      .children(
        h.svg
          .attrs(iconAttributes("down", "lf-action-icon"))
          .prop("innerHTML", iconMarkup("down")),
        "Next unread",
      );
  },
});

// ---------------------------------------------------------------------------
// The thread's view
// ---------------------------------------------------------------------------

/** The margin card's head line (thread-card.js, `CardOutlets`, `line`): the classes of
 *  its box (`head`) and of its title (`heading`), the words of that title
 *  (messages.js, `threadHeadingWords`), and its own controls, which stand among the
 *  thread's, `between` Next unread and the settlement and `after` the settlement. */
export type HeadLine = {
  readonly head: string;
  readonly heading: string;
  readonly title: ReturnType<typeof threadHeadingWords>;
  readonly between: readonly Node[];
  readonly after: readonly Node[];
};

/** What the words the thread is about read as (thread-card.js, `quoteReading`). */
export type QuoteReading = {
  readonly place: string;
  readonly words: string;
  readonly detached: boolean;
  readonly status: Said | null;
  readonly localReading: boolean;
  readonly trail: string;
};

const ThreadCardProps = Schema.Struct({
  // The container's head line, where it stands in the thread, which holds the
  // notice, Next unread and the settlement.
  line: Schema.NullOr(Schema.declare((value): value is HeadLine => isObject(value))),
  // Whether a box scrolls the messages, which the jumps stand over.
  scrolls: Schema.Boolean,
  quote: Schema.NullOr(
    Schema.declare((value): value is QuoteReading => isObject(value)),
  ),
  // Whether the quote shows, and whether its label names the headings over words with
  // no place of their own (thread-card.js, `ThreadOutlets`, `quote`).
  quoteShown: Schema.Boolean,
  quoteTrail: Schema.Boolean,
  quoteId: Schema.String,
  transcript: Schema.declare((value): value is TranscriptProps => isObject(value)),
  // The notice and the settlement, where they stand in the thread: on its head line, or
  // in its body.
  news: Schema.NullOr(
    Schema.declare((value): value is NonNullable<NewsNoticeProps["news"]> =>
      isObject(value),
    ),
  ),
  // Where the notice stands on the first header's line (held-news.js, `NewsHeader`).
  newsHeader: Schema.NullOr(NewsHeader),
  settlement: Schema.NullOr(SettlementProps),
  // Next unread, on the head line where it offers one.
  unread: Schema.NullOr(Schema.Struct({ left: Schema.Boolean })),
  // The composer's reply row, where it stands in the thread.
  reply: Schema.NullOr(
    Schema.declare((value): value is HTMLElement => isObject(value)),
  ),
  // Who keeps the room the reply holds (reply-continuity.js).
  gap: Schema.declare((value): value is (node: HTMLElement) => void =>
    isFunction(value),
  ),
});
export type ThreadCardProps = (typeof ThreadCardProps)["Type"];

// What the thread's messages tell their owner (transcript.js), passed on as it is.
const ThreadCardMessage = UiSchema.TaggedEnum({
  EmittedTranscript: { event: ThreadMessagesEvent },
  RequestedFirstUnreadNextUnread: {},
  ClickedJump: { to: Schema.Literals(["start", "end"]) },
  ClickedQuoteLabel: {},
  // Whether three lines cut the shut quote, as the quote's size says.
  MeasuredQuote: { cut: Schema.Boolean },
});
export const ThreadCardEvent = UiSchema.TaggedEnum({
  EmittedTranscript: { event: ThreadMessagesEvent },
  RequestedFirstUnread: {},
  RequestedJump: { to: Schema.Literals(["start", "end"]) },
});
export type ThreadCardEvent = (typeof ThreadCardEvent)["Type"];
type Msg = (typeof ThreadCardMessage)["Type"];
type H = Html.H<Msg>;

// The room the reply keeps, which its keeper writes (reply-continuity.js).
const PlaceGap = Mount.make(
  "ThreadCardView.gap",
  {
    args: {
      gap: Schema.declare((value): value is (node: HTMLElement) => void =>
        isFunction(value),
      ).pipe(Schema.overrideToEquivalence(Equivalence.strictEqual)),
    },
  },
  (node: HTMLElement, { gap }) =>
    Effect.sync(() => {
      gap(node);
      return Component.noop;
    }),
);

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
// to a listener, and its preview names what a press does now, as a promise's word naming
// where it opens does (records/thread/messages.js). Rejected: a Full quote press on a
// line of its own under the label, which the user read as a second label, set in from
// the quote's edge. Quoted words with no place of their own stand under the headings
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
    .attr("data-lf-detached", quote?.detached ? "" : undefined)
    .attr("title", (quote?.place && quote.trail) || undefined);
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
                .children(...voicedNodes(h, quote.status))
            : null,
          where && quote.status ? " · " : null,
          where || null,
        ]
      : null;
  const saidText = [quote.status && wordsText(quote.status), where]
    .filter(Boolean)
    .join(" · ");
  const act = expanded ? "Fold the quote" : "Full quote";
  const line =
    quote.words && quote.localReading && opens
      ? [
          h.button
            .key("open")
            .attrs(pressAttributes("inline", "lf-quote-expand lf-disclosure-marker"))
            .attr("data-lf-hint", "")
            .attr("aria-label", saidText ? `${saidText}, Full quote` : "Full quote")
            .attr("aria-expanded", `${expanded}`)
            .attr("aria-controls", quoteId)
            .prop("lfPreview", () => ({ name: act }))
            .on("click", ThreadCardMessage.ClickedQuoteLabel())
            .children(...(said ?? ["Full quote"])),
        ]
      : said;
  return head.children(
    line
      ? h.p
          .key("label")
          .class("lf-quote-label")
          .attr("data-lf-opens", quote.localReading ? "" : undefined)
          .children(...line)
      : null,
    quote.words
      ? h.blockquote
          .key("words")
          .attr("id", quoteId)
          .class("lf-thread-quote")
          .attr("data-lf-expanded", String(expanded))
          .onMount(MeasureQuote({ open: model.quoteOpen, words: quote.words }))
          .children(quote.words)
      : null,
  );
}

// The jumps to the start and the end of the messages, where a box scrolls them
// (thread-card.js, the header). The start's comes before the quote and the transcript
// in the thread's body and the end's after them, so in a box that scrolls the whole
// thread, the start's sticks from the box's first scroll.
const jump = (h: H, to: "start" | "end") =>
  actionPress(h, "mark", "lf-thread-jump", undefined, {
    action: to === "start" ? "first-message" : "latest-message",
  })
    .key(`jump-${to}`)
    .attr("data-lf-bar", "")
    .attr("data-lf-jump", to)
    .on("click", ThreadCardMessage.ClickedJump({ to }));

export const ThreadCardView = Html.component({
  name: "ThreadCardView",
  props: ThreadCardProps,
  model: Schema.Struct({ quoteOpen: Schema.Boolean, quoteCut: Schema.Boolean }),
  message: ThreadCardMessage,
  events: ThreadCardEvent,
}).make({
  init: () => ({ quoteOpen: false, quoteCut: false }),
  update: {
    EmittedTranscript: ($, { event }) =>
      $.emit(ThreadCardEvent.EmittedTranscript({ event })),
    RequestedFirstUnreadNextUnread: ($) =>
      $.emit(ThreadCardEvent.RequestedFirstUnread()),
    ClickedJump: ($, { to }) => $.emit(ThreadCardEvent.RequestedJump({ to })),
    ClickedQuoteLabel: ($) => $.evolve({ quoteOpen: (open) => !open }),
    MeasuredQuote: ($, { cut }) => $.evolve({ quoteCut: () => cut }),
  },
  view: (h, model) => {
    const props = h.props;
    const transcript = ThreadMessages(h, {
      props: props.transcript,
      onEmit: (event) => ThreadCardMessage.EmittedTranscript({ event }),
    });
    const { news, settlement, line } = props;
    const settle = settlement
      ? ThreadSettlement(h, { key: "settlement", props: settlement })
      : null;
    const body = [
      props.scrolls ? jump(h, "start") : null,
      quoteView(h, props, model),
      transcript,
      props.scrolls ? jump(h, "end") : null,
      // Beside the first header the notice is a box of its own on that header's line,
      // anchored to the header beside the controls' box at its end (surfaces.css,
      // `.lf-thread-content > .lf-thread-news`); its words change in place.
      !line && news
        ? NewsNotice(h, {
            key: "news",
            props: { news, primary: false, reflows: true, header: props.newsHeader },
          })
        : null,
      !line && (news || settlement)
        ? h.div
            .key("controls")
            .class("lf-thread-controls")
            .attr("data-lf-reflow", "text")
            .children(h.span.class("lf-thread-meta-actions").children(settle))
        : null,
    ];
    // A head line standing in the thread stands over its messages in the card's grid
    // (annotation-chrome.css), so the two stand as the view's own children rather than
    // in a content region. Its title and its own controls are the container's, each in
    // a box laid out as what it holds; the notice, Next unread and the settlement stand
    // among them, first the notice, held news taking its room from the title.
    return h.div.class("lf-thread-view").children(
      ...(line
        ? [
            h.div
              .key("line")
              .class("lf-thread-line")
              .children(
                h.div.class(line.head).children(
                  h.h2.class(line.heading).children(...viewHeadingNodes(h, line.title)),
                  h.span.class("lf-thread-meta-actions").children(
                    news
                      ? NewsNotice(h, {
                          key: "news",
                          props: {
                            news,
                            primary: false,
                            reflows: false,
                            header: null,
                          },
                        })
                      : null,
                    props.unread
                      ? NextUnread(h, {
                          key: "unread",
                          props: props.unread,
                          onEmit: {
                            RequestedFirstUnread: () =>
                              ThreadCardMessage.RequestedFirstUnreadNextUnread(),
                          },
                        })
                      : null,
                    h.span
                      .key("between")
                      .class("lf-thread-line-part")
                      .onMount(Adopt({ nodes: line.between })),
                    settle,
                    h.span
                      .key("after")
                      .class("lf-thread-line-part")
                      .onMount(Adopt({ nodes: line.after })),
                  ),
                ),
              ),
            ...body,
          ]
        : [
            h.div
              .key("content")
              .class("lf-thread-content")
              .children(...body),
          ]),
      h.div
        .key("gap")
        .class("lf-reply-space")
        .attr("aria-hidden", "true")
        .onMount(PlaceGap({ gap: props.gap })),
      props.reply
        ? h.div
            .key("reply")
            .class("lf-thread-reply-box")
            .onMount(Adopt({ nodes: [props.reply] }))
        : null,
    );
  },
});
