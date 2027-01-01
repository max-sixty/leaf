/**
 * Recorded and visible first feedback on a Leaf page, read from its logs: each
 * input's milestones (`pageTimings`) and their spread over many inputs
 * (`distribution`). `leaf-dev logs response-times` summarizes pages by it, and
 * `leaf-dev journey run` and the delivery eval time their inputs by it.
 *
 * Each attention-bearing user message version is an input. Pickup, work starts and
 * failure answers are separate milestones; a `queued` or `opened` pickup logged
 * after an input has already been started, answered, or failed is ignored rather
 * than recorded as a post-action pickup. Progress and answers count as first
 * replies; answer time does not claim the task is finished. Answer and failure
 * settlement follow `settle` — one agent reply or failure answer settles
 * every waiting input at or before its `responds` in the same thread — and each
 * sample's `owed` reflects `updatesToAnswer` at the cutoff.
 * `titled` is when the input's thread got its first title, for an input admitted while
 * it had none. `activated` is when the page activated the revision the input's answer
 * stands on, where that came after the input. Nothing records which input a revision
 * serves, so one activated while several inputs were open counts for each answer that
 * stands on it.
 *
 * Diagnostics carry host receipt `ts` and browser `observed_at`; the cutoff uses
 * host time while visible elapsed time uses only the document's monotonic clock.
 * Rows retain missing observations and the cutoff used for them. Percentiles describe
 * observed replies only, alongside the full input and missing counts; missing is not
 * zero or proof of failure. Semantic milestones use the server's clock. The separate
 * send_to_visible milestone joins diagnostic event_submit and reply_visible records
 * on the originating document's monotonic clock. It measures agent-authored message
 * or working words in the viewport, not generic delivery indicators. Both observations
 * must come from the same tab; no clocks are subtracted across tabs
 * or hosts. Diagnostics are best effort, so absent evidence is retained as missing.
 *
 * Run context comes from explicit producer declarations before each input, not from
 * text or current preview files. Purpose describes the declared run, never proof that
 * a gesture is human. --exclude-purpose selects out known runs and keeps unknowns.
 * Each sample retains every recorded agent session and turn associated with its
 * exact input through pickup, start, progress, title or answer evidence. Missing turns remain
 * unknown; browser tabs are separate identities. Captured context
 * identifies the harness and the provider of an explicitly recorded matching turn;
 * no current claim or timestamp proximity supplies this identity.
 *
 * Every input a session answered carries the time the session's `leaf` commands
 * took on it (`leaf_commands_s`), from the `leaf_command` record each writes in the
 * page (`server/agents/page-ops.ts`), on any harness: those that started
 * between the harness taking the input and the answer. Where the input has a reply
 * breakdown (below), the harness took it at the boundary the breakdown finds;
 * elsewhere at its opened pickup, else its admission, which leaves out a
 * command the agent ran before acknowledging a pointer it read itself. Where the
 * answering session's record can be read, the input also carries its reply's breakdown
 * (`reply`, `replyBreakdown`): the whole reply, Leaf's share of it
 * (delivery and those commands), the harness's other work before it took the input,
 * idle time between its turns, and the model's time and calls. Its case is `working`
 * where a turn was running at the admission, so the harness took the input at that
 * turn's next tool boundary or its end, else `waiting`. This command reads a Claude
 * Code session's transcript still in this machine's Claude Code projects
 * (`makeTranscriptLoader`), which times no request or first output, so the
 * model's time stays unsplit; other harnesses' inputs carry no breakdown, and the
 * summary's reply rows count them missing. `leaf-dev journey run` reads the record of the
 * session it runs instead, on any harness (`dev/ts/commands/_journey/shared.ts`: `User.sample`).
 *
 * Each input whose opening session's record can be read also carries what its pickup
 * waited on (`pickup`, `pickupWait`), and the `response-times` summary's `opened_*` rows
 * sort those waits by cause, each over its own inputs, with the seconds they add up
 * to.
 *
 * Each input also carries the last line fork whose inputs name its message (`fork`: its
 * outcome, seconds, and why it posted no line where it didn't). A line fork's posted
 * line is the progress and first reply of its round's newest message. The
 * `response-times` summary's `delivered` row is how long an update read Delivered, from
 * its opened pickup to the session starting or answering it; `forked` times the first
 * reply over the inputs whose line fork posted its line, so a survey shows how soon
 * forks bring the agent's first words. A line under the table counts the line forks'
 * outcomes.
 *
 * `prompted` waits are where nothing of Leaf's woke an idle session before the user
 * typed. The watch record says whether a watch ran and the protocol its Leaf spoke,
 * so one older than the page's could not read it; the transcript between admission
 * and pickup says the rest, such as a hook refusing a page a newer Leaf re-vendored.
 */
import { Effect, type FileSystem, type Path, Predicate } from "effect";
import { claudeCodeTranscriptPath } from "../../../server/agents/harnesses/claude-code.ts";
import { getOrInsert } from "../../../server/platform/util.ts";
import type { EventRecord } from "../../../server/records/events.ts";
import {
  type ObservationInstant,
  type ObservationRecord,
  readObservations,
} from "../../../server/records/observations.ts";
import { startedItem } from "../../../server/records/tasks.ts";
import {
  buildThreads,
  isAnswer,
  settle,
  threadNames,
  threadStructure,
  updatesToAnswer,
} from "../../../server/records/threads.ts";
import { kindsDeclaring } from "../../../server/source/registry.ts";
import { revisionEvents } from "../../../server/source/revisions.ts";
import { canonicalPath } from "../../../server/storage/files.ts";
import {
  claudeCodeRecords,
  instantUs,
  leafCommandsMs,
  type PhaseRecord,
  pickupWait,
  replyBreakdown,
  transcriptRecords,
} from "./reply-phases.ts";

type Milestone = {
  readonly event_id: string | null;
  readonly at: string;
  readonly elapsed_s: number;
  readonly clock: "server_wall" | "browser_monotonic";
  readonly session?: string | null | undefined;
  readonly harness?: string | null | undefined;
  readonly [key: string]: unknown;
};

export type SessionRecordsLoader = (
  milestone: Milestone,
) => Effect.Effect<
  ReadonlyArray<PhaseRecord> | undefined,
  never,
  FileSystem.FileSystem | Path.Path
>;

const elapsedS = (from: ObservationInstant, to: ObservationInstant): number =>
  Number(to - from) / 1_000_000;

const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

const visibleFeedback = (
  diagnostics: ReadonlyArray<ObservationRecord>,
  inputAttempts: ReadonlyMap<string, string>,
  replyInputs: ReadonlyMap<string, ReadonlyArray<string>>,
): Map<string, Milestone> => {
  const browser = diagnostics
    .filter(
      (r) =>
        r.source === "client" &&
        r["page"] === "/" &&
        typeof r.tab === "string" &&
        typeof r["sequence"] === "number",
    )
    .sort((a, b) =>
      a.tab! !== b.tab!
        ? a.tab! < b.tab!
          ? -1
          : 1
        : (a["sequence"] as number) - (b["sequence"] as number),
    );

  const origins = new Map<string, ObservationRecord>();
  const submitted = new Set<string>();
  for (const row of browser) {
    const id =
      typeof row["attempt"] === "string"
        ? inputAttempts.get(row["attempt"])
        : undefined;
    if (row.type !== "event_submit" || id === undefined) continue;
    const key = `${row.tab!}\0${id}`;
    if (submitted.has(key)) continue;
    submitted.add(key);
    const origin = origins.get(id);
    if (origin === undefined || instantUs(row.ts) < instantUs(origin.ts))
      origins.set(id, row);
  }

  const result = new Map<string, Milestone>();
  for (const row of browser) {
    if (row.type !== "reply_visible" || row["visibility"] !== "visible") continue;
    const inputId = typeof row["input_id"] === "string" ? row["input_id"] : undefined;
    const replyId = typeof row["reply_id"] === "string" ? row["reply_id"] : undefined;
    const targets =
      inputId !== undefined
        ? [inputId]
        : replyId !== undefined
          ? (replyInputs.get(replyId) ?? [])
          : [];
    for (const id of targets) {
      const origin = origins.get(id);
      if (origin === undefined || row.tab !== origin.tab || result.has(id)) continue;
      const visibleMs = row["monotonic_ms"] as number;
      const submitMs = origin["monotonic_ms"] as number;
      result.set(id, {
        event_id: replyId ?? null,
        at: String(row["observed_at"]),
        elapsed_s: (visibleMs - submitMs) / 1000,
        tab: row.tab!,
        clock: "browser_monotonic",
        submit_sequence: origin["sequence"] as number,
        submit_monotonic_ms: submitMs,
        visible_sequence: row["sequence"] as number,
        visible_monotonic_ms: visibleMs,
        submit_visibility: String(origin["visibility"]),
        presentation_kind: String(row["presentation_kind"]),
        reply_kind: String(row["reply_kind"]),
        surface: String(row["surface"]),
      });
    }
  }
  return result;
};

const agentContext = (
  session: string | null,
  turn: string | null,
  context: Readonly<Record<string, unknown>>,
) => ({
  session,
  turn,
  harness: strOrNull(context["harness"]),
  turn_provider:
    turn !== null &&
    context["turn"] === turn &&
    typeof context["provider"] === "boolean"
      ? ((context["provider"] ? "native" : "leaf") as "native" | "leaf")
      : null,
  cwd: strOrNull(context["cwd"]),
  transcript_path: strOrNull(context["transcript_path"]),
});

/** Build a per-run memoized Claude Code transcript loader for `pageTimings`. */
export const makeTranscriptLoader = (): SessionRecordsLoader => {
  const cache = new Map<string, ReadonlyArray<PhaseRecord> | undefined>();
  return (milestone) =>
    Effect.gen(function* () {
      if (milestone.harness !== "claude-code" || !milestone.session) return undefined;
      if (cache.has(milestone.session)) return cache.get(milestone.session);
      const p = yield* claudeCodeTranscriptPath(milestone.session);
      const loaded =
        p === undefined ? undefined : claudeCodeRecords(yield* transcriptRecords(p));
      cache.set(milestone.session, loaded);
      return loaded;
    });
};

const bisectRight = (
  sorted: ReadonlyArray<ObservationInstant>,
  target: ObservationInstant,
): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

export const pageTimings = Effect.fn("logs.pageTimings")(function* (
  pageDir: string,
  options: {
    readonly since?: ObservationInstant | undefined;
    readonly until: ObservationInstant;
    readonly records: SessionRecordsLoader;
  },
) {
  const page = yield* canonicalPath(pageDir);
  const observations = yield* readObservations(page, {
    until: options.until,
    types: [
      "event",
      "event_submit",
      "reply_visible",
      "run_context",
      "leaf_command",
      "watch",
      "fork_outcome",
    ],
  });

  const contexts = observations.filter(
    (r) => r.source === "developer" && r.type === "run_context",
  );
  const contextTimes = contexts.map((r) => instantUs(r.ts));
  const semantic = observations
    .filter((r) => r.source === "semantic" && Predicate.isObject(r.event))
    .sort((a, b) => (a.event!["seq"] as number) - (b.event!["seq"] as number));

  const forkLines = new Map<string, string>();
  for (const r of observations) {
    if (
      r.type === "fork_outcome" &&
      typeof r["line"] === "string" &&
      Array.isArray(r["inputs"])
    ) {
      const last = r["inputs"].at(-1);
      if (typeof last === "string") forkLines.set(r["line"], last);
    }
  }

  const messages = kindsDeclaring("message");
  const events = semantic.map((obs) => obs.event as unknown as EventRecord);
  const threads = threadNames(events);
  const structure = threadStructure(events);
  const folded = buildThreads(events, { within: new Map() }, structure);

  const settledBy = new Map<string, ReadonlyArray<string>>();
  const owed = new Set<string>();
  for (const thread of folded.values()) {
    for (const s of settle(thread).settlements)
      settledBy.set(
        s.answer.id,
        s.turns.map((t) => t.id),
      );
    for (const turn of updatesToAnswer(thread)) owed.add(turn.id);
  }

  const makeRow = (
    identity: string,
    kind: string,
    messageId: string,
    ts: string,
    stamp: ObservationInstant,
    context: ObservationRecord | undefined,
  ) => ({
    page,
    input_id: identity,
    input_kind: kind,
    message_id: messageId,
    superseded_by_edit: null as string | null,
    owed: owed.has(identity),
    admitted_at: ts,
    observed_for_s: elapsedS(stamp, options.until),
    provenance:
      context === undefined
        ? null
        : Object.fromEntries(
            (["purpose", "run", "authored_source", "test"] as const)
              .filter((k) => k in context)
              .map((k) => [k, context[k]]),
          ),
    milestones: {} as Record<string, Milestone>,
    agent_sessions: {} as Record<string, ReturnType<typeof agentContext>>,
    first_reply_kind: null as string | null,
    first_reply_agent: null as string | null,
    fork: null as {
      readonly outcome: string;
      readonly elapsed_s: number | null;
      readonly why: string | null;
    } | null,
    reply: null as
      | (ReturnType<typeof replyBreakdown> & {
          readonly case: "working" | "waiting";
        })
      | null,
    pickup: null as
      | (ReturnType<typeof pickupWait> & { readonly watch: ObservationRecord | null })
      | null,
    leaf_commands_s: null as number | null,
  });

  const rows = new Map<string, ReturnType<typeof makeRow>>();
  const admittedTimes = new Map<string, ObservationInstant>();
  const inputAttempts = new Map<string, string>();
  const replyInputs = new Map<string, ReadonlyArray<string>>();
  const unlinked: Array<string> = [];
  const titled = new Set<string>();
  const untitled = new Map<string, Array<string>>();
  const answers = new Map<string, EventRecord>();

  for (const obs of semantic) {
    const event = obs.event as unknown as EventRecord;
    const stamp = instantUs(event.ts);
    const inCohort = options.since === undefined || stamp >= options.since;
    const { id: identity, kind } = event;

    if (event.author === "user" && (messages.has(kind) || kind === "edit")) {
      const edited = kind === "edit" ? rows.get(event.base ?? "") : undefined;
      if (edited !== undefined && !structure.withdrawn.has(identity))
        edited.superseded_by_edit = identity;
      if (!event.attention || !inCohort) continue;
      const messageId = kind === "edit" ? event.message : identity;
      const thread = threads.get(messageId);
      if (thread !== undefined && !titled.has(thread))
        getOrInsert(untitled, thread, () => []).push(identity);
      const ctxIndex = bisectRight(contextTimes, stamp) - 1;
      admittedTimes.set(identity, stamp);
      if (event.attempt !== undefined) inputAttempts.set(event.attempt, identity);
      rows.set(
        identity,
        makeRow(
          identity,
          kind,
          messageId,
          event.ts,
          stamp,
          ctxIndex >= 0 ? contexts[ctxIndex] : undefined,
        ),
      );
      continue;
    }

    const marks = new Map<string, Array<string>>();
    const add = (id: string, names: ReadonlyArray<string>) =>
      getOrInsert(marks, id, () => []).push(...names);
    let replyKind: string | null = null;
    const started = startedItem(event);
    if (kind === "delivery") {
      const phase = event.phase === "failed" ? "failure" : event.phase;
      for (const id of event.events) add(id, [phase]);
    } else if (forkLines.has(identity)) {
      add(forkLines.get(identity)!, ["progress", "first_reply"]);
      replyKind = "progress";
    } else if (
      kind === "reply" &&
      event.author === "agent" &&
      event.start === undefined
    ) {
      const targets =
        settledBy.get(identity) ?? (event.responds ? [event.responds] : []);
      if (isAnswer(event)) {
        for (const target of targets) {
          add(target, ["answered", "first_reply"]);
          getOrInsert(answers, target, () => event);
        }
        replyKind = "answer";
      } else if (event.failure !== undefined) {
        for (const target of targets) add(target, ["failure"]);
      } else if (inCohort) unlinked.push(identity);
    } else if (started !== undefined) {
      if (kind === "reply" && event.progress) {
        add(started, ["started", "progress", "first_reply"]);
        replyKind = "progress";
      } else add(started, ["started"]);
    }

    if (replyKind !== null) replyInputs.set(identity, [...marks.keys()]);

    const named =
      kind === "thread_title"
        ? event.thread
        : messages.has(kind) && event.title !== undefined
          ? threads.get(identity)
          : undefined;
    if (named !== undefined && !titled.has(named)) {
      titled.add(named);
      for (const inputId of untitled.get(named) ?? []) add(inputId, ["titled"]);
      untitled.delete(named);
    }

    if (marks.size === 0) continue;
    const rawContext = Predicate.isObject(obs["context"]) ? obs["context"] : {};
    const actor = agentContext(event.session ?? null, event.turn ?? null, rawContext);

    for (const [inputId, marked] of marks) {
      const row = rows.get(inputId);
      if (row === undefined) continue;
      if (
        kind === "delivery" &&
        event.phase !== "failed" &&
        ("started" in row.milestones ||
          "answered" in row.milestones ||
          "failure" in row.milestones)
      ) {
        continue;
      }
      row.agent_sessions[identity] = actor;
      const milestone: Milestone = {
        event_id: identity,
        at: event.ts,
        elapsed_s: elapsedS(admittedTimes.get(inputId)!, stamp),
        ...actor,
        clock: "server_wall",
      };
      if (marked.includes("first_reply") && !("first_reply" in row.milestones)) {
        row.first_reply_kind = replyKind;
        row.first_reply_agent = event.agent ?? null;
      }
      for (const name of marked)
        if (!(name in row.milestones)) row.milestones[name] = milestone;
    }
  }

  const activated = revisionEvents(events);
  for (const [inputId, answer] of answers) {
    const row = rows.get(inputId);
    const rev = answer.revision;
    const at = rev === undefined ? undefined : activated.get(rev)?.ts;
    if (row === undefined || at === undefined) continue;
    const elapsed = elapsedS(admittedTimes.get(inputId)!, instantUs(at));
    if (elapsed >= 0 && elapsed < row.observed_for_s) {
      row.milestones["activated"] = {
        event_id: answer.id,
        revision: rev,
        at,
        elapsed_s: elapsed,
        ...row.agent_sessions[answer.id],
        clock: "server_wall",
      };
    }
  }

  for (const [id, obs] of visibleFeedback(observations, inputAttempts, replyInputs)) {
    const row = rows.get(id);
    if (row !== undefined) row.milestones["send_to_visible"] = obs;
  }

  const commands = observations.filter(
    (r) => r.source === "cli" && r.type === "leaf_command",
  );
  const watches = observations.filter((r) => r.source === "cli" && r.type === "watch");
  const decided = new Map<string, ObservationRecord>();
  for (const r of observations) {
    if (r.type === "fork_outcome" && Array.isArray(r["inputs"])) {
      for (const message of r["inputs"])
        if (typeof message === "string") decided.set(message, r);
    }
  }

  for (const row of rows.values()) {
    const fork = decided.get(row.message_id);
    if (fork !== undefined) {
      row.fork = {
        outcome: String(fork["outcome"]),
        elapsed_s:
          typeof fork["elapsedMs"] === "number" ? fork["elapsedMs"] / 1000 : null,
        why: strOrNull(fork["why"]),
      };
    }

    const answered = row.milestones["answered"];
    const opened = row.milestones["opened"];
    const mine =
      answered !== undefined
        ? commands.filter((c) => c["session"] === answered.session)
        : [];

    if (answered !== undefined && opened !== undefined) {
      const read = yield* options.records(answered);
      const reply =
        read && replyBreakdown(read, mine, row.admitted_at, opened.at, answered.at);
      if (reply !== undefined)
        row.reply = { ...reply, case: reply.busyMs ? "working" : "waiting" };
    }

    if (opened !== undefined) {
      const read = yield* options.records(opened);
      if (read !== undefined) {
        const admitted = instantUs(row.admitted_at);
        const watch =
          watches.find(
            (w) =>
              w["session"] === opened.session &&
              typeof w["started"] === "string" &&
              instantUs(w["started"]) <= admitted &&
              admitted <= instantUs(w.ts),
          ) ?? null;
        row.pickup = { ...pickupWait(read, row.admitted_at, opened.at), watch };
      }
    }

    const took = opened?.at ?? row.admitted_at;
    row.leaf_commands_s =
      answered === undefined
        ? null
        : row.reply !== null
          ? row.reply.leafCommandsMs / 1000
          : leafCommandsMs(mine, took, answered.at) / 1000;
  }

  return { page, unlinked_agent_replies: unlinked, samples: [...rows.values()] };
});

export type PageTimingReport = Effect.Success<ReturnType<typeof pageTimings>>;
export type SampleRow = PageTimingReport["samples"][number];

const inclusivePercentile = (sorted: ReadonlyArray<number>, pct: number): number => {
  if (sorted.length === 1) return sorted[0]!;
  const prod = pct * (sorted.length - 1);
  const j = Math.floor(prod / 100);
  const delta = prod - j * 100;
  return (sorted[j]! * (100 - delta) + sorted[j + 1]! * delta) / 100;
};

export const spread = (
  rows: ReadonlyArray<unknown>,
  observed: ReadonlyArray<number>,
) => {
  const valid = observed.filter((v) => v >= 0).sort((a, b) => a - b);
  const mid = Math.floor(valid.length / 2);
  return {
    inputs: rows.length,
    observed: valid.length,
    missing: rows.length - observed.length,
    clock_errors: observed.length - valid.length,
    p50_s:
      valid.length === 0
        ? null
        : valid.length % 2 === 1
          ? valid[mid]!
          : (valid[mid - 1]! + valid[mid]!) / 2,
    p90_s: valid.length > 0 ? inclusivePercentile(valid, 90) : null,
    p95_s: valid.length > 0 ? inclusivePercentile(valid, 95) : null,
    max_s: valid.length > 0 ? valid.at(-1)! : null,
    total_s: valid.reduce((a, b) => a + b, 0),
  };
};

export const distribution = (rows: ReadonlyArray<SampleRow>, milestone: string) =>
  spread(
    rows,
    rows.flatMap((row) =>
      milestone in row.milestones ? [row.milestones[milestone]!.elapsed_s] : [],
    ),
  );
