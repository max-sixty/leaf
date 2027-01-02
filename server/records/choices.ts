/**
 * Answering a question from outside its page, as a page that lists others may offer.
 *
 * A page lists each open question with its `offer`: the answers one press gives whole,
 * each by its id, its name and whether the author recommends it, and `reading`, the token
 * naming the question and those choices as worded. Whoever reads the list draws the
 * choices, and hands back the question's id, the choice's id and that token
 * (`POST /api/answer`). The page refuses once it reads otherwise or no longer asks, so
 * nobody answers words they weren't shown. How an answer is recorded stays the page's own
 * business: `answerAction` writes the action the widget's own press would, and admission
 * takes it as it takes that press.
 *
 * A widget's author declares nothing for this. The choices are read from what the widget
 * already says: the verb that answers it (`question`), whose `attribute` record names the
 * members an answer picks, those members, their names, and `lf-recommended`. So the
 * widget's module never runs. A question has no offer, and is answered on its page, where:
 *
 * - its verb records anything else, such as a playground's settings or a table's rows, or
 *   the element takes several picks as one answer (`multiple`), so no one press is the
 *   whole answer;
 * - it has no name of its own (`askedAs`), as one asked partway down a thread hasn't. Its
 *   row carries the thread's name, and beside that a choice such as “Send it” wouldn't
 *   say what is sent.
 */
import { Schema } from "effect";
import { stillAsks } from "../../browser/runtime/shared/question";
import type { AuthoringElement } from "../source/html";
import { collapse, elementName } from "../source/passages";
import { questionSources } from "../source/reading";
import { elementDeclaration } from "../source/registry";
import { sha256Hex } from "../storage/state-home";
import { projectedActionHolders, recordedOwner } from "./projection";
import type { QuestionRecord } from "./questions";
import type { OfferSchema } from "./served-readings";
import { answered } from "./work-status";
import type { WorkReading } from "./workflows";

type Offer = typeof OfferSchema.Type;

/** The words that name `question` itself: its group's or its own on a page, and in a
 *  thread its group's, or the thread's where its message opened the thread. */
export const askedAs = (work: WorkReading, question: QuestionRecord): string | null => {
  const { source, prompt, thread, message } = question;
  if (thread === null) return prompt.text || null;
  const { root, title } = work.threads.get(thread)!;
  const fragment = work.structure.fragments.get(message ?? "");
  const own =
    source.kind === "widget" && fragment !== undefined
      ? questionSources(fragment, work.registry).prompts.get(source.id)?.text
      : undefined;
  return own || (root.id === message ? title : null) || null;
};

const recommends = ({ attrs, content }: AuthoringElement): boolean =>
  (attrs["class"] ?? "").split(/\s+/).includes("lf-recommended") ||
  content.some((child) => typeof child !== "string" && recommends(child));

/** What `question` offers a reader outside its page, its choices in the author's order. */
export const offerOf = (work: WorkReading, question: QuestionRecord): Offer | null => {
  const { source, thread, message } = question;
  const name = askedAs(work, question);
  if (source.kind !== "widget" || name === null) return null;
  const document =
    thread === null ? work.page?.document : work.structure.fragments.get(message ?? "");
  const widget = document?.byId.get(source.id);
  const closed = thread !== null && work.threads.get(thread)!.resolved !== null;
  if (!document || !widget || closed || !stillAsks(widget.attrs)) return null;
  const { question: verb, verbs } = elementDeclaration(work.registry, widget.tag)!;
  const record = verbs![verb!]!.record;
  if (record?.kind !== "attribute" || Object.hasOwn(widget.attrs, "multiple"))
    return null;
  const { spoken, projection } = thread === null ? work.page! : work.thread;
  const { byId } = thread === null ? document : work.thread;
  const holders = projectedActionHolders(projection, byId, work.registry);
  const choices = document.lfElements.flatMap((member) => {
    const { id } = member.attrs;
    const marks = elementDeclaration(work.registry, member.tag)?.attributes?.properties;
    // A member's own insides, such as a card's picture, carry no mark of their own.
    if (!id || !Object.hasOwn(marks ?? {}, record.attr)) return [];
    if (recordedOwner(id, record, byId, work.registry, holders) !== source.id)
      return [];
    const node = document.authoring.nodeOf(member)!;
    const words = elementName(node, work.registry) || spoken.get(id)?.words;
    return words ? [{ id, name: collapse(words), recommended: recommends(node) }] : [];
  });
  if (choices.length === 0) return null;
  const reading = sha256Hex(JSON.stringify([name, choices])).slice(0, 16);
  return { choices, reading };
};

/** An answer from outside the page: a listed question, one of its choices, or null to take
 *  its answer back, and the `reading` of the offer that listed them. */
export const OutsideAnswer = Schema.Struct({
  question: Schema.String,
  choice: Schema.NullOr(Schema.String),
  reading: Schema.String,
});

/** The action `answer` stands for, as the widget's own press records it, or `undefined`
 *  where the page's offer is no longer the one it names. */
export const answerAction = (
  work: WorkReading,
  { question, choice, reading }: typeof OutsideAnswer.Type,
) => {
  const record = work.questions.all.find(({ id }) => id === question);
  const offer = record && offerOf(work, record);
  if (record?.source.kind !== "widget" || offer?.reading !== reading) return undefined;
  const picked = offer.choices.find(({ id }) => id === choice);
  const stands = answered(record);
  if (choice === null ? !stands : !picked || !(stands || record.next_actor === "user"))
    return undefined;
  return {
    kind: "action",
    widget: record.source.id,
    verb: elementDeclaration(work.registry, record.source.tag)!.question!,
    detail: { value: choice === null ? null : [choice] },
    summary: picked?.name ?? "Took back the answer",
  };
};
