/**
 * The turn-end check: a fork of the agent's conversation, made as each of its turns
 * ends, that compares the pages the session holds with the conversation. Late in a long
 * session an agent leaves decisions for the user only in its chat replies, and its
 * pages go out of date. Rewording the skill doesn't reliably change that, so Leaf asks
 * a fork, which has read everything the agent said. The maintainer chose this over a
 * digest of the final reply and over an advisor that prompts the agent. The check is
 * experimental and runs only in Claude Code.
 *
 * One check runs like this, each step an instruction that Claude Code's hooks module
 * carries (`instructions.ts`):
 *
 * - `turnEnded` asks for the fork. Its question (`forkPrompt`) holds the check's rules
 *   (`turn-end-check.md`), the agent's own guidance on what goes in Questions
 *   (`GUIDANCE`) and what each page shows (`pageFacts`).
 * - `checked` reads the answer. It has asks, which the agent left to the user and no
 *   item in Questions holds, and findings of the kinds in `FOUND`.
 * - Where there are asks, a completion writes their threads from the fork's notes
 *   (`writerInstruction`), and `written` takes them.
 * - `applyAnswer` posts each ask as the agent's own thread, fixes or repairs each stale
 *   passage (`page-repair.ts`), and queues a line for the agent about each of these and
 *   each other finding (`agent-queue.ts`).
 * - `repaired` takes the end of a repair fork.
 *
 * Leaf posts and repairs only while no turn has opened since the fork read the
 * conversation (`turnBasis`), since whoever opened one has the newer reading. A finding
 * still reaches the agent then, naming the turn it came from.
 *
 * The maintainer set the check's limits:
 *
 * - It looks after the agent's records and does none of the user's work. Leaf writes
 *   only what the fork's answer settles, and passes the rest to the agent. It never
 *   opens a task on the agent's list, which holds work the user wants done.
 * - The user never meets it. What it writes is the agent's, with no mark such as "added
 *   by Leaf", and the agent hears of each record so that it can change or withdraw it.
 *   The one exception is the repair fork, whose row shows under the prompt. It starts
 *   only in the permission modes that keep its calls from asking the user
 *   (`UNASKED_MODES` in `hooks/claude-code.ts`), and in any other the agent gets each
 *   stale passage as a finding.
 * - It answers from the conversation and the page facts alone, so ask it only what
 *   those settle. What the page state settles by itself, such as input not yet
 *   delivered, is for code to report.
 *
 * They also made these choices:
 *
 * - The fork judges asks by the guidance the agent follows, rather than by rules of its
 *   own, so a change to that guidance changes both.
 * - The fork gives notes, and a completion that sees only the notes writes the thread.
 *   A fork made late in a session writes as the session's replies do, even with the
 *   guidance in its prompt. The completion follows the agent's guidance on threads
 *   (`WRITING`).
 * - An ask is always a thread, never a task on the user, so that they answer it where
 *   it is asked.
 * - An ask that repeats an earlier question goes to that question's thread, under its
 *   id (`Thread.askAgain`). So the fork is shown the questions that have ended and
 *   those waiting on the agent, besides the Questions list. Without them it opens a
 *   second thread on the same subject. An ask whose title matches an old one's is still
 *   posted, since dropping it could silently lose a new question.
 * - For a thread the user would misread (`overtaken`), the fork says what is misread,
 *   and the agent chooses whether to edit, reply or fold. When the fork named the
 *   remedy instead, the agent folded away the reply that its open question rested on.
 *   The line quotes the agent's guidance for the choice, which compaction has often
 *   dropped by then.
 * - A new kind of finding is kept only if replays show that it catches the turns it is
 *   for, stays quiet on ordinary ones, and doesn't slow the fork. `task` separates stale
 *   task/status lines (which live in `events.jsonl`) from HTML-only `stale` passages so
 *   Leaf queues them straight to the agent instead of starting an HTML repair fork. Left
 *   out so far: missed page steps, whether the agent followed its instructions (mostly
 *   noise), and a page section that reports a finding without the evidence behind it
 *   (which misses the case it is for and fires on others).
 *
 * Each page records its part of the check in its diagnostics, as `turn_end_check` and
 * `page_repair` observations. A check over several pages writes a row on each with the
 * same `run`; count `usage` and `writer` once per `run`. Claude Code keeps no copy of a
 * fork's exchange, so these are what a later replay scores.
 *
 * `leaf-dev eval run 'turn-end-check*' --harness claude-code --base` scores a change to
 * what the fork is asked or how Leaf takes its answer (`dev/ts/commands/_eval/fork.ts`).
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { randomHex } from "../platform/util";
import {
  type StructuredFinding,
  errorMessage,
  type RecordCorruptError,
} from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { workLists } from "../records/activity";
import type { EventRecord } from "../records/events";
import { noteObservation } from "../records/observations";
import { pageReading } from "../records/projection";
import { type QuestionRecord, questionIds } from "../records/questions";
import { withPageTransaction } from "../records/transaction";
import { type Passages, collapse } from "../source/passages";
import { type RevisionCache, loadRevision, requireRevision } from "../source/revisions";
import { isAbsentError, pluginRoot } from "../storage/files";
import type { LockedRecordError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import type { DeliveryWriteError } from "./delivery";
import {
  type ForkInstruction,
  Words,
  completeInstruction,
  guidance,
  lightFork,
  readAnswer,
  referenceParagraph,
  runFacts,
  spawnFork,
} from "./instructions";
import { type PageWorkReading, editedTexts, passagesLines } from "./page-ops";
import {
  RepairAnswer,
  type RepairFindingItem,
  type WordChange,
  activatedLine,
  diffChanges,
  fixPage,
  repairPrompt,
} from "./page-repair";
import type { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const OPENING = "<leaf-fork-check>";
const WRITER_MODEL = "opus";
export const PAGE_TEXT_CHARS = 300_000;
// Budget closed `<details>` bodies independently of visible text so long visible pages
// keep small disclosures; see `notes/fork-replies.md` and `leaf-dev logs turn-end-budget`.
const DETAILS_BUDGET_CHARS = 15_000;

export const GUIDANCE = [
  ["conversation-loop.md", "The user's **Questions** list holds"],
  ["conversation-loop.md", "For an action you take once the user agrees"],
] as const;

export const WRITING = [
  ["threads.md", "Threads lists each thread by its title"],
  ["conversation-loop.md", "For an action you take once the user agrees"],
  ["authoring-questions.md", "Each option is a result the user can pick"],
  ["threads.md", "A message is Markdown, and HTML in it draws"],
  ["threads.md", "When a message asks the user to choose among answers"],
  ["threads.md", "A thread shows in a narrow card"],
  ["page-authoring.md", "Link each pull request"],
] as const;

const WRITER =
  "You write threads, each a title and a message, that Leaf posts on the user's " +
  "page as the agent's own, each asking the user something. The agent, working with " +
  "the user in a long session, left these asks to the user in its replies, and notes " +
  "from that session say what the user needs to decide on each. You see the notes, " +
  "not the conversation, so say only what the notes say: ask what they ask, offer " +
  "the answers they give, and advise only where they quote the agent's advice. The " +
  "user reads each thread beside the page passage it stands on, so the notes leave out " +
  "what that passage shows: say what they do say, each thing once, and keep in full any " +
  "wording they quote for the user to judge. The " +
  "agent's guidance for asking and for threads follows; write each thread as it says " +
  "the agent writes one.";

export const FOUND = {
  stale: "the page holding what no longer fits the work",
  task: "a task or status line that no longer fits the work",
  settled: "a question already settled",
  unshown: "work no page shows",
  overtaken: "a thread of yours the user would misread",
} as const;

type FoundKind = keyof typeof FOUND;

const THREAD_HEADER_RE = /^=== (\d+): (.+)$/gm;

export interface TurnBasis {
  readonly turn: string | null;
  readonly opened: string | null;
}

export interface PageFacts {
  readonly title: string;
  readonly path: string;
  readonly questions: ReadonlyArray<string>;
  readonly gated: ReadonlyArray<string>;
  readonly asked: ReadonlyArray<string>;
  readonly started: ReadonlyArray<{
    readonly item: string;
    readonly about: string;
    readonly line: string | null;
  }>;
  readonly owed: ReadonlyArray<string>;
  readonly text: string;
}

const CheckAskItemSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  title: Words,
  text: Words,
  passage: Schema.String,
  again: Schema.String,
  quote: Schema.String,
  unwritten: Schema.optional(Schema.String),
  notes: Schema.optional(
    Schema.Struct({
      title: Schema.String,
      text: Schema.String,
    }),
  ),
});

const CheckFindingItemSchema = Schema.Struct({
  kind: Schema.Literals(["stale", "task", "settled", "unshown", "overtaken"]),
  page: Schema.NonEmptyString,
  summary: Words,
  quote: Schema.String,
  edit: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        words: Words,
        replacement: Schema.String,
      }),
    ),
  ),
});

const CheckAnswerSchema = Schema.Struct({
  asks: Schema.Array(CheckAskItemSchema),
  findings: Schema.Array(CheckFindingItemSchema),
});

type CheckAskItem = Schema.Schema.Type<typeof CheckAskItemSchema>;

export interface CheckFindingItem extends RepairFindingItem {
  readonly kind: FoundKind;
  readonly page: string;
}

export interface CheckAnswer {
  readonly asks: ReadonlyArray<CheckAskItem>;
  readonly findings: ReadonlyArray<CheckFindingItem>;
}

const decodeCheckAnswer = Schema.decodeUnknownEffect(CheckAnswerSchema);

/**
 * Render `passages` one block per line, keeping all visible text (including
 * `<details><summary>`) in full and adding closed `<details>` bodies in document order
 * while collapsed text stays within `budget`, replacing each omitted body in place.
 */
export const budgetedPageText = (
  passages: Passages,
  budget = DETAILS_BUDGET_CHARS,
): string => {
  const lines = passagesLines(passages);
  let used = 0;
  let out = "";
  let at = 0;
  for (const [start, end] of passages.closedDetails) {
    const len = end - start;
    if (used + len <= budget) {
      used += len;
      continue;
    }
    const before = lines.slice(at, start);
    const sep = out.length + before.length > 0 ? "\n" : "";
    out +=
      before +
      sep +
      `[Collapsed details omitted: ${len.toLocaleString("en-US")} characters. ` +
      "Report nothing as unshown or stale that it could hold.]";
    at = end;
  }
  return out + lines.slice(at);
};

/** Cap page passages text at `PAGE_TEXT_CHARS` on a line boundary. */
export const pageText = (text: string): string => {
  if (text.length <= PAGE_TEXT_CHARS) return text;
  const nl = text.lastIndexOf("\n", PAGE_TEXT_CHARS);
  const end = nl >= 0 ? nl + 1 : PAGE_TEXT_CHARS;
  const omitted = text.length - end;
  return (
    `${text.slice(0, end).trimEnd()}\n` +
    `[Leaf cut the page's text here, leaving out its last ${omitted.toLocaleString("en-US")} ` +
    "characters. Report no work as unshown that they could show.]\n"
  );
};

/** Extract turn-end-check page facts from a live `PageWorkReading`. */
export const pageFacts = Effect.fn("turnEndCheck.pageFacts")(function* (
  reading: PageWorkReading,
): Effect.fn.Return<PageFacts> {
  const work = reading.work;
  const durable = work.durable;
  const threadNamed = (tid: string | null): string => {
    const title = tid !== null ? durable.threads.get(tid)?.title : null;
    return title ? `"${title}"` : "an untitled thread";
  };

  const edited = editedTexts(reading.events);

  const questionWords = (q: QuestionRecord, limit = 300): string => {
    const said = q.source.kind === "message" ? edited.get(q.message!) : undefined;
    return [...collapse(said || (q.prompt.text ?? ""))].slice(0, limit).join("");
  };

  const describeQuestion = (q: QuestionRecord): string => {
    if (q.source.kind === "message") {
      return `a reply to the agent's message in ${threadNamed(q.thread)}: ${questionWords(q)}`;
    }
    if (q.message !== null) {
      return `decision in the agent's message in ${threadNamed(q.thread)}: ${questionWords(q)}`;
    }
    return `decision: ${questionWords(q)}`;
  };

  const allRecords = [...durable.questions.all, ...work.tasks];
  const lists = workLists(work.workflows, allRecords, durable.threads, durable.within);
  const byId = new Map(durable.questions.all.map((q) => [q.id, q]));
  const questions: Array<string> = [];
  for (const row of lists.questions) {
    for (const id of [row.id, ...row.also]) {
      const q = byId.get(id);
      questions.push(
        row.kind === "question" && q !== undefined
          ? describeQuestion(q)
          : "an update of the user's to send again",
      );
    }
  }

  const gated = durable.questions.all
    .filter((q) => q.state !== "ended" && q.next_actor === "agent")
    .map(describeQuestion);

  const askedMap = new Map<string, string>();
  for (const q of durable.questions.all) {
    if (q.message === null) continue;
    let how: string | undefined;
    if (q.state === "ended") {
      how = "answered";
    } else if (q.next_actor === null) {
      const closer =
        q.thread !== null ? durable.threads.get(q.thread)?.resolved?.author : null;
      how = closer ? `closed by the ${closer}` : "closed";
    }
    if (how === undefined) continue;
    const name = q.source.kind === "message" ? q.id : `message:${q.message}`;
    if (!askedMap.has(name)) {
      askedMap.set(
        name,
        `${name}, in ${threadNamed(q.thread)}, ${how}: ${questionWords(q, 120)}`,
      );
    }
  }

  const updates = new Map(work.workflows.map((workflow) => [workflow.id, workflow]));
  const started = [...durable.log.starts.values()].flatMap(({ item, text }) => {
    const task = durable.log.openOwnTasks.find((t) => t.id === item);
    if (task !== undefined) {
      const about = `the agent's task "${task.prompt.text ?? task.id}"`;
      return [{ item, about, line: text }];
    }
    const subject = updates.get(item)?.subject;
    if (subject === undefined) return [];
    const about =
      subject.kind === "thread"
        ? `the user's message in ${threadNamed(subject.id).replace('"', 'thread "')}`
        : `the user's answer on ${subject.kind} ${"id" in subject ? subject.id : ""}`;
    return [{ item, about, line: text }];
  });

  const owed: Array<string> = [];
  for (const task of work.tasks) {
    if (!("start" in task) || task.source.kind !== "task") continue;
    if (task.state === "ended" || task.start !== null) continue;
    owed.push(
      `${task.id}, "${task.prompt.text ?? ""}"` +
        (task.state === "on_hold"
          ? task.detail
            ? `, on hold for: ${task.detail}`
            : ", on hold"
          : ""),
    );
  }

  const page = durable.page;
  const rawText = page === null ? "" : budgetedPageText(page.passages());
  const title = reading.active?.reading.document.title ?? "";
  return {
    title,
    path: reading.pageDir,
    questions,
    gated,
    asked: [...askedMap.values()],
    started,
    owed,
    text: rawText.length > 0 ? pageText(rawText) : "",
  };
});

export const answerForm = (): string =>
  "Reply with only this JSON object, no code fence, with empty lists where there " +
  "is nothing, and each title short plain text:\n" +
  '{"asks": [{"page": "<page path>", "title": "<title>", "text": ' +
  '"<notes>", "passage": "<the page\'s words, or empty>", "again": "<the ' +
  'id of the question it asks again, or empty>", "quote": "<the agent\'s ' +
  'words>"}], "findings": [{"kind": ' +
  Object.keys(FOUND)
    .map((k) => `"${k}"`)
    .join(" or ") +
  ', "page": "<page path>", "summary": "<summary>", "quote": "<the words it ' +
  'rests on>", "edit": {"words": "<the page\'s words>", "replacement": "<the ' +
  'new words>"} or null}]}';

export const formatPageBlock = (facts: PageFacts): string => {
  const bullets = (items: ReadonlyArray<string>) =>
    items.length > 0 ? items.map((i) => `- ${i}`).join("\n") : "(none)";

  const parts = [
    `Page "${facts.title}" (${facts.path})`,
    `Questions, what the page lists as waiting on the user:\n${bullets(facts.questions)}`,
  ];
  if (facts.gated.length > 0) {
    parts.push(
      "Asked on the page and still open, each waiting on the agent before Questions lists it again; ask none of these again:\n" +
        bullets(facts.gated),
    );
  }
  if (facts.asked.length > 0) {
    parts.push(
      "Asked on the page and no longer in Questions; don't word one anew, and give the id of one an ask asks again:\n" +
        bullets(facts.asked),
    );
  }
  parts.push(
    "Started items, which the page shows as under way, each with its line:\n" +
      bullets(
        facts.started.map((s) =>
          s.line ? `${s.item}, ${s.about}: "${s.line}"` : `${s.item}, ${s.about}`,
        ),
      ),
  );
  if (facts.owed.length > 0) {
    parts.push(
      "The agent's other open tasks, which the page lists in Tasks:\n" +
        bullets(facts.owed),
    );
  }
  if (facts.text.length > 0) {
    parts.push(
      `What the page says now, as the user reads it, one block per line:\n${facts.text}`,
    );
  }
  return parts.join("\n");
};

/** Build the turn-end-check fork prompt reading `server/agents/turn-end-check.md` via `pluginRoot()`. */
export const forkPrompt = Effect.fn("turnEndCheck.forkPrompt")(function* (
  pages: ReadonlyArray<PageFacts>,
): Effect.fn.Return<string, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot().pipe(Effect.orDie);
  const referencePath = pathService.join(root, "server", "agents", "turn-end-check.md");
  const reference = (yield* fs.readFileString(referencePath).pipe(Effect.orDie)).trim();
  const rules = (yield* guidance(GUIDANCE).pipe(Effect.orDie)).join("\n\n");
  const blocks = pages.map(formatPageBlock).join("\n\n");
  return `${OPENING}\n${reference}\n\n## Leaf's guidance for asking\n\n${rules}\n\n## Page state\n\n${blocks}\n\n${answerForm()}\n</leaf-fork-check>`;
});

/** Read the session's current turn basis. */
const turnBasis = Effect.fn("turnEndCheck.basis")(function* (
  sessionId: string,
): Effect.fn.Return<
  TurnBasis | null,
  RecordCorruptError | PlatformError.PlatformError,
  Sessions
> {
  const sessions = yield* Sessions;
  const lifecycle = yield* sessions.readLifecycle(sessionId);
  if (lifecycle === null) return null;
  if (lifecycle.turn.kind === "unstarted") {
    return { turn: null, opened: null };
  }
  return {
    turn: lifecycle.turn.id,
    opened:
      lifecycle.turn.openedAt !== null
        ? DateTime.formatIso(lifecycle.turn.openedAt)
        : null,
  };
});

const sameBasis = (a: TurnBasis | null, b: TurnBasis | null): boolean =>
  a !== null && b !== null && a.turn === b.turn && a.opened === b.opened;

/** Build the completion instruction that drafts thread messages from fork notes. */
export const writerInstruction = Effect.fn("turnEndCheck.writer")(function* (
  answer: CheckAnswer,
  asked: TurnBasis | null,
  run: Readonly<Record<string, unknown>>,
): Effect.fn.Return<ForkInstruction, never, FileSystem.FileSystem | Path.Path> {
  const notes = answer.asks
    .map(
      (ask, idx) =>
        `## Ask ${idx + 1}\n\nWorking title: ${ask.title}\n\nThe page passage it stands on: ` +
        `${ask.passage.trim() || "the page as a whole"}\n\nNotes from the session:\n${ask.text}`,
    )
    .join("\n\n");
  const prompt =
    `${notes}\n\nReply with only the threads, one for each ask above. Begin each ` +
    "with a line of its ask's number and its title, short plain text: " +
    "`=== <number>: <title>`. Its message follows from the next line, Markdown and " +
    "HTML as `leaf thread` takes it.";
  const rules = yield* guidance(WRITING).pipe(Effect.orDie);
  return completeInstruction(
    `ask:${randomHex(16)}`,
    {
      model: WRITER_MODEL,
      system: [WRITER, ...rules].join("\n\n"),
      prompt,
      maxTokens: 16_000,
    },
    {
      kind: "ask",
      ...(asked ?? {}),
      answer,
      run,
    },
  );
});

/** Build the fork instruction to run as a main-loop turn ends. */
export const turnEnded = Effect.fn("turnEndCheck.turnEnded")(function* (
  sessionId: string,
  pages: ReadonlyArray<PageFacts>,
): Effect.fn.Return<
  { readonly do: ReadonlyArray<ForkInstruction> } | null,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Sessions
> {
  if (pages.length === 0) return null;
  const current = yield* turnBasis(sessionId);
  const prompt = yield* forkPrompt(pages);
  return {
    do: [
      lightFork(`check:${randomHex(16)}`, prompt, {
        kind: "check",
        ...(current ?? {}),
      }),
    ],
  };
});

/** Build a repair fork instruction. */
const repairInstruction = (
  pageDir: string,
  items: ReadonlyArray<CheckFindingItem>,
  asked: TurnBasis | null,
  revision: number,
): ForkInstruction =>
  spawnFork(`repair:${randomHex(16)}`, repairPrompt(pageDir, items), {
    kind: "repair",
    ...(asked ?? {}),
    page: pageDir,
    findings: items,
    revision,
  });

export const unaskedLine = (
  pagePath: string,
  title: string,
  text: string,
  reason: string,
  notes: boolean,
): string => {
  const quoted = text
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  const [source, why] = notes
    ? ["from these notes", "Its message wasn't written"]
    : ["with this message", "It refused the message"];
  return (
    `From your last reply, Leaf's turn-end check would have asked the user "${title}" ` +
    `in Questions on ${pagePath} ${source}:\n${quoted}\n${why}, so nothing was asked: ` +
    `${reason}\nIf it is still theirs to decide, ask it yourself (\`references/threads.md\`).`
  );
};

export const owedLine = (
  pagePath: string,
  title: string,
  again: string,
  owed: string,
  inWords: boolean,
): string => {
  const question = `message:${again.replace(/^message:/, "")}`;
  return (
    `From your last reply, Leaf's turn-end check would have asked the user "${title}" ` +
    `in Questions again, in the thread of ${question} on ${pagePath}, but that thread ` +
    `waits on your reply, so Leaf asked nothing: ${owed}. ` +
    (inWords
      ? `If the question still stands, put \`--question ${question}\` on that reply, which asks it again.`
      : "Its widget is back in Questions once you reply.")
  );
};

export const toldAskLine = (
  pagePath: string,
  title: string,
  text: string,
  passage: string,
  record: EventRecord,
  again: string,
  findings: ReadonlyArray<StructuredFinding>,
): string => {
  let put: string;
  if (record.kind === "reply") {
    const [question] = questionIds(record);
    const asked =
      question === undefined
        ? `with your message ${record.id} in the thread of message:${again.replace(/^message:/, "")}`
        : `as ${question}, with your message ${record.id} in its thread`;
    put = ` again, ${asked} on ${pagePath}, which reopens the thread if it was closed`;
  } else {
    const hasAnchor = record.anchor !== undefined;
    const where = hasAnchor ? `"${passage}" in ${pagePath}` : `${pagePath} as a whole`;
    put = `, in a new thread ${hasAnchor ? "quoting" : "on"} ${where}, opened by your message ${record.id}`;
  }
  const quoted = text
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  const answer = record.question
    ? "the user's reply reaches you as any reply does"
    : "the user's answer in its widget reaches you as any answer does";
  const noted = findings.map((finding) => `${finding.text}.\n`).join("");
  return (
    `From your last reply, Leaf's turn-end check asked the user "${title}" in Questions${put}:\n` +
    `${quoted}\n${noted}It is yours like any message you write: ${answer}; edit it, ask it another way, ` +
    `or resolve its thread with \`leaf thread resolve ${pagePath} ${record.id}\` if it isn't theirs to decide.`
  );
};

export const foundLine = Effect.fn("turnEndCheck.foundLine")(function* (
  pagePath: string,
  item: CheckFindingItem,
  sessionId: string,
  current: boolean,
  changes?: ReadonlyArray<WordChange>,
  why?: string,
): Effect.fn.Return<string, never, FileSystem.FileSystem | Path.Path> {
  if (changes !== undefined && changes.length > 0) {
    return activatedLine(pagePath, changes, [item]);
  }
  const turn = current ? "your last turn" : "a turn before the user's latest message";
  const quoted = item.quote
    ? item.quote
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n")
    : "";
  const rests = quoted
    ? `\nIt rests on these words in this session's transcript (session ${sessionId}):\n${quoted}`
    : "";
  const how =
    item.kind === "overtaken"
      ? `\nYour guidance for it (threads.md):\n${yield* referenceParagraph(
          "threads.md",
          "The user comes back to a thread",
        ).pipe(Effect.orDie)}`
      : "";
  const because = why ? `\n${why.trim()}` : "";
  return (
    `Leaf's turn-end check read ${turn} and found ${FOUND[item.kind]} on ${pagePath}: ` +
    `${item.summary}${rests}${how}${because}\nLeaf changed nothing for this; act on it if it still holds.`
  );
});

const loggedSummary = (applied: {
  readonly wrote: ReadonlyArray<unknown>;
  readonly changed: ReadonlyArray<unknown>;
  readonly told: ReadonlyArray<unknown>;
  readonly do?: ReadonlyArray<unknown> | undefined;
  readonly dropped?: string | undefined;
}): string => {
  const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const repairs = applied.do?.length ?? 0;
  const started =
    repairs > 0 ? `, started ${repairs} page repair${repairs === 1 ? "" : "s"}` : "";
  const dropped = applied.dropped
    ? `, and wrote no records on a page where ${applied.dropped}`
    : "";
  return (
    `the turn-end check wrote ${plural(applied.wrote.length, "record")}, ` +
    `changed ${plural(applied.changed.length, "passage")}${started} and ` +
    `told the agent ${plural(applied.told.length, "line")}${dropped}`
  );
};

const noteCheck = (
  pageDir: string,
  sessionId: string,
  asked: TurnBasis | null,
  outcome: Readonly<Record<string, unknown>>,
  kind = "turn_end_check",
) =>
  noteObservation(pageDir, {
    type: kind,
    session: sessionId,
    turn: asked?.turn ?? null,
    ...outcome,
  });

/** Apply a validated turn-end-check `CheckAnswer` across all held pages. */
const applyAnswer = Effect.fn("turnEndCheck.applyAnswer")(function* (
  sessionId: string,
  answer: CheckAnswer,
  asked: TurnBasis | null,
  run: Readonly<Record<string, unknown>> = {},
): Effect.fn.Return<
  {
    readonly wrote: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly changed: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly told: ReadonlyArray<string>;
    readonly do?: ReadonlyArray<ForkInstruction> | undefined;
    readonly dropped?: string | undefined;
    readonly error?: string | undefined;
  },
  LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | Sessions
  | Claims
  | Presence
  | Thread
> {
  const fileLock = yield* FileLock;
  const home = yield* StateHome;
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const threadService = yield* Thread;

  const held = yield* claims.held(sessionId);
  const wrote: Array<Readonly<Record<string, unknown>>> = [];
  const changed: Array<Readonly<Record<string, unknown>>> = [];
  const told: Array<string> = [];
  const repairs: Array<ForkInstruction> = [];
  let dropped: string | undefined;
  let lastError: string | undefined;

  for (const resolved of held) {
    const pageDir = resolved.claim.page;
    const mineAsks = answer.asks.filter((a) => a.page === pageDir);
    const mineFindings = answer.findings.filter((f) => f.page === pageDir);
    if (mineAsks.length === 0 && mineFindings.length === 0) {
      yield* noteCheck(pageDir, sessionId, asked, {
        asks: [],
        findings: [],
        ...run,
      });
      continue;
    }

    const hereWrote: Array<string> = [];
    const hereChanged: Array<WordChange> = [];
    const lines: Array<string> = [];
    let hereDropped: string | undefined;
    let hereRepair: string | undefined;
    let hereError: string | undefined;
    let skippedMissing = false;

    yield* fileLock
      .withLock(
        pageDir,
        () =>
          withPageTransaction(pageDir, {}, (txn) =>
            fileLock.withLock(home.sessionLockPath(sessionId), () =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                if (holder === null || holder.claim.id !== sessionId) return;
                const identity = {
                  agent: holder.claim.agent,
                  session: holder.claim.id,
                };
                const current = sameBasis(yield* turnBasis(sessionId), asked);
                const unfixed: Array<CheckFindingItem> = [];

                if (mineAsks.length > 0 && !current) {
                  dropped = "another turn opened since the fork was made";
                  hereDropped = dropped;
                } else {
                  for (const item of mineAsks) {
                    const title = collapse(item.title);
                    if (item.unwritten !== undefined) {
                      lines.push(
                        unaskedLine(pageDir, title, item.text, item.unwritten, true),
                      );
                      continue;
                    }
                    const passage = item.passage.trim();
                    const again = item.again.trim();
                    const posted = yield* Effect.gen(function* () {
                      const repeated = again
                        ? yield* threadService.askAgain(txn, again, item.text, identity)
                        : null;
                      if (repeated !== null) return [repeated, []] as const;
                      return yield* threadService.openThread(txn, item.text, {
                        quote: passage || undefined,
                        title,
                        question: true,
                        identity,
                      });
                    }).pipe(
                      Effect.map(([record, findings]) => ({
                        ok: true as const,
                        record,
                        findings,
                      })),
                      Effect.catchTags({
                        OwedAnswerError: (err) =>
                          Effect.succeed({
                            ok: false as const,
                            owed: true as const,
                            reason: err.reason,
                            inWords: err.inWords,
                          }),
                        RefusedError: (err) =>
                          Effect.succeed({
                            ok: false as const,
                            owed: false as const,
                            reason: err.reason,
                          }),
                      }),
                    );

                    if (!posted.ok) {
                      lines.push(
                        posted.owed
                          ? owedLine(
                              pageDir,
                              title,
                              again,
                              posted.reason,
                              posted.inWords,
                            )
                          : unaskedLine(
                              pageDir,
                              title,
                              item.text,
                              posted.reason,
                              false,
                            ),
                      );
                    } else {
                      wrote.push(posted.record);
                      hereWrote.push(posted.record.id);
                      lines.push(
                        toldAskLine(
                          pageDir,
                          title,
                          item.text,
                          passage,
                          posted.record,
                          again,
                          posted.findings,
                        ),
                      );
                    }
                  }
                }

                // After asks (which stand on the words the fork read), apply safe fixes.
                for (const item of mineFindings) {
                  const stale = current && item.kind === "stale";
                  const fixed =
                    stale && item.edit
                      ? yield* fixPage(pageDir, txn, item.edit).pipe(
                          Effect.catchTag("RefusedError", () => Effect.succeed(null)),
                        )
                      : null;
                  if (fixed !== null) {
                    changed.push({ page: pageDir, ...fixed });
                    hereChanged.push(fixed);
                    lines.push(
                      yield* foundLine(pageDir, item, sessionId, current, [fixed]),
                    );
                  } else if (stale) {
                    unfixed.push(item);
                  } else {
                    lines.push(yield* foundLine(pageDir, item, sessionId, current));
                  }
                }

                if (unfixed.length > 0) {
                  const instruction = repairInstruction(
                    pageDir,
                    unfixed,
                    asked,
                    yield* requireRevision(pageDir, txn.events),
                  );
                  repairs.push(instruction);
                  hereRepair = instruction.id;
                }
              }),
            ),
          ),
        { directory: true },
      )
      .pipe(
        Effect.catchIf(isAbsentError, () => {
          skippedMissing = true;
          return Effect.void;
        }),
        Effect.catch((err) => {
          hereError = errorMessage(err);
          lastError = hereError;
          return Effect.void;
        }),
      );

    if (skippedMissing) continue;

    if (lines.length > 0) {
      yield* sessions.queueLines(sessionId, lines);
      told.push(...lines);
    }
    yield* noteCheck(pageDir, sessionId, asked, {
      asks: mineAsks,
      findings: mineFindings,
      wrote: hereWrote,
      changed: hereChanged,
      told: lines.length,
      ...(hereDropped ? { dropped: hereDropped } : {}),
      ...(hereRepair ? { repair: hereRepair } : {}),
      ...(hereError ? { error: hereError } : {}),
      ...run,
    });
  }

  return {
    wrote,
    changed,
    told,
    ...(repairs.length > 0 ? { do: repairs } : {}),
    ...(dropped !== undefined ? { dropped } : {}),
    ...(lastError !== undefined ? { error: lastError } : {}),
  };
});

/** Parse and take a turn-end-check fork answer. */
const takeAnswer = Effect.fn("turnEndCheck.takeAnswer")(function* (
  sessionId: string,
  text: string | null,
  asked: TurnBasis | null,
  run: Readonly<Record<string, unknown>> = {},
): Effect.fn.Return<
  {
    readonly wrote: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly changed: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly told: ReadonlyArray<string>;
    readonly do?: ReadonlyArray<ForkInstruction> | undefined;
    readonly dropped?: string | undefined;
    readonly error?: string | undefined;
  },
  DeliveryWriteError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | Sessions
  | Claims
  | Presence
  | Thread
> {
  const claims = yield* Claims;
  const noteAll = (outcome: Readonly<Record<string, unknown>>) =>
    Effect.gen(function* () {
      for (const r of yield* claims.held(sessionId)) {
        yield* noteCheck(r.claim.page, sessionId, asked, outcome);
      }
    });

  if (text === null) {
    yield* noteAll(run);
    return { wrote: [], changed: [], told: [] };
  }

  const answer: CheckAnswer = yield* readAnswer(text, CheckAnswerSchema).pipe(
    Effect.tapError((error) =>
      noteAll({ ...run, refused: error.reason, answer: text }),
    ),
  );
  if (answer.asks.length > 0 && sameBasis(yield* turnBasis(sessionId), asked)) {
    const instruction = yield* writerInstruction(answer, asked, run);
    return {
      do: [instruction],
      wrote: [],
      changed: [],
      told: [],
    };
  }
  return yield* applyAnswer(sessionId, answer, asked, run);
});

const parseBasisFromPayload = (
  raw: Readonly<Record<string, unknown>>,
): TurnBasis | null =>
  "turn" in raw
    ? {
        turn: typeof raw["turn"] === "string" ? raw["turn"] : null,
        opened: typeof raw["opened"] === "string" ? raw["opened"] : null,
      }
    : null;

/** Handle the hooks module's check-fork report. */
export const checked = Effect.fn("turnEndCheck.checked")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | Sessions
  | Claims
  | Presence
  | Thread
> {
  const rawBasis = Predicate.isObject(payload["basis"])
    ? (payload["basis"] as Readonly<Record<string, unknown>>)
    : {};
  const asked = parseBasisFromPayload(rawBasis);
  const failed = typeof payload["failed"] === "string" ? payload["failed"] : undefined;
  const run: Readonly<Record<string, unknown>> = {
    run: payload["done"],
    ...runFacts(payload),
    ...(failed !== undefined ? { failed } : {}),
  };
  const text = typeof payload["answer"] === "string" ? payload["answer"] : null;

  const outcome = yield* takeAnswer(sessionId, text, asked, run).pipe(
    Effect.map((applied) => ({ ok: true as const, applied })),
    Effect.catchTag("RefusedError", (error) =>
      Effect.succeed({ ok: false as const, error: error.reason }),
    ),
  );

  if (!outcome.ok) {
    return {
      wrote: [],
      changed: [],
      told: [],
      refused: outcome.error,
      log: `the turn-end check wrote nothing: ${outcome.error}`,
    };
  }
  if (text === null) {
    return {
      ...outcome.applied,
      log: `the turn-end check's fork gave no answer (${String(failed ?? "unknown")})`,
    };
  }
  if (outcome.applied.do?.some((step) => step.do === "complete")) {
    return {
      ...outcome.applied,
      log: "the turn-end check asked the writer for the asks' threads",
    };
  }
  return {
    ...outcome.applied,
    log: loggedSummary(outcome.applied),
  };
});

/** Parse `=== <number>: <title>\n<body...>` blocks from the writer completion output. */
export const parseWrittenThreads = (
  text: string,
): ReadonlyMap<number, { readonly title: string; readonly text: string }> => {
  const matches: Array<{
    readonly num: number;
    readonly title: string;
    readonly bodyStart: number;
    readonly headerStart: number;
  }> = [];
  THREAD_HEADER_RE.lastIndex = 0;
  for (
    let m = THREAD_HEADER_RE.exec(text);
    m !== null;
    m = THREAD_HEADER_RE.exec(text)
  ) {
    matches.push({
      num: Number(m[1]),
      title: m[2]!.trim(),
      headerStart: m.index,
      bodyStart: m.index + m[0].length,
    });
  }
  const counts = new Map<number, number>();
  const entries = new Map<number, { readonly title: string; readonly text: string }>();
  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i]!;
    const end = i + 1 < matches.length ? matches[i + 1]!.headerStart : text.length;
    const body = text.slice(cur.bodyStart, end).trim();
    if (body.length === 0) continue;
    counts.set(cur.num, (counts.get(cur.num) ?? 0) + 1);
    entries.set(cur.num, { title: cur.title, text: body });
  }
  const unique = new Map<number, { readonly title: string; readonly text: string }>();
  for (const [num, entry] of entries) {
    if (counts.get(num) === 1) unique.set(num, entry);
  }
  return unique;
};

/** Handle the writer completion report. */
export const written = Effect.fn("turnEndCheck.written")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | Sessions
  | Claims
  | Presence
  | Thread
> {
  const claims = yield* Claims;
  const held = Predicate.isObject(payload["basis"])
    ? (payload["basis"] as Readonly<Record<string, unknown>>)
    : {};
  const asked = parseBasisFromPayload(held);
  const answer: CheckAnswer = yield* decodeCheckAnswer(held["answer"]).pipe(
    Effect.orDie,
  );
  const run = Predicate.isObject(held["run"])
    ? (held["run"] as Readonly<Record<string, unknown>>)
    : {};
  const writerRun = runFacts(payload);

  if (payload["step_failed"]) {
    const failed = `Leaf applied nothing from this report: ${String(payload["failed"] ?? "")}`;
    for (const r of yield* claims.held(sessionId)) {
      yield* noteCheck(r.claim.page, sessionId, asked, {
        asks: answer.asks.filter((a) => a.page === r.claim.page),
        findings: answer.findings.filter((f) => f.page === r.claim.page),
        ...run,
        writer: writerRun,
        failed,
      });
    }
    return { wrote: [], changed: [], told: [], log: `the turn-end check: ${failed}` };
  }

  const rawText = typeof payload["text"] === "string" ? payload["text"] : null;
  const threads =
    rawText !== null
      ? parseWrittenThreads(rawText)
      : new Map<number, { readonly title: string; readonly text: string }>();
  const unwrittenReason =
    rawText === null
      ? `the writer gave no reply: ${String(payload["failed"] ?? "")}`
      : "the writer wrote no thread for it, or more than one";

  const asks: ReadonlyArray<CheckAskItem> = answer.asks.map((ask, idx) => {
    const drafted = threads.get(idx + 1);
    return drafted !== undefined
      ? {
          ...ask,
          title: drafted.title,
          text: drafted.text,
          notes: { title: ask.title, text: ask.text },
        }
      : { ...ask, unwritten: unwrittenReason };
  });

  const applied = yield* applyAnswer(sessionId, { ...answer, asks }, asked, {
    ...run,
    writer: writerRun,
  });
  return { ...applied, log: loggedSummary(applied) };
});

/** Handle a completed repair fork report. */
export const repaired = Effect.fn("turnEndCheck.repaired")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  DeliveryWriteError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | Sessions
> {
  const sessions = yield* Sessions;
  const held = Predicate.isObject(payload["basis"])
    ? (payload["basis"] as Readonly<Record<string, unknown>>)
    : {};
  const asked = parseBasisFromPayload(held);
  const pageDir = String(held["page"] ?? "");
  const items = Array.isArray(held["findings"])
    ? (held["findings"] as ReadonlyArray<CheckFindingItem>)
    : [];
  const startRevision = Number(held["revision"]);
  const run: Readonly<Record<string, unknown>> = {
    run: payload["done"],
    ...runFacts(payload),
  };

  if (payload["step_failed"]) {
    const failed = `Leaf applied nothing from this report: ${String(payload["failed"] ?? "")}`;
    yield* noteCheck(
      pageDir,
      sessionId,
      asked,
      { ...run, outcome: "failed", failed },
      "page_repair",
    );
    const compare = yield* loadRevision(pageDir, startRevision).pipe(
      Effect.map(
        ({ htmlRelPath }) =>
          `: compare index.html with ${pageDir}/${htmlRelPath} before you build on it.`,
      ),
      Effect.catchTag(["RefusedError", "PlatformError"], () => Effect.succeed(".")),
    );
    const line =
      `Leaf's turn-end check started a fork to repair ${pageDir}/index.html at ` +
      `revision ${startRevision} and couldn't read what came of it ` +
      `(${String(payload["failed"] ?? "")}). The page may hold edits Leaf hasn't activated${compare}`;
    yield* sessions.queueLines(sessionId, [line]);
    return { changed: [], told: [line], log: `the page repair: ${failed}` };
  }

  const answer = typeof payload["answer"] === "string" ? payload["answer"] : null;
  let why: string;
  let left: string;
  if (answer === null) {
    const stopped = `The repair fork gave no answer: ${String(payload["failed"] ?? "")}.`;
    why = stopped;
    left = `\n${stopped} Check what it left undone.`;
  } else {
    const parsedUndone = yield* readAnswer(answer, RepairAnswer).pipe(
      Effect.map(({ undone }) => undone),
      Effect.catchTag("RefusedError", () => Effect.succeed(answer)),
    );
    const account = parsedUndone || "it said nothing was left undone";
    why = `The repair fork changed none of the page's words: ${account}`;
    left = parsedUndone ? `\nThe repair left this undone: ${parsedUndone}` : "";
  }

  const fileLock = yield* FileLock;
  let changes: ReadonlyArray<WordChange> = [];
  let lines: Array<string> = [];

  yield* fileLock
    .withLock(
      pageDir,
      () =>
        withActivatedPage(pageDir, ({ tx, activation, activeReading }) =>
          Effect.gen(function* () {
            const current = sameBasis(yield* turnBasis(sessionId), asked);
            if (activation.error !== null) {
              why = `${pageDir}/index.html doesn't pass its check now, so Leaf activated nothing the repair fork saved: ${activation.error}`;
            } else {
              const before = yield* loadRevision(pageDir, startRevision);
              const textAt = (r: {
                readonly reading: typeof before.reading;
                readonly revision: number;
              }) =>
                passagesLines(pageReading(r.reading, tx.events, r.revision).passages());
              const beforeText = textAt({
                reading: before.reading,
                revision: startRevision,
              });
              const afterText = activeReading !== null ? textAt(activeReading) : "";
              changes = diffChanges(beforeText, afterText);
            }
            if (changes.length > 0) {
              const yours = current
                ? ""
                : "\nSome of this may be your own work since that repair started.";
              lines = [activatedLine(pageDir, changes, items) + yours + left];
            } else {
              lines = [];
              for (const item of items) {
                lines.push(
                  yield* foundLine(pageDir, item, sessionId, current, undefined, why),
                );
              }
            }
          }),
        ),
      { directory: true },
    )
    .pipe(Effect.catchIf(isAbsentError, () => Effect.void));

  if (lines.length > 0) {
    yield* sessions.queueLines(sessionId, lines);
  }

  const ended =
    changes.length > 0 ? "changed" : answer !== null ? "unchanged" : "stopped";
  yield* noteCheck(
    pageDir,
    sessionId,
    asked,
    { ...run, outcome: ended, answer, changed: changes, told: lines.length },
    "page_repair",
  );
  return {
    changed: changes,
    told: lines,
    log: `the page repair changed ${changes.length} passage${changes.length === 1 ? "" : "s"} and told the agent`,
  };
});
