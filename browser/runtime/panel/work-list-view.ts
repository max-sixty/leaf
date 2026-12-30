/* Questions and Tasks, the floating panel's Work-list views (`panel/panel.js`): a line for
   each question, task and goal. In Tasks its mark says where it stands
   (lib/standing-mark.ts), as a plan on the page draws it, and the mark of a goal that
   waits on a question is the way there. A line opens in place: a goal to the lines of
   its steps, any other to its own words and controls. A widget's question is answered at
   the widget, which its line goes to: a line with answer buttons of its own would need
   the widget to describe each answer to Leaf.

   A stateless Effect UI view (`workListView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry pure, structurally comparable readings derived
   in `work-lists.ts` (relative ages computed there, so clock ticks stay subscribed). A
   question an agent's message asks draws as that message (`askedMessage`), a part of its
   thread (records/thread/message-part.js, `MessagePart`), whose news the list measures
   once for each thread across every part it draws (`MeasureParts`), the first part of a
   thread saying what the thread's parts hold. */
import { scrollIntoView } from "../readings/landing-scroll.js";
import type { createWorkLists, WorkLine } from "./work-lists.js";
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
  Equal,
  type Html,
  Mount,
  type Scope,
} from "/vendor/effect-ui.js";
import { voicedNodes } from "../base/voice.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import { drawInline, inlineText } from "../lib/inline.js";
import { clockTime } from "../lib/clock-time.js";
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

const undoPress = <Msg>(h: Html.H<Msg | PanelEvents>, { key, answers }: WorkLine) =>
  answers.kind === "answered" &&
  answers.canUndo &&
  itemPress(
    h,
    "",
    { action: "undo", key: `undo:${key}` },
    PanelEvents.PressedUndo({ key }),
  );
const commentPress = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  { key, commentTarget }: WorkLine,
) =>
  commentTarget &&
  itemPress(
    h,
    "lf-fp-comment",
    { action: "comment", key: `comment:${key}` },
    PanelEvents.PressedComment({ key, target: commentTarget }),
  );

// What an answered question was answered with, and what became of the answer, but where
// the line's mark says that (`marked`).
const answeredWords = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  { answers, said }: WorkLine,
  marked = false,
) =>
  answers.kind === "answered"
    ? [
        h.span.key("said").class("lf-fp-said").children(voicedNodes(h, said)),
        !marked &&
          answers.handoff &&
          h.span
            .key("handoff")
            .class("lf-fp-handoff")
            .children("→ ", voicedNodes(h, answers.handoff)),
      ]
    : [];

// What was last said of a line, in the room of what it said as it was shown: on one line
// where that was something else, over those words unseen.
const saidInRoom = <Msg>(h: Html.H<Msg | PanelEvents>, { said, held }: WorkLine) =>
  held === null || Equal.equals(said, held)
    ? voicedNodes(h, said)
    : h.span
        .class("lf-fp-work-room")
        .children(
          h.span.attr("aria-hidden", "true").children(voicedNodes(h, held)),
          h.span.children(voicedNodes(h, said)),
        );

// How the line's question was answered, and the presses that follow from that
// (work-lists.js, `Answers`).
const answersNodes = <Msg>(h: Html.H<Msg | PanelEvents>, item: WorkLine) => [
  ...answeredWords(h, item),
  undoPress(h, item),
  item.answers.kind === "answered" &&
    item.answers.waitingThread &&
    itemPress(
      h,
      "lf-fp-reply",
      { key: `reply:${item.key}` },
      PanelEvents.PressedReply({ key: item.answers.waitingThread }),
      "Reply",
    ),
];

// Brings the card of the stop the `q` walk reached into sight in the list.
export const WalkedCard = Mount.make(
  "FloatingPanel.walkedCard",
  {},
  (part: HTMLElement) =>
    Effect.sync(() => {
      const card = part.closest(".lf-fp-work-item");
      if (card)
        scrollIntoView(card, { block: "nearest", within: card.closest(".lf-fp-view") });
      return Component.noop;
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
  const { key, message, answers, discussThread } = line;
  const words = (text: string | ReturnType<typeof saidInRoom<Msg>>, at: string) =>
    h.p.key(at).class("lf-fp-work-words").children(text);
  return h.div
    .key("body")
    .class("lf-fp-work-body")
    .children(
      message
        ? askedMessage(h, message.threadKey, message.messageKey, parts)
        : answers.kind !== "answered" &&
            line.questionId !== null &&
            line.said.length > 0 &&
            words(voicedNodes(h, line.said), "prompt"),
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
            ? words(saidInRoom(h, line), "said")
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
              commentPress(h, line),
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
): View.Content<
  Msg | PanelEvents,
  Scope.Scope | View.Requirements<ReturnType<typeof bodyView<Msg>>>
> => {
  const { key, opened, goes, questionId, word, said, count, age, under, waits, steps } =
    line;
  const named = () => threadHeadingNodes(h, line.name);
  const isCard = opened && count === null;
  const end = age ? PanelAge(h, age) : count;
  const main = h.span.class("lf-row-main lf-fp-work-main").children(
    h.span.class("lf-fp-work-name").children(named()),
    !opened && said.length
      ? h.span
          .class("lf-fp-work-said")
          .children(
            line.answers.kind === "answered"
              ? answeredWords(h, line, word !== null && line.standing !== "stalled")
              : line.whole
                ? saidInRoom(h, line)
                : voicedNodes(h, said),
          )
      : null,
    // An answer takes the place of the goal, so the line stays as tall.
    under &&
      (opened || line.answers.kind !== "answered") &&
      h.span.class("lf-fp-work-under").children(drawInline(h, under)),
  );
  return h.div
    .key(key)
    .class("lf-fp-work-item")
    .attrs({
      // The digits of a question asked in a thread answer it from its open line, which
      // draws its options (state/work/source.ts, `questionScope`).
      [KEY_SCOPE]:
        isCard && questionId !== null ? questionScope(questionId) : undefined,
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
      tooltip(
        h,
        h.button
          .ref(PanelRowRef.at(`line:${key}`))
          .attrs(pressAttributes("row", "lf-fp-work-line"))
          .attrs(walkRow(`line:${key}`, stop === `line:${key}`))
          // A line that goes to the page is heard as a link, one that opens as expandable.
          .attr("role", goes ? "link" : undefined)
          .attr("aria-expanded", goes ? undefined : opened ? "true" : "false")
          .attr("aria-disabled", goes && !line.canShow ? "true" : undefined)
          .on(
            "click",
            (goes ? PanelEvents.PressedShow : PanelEvents.ToggledItem)({ key }),
          )
          .children(
            word === null
              ? null
              : h.span
                  .class("lf-row-lead lf-fp-work-mark")
                  .attr("role", "img")
                  .attr("aria-label", word)
                  .children(standingSvg(h, line.standing)),
            line.walked ? main.onMount(WalkedCard()) : main,
            end ? h.span.class("lf-row-end").children(end) : null,
          ),
        {
          key: `line:${key}`,
          side: "inline-end",
          name: h.span.children(named()),
          detail: [
            !opened && said.length ? h.span.children(voicedNodes(h, said)) : null,
            line.answers.kind === "answered" &&
              line.answers.handoff &&
              h.span.children(voicedNodes(h, line.answers.handoff)),
            age && clockTime(age.datetime),
          ].filter((part) => part),
        },
      ),
      waits &&
        actionPress(
          h,
          "symbol",
          "lf-fp-work-waits",
          `Question: ${inlineText(waits.title)}`,
          { action: "question", key: `waits:${key}` },
          (press) => press.on("click", PanelEvents.PressedShow({ key: waits.key })),
        ),
      steps.length
        ? h.div
            .key("steps")
            .class("lf-fp-work-steps")
            .children(steps.map((step) => lineView(h, step, parts, stop)))
        : null,
      isCard ? bodyView(h, line, parts) : null,
      goes &&
        h.span
          .key("ways")
          .class("lf-fp-work-ways")
          .children(undoPress(h, line), commentPress(h, line)),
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
  { empty, lines, done }: WorkListReading,
  commands: PartCommands | null,
  stop: string | null = null,
) => {
  const parts: Parts | null = commands && { commands, drawn: new Map() };
  const row = (line: WorkLine) => lineView(h, line, parts, stop);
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
  const list = h.div.key("list").class("lf-fp-work-list lf-rows lf-rows-group");
  return h.div
    .key("work-list")
    .class("lf-fp-work")
    .children(
      empty ? h.p.key("empty").class("lf-rows-empty").children(empty) : null,
      // The list measures the news of the threads it draws parts of, while it draws any.
      (threads.length ? list.onMount(MeasureParts({ threads })) : list).children(rows),
    );
};
