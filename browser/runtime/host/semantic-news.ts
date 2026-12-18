/* Meaningful news from complete, accepted page readings.

   The server owns thread content, user questions and response conditions. This
   module compares those readings after presentation. It remembers which source
   versions were observed, not a second account of what the page currently means.

   News is heard, and the panel's leaf shows it: each kind changes one of the marks the
   leaf goes on wearing, and the leaf answers it with a motion as it arrives
   (`newsMoment`), so no notice repeats it (transport/notifications.js). An agent's
   message is the leaf's dot and its margin marker's; something new on On Me is the
   leaf's count, a failed answer included, since the update it failed waits on the user
   there; and On Me emptying is the count's brief green check. The words go to the live
   region alone (`semanticNewsWords`). The user chose this over a line counting the
   messages and over a notice for each.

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
   makes it unread again (read_state.py), but nothing arrived. What the user has
   not read is news on the first reading too, since it arrived while they were away.
   Every other kind of news is a change between readings, so the first reading
   establishes it without announcing it.

   On Me emptying is news, whoever emptied it: the user's last answer, one from another
   tab, or a revision that took the last question away. The list is the one the panel's
   badge counts (state/on-list-api.js, `onUserCountAtom`), and its words are its empty
   view's. */
import { announces, moved } from "../state/thread/model.js";
import { NOT_ANSWERED } from "../records/thread/workflow.js";
import { counted, excerptWords } from "../lib/words.js";
import { NOTHING_ON_ME } from "../state/on-lists.js";

import type { SemanticNews } from "../../types/domain.js";
import type { readApplication } from "../state/semantic-state.js";
import type { Moment } from "../transport/notifications.js";
export type NewsReading = ReturnType<typeof semanticNewsReading>;
export type ObservedNews = {
  content: Set<string>;
  failures: Set<string>;
  questions: Set<string>;
  onMe: number;
};

const identity = (record: { attempt?: string | null; id?: string | null }) =>
  record.attempt ?? record.id;

// News reads the shown revision's view: the one the page just presented, whose On Me list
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
    onMe: root.effective.on_lists.on_user.length,
  };
}

// Unread agent content in the threads that announce it, oldest first. A failure reply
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
    .filter(({ message }) => !("failure" in message && message.failure))
    .sort((a, b) => Number(moved(a.message).seq) - Number(moved(b.message).seq));
}

// What the page asks of the user, with the agent message that holds each, if any. An
// update handed back to them is a task, news through its failed response
// (`responseFailures`).
function userQuestions(items: NewsReading["questions"]) {
  const held: Map<string, Extract<SemanticNews, { kind: "user_question" }>> = new Map();
  for (const item of items) {
    if (item.next_actor !== "user") continue;
    const key =
      item.thread === null ? ["page", item.id] : ["thread", item.thread, item.id];
    held.set(JSON.stringify(key), {
      kind: "user_question",
      source: item.id,
      thread: item.thread,
      message: item.message,
    });
  }
  return held;
}

function responseFailures(workflows: NewsReading["workflows"]) {
  const failures: Map<
    string,
    Extract<SemanticNews, { kind: "response_failure" }>
  > = new Map();
  for (const { reason, failure, input, thread } of workflows) {
    const key = reason === "handed_back" && failure && identity(failure);
    if (key) failures.set(key, { kind: "response_failure", input, thread });
  }
  return failures;
}

export function observeSemanticNews(prior: ObservedNews | null, reading: NewsReading) {
  const content = unreadContent(reading.thread);
  const questions = userQuestions(reading.questions);
  const failures = responseFailures(reading.workflows);
  const observed = {
    content: new Set(prior?.content),
    failures: new Set(prior?.failures),
    questions: new Set(questions.keys()),
    onMe: reading.onMe,
  };
  const news: SemanticNews[] = [];

  for (const { thread, message, version } of content) {
    if (!observed.content.has(version))
      news.push({ kind: "agent_content", thread, message, version });
    observed.content.add(version);
  }
  // What this tab has seen read: every other version a thread holds.
  for (const thread of reading.thread.threads)
    for (const message of thread.msgs)
      if (message.content_version && !Object.hasOwn(thread.unread, message.id))
        observed.content.add(message.content_version);
  for (const [key, failure] of failures) {
    if (prior && !prior.failures.has(key)) news.push(failure);
    observed.failures.add(key);
  }
  for (const [key, question] of questions)
    if (prior && !prior.questions.has(key)) news.push(question);
  if (prior && prior.onMe > 0 && reading.onMe === 0) news.push({ kind: "on_me_empty" });
  return { observed, news };
}

// The one moment the panel's leaf answers a reading's news with (transport/notifications.js,
// `gesture`), as it arrives: On Me emptying, else something new on it, which may come
// with the agent's words that ask it, else those words.
export function newsMoment(news: readonly SemanticNews[]): Moment | null {
  if (news.some((item) => item.kind === "on_me_empty")) return "on-me-empty";
  if (news.some(({ kind }) => kind === "user_question" || kind === "response_failure"))
    return "new-on-me";
  if (news.some((item) => item.kind === "agent_content")) return "reply";
  return null;
}

// What the live region says of a reading's news: one clause per fact, joined by the
// middle dot the panel's line joins every fact with. A single new message speaks for
// itself by its opening words ("I changed the route."), with whatever it asks of the
// user, since the question and the message are one piece of news. The rest are what
// became of an answer, the counts, and what else is new on the user's list by the
// list's name.
const MESSAGE_WORDS = 60;
export function semanticNewsWords(news: readonly SemanticNews[]): string {
  const content = news.filter((item) => item.kind === "agent_content");
  let questions = news.filter((item) => item.kind === "user_question");
  const clauses: string[] = [];

  const single = content.length === 1 ? content[0] : null;
  if (single) {
    const { message } = single;
    questions = questions.filter((item) => item.message !== message.id);
    const words = excerptWords(message.text, MESSAGE_WORDS);
    if (!words) clauses.push(message.kind === "reply" ? "Replied" : "Commented");
    else clauses.push(message.edited ? `Edited: ${words}` : words);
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
      questions.length === 1 ? "New On Me" : `${questions.length} new On Me`,
    );
  if (news.some((item) => item.kind === "on_me_empty")) clauses.push(NOTHING_ON_ME);
  return clauses.join(" · ");
}
