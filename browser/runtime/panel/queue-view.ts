/* On Me and On <agent>, the floating panel's queue views (`panel/floating-panel.js`):
   On Me's open obligation cards grouped by place, kind or plan with Done folded at the
   foot; On <agent>'s plan cards, state-grouped work lines (expandable into cards), and
   Summary mode.

   A stateless Effect UI view (`queueView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry pure, structurally comparable readings derived
   in `queue-controller.ts` under the panel's frame atom (including pre-computed relative ages so clock
   ticks stay subscribed and folded groups skip row derivation). A question an agent's
   message asks draws as that message (`askedMessage`), a part of its thread
   (records/thread/message-part.js, `MessagePart`), whose news the list measures once
   for each thread across every part it draws (`MeasureParts`), the first part of a
   thread saying what the thread's parts hold.

   Product decisions this view embodies:
   - Show placement: on a card, Show stands at the end of the card's first line, beside
     what it shows and stationary when an answer changes; on a line opened into its card,
     it stands at the end of its answers. Chosen over the end of a card's answers, where
     under a long message it stood far from the question it showed.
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
     across owners without taking the place of the queue. */
import {
  MeasureParts,
  MessagePart,
  type PartCommands,
} from "../records/thread/message-part.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { questionScope } from "../state/obligations/source.js";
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
// the item as from the thread asking it (state/obligations/source.ts, `questionScope`).
const askedHere = ({ obligationId }: { obligationId: string | null }) =>
  obligationId === null ? undefined : questionScope(obligationId);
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
  title: Schema.String,
  outcome: VoiceWord,
  detail: Schema.NullOr(Schema.String),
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
    text: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread"),
    pending: Schema.Boolean,
    name: Schema.String,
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
  label: Schema.String,
  chosen: Schema.Boolean,
  commits: Schema.Boolean,
  recommended: Schema.Boolean,
  description: Schema.NullOr(Schema.String),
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
    text: Schema.String,
  }),
]);

const QueueListKind = Schema.Literals(["you", "agent", "done"]);

const QueueItemProps = Schema.Struct({
  key: Schema.String,
  list: QueueListKind,
  card: Schema.Boolean,
  opened: Schema.Boolean,
  obligationId: Schema.NullOr(Schema.String),
  walked: Schema.Boolean,
  where: Schema.String,
  kind: Schema.String,
  heading: ItemHeadingProps,
  name: ItemHeadingProps,
  title: Schema.String,
  prompt: Schema.String,
  message: Schema.NullOr(MessageOutletProps),
  carried: Schema.Array(CarriedItemProps),
  canShow: Schema.Boolean,
  answered: Schema.Boolean,
  answers: ItemAnswersProps,
  discussThreadKey: Schema.NullOr(Schema.String),
  end: LineEndProps,
  runningLine: Schema.NullOr(VoiceWord),
  result: Schema.NullOr(Schema.String),
  state: Schema.String,
  previewAt: Schema.NullOr(Schema.String),
});
export type QueueItemProps = typeof QueueItemProps.Type;

const QueueGroupProps = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  items: Schema.Array(Schema.Union([QueueItemProps, PlanCardProps])),
  count: Schema.Union([Schema.Number, Schema.String]),
  folds: Schema.Boolean,
  open: Schema.Boolean,
});
export type QueueGroupProps = typeof QueueGroupProps.Type;

export const QueueViewProps = Schema.Union([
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
    groups: Schema.Array(QueueGroupProps),
  }),
]);
export type QueueViewProps = typeof QueueViewProps.Type;

export const QueueViewEvents = UiSchema.TaggedEnum({
  PressedPlanOnMe: {},
  ToggledGroup: { key: Schema.String },
  ToggledItem: { key: Schema.String },
  PressedDiscuss: { threadKey: Schema.String },
  PressedShow: { key: Schema.String },
  PressedUndo: { key: Schema.String },
  PressedChoice: {
    key: Schema.String,
    choiceKey: Schema.String,
  },
});
export type QueueViewEvents = (typeof QueueViewEvents)["Type"];

type Emit<Msg> = (event: QueueViewEvents) => Msg;

const headingNodes = <Msg>(
  h: Html.H<Msg>,
  heading: ItemHeadingProps,
): View.Children<Msg, never> =>
  heading.kind === "text"
    ? [heading.text]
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
                .on("click", onEvent(QueueViewEvents.PressedPlanOnMe()))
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
      h.div.class("lf-fp-result-title").children(result.title),
      result.detail ? h.div.class("lf-fp-result-detail").children(result.detail) : null,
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

const showButton = <Msg>(h: Html.H<Msg>, key: string, onEvent: Emit<Msg>) =>
  actionPress(
    h,
    "symbol",
    "lf-fp-show",
    undefined,
    { action: "show", key: `show:${key}` },
    (press) => press.on("click", onEvent(QueueViewEvents.PressedShow({ key }))),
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
        .on("click", onEvent(QueueViewEvents.PressedDiscuss({ threadKey })))
        .children("Discuss"),
  );

const answersNodes = <Msg>(
  h: Html.H<Msg>,
  item: QueueItemProps,
  onEvent: Emit<Msg>,
): View.Children<Msg, never> => {
  const { answers } = item;
  if (answers.kind === "none") return [];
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
                  onEvent(QueueViewEvents.PressedUndo({ key: item.key })),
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
                      QueueViewEvents.PressedDiscuss({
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
  if (answers.kind === "choices") {
    const obligationKey = item.obligationId ?? item.key;
    return answers.choices.map((choice) => {
      if (choice.commits)
        return actionPress(
          h,
          "commit",
          "lf-fp-commit",
          undefined,
          {
            key: `choice:${obligationKey}:${choice.key}`,
            detail: [choice.description],
          },
          (press) =>
            press
              .attr("aria-pressed", choice.chosen ? "true" : "false")
              .on(
                "click",
                onEvent(
                  QueueViewEvents.PressedChoice({
                    key: obligationKey,
                    choiceKey: choice.key,
                  }),
                ),
              )
              .children(capitalized(choice.label)),
        );
      const told = Boolean(choice.description || choice.recommended);
      return actionPress(
        h,
        "answer",
        "lf-fp-answer",
        undefined,
        { key: `choice:${obligationKey}:${choice.key}` },
        (press) =>
          press
            .attr("data-lf-told", told ? "" : undefined)
            .attr("aria-pressed", choice.chosen ? "true" : "false")
            .on(
              "click",
              onEvent(
                QueueViewEvents.PressedChoice({
                  key: obligationKey,
                  choiceKey: choice.key,
                }),
              ),
            )
            .children(
              told
                ? [
                    h.span
                      .class("lf-fp-choice-name")
                      .children(capitalized(choice.label)),
                    ...(choice.recommended
                      ? [" ", h.span.class("lf-fp-choice-tag").children("recommended")]
                      : []),
                    ...(choice.description
                      ? [
                          h.span
                            .class("lf-fp-choice-says")
                            .attr("title", choice.description)
                            .children(choice.description),
                        ]
                      : []),
                  ]
                : [capitalized(choice.label)],
            ),
      );
    });
  }
  return [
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
            onEvent(QueueViewEvents.PressedDiscuss({ threadKey: answers.threadKey })),
          )
          .children("Reply"),
    ),
  ];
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

// The message parts the list draws, by the key of each one's thread and message, and
// what each acts by; the first part of each thread says what the thread's parts hold.
type Parts = Readonly<{
  first: ReadonlySet<string>;
  commandsOf: (thread: string) => PartCommands;
}>;
const partKey = (threadKey: string, messageKey: string) => `${threadKey}:${messageKey}`;
// What a card draws, its message parts among it, which read the page's atoms.
type Drawn<Msg> = View.Content<Msg, AtomRegistry.AtomRegistry>;

// The question a message asks, drawn as that message, a part of its thread
// (records/thread/message-part.js), in a box the list's measure of its thread's news
// finds it by (`data-lf-part-of`), keyed `${keyed}:` thread and message.
const askedMessage = <Msg>(
  h: Html.H<Msg>,
  threadKey: string,
  messageKey: string,
  parts: Parts | null,
  keyed = "asked",
) => {
  const key = partKey(threadKey, messageKey);
  return h.div
    .key(`${keyed}:${key}`)
    .class("lf-fp-asked lf-fp-outlet")
    .attr("data-lf-part-of", threadKey)
    .attr("data-lf-message", messageKey)
    .children(
      parts &&
        MessagePart(h, {
          key: messageKey,
          props: {
            thread: threadKey,
            message: messageKey,
            notice: parts.first.has(key),
            commands: parts.commandsOf(threadKey),
          },
        }),
    );
};

const queueItemView = <Msg>(
  h: Html.H<Msg>,
  item: QueueItemProps,
  onEvent: Emit<Msg>,
  drawn: Parts | null,
) => {
  const answers = answersNodes(h, item, onEvent);
  const discuss = item.discussThreadKey
    ? discussButton(h, item.discussThreadKey, onEvent)
    : null;
  const show = item.canShow ? showButton(h, item.key, onEvent) : null;
  if (item.card) {
    const parts: Drawn<Msg>[] = [];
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
      .attr("data-lf-obligation-id", item.obligationId ?? undefined)
      .attr("data-lf-walked", item.walked ? "" : undefined)
      .children(
        h.div
          .key("head")
          .class("lf-fp-on-head")
          .children(
            first,
            item.where ? h.span.class("lf-fp-on-place").children(item.where) : null,
            show,
          ),
        rest,
        item.carried.map((carried, index): Drawn<Msg> =>
          carried.kind === "outlet"
            ? askedMessage(h, carried.threadKey, carried.messageKey, drawn, "carried")
            : h.p
                .key(`carried-prompt:${index}`)
                .class("lf-fp-prompt")
                .children(carried.text),
        ),
        h.div.key("answers").class("lf-fp-answers").children(answers, discuss),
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
        ? h.span.class("lf-fp-value").children(item.end.text)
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
    .attr("data-lf-obligation-id", item.obligationId ?? undefined)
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
          .on("click", onEvent(QueueViewEvents.ToggledItem({ key: item.key })))
          .children(
            h.span.class("lf-fp-value lf-fp-on-noun lf-row-lead").children(item.kind),
            h.span
              .class("lf-fp-on-says lf-row-main")
              .children(
                h.span.class("lf-fp-label").children(headingNodes(h, item.name)),
                end,
              ),
            item.result
              ? h.span.class("lf-fp-result-detail").children(item.result)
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

export const queueWalkStops = (props: QueueViewProps): string[] => {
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

// The message parts the list draws, in the order they stand: an item's asked message,
// then those its card carries, in the items its groups show, on a card or a line
// opened into one.
const partsDrawn = (groups: QueueViewProps & { kind: "list" }) => {
  const drawn: { thread: string; message: string }[] = [];
  for (const group of groups.groups) {
    if (group.folds && !group.open) continue;
    for (const item of group.items) {
      if ("steps" in item || !(item.card || item.opened)) continue;
      if (item.message)
        drawn.push({
          thread: item.message.threadKey,
          message: item.message.messageKey,
        });
      if (item.card)
        for (const carried of item.carried)
          if (carried.kind === "outlet")
            drawn.push({ thread: carried.threadKey, message: carried.messageKey });
    }
  }
  return drawn;
};

export const queueView = <Msg>(
  h: Html.H<Msg>,
  props: QueueViewProps,
  onEvent: Emit<Msg>,
  commandsOf: ((thread: string) => PartCommands) | null,
) => {
  if (props.kind === "summary") return workSummaryView(h, props.summary);
  const { loading, empty, groups, latest } = props;
  const drawn = commandsOf ? partsDrawn(props) : [];
  const threads = [...new Set(drawn.map(({ thread }) => thread))];
  const parts: Parts | null = commandsOf && {
    first: new Set(
      threads.map((thread) => {
        const first = drawn.find((part) => part.thread === thread);
        return partKey(thread, first?.message ?? "");
      }),
    ),
    commandsOf,
  };
  const list = h.div.key("list").class("lf-fp-on-list lf-rows lf-rows-group");
  return h.div
    .key("queue")
    .class("lf-fp-queue")
    .attr("aria-busy", loading ? "true" : undefined)
    .children(
      empty ? h.p.key("empty").class("lf-rows-empty").children(empty) : null,
      // The list measures the news of the threads it draws parts of, while it draws any.
      (threads.length ? list.onMount(MeasureParts({ threads })) : list).children(
        BandedGroups(
          h,
          groups,
          (item) =>
            "steps" in item
              ? planCardView(h, item, onEvent)
              : queueItemView(h, item, onEvent, parts),
          (key) => onEvent(QueueViewEvents.ToggledGroup({ key })),
        ),
      ),
      latest ? latestView(h, latest) : null,
    );
};
