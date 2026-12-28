/* Questions and Tasks, the floating panel's Work-list views (`panel/panel.js`):
   Questions' open question cards grouped by place, kind or plan with Done folded at the
   foot; Tasks' plan cards, state-grouped work lines (expandable into cards), and
   Summary mode.

   A stateless Effect UI view (`workListView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry pure, structurally comparable readings derived
   in `work-lists.ts` (relative ages computed there, so clock ticks stay subscribed and
   folded groups skip row derivation). A question an agent's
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
import { standsAt } from "../readings/user-place.js";
import { seenRect, whenChanges } from "../dom/geometry.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { readAtom } from "../base/state-atom.js";
import { paintProxyRing } from "../readings/target-paint.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import type { createWorkLists } from "./work-lists.js";
import { PanelEvents } from "./panel-events.js";
import {
  MeasureParts,
  MessagePart,
  type PartCommands,
} from "../records/thread/message-part.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { questionScope } from "../state/work/source.js";
import type { View } from "effect/ui";
import {
  type Atom,
  Component,
  Effect,
  type Html,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { agentSays, leafSays, voicedNodes } from "../base/voice.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import {
  capitalizeInline,
  drawInline,
  type Inline,
  inlineText,
} from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { symbolSvg } from "../lib/symbols.js";
import { capitalized } from "../lib/words.js";
import { threadHeadingNodes } from "../records/thread/messages.js";
import {
  AgeProps,
  BandedGroups,
  PanelAge,
  PanelRowRef,
  walkRow,
  PanelRowCardRef,
  VoiceWord,
} from "./panel-helpers.js";

// An item that asks a question carries the question's name, so its digits answer it from
// the item as from the thread asking it (state/work/source.ts, `questionScope`).
const askedHere = ({ questionId }: { questionId: string | null }) =>
  questionId === null ? undefined : questionScope(questionId);
/** A step of the agent's plan as it is drawn, with the steps under it. */
export interface PlanStepProps {
  readonly key: string;
  readonly face:
    | "waiting"
    | "running"
    | "stalled"
    | "later"
    | "on_hold"
    | "done"
    | "failed"
    | "dropped";
  readonly word: string;
  readonly mark: string | null;
  readonly title: Inline;
  readonly onUser: boolean;
  readonly runningAge: AgeProps | null;
  readonly runningText: string | null;
  readonly detail: readonly VoiceWord[] | null;
  readonly steps: readonly PlanStepProps[];
}
type WorkListReading = Atom.Type<Effect.Success<typeof createWorkLists>["list"]>;
type Listed = Extract<WorkListReading, { kind: "list" }>;
type WorkListItem = ReturnType<Effect.Success<typeof createWorkLists>["item"]>;
type AnsweredWords = Extract<WorkListItem["answers"], { kind: "answered" }>["ending"];
type PlanCard = Exclude<Listed["groups"][number]["items"][number], WorkListItem>;
type WorkSummary = Extract<WorkListReading, { kind: "summary" }>["summary"];

const planStepView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  step: PlanStepProps,
): View.Content<Msg | PanelEvents> =>
  h.li
    .key(step.key)
    .class("lf-fp-plan-step")
    .attr("data-lf-state", step.face)
    .children(
      h.span
        .class("lf-fp-plan-mark")
        .attr("role", "img")
        .attr("aria-label", step.word)
        .children(step.mark ? symbolSvg(h, step.mark, "lf-action-symbol") : null),
      h.span.class("lf-fp-plan-title").children(drawInline(h, step.title)),
      step.onUser
        ? actionPress(
            h,
            "inline",
            "lf-fp-plan-tag",
            undefined,
            { key: `plan:${step.key}` },
            (press) =>
              press
                .on("click", PanelEvents.TurnedTab({ tab: "user" }))
                .children("Question"),
          )
        : step.runningAge
          ? PanelAge(h, step.runningAge, {
              key: `plan:${step.key}`,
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
            .children(step.steps.map((child) => planStepView(h, child)))
        : null,
    );

const planCardView = <Msg>(h: Html.H<Msg | PanelEvents>, goal: PlanCard) =>
  h.div
    .key(goal.key)
    .class("lf-fp-plan")
    .children(
      h.h3
        .class("lf-fp-plan-goal")
        .children(
          h.span.children(drawInline(h, goal.title)),
          h.span.class("lf-fp-plan-count").children(`${goal.done} of ${goal.total}`),
        ),
      h.ol
        .class("lf-fp-plan-steps")
        .children(goal.steps.map((step) => planStepView(h, step))),
    );

const latestView = <Msg>(h: Html.H<Msg>, result: NonNullable<Listed["latest"]>) =>
  h.div
    .key("latest")
    .class("lf-fp-latest")
    .children(
      h.div
        .class("lf-fp-result-head")
        .children(
          voicedNodes(h, result.outcome),
          result.ended ? PanelAge(h, result.ended, { key: "last-done" }) : null,
        ),
      h.div.class("lf-fp-result-title").children(drawInline(h, result.title)),
      result.detail
        ? h.div.class("lf-fp-result-detail").children(drawInline(h, result.detail))
        : null,
    );

const workSummaryView = <Msg>(h: Html.H<Msg>, summary: WorkSummary) => {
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
        leafSays(summary.owed ? `${capitalized(summary.owed)}.` : "Nothing to do."),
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
              leafSays(`Plan: ${summary.progress.done} of ${summary.progress.total}.`),
            ),
          )
        : null,
      summary.lastDone ? latestView(h, summary.lastDone) : null,
    );
};

// A press of an item's, by its symbol (`action`), or by its words.
const itemPress = <Msg>(
  h: Html.H<Msg>,
  face: string,
  named: { key: string; action?: string },
  event: Msg,
  words: string | null = null,
) =>
  actionPress(h, words ? "word" : "symbol", face, undefined, named, (press) =>
    words ? press.on("click", event).children(words) : press.on("click", event),
  );

// A choice of the question the card asks, by its name, or, where it says more of
// itself, by its name over what it says. One that commits the answer stands apart, and
// says the rest on hover.
const choiceView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  question: string,
  choice: Extract<WorkListItem["answers"], { kind: "choices" }>["choices"][number],
) => {
  const { key, description, recommended } = choice;
  const name = drawInline(h, capitalizeInline(choice.label));
  const told = !choice.commits && Boolean(description || recommended);
  return actionPress(
    h,
    choice.commits ? "commit" : "answer",
    choice.commits ? "lf-fp-commit" : "lf-fp-answer",
    undefined,
    {
      key: `choice:${question}:${key}`,
      detail: choice.commits && description ? [drawInline(h, description)] : [],
    },
    (press) =>
      press
        .attr("data-lf-told", told ? "" : undefined)
        .attr("aria-pressed", choice.chosen ? "true" : "false")
        .on("click", PanelEvents.PressedChoice({ key: question, choiceKey: key }))
        .children(
          told
            ? [
                h.span.class("lf-fp-choice-name").children(name),
                ...(recommended
                  ? [" ", h.span.class("lf-fp-choice-tag").children("recommended")]
                  : []),
                description &&
                  h.span
                    .class("lf-fp-choice-says")
                    .attr("title", inlineText(description))
                    .children(drawInline(h, description)),
              ]
            : name,
        ),
  );
};

// What answers the item, or says how it was answered or ended, with the presses that
// follow from that (work-lists.js, `CardAnswers`).
const answersNodes = <Msg>(h: Html.H<Msg | PanelEvents>, item: WorkListItem) => {
  const { key, answers } = item;
  const said = (words: AnsweredWords, ended: AgeProps | null = null) =>
    h.span
      .key("said")
      .class("lf-fp-said")
      .children(
        voicedNodes(h, words),
        ended && [" ", PanelAge(h, ended, { key: `ended:${key}`, face: null })],
      );
  switch (answers.kind) {
    case "none":
    case "reply":
      return [];
    case "ending":
      return [said(answers.outcome, answers.ended)];
    case "choices":
      return answers.choices.map((choice) =>
        choiceView(h, item.questionId ?? key, choice),
      );
    case "answered": {
      const { ending, handoff, canUndo, waitingThread } = answers;
      return [
        said(ending),
        handoff &&
          h.span
            .key("handoff")
            .class("lf-fp-handoff")
            .children("→ ", voicedNodes(h, handoff)),
        canUndo &&
          itemPress(
            h,
            "",
            { action: "undo", key: `undo:${key}` },
            PanelEvents.PressedUndo({ key }),
          ),
        waitingThread &&
          itemPress(
            h,
            "lf-fp-reply",
            { key: `reply:${key}` },
            PanelEvents.PressedReply({ key: waitingThread }),
            "Reply",
          ),
      ].filter((node) => node !== null && node !== false);
    }
  }
};

/** Holds each open card at the height it first stood at, so answering an option keeps
 *  everything below it still. `open` names the cards drawn, so a card drawn anew is
 *  measured. Every new card is read before any is written, in the frame that first draws
 *  them. */
export const HoldCardSeats = Mount.make(
  "FloatingPanel.holdCardSeats",
  { args: { open: Schema.Array(Schema.String) } },
  (view: HTMLElement, _args, changes) => {
    const held = new Set<HTMLElement>();
    return Stream.runForEach(changes, () =>
      Effect.sync(() => {
        const cards = new Set(
          view.querySelectorAll<HTMLElement>(
            ".lf-fp-work-item:is([data-lf-card], [data-lf-open])",
          ),
        );
        for (const card of held) {
          if (cards.has(card)) continue;
          card.style.minHeight = "";
          held.delete(card);
        }
        const heights = [...cards]
          .filter((card) => !held.has(card))
          .map((card) => [card, elementBorderFrame(card).height] as const);
        for (const [card, height] of heights) {
          card.style.minHeight = `${height}px`;
          held.add(card);
        }
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

// The card of the stop the `q` walk reached, which the view brings into sight as it
// rings it. While the panel hides the stop on the page, the user stands at its card:
// Questions stays open over the stop it lists (keys.js, `clearFor`), and a stop at the
// page's foot can't be scrolled clear of it, so the card is where the user sees where
// they are, and a key pressed there acts at the stop rather than letting it go
// (readings/user-place.js, `focusPlace`). A stop in sight is its own place, which a
// reading keeps still (`holdUserPlace`).
const hidesStop = (node: Element) =>
  node === focused(readAtom) && !typesText(node) && !seenRect(node, new Map());
export const WalkedCard = Mount.make(
  "FloatingPanel.walkedCard",
  {},
  (part: HTMLElement) =>
    Effect.suspend(() => {
      const card = part.closest(".lf-fp-work-item");
      const undo = standsAt("*", (node) => (hidesStop(node) ? card : null));
      if (card)
        scrollIntoView(card, { block: "nearest", within: card.closest(".lf-fp-view") });
      let unwatch: (() => void) | null = null;
      const follow = (node: Element | null) => {
        const ring = () =>
          paintProxyRing("work-list", node && hidesStop(node) ? card : null);
        unwatch?.();
        unwatch = node && whenChanges((clips) => !seenRect(node, clips), ring, [node]);
        ring();
      };
      follow(focused(readAtom));
      const stop = onCurrentLocation((node) => follow(node));
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            stop();
            unwatch?.();
            undo();
            paintProxyRing("work-list", null);
          }),
        ),
      );
    }),
);

// The message parts the list draws, as it draws them: what they act by, and each
// thread's messages by key in the order they stand.
type Parts = Readonly<{ commands: PartCommands; drawn: Map<string, string[]> }>;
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
            replies: false,
            commands: parts.commands,
            name: h.id(`asked:${threadKey}:${messageKey}`),
          },
        }),
    );
};

const workListItemView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  item: WorkListItem,
  drawn: Parts | null,
  stop: string | null,
) => {
  const { key, message, answers: offered, discussThread, commentTarget } = item;
  const answered = offered.kind === "answered";
  const answers = answersNodes(h, item);
  const discuss =
    discussThread &&
    itemPress(
      h,
      "lf-fp-discuss",
      { key: `discuss:${discussThread}` },
      PanelEvents.PressedThread({ key: discussThread }),
      "Discuss",
    );
  const show =
    item.canShow &&
    itemPress(
      h,
      "lf-fp-show",
      { action: "show", key: `show:${key}` },
      PanelEvents.PressedShow({ key }),
    );
  const prompt =
    item.prompt && h.p.key("prompt").class("lf-fp-prompt").children(item.prompt);
  const asked = () =>
    message && askedMessage(h, message.threadKey, message.messageKey, drawn);
  const place = h.div
    .key(key)
    .class("lf-fp-work-item")
    .attrs({
      [KEY_SCOPE]: askedHere(item),
      "data-lf-list": item.list,
      "data-lf-key": key,
      "data-lf-question-id": item.questionId ?? undefined,
      "data-lf-walked": item.walked ? "" : undefined,
    });
  if (item.card) {
    // Its head holds what leads the card, its title or, with none over a message, the
    // message itself, beside the item's place and presses.
    const words = threadHeadingNodes(h, item.heading);
    const title = h.h3.key("title").class("lf-fp-work-title").children(words);
    const body = message ? asked() : prompt;
    const alone = h.p.key("prompt").class("lf-fp-prompt").children(words);
    const [first, rest] = !body
      ? [alone, null]
      : item.titled || !message
        ? [title, body]
        : [body, null];
    const head = h.div
      .key("head")
      .class("lf-fp-work-head")
      .children(
        first,
        item.where &&
          h.span.class("lf-fp-work-place").children(drawInline(h, item.where)),
        commentTarget &&
          itemPress(
            h,
            "lf-fp-comment",
            { action: "comment", key: `comment:${key}` },
            PanelEvents.PressedComment({ key, target: commentTarget }),
          ),
        offered.kind === "reply" &&
          itemPress(
            h,
            "lf-fp-reply",
            { action: "reply", key: `reply:${key}` },
            PanelEvents.PressedReply({ key: offered.thread }),
          ),
        show,
      );
    return place
      .ref(PanelRowCardRef.at(`card:${key}`))
      .attrs({
        ...walkRow(`card:${key}`, stop === `card:${key}`),
        "data-lf-card": "",
        "data-lf-answered": answered ? "" : undefined,
      })
      .children(
        item.walked ? head.onMount(WalkedCard()) : head,
        rest,
        item.carried.map(({ threadKey, messageKey, text }, index) =>
          text === null
            ? askedMessage(h, threadKey, messageKey, drawn, "carried")
            : h.p.key(`carried-prompt:${index}`).class("lf-fp-prompt").children(text),
        ),
        answers.length || discuss
          ? h.div.key("answers").class("lf-fp-answers").children(answers, discuss)
          : null,
      );
  }
  const { end, previewAt } = item;
  const carded =
    item.opened && Boolean(message || item.prompt || answers.length || discuss || show);
  // The line's tooltip says its name whole, and when its status began or ended, which the
  // line gives only as an age.
  const lineWords = previewAt &&
    end && {
      name: h.span.children(threadHeadingNodes(h, item.name)),
      detail: [h.span.children(voicedNodes(h, [...end.words, ` ${previewAt}`]))],
    };
  const says = h.span
    .class("lf-fp-work-says lf-row-main")
    .children(
      h.span.class("lf-fp-label").children(threadHeadingNodes(h, item.name)),
      end &&
        h.span
          .class("lf-fp-value")
          .children(voicedNodes(h, end.words), end.age && [" ", PanelAge(h, end.age)]),
    );
  const section = place
    .attrs({
      "data-lf-state": item.state,
      "data-lf-open": item.opened ? "" : undefined,
    })
    .children(
      tooltip(
        h,
        h.button
          .ref(PanelRowRef.at(`line:${item.key}`))
          .attrs(pressAttributes("row", "lf-fp-item lf-fp-work-line"))
          .attrs(walkRow(`line:${item.key}`, stop === `line:${item.key}`))
          .attr("aria-expanded", item.opened ? "true" : "false")
          .attr(
            "data-lf-resolved",
            !item.opened && (item.list === "done" || answered) ? "" : undefined,
          )
          .on("click", PanelEvents.ToggledItem({ key: item.key }))
          .children(
            h.span.class("lf-fp-value lf-fp-work-noun lf-row-lead").children(item.kind),
            item.walked ? says.onMount(WalkedCard()) : says,
            item.result
              ? h.span.class("lf-fp-result-detail").children(drawInline(h, item.result))
              : null,
            item.runningLine
              ? h.span.class("lf-fp-running").children(voicedNodes(h, item.runningLine))
              : null,
          ),
        { key: `line:${item.key}`, side: "inline-end", ...(lineWords || {}) },
      ),
      carded
        ? h.div
            .key("body")
            .class("lf-fp-work-body")
            .children(
              message ? asked() : prompt,
              h.div
                .key("answers")
                .class("lf-fp-answers")
                .children(answers, discuss, show),
            )
        : null,
    );
  return section;
};

export const questionWalkStops = (props: WorkListReading): string[] => {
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

export const workListView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  props: WorkListReading,
  commands: PartCommands | null,
  stop: string | null = null,
) => {
  if (props.kind === "summary") return workSummaryView(h, props.summary);
  const { empty, groups, latest } = props;
  const parts: Parts | null = commands && { commands, drawn: new Map() };
  const rows = BandedGroups(
    h,
    groups,
    (item) =>
      "steps" in item ? planCardView(h, item) : workListItemView(h, item, parts, stop),
    (key) => PanelEvents.ToggledGroup({ key }),
    { stop },
  );
  const threads = [...(parts?.drawn ?? [])].map(([thread, messages]) => ({
    thread,
    messages,
  }));
  const open = groups.flatMap((group) =>
    group.folds && !group.open
      ? []
      : group.items.flatMap((item) =>
          "steps" in item || !(item.card || item.opened) ? [] : [item.key],
        ),
  );
  const list = h.div.key("list").class("lf-fp-work-list lf-rows lf-rows-group");
  return h.div
    .key("work-list")
    .class("lf-fp-work")
    .onMount(HoldCardSeats({ open }))
    .children(
      empty ? h.p.key("empty").class("lf-rows-empty").children(empty) : null,
      // The list measures the news of the threads it draws parts of, while it draws any.
      (threads.length ? list.onMount(MeasureParts({ threads })) : list).children(rows),
      latest ? latestView(h, latest) : null,
    );
};
