/* Meaningful news from complete, accepted page readings.

   The server owns thread content, user questions and response conditions. This
   module compares those readings after presentation. It remembers which source
   versions were observed, not a second account of what the page currently means.

   News is heard, and the icon shows it: it answers the news with a motion as it
   arrives (`newsMoment`) and goes on wearing a mark for it, so no notice repeats it
   (transport/notifications.js). An agent's message is the icon's dot and its margin
   marker's; something new in Questions is the icon's count, a failed answer
   included, since the update it failed waits on the user there; and Questions emptying is
   the count's brief green check. The words go to the live region alone
   (`semanticNewsWords`). The user chose this over a line counting the messages and over a
   notice for each.

   The agent's activity is no news here: the page's status says it in the panel's line,
   and panel/page-status.js announces a change of its kind. Rejected: "Claude active on
   this page" as a notice, which stands for four seconds in front of the status that
   names the agent's work.

   New agent content is the server's `unread` reading, the same one the floating panel
   paints: a version is news the first time this tab sees it unread in a thread that
   announces its words (state/thread/model.js, `announces`), and never once the user has
   taken it in, here or in another tab, nor once this tab has seen it read. Words that
   reach a resolved thread wait unannounced, and are news if the thread reopens while
   they are still unread. An undo of the resolve or reply that marked a message read
   makes it unread again (`unreadContent` in server/records/read-state.ts), but
   nothing arrived. What the user has not read is news on the first reading too, since
   it arrived while they were away. Every other kind of news is a change between
   readings, so the first reading establishes it without announcing it.

   Questions emptying is news, whoever emptied it: the user's last answer, one from another
   tab, or a revision that took the last question away. The list is the one the panel's
   badge counts (state/work-list-api.js, `questionsCountAtom`), and its words are its empty
   view's. */
import { announces } from "../state/thread/model.js";
import { NOT_ANSWERED } from "../records/thread/workflow.js";
import { openingLine } from "../records/thread/messages.js";
import { inlineText } from "../lib/inline.js";
import { sentenceUnits } from "../lib/text-alignment.js";
import { counted, excerptWords } from "../lib/words.js";
import { NO_QUESTIONS } from "../state/work-lists.js";

import type { SemanticNews } from "../../types/domain.js";
import type { readApplication } from "../state/semantic-state.js";
import type { Moment } from "../transport/notifications.js";
export type NewsReading = ReturnType<typeof semanticNewsReading>;
export type ObservedNews = {
  content: Set<string>;
  failures: Set<string>;
  questions: Set<string>;
  waiting: number;
};

const identity = (record: { attempt?: string | null; id?: string | null }) =>
  record.attempt ?? record.id;

// News reads the shown revision's view: the one the page just presented, whose Questions
// the floating panel counts. While an activation waits (a gesture defers it, or
// the document is a pinned version), a question the active revision adds is not on this
// page yet; it becomes news when a revision holding it is presented.
export function semanticNewsReading(root: ReturnType<typeof readApplication>) {
  const view = root.effective.view;
  if (!view) throw new Error("The shown page has no browser reading");
  const state = root.authoritative;
  if (!state) throw new Error("The shown page has no accepted reading");
  return {
    questions: view.questions,
    thread: view.thread,
    workflows: state.workflows,
    waiting: root.effective.work_lists.questions.length,
  };
}

// Unread agent content in the threads that announce it. A failure reply
// is unread content too, but its news is the failed response's, announced from its
// workflow.
function unreadContent(threadView: NewsReading["thread"]) {
  return threadView.threads
    .filter(announces)
    .flatMap((thread) =>
      thread.msgs.flatMap((message) => {
        const version = thread.unread[message.id];
        return version === undefined ? [] : [{ thread: thread.id, message, version }];
      }),
    )
    .filter(({ message }) => !("failure" in message && message.failure));
}

// What the page asks of the user, each question by its key. An update handed back to them
// is a task, news through its failed response (`responseFailures`).
function userQuestions(items: NewsReading["questions"]) {
  const held: Map<string, NewsReading["questions"][number]> = new Map();
  for (const item of items)
    if (item.next_actor === "user")
      held.set(JSON.stringify([item.thread, item.id]), item);
  return held;
}

const responseFailures = (workflows: NewsReading["workflows"]) =>
  new Set(
    workflows.flatMap(
      ({ reason, failure }) =>
        (reason === "handed_back" && failure && identity(failure)) || [],
    ),
  );

// `drawn` is Questions as the reading found it. A question already there, as one the
// user's own undo brought back in the press, is no news.
export function observeSemanticNews(
  prior: ObservedNews | null,
  reading: NewsReading,
  drawn: readonly { record: { id: string } }[] = [],
) {
  const asked = new Set(drawn.map(({ record }) => record.id));
  const content = unreadContent(reading.thread);
  const questions = userQuestions(reading.questions);
  const failures = responseFailures(reading.workflows);
  const observed = {
    content: new Set(prior?.content),
    failures: new Set(prior?.failures),
    questions: new Set(questions.keys()),
    waiting: reading.waiting,
  };
  const news: SemanticNews[] = [];

  for (const { thread, message, version } of content) {
    if (!observed.content.has(version))
      news.push({ kind: "agent_content", thread, message });
    observed.content.add(version);
  }
  // What this tab has seen read: every other version a thread holds.
  for (const thread of reading.thread.threads)
    for (const message of thread.msgs)
      if (message.content_version && !Object.hasOwn(thread.unread, message.id))
        observed.content.add(message.content_version);
  for (const key of failures) {
    if (prior && !prior.failures.has(key)) news.push({ kind: "response_failure" });
    observed.failures.add(key);
  }
  for (const [key, { id, message }] of questions)
    if (prior && !prior.questions.has(key) && !asked.has(id))
      news.push({ kind: "user_question", message });
  if (prior && prior.waiting > 0 && reading.waiting === 0)
    news.push({ kind: "questions_empty" });
  return { observed, news };
}

// The one moment the icon answers a reading's news with (transport/notifications.js,
// `gesture`), as it arrives: Questions emptying, else something new on it, which may come
// with the agent's words that ask it, else those words.
export function newsMoment(news: readonly SemanticNews[]): Moment | null {
  if (news.some((item) => item.kind === "questions_empty")) return "questions-empty";
  if (news.some(({ kind }) => kind === "user_question" || kind === "response_failure"))
    return "new-question";
  if (news.some((item) => item.kind === "agent_content")) return "reply";
  return null;
}

// What the live region says of a reading's news: one clause per fact, joined by the
// middle dot the panel's line joins every fact with. A single new message speaks for
// itself by its agent's name and its opening words ("Claude: I changed the route."),
// with whatever it asks of the user, since the question and the message are one piece of
// news. The rest are what became of an answer, the counts, and what else is new on the
// user's list by the list's name.
//
// The opening words are the sentences of the message's first line that end within
// `MESSAGE_WORDS` characters, or its first sentence where that is longer, cut only past
// `SENTENCE_WORDS`, about eight seconds of speech over whatever the user is reading.
const MESSAGE_WORDS = 60;
const SENTENCE_WORDS = 120;
function openingWords(message: Parameters<typeof openingLine>[0]) {
  let words = "";
  for (const { segment } of sentenceUnits.segment(inlineText(openingLine(message)))) {
    if (words && (words + segment).trimEnd().length > MESSAGE_WORDS) break;
    words += segment;
  }
  return excerptWords(words, SENTENCE_WORDS);
}
export function semanticNewsWords(news: readonly SemanticNews[]): string {
  const content = news.filter((item) => item.kind === "agent_content");
  let questions = news.filter((item) => item.kind === "user_question");
  const clauses: string[] = [];

  const single = content.length === 1 ? content[0] : null;
  if (single) {
    const { message } = single;
    questions = questions.filter((item) => item.message !== message.id);
    const words =
      openingWords(message) || (message.kind === "reply" ? "Replied" : "Commented");
    clauses.push(`${message.agent}${message.edited ? ", edited" : ""}: ${words}`);
  } else if (content.length) {
    const replies = content.every(({ message }) => message.kind === "reply");
    const threads = new Set(content.map((item) => item.thread)).size;
    const messages = replies
      ? counted(content.length, "reply", "replies")
      : counted(content.length, "agent message");
    clauses.push(`${messages} in ${counted(threads, "thread")}`);
  }
  const failed = news.filter((item) => item.kind === "response_failure").length;
  if (failed) clauses.push(failed === 1 ? NOT_ANSWERED.text : `${failed} not answered`);
  if (questions.length)
    clauses.push(
      questions.length === 1 ? "New question" : `${questions.length} new questions`,
    );
  if (news.some((item) => item.kind === "questions_empty")) clauses.push(NO_QUESTIONS);
  return clauses.join(" · ");
}
