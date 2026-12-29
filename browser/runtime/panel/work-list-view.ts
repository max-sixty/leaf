/* Questions and Tasks, the floating panel's Work-list views (`panel/panel.js`): a line for
   each question, task and goal. In Tasks its mark says where it stands
   (lib/standing-mark.ts), as a plan on the page draws it, and the mark of a goal that
   waits on a question is the way there. A line opens in place: a goal to the lines of
   its steps, any other to its own words and controls.

   A stateless Effect UI view (`workListView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry pure, structurally comparable readings derived
   in `work-lists.ts` (relative ages computed there, so clock ticks stay subscribed). A
   question an agent's message asks draws as that message (`askedMessage`), a part of its
   thread (records/thread/message-part.js, `MessagePart`), whose news the list measures
   once for each thread across every part it draws (`MeasureParts`), the first part of a
   thread saying what the thread's parts hold.

   A choice with a description or recommendation stands on its own line with those words
   beside its name, shown whole on hover by the description's `title`, on the span rather
   than the button so assistive tech does not read it twice. A commit action wears its
   widget's commit face and carries its description as a tooltip so it never reads as one
   more choice. */
import { standsAt } from "../readings/user-place.js";
import { seenRect, whenChanges } from "../dom/geometry.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { readAtom } from "../base/state-atom.js";
import { paintProxyRing } from "../readings/target-paint.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import type { createWorkLists, WorkLine } from "./work-lists.js";
import { PanelEvents } from "./panel-events.js";
import {
  MeasureParts,
  MessagePart,
  type PartCommands,
} from "../records/thread/message-part.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { ScopeKeys, type ScopeKeysParts } from "../dom/keyboard/shown-keys.js";
import { contents } from "../lib/effect-helpers.js";
import { questionScope } from "../state/work/source.js";
import type { View } from "effect/ui";
import {
  type Atom,
  Component,
  Effect,
  type Html,
  Mount,
  Schema,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { voicedNodes } from "../base/voice.js";
import { elementBorderFrame } from "../dom/element-axes.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import { capitalizeInline, drawInline, inlineText } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { standingSvg } from "../lib/standing-mark.js";
import { threadHeadingNodes } from "../records/thread/messages.js";
import { BandedGroups, PanelAge, PanelRowRef, walkRow } from "./panel-helpers.js";

type WorkListReading = Atom.Type<Effect.Success<typeof createWorkLists>["list"]>;

// A press of a line's, by its symbol (`action`), or by its words.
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
  choice: Extract<WorkLine["answers"], { kind: "choices" }>["choices"][number],
  keys: ScopeKeysParts,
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
          keys.badge(h.span, choice.id),
          h.span
            .class(`lf-fp-choice-name${recommended ? " lf-recommended" : ""}`)
            .children(name),
          told &&
            description &&
            h.span
              .class("lf-fp-choice-says")
              .attr("title", inlineText(description))
              .children(drawInline(h, description)),
        ),
  );
};

// What answers the line's question, or says how it was answered, with the presses that
// follow from that (work-lists.js, `Answers`).
const answersNodes = <Msg>(h: Html.H<Msg | PanelEvents>, item: WorkLine) => {
  const { key, answers } = item;
  switch (answers.kind) {
    case "none":
    case "reply":
      return [];
    case "choices":
      return [
        ScopeKeys(h, {
          key: "choices",
          props: {
            scope: answers.choices[0]!.to.question,
            of: answers.choices[0]!.to.of,
          },
          view: (keys) =>
            contents(
              h,
              answers.choices.map((choice) =>
                choiceView(h, item.questionId ?? key, choice, keys),
              ),
            ),
        }),
      ];
    case "answered": {
      const { ending, handoff, canUndo, waitingThread } = answers;
      return [
        h.span.key("said").class("lf-fp-said").children(voicedNodes(h, ending)),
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

/** Holds each line open to its card at the height it first stood at, so answering an option keeps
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
            ".lf-fp-work-item:has(> .lf-fp-work-body)",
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

// What a line that is no goal opens to: its words whole, then what answers it, with the
// ways to its thread and its place at the end.
const bodyView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  line: WorkLine,
  parts: Parts | null,
) => {
  const { key, message, prompt, answers, discussThread, commentTarget } = line;
  const words = (
    text: string | ReturnType<typeof voicedNodes<Msg | PanelEvents>>,
    at: string,
  ) => h.p.key(at).class("lf-fp-work-words").children(text);
  return h.div
    .key("body")
    .class("lf-fp-work-body")
    .children(
      message
        ? askedMessage(h, message.threadKey, message.messageKey, parts)
        : prompt && words(prompt, "prompt"),
      line.carried.map(({ threadKey, messageKey, text }, index) =>
        text === null
          ? askedMessage(h, threadKey, messageKey, parts, "carried")
          : words(text, `carried:${index}`),
      ),
      h.div
        .key("answers")
        .class("lf-fp-answers")
        .children(
          line.questionId === null
            ? words(voicedNodes(h, line.said), "said")
            : answersNodes(h, line),
          discussThread &&
            itemPress(
              h,
              "lf-fp-discuss",
              { key: `discuss:${discussThread}` },
              PanelEvents.PressedThread({ key: discussThread }),
              "Discuss",
            ),
          h.span
            .key("ways")
            .class("lf-fp-work-ways")
            .children(
              commentTarget &&
                itemPress(
                  h,
                  "lf-fp-comment",
                  { action: "comment", key: `comment:${key}` },
                  PanelEvents.PressedComment({ key, target: commentTarget }),
                ),
              answers.kind === "reply" &&
                itemPress(
                  h,
                  "lf-fp-reply",
                  { action: "reply", key: `reply:${key}` },
                  PanelEvents.PressedReply({ key: answers.thread }),
                ),
              line.canShow &&
                itemPress(
                  h,
                  "lf-fp-show",
                  { action: "show", key: `show:${key}` },
                  PanelEvents.PressedShow({ key }),
                ),
            ),
        ),
    );
};

const lineView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  line: WorkLine,
  parts: Parts | null,
  stop: string | null,
  digits: string | null,
): View.Content<
  Msg | PanelEvents,
  Scope.Scope | View.Requirements<ReturnType<typeof bodyView<Msg>>>
> => {
  const { key, opened, questionId, word, said, count, age, under, waits, steps } = line;
  const named = () => threadHeadingNodes(h, line.name);
  const isCard = opened && count === null;
  const asks = isCard && questionId !== null;
  const end = age ? PanelAge(h, age) : count;
  const main = h.span
    .class("lf-row-main lf-fp-work-main")
    .children(
      h.span.class("lf-fp-work-name").children(named()),
      !opened && said.length
        ? h.span.class("lf-fp-work-said").children(voicedNodes(h, said))
        : null,
      under && h.span.class("lf-fp-work-under").children(drawInline(h, under)),
    );
  return h.div
    .key(key)
    .class("lf-fp-work-item")
    .attrs({
      [KEY_SCOPE]: asks ? questionScope(questionId) : undefined,
      "data-lf-list": line.list,
      "data-lf-key": key,
      "data-lf-question-id": questionId ?? undefined,
      "data-lf-walked": line.walked ? "" : undefined,
      "data-lf-open": opened ? "" : undefined,
      "data-lf-state": line.standing,
      "data-lf-answered": line.answers.kind === "answered" ? "" : undefined,
      "data-lf-whole": line.whole ? "" : undefined,
    })
    .children(
      waits &&
        actionPress(
          h,
          "symbol",
          "lf-fp-work-waits",
          `Question: ${inlineText(waits.title)}`,
          { action: "question", key: `waits:${key}` },
          (press) => press.on("click", PanelEvents.PressedQuestion({ key: waits.key })),
        ),
      tooltip(
        h,
        h.button
          .ref(PanelRowRef.at(`line:${key}`))
          .attrs(pressAttributes("row", "lf-fp-work-line"))
          .attrs(walkRow(`line:${key}`, stop === `line:${key}`))
          .attr(KEY_SCOPE, digits && !asks ? questionScope(digits) : undefined)
          .attr("aria-expanded", opened ? "true" : "false")
          .on("click", PanelEvents.ToggledItem({ key }))
          .children(
            word === null
              ? null
              : h.span
                  .class("lf-row-lead lf-fp-work-mark")
                  .attr("role", "img")
                  .attr("aria-label", word)
                  .children(waits ? null : standingSvg(h, line.standing)),
            line.walked ? main.onMount(WalkedCard()) : main,
            end ? h.span.class("lf-row-end").children(end) : null,
          ),
        {
          key: `line:${key}`,
          side: "inline-end",
          ...(!opened && {
            name: h.span.children(named()),
            detail: said.length ? [h.span.children(voicedNodes(h, said))] : [],
          }),
        },
      ),
      steps.length
        ? h.div
            .key("steps")
            .class("lf-fp-work-steps")
            .children(steps.map((step) => lineView(h, step, parts, stop, digits)))
        : null,
      isCard ? bodyView(h, line, parts) : null,
    );
};

const linesIn = (lines: readonly WorkLine[]): WorkLine[] =>
  lines.flatMap((line) => [line, ...linesIn(line.steps)]);
export const questionWalkStops = ({ lines, done }: WorkListReading): string[] => {
  const stops = (of: readonly WorkLine[]) =>
    linesIn(of).map(({ key }) => `line:${key}`);
  return [
    ...stops(lines),
    ...(done ? [`group:${done.key}`, ...stops(done.items)] : []),
  ];
};

export const workListView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  { empty, lines, done, digits }: WorkListReading,
  commands: PartCommands | null,
  stop: string | null = null,
) => {
  const parts: Parts | null = commands && { commands, drawn: new Map() };
  const row = (line: WorkLine) => lineView(h, line, parts, stop, digits);
  const rows = [
    ...lines.map(row),
    ...BandedGroups(
      h,
      done ? [done] : [],
      row,
      (key) => PanelEvents.ToggledGroup({ key }),
      { stop },
    ),
  ];
  const threads = [...(parts?.drawn ?? [])].map(([thread, messages]) => ({
    thread,
    messages,
  }));
  const open = linesIn([...lines, ...(done?.items ?? [])]).flatMap(({ key, opened }) =>
    opened ? [key] : [],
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
    );
};
