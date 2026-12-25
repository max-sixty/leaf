/**
 * The summary fork: a fork of a Claude Code session's conversation that summarizes the
 * earlier part of a long thread, posted as the agent's own summary. `lineAsk` makes it
 * beside the line fork, when the user writes in a thread with a range worth summarizing
 * (`summaryHint`).
 *
 * The maintainer made these choices:
 *
 * - A fork writes the summary, because the turn that answers the user often skips it.
 * - The fork is made as the user writes, not at the turn's end. The thread is changing
 *   then anyway, and the summary usually lands before the answer. At the turn's end it
 *   would land while the user reads that answer, and be dropped if they replied.
 * - The fork picks the range, by the guidance the agent follows (`SUMMARY_RANGE`), and
 *   may fold nothing (`skills/leaf/SOUL.md`, "Let the agent decide"). Leaf's range is a
 *   suggestion. Always taking it would let a cutoff on the thread's length decide what
 *   the user reads in full, and would fold the opening message of every long thread.
 *
 * This fork and the line fork stay separate because a fork's answer arrives whole, so
 * one fork writing both would hold back the progress message while it wrote the
 * summary.
 *
 * Leaf asks one writer at a time. A delivery to the session leaves the suggestion out
 * where this fork has it (`Delivery.batchData`), and Leaf hands it to the session if
 * the fork fails or gives a range Leaf can't accept (`handedSummaryLine`). Sometimes
 * neither is asked, as where the report that would run `lineAsk` fails. The thread's
 * next round then carries the suggestion again.
 */
import { Effect, FileSystem, Path, Predicate } from "effect";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import type { PageLog } from "../records/events";
import { noteObservation } from "../records/observations";
import { activeSummaries, spokenMessages } from "../records/threads";
import type { PageTransactionHandle } from "../records/transaction";
import { queueAgentLines } from "./agent-queue";
import { Claims } from "./claims";
import { summaryHint } from "./delivery";
import { WORDS_SCHEMA, guidance, readAnswer, runFacts } from "./instructions";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const SUMMARY_OPENING = "<leaf-summary-fork>";

const SUMMARY_RANGE = ["threads.md", "Fold what compresses most"] as const;
const SUMMARY_GUIDANCE = ["threads.md", "A summary is what the user reads"] as const;

const SUMMARY_ANSWER_SCHEMA = {
  anyOf: [
    {
      type: "object",
      properties: {
        from: { type: "string", minLength: 1 },
        through: { type: "string", minLength: 1 },
        text: WORDS_SCHEMA,
      },
      required: ["from", "through", "text"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: { fold: { const: false } },
      required: ["fold"],
      additionalProperties: false,
    },
  ],
} as const;

export interface SummaryBasis {
  readonly kind: "summary";
  readonly page: string;
  readonly thread: string;
  readonly from: string;
  readonly through: string;
  readonly inputs: ReadonlyArray<string>;
  readonly seq: number;
}

/** Build the summary fork basis when `thread` has a summarizable range. */
export const summaryDue = Effect.fn("summaryFork.due")(function* (
  log: PageLog,
  basis: {
    readonly page: string;
    readonly thread: string;
    readonly inputs: ReadonlyArray<string>;
  },
): Effect.fn.Return<SummaryBasis | null, never, Presence> {
  const presence = yield* Presence;
  const reading = yield* presence
    .readWork(log.pageDir, log.events)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (reading === undefined) return null;
  const thread = reading.work.durable.threads.get(basis.thread);
  if (thread === undefined) return null;
  const summaries =
    activeSummaries(log.events, reading.work.durable.threads).get(basis.thread) ?? [];
  const hint = summaryHint(thread, summaries);
  if (hint === undefined) return null;
  const lastSeq = log.events[log.events.length - 1]?.seq ?? 0;
  return {
    kind: "summary",
    page: basis.page,
    thread: basis.thread,
    from: hint.from,
    through: hint.through,
    inputs: basis.inputs,
    seq: lastSeq,
  };
});

const quoteParagraph = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

/** Build the summary fork prompt. */
export const summaryPrompt = Effect.fn("summaryFork.prompt")(function* (
  threadJsonBlock: string,
  hint: Pick<SummaryBasis, "from" | "through">,
): Effect.fn.Return<string, never, FileSystem.FileSystem | Path.Path> {
  const paragraphs = yield* guidance([SUMMARY_RANGE, SUMMARY_GUIDANCE]).pipe(
    Effect.orElseSucceed(() => ["", ""]),
  );
  const folds = quoteParagraph(paragraphs[0] ?? "");
  const holds = quoteParagraph(paragraphs[1] ?? "");
  return `${SUMMARY_OPENING}
This message comes from Leaf, not the user. The user just wrote in a long thread on a Leaf page this session holds, and the main session is answering them. You are a fork of the session, made meanwhile to summarize an earlier stretch of the discussion as the session would. Every tool call is denied here, so don't call tools.

The whole thread, as Leaf delivers it but with every message; "events" are the user's newest messages, which the main session answers:

${threadJsonBlock}

Leaf suggests folding the messages from ${hint.from} through ${hint.through}. Choose the range yourself, as the session's guidance has it:
${folds}

The range runs forward from one spoken message of the thread through another and ends before the user's newest messages in "events"; Leaf takes no other. Leaf posts your summary as the session's own: the thread shows it in place of the range, and the originals stay available to unfold. It answers nothing; the main session answers the newest messages. Write it as the session's guidance has it:
${holds}

Reply with this JSON alone: {"from": "<the range's first message id>", "through": "<its last message id>", "text": "<the summary's Markdown>"}, or {"fold": false} where nothing in the thread compresses without losing wording the current exchange still turns on.
</leaf-summary-fork>`;
});

/** Verify that a summary fork may still write `chosen` onto `txn`. */
const summaryFence = Effect.fn("summaryFork.fence")(function* (
  txn: PageTransactionHandle,
  sessionId: string,
  basis: Pick<SummaryBasis, "thread" | "inputs" | "seq">,
  chosen: { readonly from: string; readonly through: string },
): Effect.fn.Return<boolean, RefusedError, Claims | Presence> {
  const claims = yield* Claims;
  const presence = yield* Presence;
  const holder = yield* claims
    .holder(txn.pageDir)
    .pipe(Effect.orElseSucceed(() => null));
  if (holder === null || holder.claim.id !== sessionId) return false;
  const reading = yield* presence
    .readWork(txn.pageDir, txn.events)
    .pipe(Effect.orElseSucceed(() => undefined));
  const thread = reading?.work.durable.threads.get(basis.thread);
  if (thread === undefined) return false;

  const positions = new Map<string, number>();
  thread.msgs.forEach((m, idx) => positions.set(m.id, idx));
  const spokenAt = new Map<string, number>();
  for (const m of spokenMessages(thread)) {
    const pos = positions.get(m.id);
    if (pos !== undefined) spokenAt.set(m.id, pos);
  }
  const start = spokenAt.get(chosen.from);
  const end = spokenAt.get(chosen.through);
  const inputPositions = basis.inputs
    .map((id) => spokenAt.get(id))
    .filter((p): p is number => p !== undefined);
  const newest =
    inputPositions.length > 0 ? Math.min(...inputPositions) : positions.size;
  if (start === undefined || end === undefined || !(start <= end && end < newest)) {
    return yield* new RefusedError({
      reason:
        `its range, ${chosen.from} through ${chosen.through}, isn't spoken ` +
        "messages of the thread in order, ending before the user's newest",
    });
  }

  for (const ev of txn.events) {
    if (ev.seq > basis.seq && ev.kind === "summary" && ev["thread"] === basis.thread) {
      const evFrom =
        typeof ev["from"] === "string"
          ? (positions.get(ev["from"]) ?? positions.size)
          : positions.size;
      const evThrough =
        typeof ev["through"] === "string" ? (positions.get(ev["through"]) ?? -1) : -1;
      if (evFrom <= end && evThrough >= start) return false;
    }
  }
  return true;
});

const toldSummaryLine = (
  pageDir: string,
  record: Readonly<Record<string, unknown>>,
): string => {
  const quoted = String(record["text"] ?? "")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return (
    `Leaf summarized the earlier discussion in thread ${String(record["thread"])} on ` +
    `${pageDir} for you, as your summary ${String(record["id"])} of ` +
    `${String(record["from"])} through ${String(record["through"])}:\n${quoted}\n` +
    "It is yours like any summary you write: to change it, summarize that range again " +
    "with `leaf thread summarize`."
  );
};

const handedSummaryLine = (
  pageDir: string,
  basis: Pick<SummaryBasis, "thread" | "from" | "through">,
  why: string,
): string =>
  `Leaf's fork couldn't summarize the earlier discussion in thread ${basis.thread} on ` +
  `${pageDir} (${why}). Summarize it as you would for a delivery's \`summary_hint\` of ` +
  `${basis.from} through ${basis.through}.`;

/** Handle the hooks module's summary-fork report. */
export const summaryTakeAnswer = Effect.fn("summaryFork.takeAnswer")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  never,
  FileSystem.FileSystem | Path.Path | FileLock | Sessions | Claims | Presence | Thread
> {
  const threadService = yield* Thread;
  const claims = yield* Claims;
  const presence = yield* Presence;

  const rawBasis = Predicate.isObject(payload["basis"])
    ? (payload["basis"] as Readonly<Record<string, unknown>>)
    : {};
  const basis: SummaryBasis = {
    kind: "summary",
    page: String(rawBasis["page"] ?? ""),
    thread: String(rawBasis["thread"] ?? ""),
    from: String(rawBasis["from"] ?? ""),
    through: String(rawBasis["through"] ?? ""),
    inputs: Array.isArray(rawBasis["inputs"])
      ? rawBasis["inputs"].filter((i): i is string => typeof i === "string")
      : [],
    seq: typeof rawBasis["seq"] === "number" ? rawBasis["seq"] : 0,
  };
  const answer = typeof payload["answer"] === "string" ? payload["answer"] : null;
  const failed = typeof payload["failed"] === "string" ? payload["failed"] : null;

  let chosen: Readonly<Record<string, unknown>> = {};
  let outcome: Readonly<Record<string, unknown>>;

  const stepResult = yield* Effect.gen(function* () {
    if (answer === null) {
      return yield* new RefusedError({ reason: failed ?? "no answer" });
    }
    const parsed = yield* readAnswer(answer, SUMMARY_ANSWER_SCHEMA);
    chosen = parsed;
    if ("fold" in parsed) {
      return { kind: "declined" as const };
    }
    const fromId = String(parsed["from"]);
    const throughId = String(parsed["through"]);
    const text = String(parsed["text"]).trim();
    const record = yield* threadService.cmdSummarize(
      basis.page,
      fromId,
      throughId,
      text,
      {
        fence: (txn) =>
          summaryFence(txn, sessionId, basis, {
            from: fromId,
            through: throughId,
          }).pipe(
            Effect.provideService(Claims, claims),
            Effect.provideService(Presence, presence),
          ),
      },
    );
    return record === null
      ? { kind: "dropped" as const }
      : { kind: "summarized" as const, record };
  }).pipe(
    Effect.map((ok) => ({ ok: true as const, value: ok })),
    Effect.catch((err) =>
      Effect.succeed({
        ok: false as const,
        why: err instanceof Error ? err.message : String(err),
      }),
    ),
  );

  if (!stepResult.ok) {
    outcome = { outcome: "failed", why: stepResult.why };
    yield* queueAgentLines(sessionId, [
      handedSummaryLine(basis.page, basis, stepResult.why),
    ]).pipe(Effect.ignore);
  } else if (stepResult.value.kind === "declined") {
    outcome = { outcome: "declined" };
  } else if (stepResult.value.kind === "dropped") {
    outcome = { outcome: "dropped" };
  } else {
    yield* queueAgentLines(sessionId, [
      toldSummaryLine(basis.page, stepResult.value.record),
    ]).pipe(Effect.ignore);
    outcome = { outcome: "summarized", summary: stepResult.value.record.id };
  }

  yield* noteObservation(basis.page, {
    type: "summary_fork",
    session: sessionId,
    thread: basis.thread,
    suggested: { from: basis.from, through: basis.through },
    ...(typeof chosen["from"] === "string" ? { from: chosen["from"] } : {}),
    ...(typeof chosen["through"] === "string" ? { through: chosen["through"] } : {}),
    ...outcome,
    ...runFacts(payload),
  });

  return {
    ...outcome,
    log: `the summary fork for thread ${basis.thread}: ${String(outcome["outcome"])}`,
  };
});
