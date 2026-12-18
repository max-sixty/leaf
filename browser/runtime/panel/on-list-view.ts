/* On Me and On <agent>, the floating panel's On-list views (`panel/floating-panel.js`):
   On Me's open question cards grouped by place, kind or plan with Done folded at the
   foot; On <agent>'s plan cards, state-grouped work lines (expandable into cards), and
   Summary mode.

   A stateless Effect UI view (`onListView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry pure, structurally comparable readings derived
   in `on-list-controller.ts` under the panel's frame atom (including pre-computed relative ages so clock
   ticks stay subscribed and folded groups skip row derivation). A question an agent's
   message asks draws as that message (`askedMessage`), a part of its thread
   (records/thread/message-part.js, `MessagePart`), whose news the list measures once
   for each thread across every part it draws (`MeasureParts`), the first part of a
   thread saying what the thread's parts hold.

   Product decisions this view embodies:
   - Show and Reply placement: on a card, Show stands at the end of the card's first line,
     beside what it shows and stationary when an answer changes; on a message question
     card, Reply stands beside it as a symbol button so long messages do not push Reply
     below the scroll fade. On a line opened into its card, Show stands at the end of its
     answers. Chosen over the end of a card's answers, where under a long message both
     stood far from the question.
   - Told choice layout: a choice with a description or recommendation stands on its own
     line with those words under its name (two lines at most, shown whole on hover by the
     description's `title`, on the span rather than the button so assistive tech does not
     read it twice). A commit action wears its widget's commit face and carries its
     description as a tooltip so it never reads as one more choice. Rejected: rendering
     the option's whole card (tags and picture let one choice fill a phone screen) and
     showing the name alone (left the user picking blind on a phone).
   - The question leads. A recorded answer stays in place with the delivery
     status of the update that exact answer created, while it is owed.
   - Running line on agent rows: an agent line shows its running step under its name (one
     line per step, wrapping with the text). Chosen over showing name and stage alone, which hid
     the work until opened and showed only the newest running item in page status.
   - Band for every group: every group renders its band (`BandedGroups`), including a
     group with one card, so the list keeps one shape regardless of group size. Chosen
     over a heading only for groups of two or more with a lone card naming its group over
     its place.
   - The latest outcome is visible until history opens. The plan can be inspected
     across owners without taking the place of the list. */
import {
  MeasureParts,
  MessagePart,
  type PartCommands,
} from "../records/thread/message-part.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { questionScope } from "../state/questions/source.js";
import type { View } from "effect/ui";
import {
  type AtomRegistry,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { agentSays, leafSays, voicedNodes } from "../base/voice.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import {
  capitalizeInline,
  drawInline,
  InlineSchema,
  inlineText,
} from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { iconSvg } from "../lib/icon-paths.js";
import { capitalized } from "../lib/words.js";
import { threadHeadingNodes } from "../records/thread/messages.js";
import {
  AgeProps,
  BandedGroups,
  PanelAge,
  PanelRowRef,
  PanelRowSectionRef,
  VoiceWord,
} from "./panel-helpers.js";

// An item that asks a question carries the question's name, so its digits answer it from
// the item as from the thread asking it (state/questions/source.ts, `questionScope`).
const askedHere = ({ questionId }: { questionId: string | null }) =>
  questionId === null ? undefined : questionScope(questionId);
const PlanFace = Schema.Literals([
  "waiting",
  "running",
  "stalled",
  "later",
  "on_hold",
  "done",
  "failed",
  "dropped",
]);

export interface PlanStepProps {
  readonly key: string;
  readonly face: typeof PlanFace.Type;
  readonly word: string;
  readonly mark: string | null;
  readonly title: string;
  readonly onUser: boolean;
  readonly runningAge: AgeProps | null;
  readonly runningText: string | null;
  readonly detail: readonly VoiceWord[] | null;
  readonly steps: readonly PlanStepProps[];
}

const PlanStepSchema: Schema.Codec<PlanStepProps> = Schema.Struct({
  key: Schema.String,
  face: PlanFace,
  word: Schema.String,
  mark: Schema.NullOr(Schema.String),
  title: Schema.String,
  onUser: Schema.Boolean,
  runningAge: Schema.NullOr(AgeProps),
  runningText: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.Array(VoiceWord)),
  steps: Schema.Array(
    Schema.suspend((): Schema.Codec<PlanStepProps> => PlanStepSchema),
  ),
});

const PlanCardProps = Schema.Struct({
  key: Schema.String,
  item: Schema.Boolean,
  title: Schema.String,
  done: Schema.Number,
  total: Schema.Number,
  steps: Schema.Array(PlanStepSchema),
});
export type PlanCardProps = typeof PlanCardProps.Type;

const LatestResult = Schema.Struct({
  title: InlineSchema,
  outcome: VoiceWord,
  detail: Schema.NullOr(InlineSchema),
  ended: Schema.NullOr(AgeProps),
});

const WorkSummaryProps = Schema.Struct({
  inHandCount: Schema.Number,
  longest: Schema.NullOr(AgeProps),
  owed: Schema.String,
  now: Schema.NullOr(VoiceWord),
  progress: Schema.NullOr(
    Schema.Struct({
      done: Schema.Number,
      total: Schema.Number,
    }),
  ),
  lastDone: Schema.NullOr(LatestResult),
});
export type WorkSummaryProps = typeof WorkSummaryProps.Type;

const ItemHeadingProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: InlineSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread"),
    pending: Schema.Boolean,
    name: InlineSchema,
  }),
]);
export type ItemHeadingProps = typeof ItemHeadingProps.Type;

const MessageOutletProps = Schema.Struct({
  threadKey: Schema.String,
  messageKey: Schema.String,
});

const CarriedItemProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("outlet"),
    threadKey: Schema.String,
    messageKey: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("prompt"),
    text: Schema.String,
  }),
]);

const ChoiceOptionProps = Schema.Struct({
  key: Schema.String,
  label: InlineSchema,
  chosen: Schema.Boolean,
  commits: Schema.Boolean,
  recommended: Schema.Boolean,
  description: Schema.NullOr(InlineSchema),
});

const ItemAnswersProps = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({
    kind: Schema.Literal("ending"),
    outcome: Schema.Array(VoiceWord),
    ended: Schema.NullOr(AgeProps),
  }),
  Schema.Struct({
    kind: Schema.Literal("answered"),
    handoff: Schema.NullOr(VoiceWord),
    ending: Schema.Array(VoiceWord),
    canUndo: Schema.Boolean,
    waitingThreadKey: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("choices"),
    choices: Schema.Array(ChoiceOptionProps),
  }),
  Schema.Struct({
    kind: Schema.Literal("reply"),
    threadKey: Schema.String,
  }),
]);

const LineEndProps = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({
    kind: Schema.Literal("words"),
    words: Schema.Array(VoiceWord),
    age: Schema.NullOr(AgeProps),
  }),
  Schema.Struct({
    kind: Schema.Literal("where"),
    text: InlineSchema,
  }),
]);

const OnListKind = Schema.Literals(["user", "agent", "done"]);

const OnListItemProps = Schema.Struct({
  key: Schema.String,
  list: OnListKind,
  card: Schema.Boolean,
  opened: Schema.Boolean,
  questionId: Schema.NullOr(Schema.String),
  walked: Schema.Boolean,
  where: InlineSchema,
  kind: Schema.String,
  heading: ItemHeadingProps,
  name: ItemHeadingProps,
  title: InlineSchema,
  prompt: Schema.String,
  message: Schema.NullOr(MessageOutletProps),
  carried: Schema.Array(CarriedItemProps),
  canShow: Schema.Boolean,
  commentTarget: Schema.NullOr(Schema.String),
  answered: Schema.Boolean,
  answers: ItemAnswersProps,
  discussThreadKey: Schema.NullOr(Schema.String),
  end: LineEndProps,
  runningLine: Schema.NullOr(VoiceWord),
  result: Schema.NullOr(InlineSchema),
  state: Schema.String,
  previewAt: Schema.NullOr(Schema.String),
});
export type OnListItemProps = typeof OnListItemProps.Type;

const OnListGroupProps = Schema.Struct({
  key: Schema.String,
  title: InlineSchema,
  items: Schema.Array(Schema.Union([OnListItemProps, PlanCardProps])),
  count: Schema.Union([Schema.Number, Schema.String]),
  folds: Schema.Boolean,
  open: Schema.Boolean,
});
export type OnListGroupProps = typeof OnListGroupProps.Type;

export const OnListViewProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("summary"),
    summary: WorkSummaryProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("list"),
    latest: Schema.NullOr(LatestResult),
    // Whether the list's reading is still on its way, which the list says to a
    // listener (`aria-busy`).
    loading: Schema.Boolean,
    empty: Schema.NullOr(Schema.String),
    groups: Schema.Array(OnListGroupProps),
  }),
]);
export type OnListViewProps = typeof OnListViewProps.Type;

export const OnListViewEvents = UiSchema.TaggedEnum({
  PressedPlanOnMe: {},
  ToggledGroup: { key: Schema.String },
  ToggledItem: { key: Schema.String },
  PressedDiscuss: { threadKey: Schema.String },
  PressedComment: { key: Schema.String, target: Schema.String },
  PressedShow: { key: Schema.String },
  PressedUndo: { key: Schema.String },
  PressedChoice: {
    key: Schema.String,
    choiceKey: Schema.String,
  },
});
export type OnListViewEvents = (typeof OnListViewEvents)["Type"];

type Emit<Msg> = (event: OnListViewEvents) => Msg;

const headingNodes = <Msg>(
  h: Html.H<Msg>,
  heading: ItemHeadingProps,
): View.Children<Msg, never> =>
  heading.kind === "text"
    ? [drawInline(h, heading.text)]
    : threadHeadingNodes(h, {
        pending: heading.pending,
        name: heading.name,
        titled: false,
      });

const planStepView = <Msg>(
  h: Html.H<Msg>,
  step: PlanStepProps,
  onEvent: Emit<Msg>,
): View.Content<Msg> =>
  h.li
    .key(step.key)
    .class("lf-fp-plan-step")
    .attr("data-lf-state", step.face)
    .children(
      h.span
        .class("lf-fp-plan-mark")
        .attr("role", "img")
        .attr("aria-label", step.word)
        .children(step.mark ? iconSvg(h, step.mark, "lf-action-icon") : null),
      h.span.class("lf-fp-plan-title").children(step.title),
      step.onUser
        ? actionPress(
            h,
            "inline",
            "lf-fp-plan-tag",
            undefined,
            { key: `plan:${step.title}` },
            (press) =>
              press
                .on("click", onEvent(OnListViewEvents.PressedPlanOnMe()))
                .children("On Me"),
          )
        : step.runningAge
          ? PanelAge(h, step.runningAge, {
              key: `plan:${step.title}`,
              face: "lf-fp-plan-time",
            })
          : null,
      step.runningText !== null
        ? h.span
            .class("lf-fp-running")
            .children(voicedNodes(h, agentSays(step.runningText)))
        : step.detail !== null
          ? h.span.class("lf-fp-plan-detail").children(voicedNodes(h, step.detail))
          : null,
      step.steps.length
        ? h.ol
            .class("lf-fp-plan-steps")
            .children(step.steps.map((child) => planStepView(h, child, onEvent)))
        : null,
    );

const planCardView = <Msg>(h: Html.H<Msg>, goal: PlanCardProps, onEvent: Emit<Msg>) =>
  goal.item
    ? h.section
        .key(goal.key)
        .class("lf-fp-plan")
        .children(
          h.ol
            .class("lf-fp-plan-steps")
            .children(goal.steps.map((step) => planStepView(h, step, onEvent))),
        )
    : h.section
        .key(goal.key)
        .class("lf-fp-plan")
        .children(
          h.h3
            .class("lf-fp-plan-goal")
            .children(
              h.span.children(goal.title),
              h.span
                .class("lf-fp-plan-count")
                .children(`${goal.done} of ${goal.total}`),
            ),
          h.ol
            .class("lf-fp-plan-steps")
            .children(goal.steps.map((step) => planStepView(h, step, onEvent))),
        );

const latestView = <Msg>(h: Html.H<Msg>, result: typeof LatestResult.Type) =>
  h.div
    .key("latest")
    .class("lf-fp-latest")
    .children(
      h.div
        .class("lf-fp-result-head")
        .children(
          "Latest result · ",
          voicedNodes(h, result.outcome),
          result.ended ? PanelAge(h, result.ended, { key: "last-done" }) : null,
        ),
      h.div.class("lf-fp-result-title").children(drawInline(h, result.title)),
      result.detail
        ? h.div.class("lf-fp-result-detail").children(drawInline(h, result.detail))
        : null,
    );

const workSummaryView = <Msg>(h: Html.H<Msg>, summary: WorkSummaryProps) => {
  const first: View.Children<Msg, never> = summary.inHandCount
    ? [
        ...voicedNodes(
          h,
          leafSays(
            `Working on ${summary.inHandCount}${summary.longest ? ", the longest for " : ""}`,
          ),
        ),
        ...(summary.longest
          ? [PanelAge(h, summary.longest, { key: "longest", spoken: true })]
          : []),
        ...voicedNodes(h, leafSays(summary.owed ? `; ${summary.owed}.` : ".")),
      ]
    : voicedNodes(
        h,
        leafSays(
          summary.owed ? `${capitalized(summary.owed)}.` : "Nothing to do right now.",
        ),
      );
  return h.div
    .class("lf-fp-work-summary")
    .children(
      h.p.children(
        first,
        summary.now
          ? voicedNodes(h, [leafSays(" Now: "), summary.now, leafSays(".")])
          : [],
      ),
      summary.progress
        ? h.p.children(
            voicedNodes(
              h,
              leafSays(
                `Plan: ${summary.progress.done} of ${summary.progress.total} steps.`,
              ),
            ),
          )
        : null,
      summary.lastDone ? latestView(h, summary.lastDone) : null,
    );
};

const commentButton = <Msg>(
  h: Html.H<Msg>,
  key: string,
  target: string,
  onEvent: Emit<Msg>,
) =>
  actionPress(
    h,
    "symbol",
    "lf-fp-comment",
    undefined,
    { action: "comment", key: `comment:${key}` },
    (press) =>
      press.on("click", onEvent(OnListViewEvents.PressedComment({ key, target }))),
  );

const replyButton = <Msg>(
  h: Html.H<Msg>,
  key: string,
  threadKey: string,
  onEvent: Emit<Msg>,
) =>
  actionPress(
    h,
    "symbol",
    "lf-fp-reply",
    undefined,
    { action: "reply", key: `reply:${key}` },
    (press) =>
      press.on("click", onEvent(OnListViewEvents.PressedDiscuss({ threadKey }))),
  );

const showButton = <Msg>(h: Html.H<Msg>, key: string, onEvent: Emit<Msg>) =>
  actionPress(
    h,
    "symbol",
    "lf-fp-show",
    undefined,
    { action: "show", key: `show:${key}` },
    (press) => press.on("click", onEvent(OnListViewEvents.PressedShow({ key }))),
  );

const discussButton = <Msg>(h: Html.H<Msg>, threadKey: string, onEvent: Emit<Msg>) =>
  actionPress(
    h,
    "word",
    "lf-fp-discuss",
    undefined,
    { key: `discuss:${threadKey}` },
    (press) =>
      press
        .on("click", onEvent(OnListViewEvents.PressedDiscuss({ threadKey })))
        .children("Discuss"),
  );

const answersNodes = <Msg>(
  h: Html.H<Msg>,
  item: OnListItemProps,
  onEvent: Emit<Msg>,
): View.Children<Msg, never> => {
  const { answers } = item;
  if (answers.kind === "none" || answers.kind === "reply") return [];
  if (answers.kind === "ending")
    return [
      h.span
        .key("said")
        .class("lf-fp-said")
        .children(
          voicedNodes(h, answers.outcome),
          answers.ended
            ? [
                " ",
                PanelAge(h, answers.ended, { key: `ended:${item.key}`, face: null }),
              ]
            : [],
        ),
    ];
  if (answers.kind === "answered") {
    const waiting = answers.waitingThreadKey;
    return [
      h.span.key("said").class("lf-fp-said").children(voicedNodes(h, answers.ending)),
      ...(answers.handoff
        ? [
            h.span
              .key("handoff")
              .class("lf-fp-handoff")
              .children("→ ", voicedNodes(h, answers.handoff)),
          ]
        : []),
      ...(answers.canUndo
        ? [
            actionPress(
              h,
              "symbol",
              "",
              undefined,
              { action: "undo", key: `undo:${item.key}` },
              (press) =>
                press.on(
                  "click",
                  onEvent(OnListViewEvents.PressedUndo({ key: item.key })),
                ),
            ),
          ]
        : []),
      ...(waiting
        ? [
            actionPress(
              h,
              "word",
              "lf-fp-reply",
              undefined,
              { key: `reply:${item.key}` },
              (press) =>
                press
                  .on(
                    "click",
                    onEvent(
                      OnListViewEvents.PressedDiscuss({
                        threadKey: waiting,
                      }),
                    ),
                  )
                  .children("Reply"),
            ),
          ]
        : []),
    ];
  }
  const questionKey = item.questionId ?? item.key;
  return answers.choices.map((choice) => {
    if (choice.commits)
      return actionPress(
        h,
        "commit",
        "lf-fp-commit",
        undefined,
        {
          key: `choice:${questionKey}:${choice.key}`,
          detail: choice.description ? [drawInline(h, choice.description)] : [],
        },
        (press) =>
          press
            .attr("aria-pressed", choice.chosen ? "true" : "false")
            .on(
              "click",
              onEvent(
                OnListViewEvents.PressedChoice({
                  key: questionKey,
                  choiceKey: choice.key,
                }),
              ),
            )
            .children(drawInline(h, capitalizeInline(choice.label))),
      );
    const told = Boolean(choice.description || choice.recommended);
    return actionPress(
      h,
      "answer",
      "lf-fp-answer",
      undefined,
      { key: `choice:${questionKey}:${choice.key}` },
      (press) =>
        press
          .attr("data-lf-told", told ? "" : undefined)
          .attr("aria-pressed", choice.chosen ? "true" : "false")
          .on(
            "click",
            onEvent(
              OnListViewEvents.PressedChoice({
                key: questionKey,
                choiceKey: choice.key,
              }),
            ),
          )
          .children(
            told
              ? [
                  h.span
                    .class("lf-fp-choice-name")
                    .children(drawInline(h, capitalizeInline(choice.label))),
                  ...(choice.recommended
                    ? [" ", h.span.class("lf-fp-choice-tag").children("recommended")]
                    : []),
                  ...(choice.description
                    ? [
                        h.span
                          .class("lf-fp-choice-says")
                          .attr("title", inlineText(choice.description))
                          .children(drawInline(h, choice.description)),
                      ]
                    : []),
                ]
              : [drawInline(h, capitalizeInline(choice.label))],
          ),
    );
  });
};

// Each open card holds the height it first stood at, its asked messages drawn, so
// answering an option keeps everything below it still without feeding heights back into
// panel props. Queued cards are measured together before any write so seating N cards
// forces one layout pass instead of N, still in the frame that first draws them so
// scroll anchoring above the viewport stays undisturbed.
const pendingSeats = new Set<HTMLElement>();
const flushCardSeats = () => {
  const ready = [...pendingSeats]
    .filter((card) => card.isConnected)
    .map((card) => [card, elementBorderFrame(card).height] as const);
  pendingSeats.clear();
  for (const [card, height] of ready) card.style.minHeight = `${height}px`;
};

export const HoldCardSeat = Mount.make(
  "FloatingPanel.holdCardSeat",
  {},
  (card: HTMLElement): Effect.Effect<typeof Component.noop> =>
    Effect.suspend(() => {
      if (!pendingSeats.size) queueMicrotask(flushCardSeats);
      pendingSeats.add(card);
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            pendingSeats.delete(card);
            if (card.style.minHeight) card.style.minHeight = "";
          }),
        ),
        Effect.as(Component.noop),
      );
    }),
);

// The message parts the list draws, as it draws them: what they act by, and each
// thread's messages by key in the order they stand.
type Parts = Readonly<{ commands: PartCommands; drawn: Map<string, string[]> }>;
// What a card draws, its message parts among it, which read the page's atoms.
type Drawn<Msg> = View.Content<Msg, AtomRegistry.AtomRegistry>;

// The question a message asks, drawn as that message, a part of its thread
// (records/thread/message-part.js), in a box the list's measure of its thread's news
// finds it by (`data-lf-part-of`), keyed `${keyed}:` thread and message. A message
// already drawn draws nothing more, and the first part of a thread draws the notice of
// what the thread's parts hold.
const askedMessage = <Msg>(
  h: Html.H<Msg>,
  threadKey: string,
  messageKey: string,
  parts: Parts | null,
  keyed = "asked",
) => {
  const drawn = parts?.drawn.get(threadKey);
  if (drawn?.includes(messageKey)) return null;
  parts?.drawn.set(threadKey, [...(drawn ?? []), messageKey]);
  return h.div
    .key(`${keyed}:${threadKey}:${messageKey}`)
    .class("lf-fp-asked")
    .attr("data-lf-part-of", threadKey)
    .attr("data-lf-message", messageKey)
    .children(
      parts &&
        MessagePart(h, {
          key: messageKey,
          props: {
            thread: threadKey,
            message: messageKey,
            notice: !drawn,
            commands: parts.commands,
          },
        }),
    );
};

const onListItemView = <Msg>(
  h: Html.H<Msg>,
  item: OnListItemProps,
  onEvent: Emit<Msg>,
  drawn: Parts | null,
) => {
  const headReply =
    item.answers.kind === "reply"
      ? replyButton(h, item.key, item.answers.threadKey, onEvent)
      : null;
  const answers = answersNodes(h, item, onEvent);
  const discuss = item.discussThreadKey
    ? discussButton(h, item.discussThreadKey, onEvent)
    : null;
  const comment = item.commentTarget
    ? commentButton(h, item.key, item.commentTarget, onEvent)
    : null;
  const show = item.canShow ? showButton(h, item.key, onEvent) : null;
  if (item.card) {
    const parts: (Drawn<Msg> | null)[] = [];
    if (item.message) {
      if (item.title)
        parts.push(
          h.h3
            .key("title")
            .class("lf-fp-on-title")
            .children(headingNodes(h, item.heading)),
        );
      parts.push(
        askedMessage(h, item.message.threadKey, item.message.messageKey, drawn),
      );
    } else if (item.prompt) {
      parts.push(
        h.h3
          .key("title")
          .class("lf-fp-on-title")
          .children(headingNodes(h, item.heading)),
        h.p.key("prompt").class("lf-fp-prompt").children(item.prompt),
      );
    } else {
      parts.push(
        h.p.key("prompt").class("lf-fp-prompt").children(headingNodes(h, item.heading)),
      );
    }
    const [first = null, ...rest] = parts;
    return h.section
      .key(item.key)
      .ref(PanelRowSectionRef.at(`card:${item.key}`))
      .onMount(HoldCardSeat())
      .class("lf-fp-on-item")
      .attr(KEY_SCOPE, askedHere(item))
      .attr("data-lf-walk-key", `card:${item.key}`)
      .attr("data-lf-card", "")
      .attr("data-lf-answered", item.answered ? "" : undefined)
      .attr("data-lf-list", item.list)
      .attr("data-lf-key", item.key)
      .attr("data-lf-question-id", item.questionId ?? undefined)
      .attr("data-lf-walked", item.walked ? "" : undefined)
      .children(
        h.div
          .key("head")
          .class("lf-fp-on-head")
          .children(
            first,
            item.where
              ? h.span.class("lf-fp-on-place").children(drawInline(h, item.where))
              : null,
            comment,
            headReply,
            show,
          ),
        rest,
        item.carried.map((carried, index): Drawn<Msg> | null =>
          carried.kind === "outlet"
            ? askedMessage(h, carried.threadKey, carried.messageKey, drawn, "carried")
            : h.p
                .key(`carried-prompt:${index}`)
                .class("lf-fp-prompt")
                .children(carried.text),
        ),
        answers.length || discuss
          ? h.div.key("answers").class("lf-fp-answers").children(answers, discuss)
          : null,
      );
  }
  const end =
    item.end.kind === "words"
      ? h.span
          .class("lf-fp-value")
          .children(
            voicedNodes(h, item.end.words),
            item.end.age ? [" ", PanelAge(h, item.end.age)] : [],
          )
      : item.end.kind === "where"
        ? h.span.class("lf-fp-value").children(drawInline(h, item.end.text))
        : null;
  const carded =
    item.opened &&
    Boolean(item.message || item.prompt || answers.length || discuss || show);
  // The line's tooltip says its name whole, and when its status began or ended, which the
  // line gives only as an age.
  const { previewAt } = item;
  const lineWords =
    previewAt && item.end.kind === "words"
      ? {
          name: h.span.children(headingNodes(h, item.name)),
          detail: [
            h.span.children(voicedNodes(h, [...item.end.words, ` ${previewAt}`])),
          ],
        }
      : {};
  const section = h.section
    .key(item.key)
    .class("lf-fp-on-item")
    .attr(KEY_SCOPE, askedHere(item))
    .attr("data-lf-list", item.list)
    .attr("data-lf-state", item.state)
    .attr("data-lf-key", item.key)
    .attr("data-lf-question-id", item.questionId ?? undefined)
    .attr("data-lf-open", item.opened ? "" : undefined)
    .attr("data-lf-walked", item.walked ? "" : undefined)
    .children(
      tooltip(
        h,
        h.button
          .ref(PanelRowRef.at(`line:${item.key}`))
          .attrs(pressAttributes("row", "lf-fp-item lf-fp-on-line"))
          .attr("data-lf-walk-key", `line:${item.key}`)
          .attr("aria-expanded", item.opened ? "true" : "false")
          .attr(
            "data-lf-resolved",
            !item.opened && (item.list === "done" || item.answered) ? "" : undefined,
          )
          .on("click", onEvent(OnListViewEvents.ToggledItem({ key: item.key })))
          .children(
            h.span.class("lf-fp-value lf-fp-on-noun lf-row-lead").children(item.kind),
            h.span
              .class("lf-fp-on-says lf-row-main")
              .children(
                h.span.class("lf-fp-label").children(headingNodes(h, item.name)),
                end,
              ),
            item.result
              ? h.span.class("lf-fp-result-detail").children(drawInline(h, item.result))
              : null,
            item.runningLine
              ? h.span.class("lf-fp-running").children(voicedNodes(h, item.runningLine))
              : null,
          ),
        { key: `line:${item.key}`, side: "inline-end", ...lineWords },
      ),
      carded
        ? h.div
            .key("body")
            .class("lf-fp-on-body")
            .children(
              item.message
                ? askedMessage(
                    h,
                    item.message.threadKey,
                    item.message.messageKey,
                    drawn,
                  )
                : item.prompt
                  ? h.p.key("prompt").class("lf-fp-prompt").children(item.prompt)
                  : null,
              h.div
                .key("answers")
                .class("lf-fp-answers")
                .children(answers, discuss, show),
            )
        : null,
    );
  return item.opened ? section.onMount(HoldCardSeat()) : section;
};

export const onListWalkStops = (props: OnListViewProps): string[] => {
  if (props.kind === "summary") return [];
  const stops: string[] = [];
  for (const group of props.groups) {
    if (group.folds) stops.push(`group:${group.key}`);
    if (!group.folds || group.open) {
      for (const item of group.items) {
        if ("card" in item) stops.push(`${item.card ? "card" : "line"}:${item.key}`);
      }
    }
  }
  return stops;
};

export const onListView = <Msg>(
  h: Html.H<Msg>,
  props: OnListViewProps,
  onEvent: Emit<Msg>,
  commands: PartCommands | null,
) => {
  if (props.kind === "summary") return workSummaryView(h, props.summary);
  const { loading, empty, groups, latest } = props;
  const parts: Parts | null = commands && { commands, drawn: new Map() };
  const rows = BandedGroups(
    h,
    groups,
    (item) =>
      "steps" in item
        ? planCardView(h, item, onEvent)
        : onListItemView(h, item, onEvent, parts),
    (key) => onEvent(OnListViewEvents.ToggledGroup({ key })),
  );
  const threads = [...(parts?.drawn ?? [])].map(([thread, messages]) => ({
    thread,
    messages,
  }));
  const list = h.div.key("list").class("lf-fp-on-list lf-rows lf-rows-group");
  return h.div
    .key("on-list")
    .class("lf-fp-on")
    .attr("aria-busy", loading ? "true" : undefined)
    .children(
      empty ? h.p.key("empty").class("lf-rows-empty").children(empty) : null,
      // The list measures the news of the threads it draws parts of, while it draws any.
      (threads.length ? list.onMount(MeasureParts({ threads })) : list).children(rows),
      latest ? latestView(h, latest) : null,
    );
};
