/**
 * Answering a question from outside its page, as Fleet's Summary does.
 *
 * A page lists each open question with its `choices`, the answers one press gives whole:
 * each one's id, its name and whether the author recommends it. Whoever reads the list
 * draws them, and hands back the question's id, the choice's id and `reading`, which names
 * the question and choices as they were listed (`POST /api/answer`). So nobody answers a
 * question the agent has since reworded. How an answer is recorded stays the page's own
 * business: `answerAction` writes the action the widget's own press would, and admission
 * takes it as it takes that press.
 *
 * A widget's author declares nothing for this. Choices are read from what the widget
 * already says: the verb that answers it (`question`), whose `attribute` record names the
 * members an answer picks, those members, their names, and `lf-recommended`. So the
 * widget's module never runs. A question lists none, and is answered on its page, where:
 *
 * - its verb records anything else, such as a playground's settings or a table's rows, or
 *   the element takes several picks as one answer (`multiple`), so no one press is the
 *   whole answer;
 * - it has no name of its own (`askedAs`), as one asked partway down a thread hasn't. Its
 *   row carries the thread's name, and beside that a choice such as “Send it” wouldn't
 *   say what is sent.
 */
import { Schema } from "effect";
import { collapse, elementName } from "../source/passages";
import type { AuthoringElement } from "../source/html";
import { questionSources } from "../source/reading";
import { elementDeclaration } from "../source/registry";
import { sha256Hex } from "../storage/state-home";
import type { QuestionRecord } from "./questions";
import type { ChoiceSchema } from "./served-readings";
import { answered } from "./standing";
import type { WorkReading } from "./workflows";

/** One answer a question can be given: the id of the member it picks, and its name. */
export type Choice = typeof ChoiceSchema.Type;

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

/** The answers to `question` that one press gives whole, in the author's order. */
export const choicesOf = (
  work: WorkReading,
  question: QuestionRecord,
): ReadonlyArray<Choice> => {
  const { source, thread, message } = question;
  if (source.kind !== "widget" || askedAs(work, question) === null) return [];
  const document =
    thread === null ? work.page?.document : work.structure.fragments.get(message ?? "");
  const widget = document?.byId.get(source.id);
  if (document === undefined || widget === undefined) return [];
  const { question: verb, verbs } = elementDeclaration(work.registry, widget.tag)!;
  const record = verbs![verb!]!.record;
  if (record?.kind !== "attribute" || Object.hasOwn(widget.attrs, "multiple"))
    return [];
  const { spoken } = thread === null ? work.page! : work.thread;
  return document.lfElements.flatMap((member) => {
    const { id } = member.attrs;
    const marks = elementDeclaration(work.registry, member.tag)?.attributes?.properties;
    if (member.holder !== widget || !id || !Object.hasOwn(marks ?? {}, record.attr))
      return [];
    const node = document.authoring.nodeOf(member)!;
    const name = elementName(node, work.registry) || spoken.get(id)?.words;
    return name ? [{ id, name: collapse(name), recommended: recommends(node) }] : [];
  });
};

/** The token naming `question` and `choices` as they are listed. */
export const readingOf = (
  work: WorkReading,
  question: QuestionRecord,
  choices: ReadonlyArray<Choice>,
): string => sha256Hex(JSON.stringify([askedAs(work, question), choices])).slice(0, 16);

/** An answer from outside the page: a listed question, its choice, or null to take its
 *  answer back, and the `reading` they were listed at. */
export const OutsideAnswer = Schema.Struct({
  question: Schema.String,
  choice: Schema.NullOr(Schema.String),
  reading: Schema.String,
});

/** The action `answer` stands for, as the widget's own press records it, or `undefined`
 *  where the page no longer asks that question, in those words, with that choice. */
export const answerAction = (
  work: WorkReading,
  { question, choice, reading }: typeof OutsideAnswer.Type,
) => {
  const record = work.questions.all.find(({ id }) => id === question);
  if (record?.source.kind !== "widget") return undefined;
  const choices = choicesOf(work, record);
  const picked = choices.find(({ id }) => id === choice);
  const offered =
    picked !== undefined && reading === readingOf(work, record, choices)
      ? record.next_actor === "user" || answered(record)
      : choice === null && answered(record);
  if (!offered) return undefined;
  return {
    kind: "action",
    widget: record.source.id,
    verb: elementDeclaration(work.registry, record.source.tag)!.question!,
    detail: { value: choice === null ? null : [choice] },
    says: picked?.name ?? "Took back the answer",
  };
};
