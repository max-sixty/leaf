/**
 * The `claude-code` journey: a real interactive Claude Code session in a tmux
 * pane with Leaf's plugin (`dev/leaf-dev journey run claude-code [--sandbox]`).
 *
 * Runs under managed settings (`MANAGED`, seating Claude Code's outermost guard)
 * and default permissions (approving prompts in `makeClaudeCode`).
 *
 * Steps and promises, in order (`setup`, `release`, `answered-twice`, `mid-turn`,
 * `escape`, `edited`, and `quit` follow `shared.ts`'s `Terminal` contract):
 * - `setup`: serve `./page` with Leaf listening for the session;
 * - `release`: answer the shared release ask and record its line fork;
 * - `fork-busy`: during a running shell command, hand a question to a fork
 *   subagent (line fork posts progress first, session hands off without owed
 *   reminders, fork answers with `leaf thread reply` receiving no deliveries,
 *   task notification arrives without duplicate replies);
 * - `fork-follow-up`: follow up in that thread during another user turn so a
 *   fork answers again (same subagent via SendMessage or a new fork);
 * - `answered-twice`: user replies in words, then picks the option; one answer;
 * - `mid-turn`: comment during a shell command gets the line fork's progress
 *   message first and enters the turn at `tool.call` before another model call;
 * - `ending`: two comments during a shell command both enter that running turn;
 * - `escape`: Escape leaves the claim's turn open (no Stop hook fires);
 * - `woken`: comment waits during a shell command, Escape ends that turn before
 *   the tool boundary, and the watch after Escape wakes a turn to answer both
 *   it and a follow-up comment;
 * - `dropped` / `withdrawn`: a slow prompt hook lets Escape drop a comment or
 *   undo delivery after Leaf hands it over, and the resubmitted wake redelivers;
 * - `boundary`: a comment arrives mid-wake at a tool boundary while a slow hook
 *   holds the turn; Escape ends it cleanly and the next prompt names it as owed;
 * - `deferred`: a user turn told to leave comments unanswered ends without Stop
 *   continuing it, and the watch wakes a turn whose prompt names the owed comment;
 * - `compacting`: a comment during `/compact` wakes the session once done;
 * - `edited`: edit an unanswered comment while `/compact` runs; one answer with
 *   the second name;
 * - `quit`: `/exit` ends Claude Code with Leaf's follower and watch, and the page is still
 *   held and served.
 *
 * Between every step: no Stop hook continued a turn with input, no inline
 * delivery printed in the terminal, and Leaf wrote no notice (or empty wake
 * outside `dropped`/`withdrawn`).
 */
import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Effect } from "effect";
import type * as Playwright from "playwright";
import { INLINE_OPENING, inlineDelivery } from "../../../../server/agents/delivery.ts";
import {
  LIVE_STATUS_MAP,
  readClaudeCodeRegistry,
} from "../../../../server/agents/harnesses/claude-code.ts";
import { NUDGE_OPENING } from "../../../../server/agents/harnesses/types.ts";
import { ATTENTION_OPENING } from "../../../../server/agents/hook-transport.ts";
import { isTurnOpen } from "../../../../server/agents/sessions.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import {
  listProcesses,
  ProcessInfo,
} from "../../../../server/platform/process-info.ts";
import { MODELS, runArmLeaf } from "../../lib/arms.ts";
import { checkFlag, requireValue, userError } from "../../lib/errors.ts";
import { holdsWithin } from "../../lib/harnesses/child.ts";
import {
  claudeEnvironment,
  claudeHome,
  sendSignal,
} from "../../lib/harnesses/sandbox.ts";
import { runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  claudeCodeDebugRecords,
  claudeCodeRecords,
  type ContentPart,
  endsTurn,
  instantS,
  LEAF_WAKE,
  transcriptRecords,
} from "../../lib/reply-phases.ts";
import {
  type AnsweringTarget,
  attempt,
  type ContextRecord,
  forkSummary,
  type Isolation,
  type IsolationPaths,
  type JourneyEffect,
  type LeafState,
  lineFork,
  makeTerminal,
  postComment,
  SLEEP,
  type User,
  USER_TURN,
  withIsolated,
} from "./shared.ts";
import { withUserAt } from "./website.ts";

const FOLLOW_UP =
  "Hand this to a fork too and carry on: which card would they ask about last, " +
  "and why?";

const DEFERRING_TURN = USER_TURN.replace(
  "Then reply with the single word done.",
  "Leave any Leaf comment unanswered in this turn, then reply with the single word done.",
);

// Managed settings that ask nothing of the session: any at all load Claude Code's
// outermost guard, which skips some hook events on managed/Team/Enterprise logins,
// so deliveries that rely on an unguarded hook fail here rather than for those users.
const MANAGED = { permissions: { deny: ["WebSearch"] } };
const GUARD_SEATED = "cc-plugin-sec-default@builtin seated outermost";

// ============================================================================
// Pure helpers & fresh Claude Code state/transcript readers
// ============================================================================

/** What this journey reads of a record in a Claude Code transcript. */
export interface TranscriptRecord extends ContextRecord {
  readonly timestamp?: string;
  readonly origin?: { readonly kind?: string };
  readonly attachment?: {
    readonly type?: string;
    readonly hookEvent?: string;
    readonly hookName?: string;
    readonly content?: unknown;
    readonly prompt?: unknown;
  };
  readonly [key: string]: unknown;
}

export const asked = (screen: string): string =>
  screen
    .split("\n")
    .map((line) => line.trim())
    .findLast((line) => line.startsWith("Do you want to ")) ?? "a dialog";

/** Whether any recursive descendant of `pid` runs a command line containing `needle`. */
export const runs = (pid: number, needle: string) =>
  listProcesses.pipe(
    Effect.map((processes) => {
      const under = (parent: number): boolean =>
        processes.some(
          (each) =>
            each.ppid === parent &&
            (each.argv.join(" ").includes(needle) || under(each.pid)),
        );
      return under(pid);
    }),
    Effect.provide(ProcessInfo.layer),
  );

/**
 * Fresh uncached Claude Code turn status from `<configDir>/sessions/*.json`,
 * reusing the server harness's registry reader without its 1 s TTL cache.
 */
export const readClaudeCodeState = (configDir: string, sessionId: string) =>
  readClaudeCodeRegistry(configDir).pipe(
    Effect.map((entries) => {
      const [newest] = entries
        .filter(
          (each) =>
            each.sessionId === sessionId && each.status && sendSignal(each.pid, 0),
        )
        .sort((a, b) => (b.statusUpdatedAt ?? 0) - (a.statusUpdatedAt ?? 0));
      return LIVE_STATUS_MAP[newest?.status ?? ""] ?? null;
    }),
  );

const transcriptPath = (home: string, sessionId: string): string | undefined => {
  const projects = path.join(home, ".claude", "projects");
  if (!fsSync.existsSync(projects)) return undefined;
  return fsSync
    .readdirSync(projects)
    .map((project) => path.join(projects, project, `${sessionId}.jsonl`))
    .find((candidate) => fsSync.existsSync(candidate));
};

export const nativeRecords = (home: string, sessionId: string) =>
  Effect.suspend(() => transcriptRecords(transcriptPath(home, sessionId) ?? "")).pipe(
    Effect.map((records) => records as ReadonlyArray<TranscriptRecord>),
  );

/** The texts a hook put in the session's context by `record`. */
const hookTexts = ({ attachment }: TranscriptRecord): ReadonlyArray<string> =>
  Array.isArray(attachment?.content)
    ? attachment.content.filter((text): text is string => typeof text === "string")
    : [];

const contextRecord = (record: TranscriptRecord): ContextRecord => {
  const { attachment } = record;
  if (attachment?.type === "hook_additional_context") {
    return {
      type: "system",
      subtype: "hook_response",
      hook_event: attachment.hookEvent,
      output: hookTexts(record).join("\n"),
    };
  }
  if (attachment?.type === "queued_command") {
    return { type: "user", message: { content: attachment.prompt as string } };
  }
  return record;
};

const messageParts = ({ message }: TranscriptRecord) =>
  typeof message?.content === "string" ? [] : (message?.content ?? []);

interface DeliveredEvent {
  readonly id: string;
  readonly answer?: { readonly ref?: string };
}

/** The events that a hook's inline deliveries put in the session's context by `record`. */
const deliveredEvents = (record: TranscriptRecord): ReadonlyArray<DeliveredEvent> =>
  record.attachment?.type === "hook_additional_context"
    ? hookTexts(record).flatMap((text) => {
        const batches = inlineDelivery(text)?.[0]["batches"] ?? [];
        return (
          batches as ReadonlyArray<{
            readonly events: ReadonlyArray<DeliveredEvent>;
          }>
        ).flatMap(({ events }) => events);
      })
    : [];

/** The records that handed `updateId` over. */
const deliveries = (records: ReadonlyArray<TranscriptRecord>, updateId: string) =>
  records.filter((record) => deliveredEvents(record).some(({ id }) => id === updateId));

export const stopContinued = (records: ReadonlyArray<TranscriptRecord>): boolean =>
  records.some(
    (record) =>
      record.attachment?.hookEvent === "Stop" &&
      hookTexts(record).some(
        (text) =>
          inlineDelivery(text) !== undefined || text.includes("<leaf-delivery "),
      ),
  );

export const deliveryEnded = (
  records: ReadonlyArray<TranscriptRecord>,
  updateId: string,
): boolean => {
  const last = deliveries(records, updateId).at(-1);
  return last !== undefined && records.slice(records.indexOf(last)).some(endsTurn);
};

/** How many of each thing Leaf put in the conversation. A wake is `empty` where nothing
 *  arrived with it. */
const leafRows = (records: ReadonlyArray<TranscriptRecord>): Record<string, number> => {
  const rows: Record<string, number> = {};
  let opened = false;
  const count = (kind: string) => {
    rows[kind] = (rows[kind] ?? 0) + 1;
  };
  const close = () => {
    if (opened) count("empty");
    opened = false;
  };
  for (const record of records) {
    const { type, attachment, origin, message } = record;
    const queued = attachment?.type === "queued_command";
    const content = queued
      ? attachment.prompt
      : (message?.content ?? record["content"]);
    const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
    const kind = text.includes(`<summary>${LEAF_WAKE}</summary>`)
      ? "Stop hook wake"
      : text.includes(NUDGE_OPENING)
        ? "nudge"
        : null;
    if (kind !== null && (type === "user" || queued)) {
      close();
      count(kind);
      opened = text.includes("has new input, which arrives with this message");
    } else if (type === "user" && origin?.kind === "composer") {
      close();
    } else if (type === "system" && text.startsWith("leaf:")) {
      count("notice");
    } else if (
      attachment?.type === "hook_non_blocking_error" ||
      attachment?.type === "hook_blocking_error"
    ) {
      count("hook error");
    } else if (
      attachment?.type === "hook_additional_context" &&
      (attachment.hookName === "prompt.submit" ||
        attachment.hookName === "tool.call") &&
      hookTexts(record).some((part) => part.trim())
    ) {
      opened = false;
    }
  }
  close();
  return rows;
};

export const claudeCodeEnvironment = Effect.fn("journey.claudeCode.environment")(
  function* (paths: Pick<IsolationPaths, "root" | "state" | "work" | "payload">) {
    const home = yield* claudeHome(path.join(paths.root, "home"));
    const trusted = { hasTrustDialogAccepted: true };
    fsSync.writeFileSync(
      path.join(home, ".claude.json"),
      JSON.stringify({
        hasCompletedOnboarding: true,
        theme: "dark",
        projects: { [paths.work]: trusted, [paths.payload]: trusted },
      }),
    );
    return claudeEnvironment(home, {
      XDG_STATE_HOME: paths.state,
      TERM: "tmux-256color",
    });
  },
);

const slowPromptPath = ({ root }: Isolation): string => path.join(root, "slow-prompt");
const toolHoldPath = ({ root }: Isolation): string => path.join(root, "tool-hold");

// ============================================================================
// ClaudeCode interactive tmux terminal
// ============================================================================

type ClaudeCode = ReturnType<typeof makeClaudeCode>;

export const makeClaudeCode = (
  place: Pick<IsolationPaths, "root" | "work" | "payload" | "evidence">,
  leaf: LeafState,
) => {
  const session = crypto.randomUUID();
  const pane = `leaf-journey-claude-code-${process.pid}`;
  const home = path.join(place.root, "home");
  const exited = path.join(place.root, "exited");
  const kept = path.join(place.evidence, "screen.txt");
  const debug = path.join(place.evidence, "debug.log");
  const approved: Array<string> = [];
  let readCount = 0;

  const tmux = (...args: ReadonlyArray<string>) =>
    runProcess("tmux", args).pipe(
      Effect.map((out) => out.stdout),
      Effect.orElseSucceed(() => ""),
    );
  const press = (...keys: ReadonlyArray<string>) =>
    tmux("send-keys", "-t", pane, ...keys);

  const screen = tmux("capture-pane", "-p", "-t", pane);
  const shown = tmux("capture-pane", "-p", "-S", "-", "-t", pane);

  const keep = (label: string) =>
    shown.pipe(
      Effect.map((text) => {
        if (text) fsSync.appendFileSync(kept, `──── ${label} ────\n${text}\n`);
      }),
    );

  const transcript = nativeRecords(home, session);
  const state = readClaudeCodeState(path.join(home, ".claude"), session);
  const idle = state.pipe(Effect.map((s) => s === "idle"));

  const running = Effect.fnUntraced(function* (command: string) {
    const panePid = yield* tmux("display-message", "-p", "-t", pane, "#{pane_pid}");
    return panePid.trim() !== "" && (yield* runs(Number(panePid), command));
  });

  const approve = Effect.gen(function* () {
    if ((yield* state) !== "awaiting_user") return;
    const prompt = asked(yield* screen);
    yield* press("Enter");
    yield* holdsWithin(
      state.pipe(Effect.map((s) => s !== "awaiting_user")),
      10,
      Effect.sleep("100 millis"),
    );
    approved.push(prompt);
  });

  const say = Effect.fnUntraced(function* (text: string) {
    const box = (yield* screen).split("\n").findLast((line) => line.startsWith("❯"));
    if (box?.slice(1).trim()) yield* press("C-u");
    yield* press("-l", text);
    yield* Effect.sleep("500 millis");
    yield* press("Enter");
  });

  /**
   * Press Escape until `ended` says the turn has, waiting up to 5 s after each press
   * before pressing again. A late Escape after the turn ended does harm: on an idle
   * prompt it opens Claude Code's rewind menu, and otherwise it interrupts the turn a
   * watch or nudge opened next, which can start before Claude Code's registry record
   * reads idle.
   */
  const pressEscapeUntil = Effect.fnUntraced(function* (ended: JourneyEffect<boolean>) {
    for (let i = 0; i < 3; i++) {
      yield* press("Escape");
      if (yield* holdsWithin(ended, 5, Effect.sleep("250 millis"))) return;
    }
    return yield* userError(`the turn went on after Escape\n${yield* screen}`);
  });

  const terminal = makeTerminal({
    session,
    leaf,
    approved,
    idle,
    say,
    running,
    hear: Effect.fnUntraced(function* (seconds: number) {
      if (fsSync.existsSync(exited)) {
        return yield* userError(`Claude Code exited\n${yield* screen}`);
      }
      yield* approve;
      yield* Effect.sleep(`${seconds} seconds`);
    }),
    failure: (what, limit) =>
      screen.pipe(
        Effect.map((s) => userError(`${what} within ${limit.toFixed(0)} s\n${s}`)),
      ),
    pressEscape: pressEscapeUntil(idle),
    compact: Effect.gen(function* () {
      const before = (yield* transcript).length;
      yield* say("/compact");
      return {
        read: Effect.gen(function* () {
          const records = (yield* transcript).slice(before);
          const at = records.findIndex(({ subtype }) => subtype === "compact_boundary");
          yield* checkFlag(at !== -1, "the session did not compact");
          return records.slice(at).map(contextRecord);
        }),
      };
    }),
    records: transcript.pipe(
      Effect.map((records) => {
        const logged = fsSync.existsSync(debug)
          ? fsSync.readFileSync(debug, "utf8")
          : "";
        return [...claudeCodeRecords(records), ...claudeCodeDebugRecords(logged)].sort(
          (a, b) => instantS(a.received_at) - instantS(b.received_at),
        );
      }),
    ),
    afterBetween: Effect.fnUntraced(function* (name) {
      const records = yield* transcript;
      yield* checkFlag(
        !stopContinued(records),
        `${name}: a Stop hook continued a turn with input`,
      );
      yield* checkFlag(
        !(yield* shown).includes(INLINE_OPENING),
        `${name}: a delivery was printed in the terminal`,
      );
      const rows = leafRows(records.slice(readCount));
      readCount = records.length;
      const mayWakeEmpty = name === "dropped" || name === "withdrawn";
      yield* checkFlag(
        !("notice" in rows) && (mayWakeEmpty || !("empty" in rows)),
        `${name}: Leaf put an empty wake or a notice in the conversation: ${JSON.stringify(rows)}`,
      );
      yield* keep(name);
      const counts = Object.entries(rows).map(([kind, count]) => `${count} ${kind}`);
      return [`shown: ${counts.join(", ") || "none"}`];
    }),
    leave: Effect.suspend(() =>
      say("/exit").pipe(
        Effect.andThen(
          terminal.until(
            Effect.sync(() => fsSync.existsSync(exited)),
            "quit: Claude Code did not exit",
            60,
          ),
        ),
        Effect.andThen(
          terminal.until(
            listProcesses.pipe(
              Effect.map((processes) => {
                const scripts = path.join(place.payload, "hooks/scripts/");
                return !processes.some(({ argv }) =>
                  argv.some((arg) => arg.startsWith(scripts)),
                );
              }),
              Effect.provide(ProcessInfo.layer),
            ),
            "quit: Leaf's follower or watch outlived Claude Code",
            60,
          ),
        ),
      ),
    ) as JourneyEffect<void>,
    outlastsLeaving: true,
  });

  const launch = Effect.fnUntraced(function* (
    env: Readonly<Record<string, string>>,
    model: string,
    settings?: Readonly<Record<string, unknown>>,
  ) {
    const argv = [
      "claude",
      "--session-id",
      session,
      "--model",
      model,
      "--plugin-dir",
      place.payload,
      ...(settings ? ["--settings", JSON.stringify(settings)] : []),
      "--managed-settings",
      JSON.stringify(MANAGED),
      "--strict-mcp-config",
      "--permission-mode",
      "default",
      "--add-dir",
      place.payload,
      "--allowedTools",
      "Bash Read Write Edit Glob Grep Skill",
      "--debug-file",
      debug,
    ];
    const scriptPath = path.join(place.root, "claude.sh");
    const keepVars = ` ${Object.keys(env).join(" ")} PWD `;
    const script =
      `cd ${shellQuote(place.work)}\n` +
      `keep=${shellQuote(keepVars)}\n` +
      "for name in $(compgen -e); do\n" +
      '  [[ $keep == *" $name "* ]] || unset "$name" 2> /dev/null\n' +
      "done\n" +
      `${argv.map(shellQuote).join(" ")} 2> ${shellQuote(path.join(place.evidence, "stderr.txt"))}\n` +
      `echo $? > ${shellQuote(exited)}\n`;
    fsSync.writeFileSync(scriptPath, script);

    const assignments = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    yield* tmux(
      "new-session",
      "-d",
      "-s",
      pane,
      "-x",
      "200",
      "-y",
      "50",
      "-c",
      place.work,
      ...assignments,
      `bash ${shellQuote(scriptPath)}`,
    );
    yield* terminal.until(
      screen.pipe(Effect.map((s) => s.includes("? for shortcuts") || s.includes("❯"))),
      "Claude Code did not start",
    );
    const debugText = fsSync.existsSync(debug)
      ? fsSync.readFileSync(debug, "utf8")
      : "";
    yield* checkFlag(
      debugText.includes(GUARD_SEATED),
      "Claude Code did not seat its guard, so this is no managed session",
    );
  });

  const close = Effect.gen(function* () {
    yield* keep("end");
    yield* tmux("kill-session", "-t", pane);
    const from = path.dirname(transcriptPath(home, session) ?? "");
    for (const entry of from === "." ? [] : fsSync.readdirSync(from)) {
      if (!entry.startsWith(session)) continue;
      fsSync.cpSync(
        path.join(from, entry),
        path.join(place.evidence, "claude", entry),
        { recursive: true },
      );
    }
  });

  return {
    ...terminal,
    pane,
    home,
    debug,
    transcript,
    press,
    launch,
    pressEscapeUntil,
    state,
    compacting: screen.pipe(Effect.map((s) => s.includes("Compacting conversation"))),
    close,
  };
};

// ============================================================================
// Claude Code journey steps
// ============================================================================

/** The calls of the tool `name` that a session or subagent made. */
const toolCalls = (
  records: ReadonlyArray<TranscriptRecord>,
  name: string,
): ReadonlyArray<ContentPart> =>
  records
    .filter(({ type }) => type === "assistant")
    .flatMap(messageParts)
    .filter((part) => part.type === "tool_use" && part.name === name);

/** Whether a session or subagent posted `answerId` with `leaf thread reply`. */
const posted = (
  records: ReadonlyArray<TranscriptRecord>,
  answerId: string,
): boolean => {
  const calls = toolCalls(records, "Bash").filter((call) =>
    String(call.input?.["command"]).includes("thread reply"),
  );
  return records
    .filter(({ type }) => type === "user")
    .flatMap(messageParts)
    .some(
      (part) =>
        part.type === "tool_result" &&
        calls.some(({ id }) => id === part.tool_use_id) &&
        JSON.stringify(part.content).includes(answerId),
    );
};

/** Every subagent the session started, with what it read and did. */
const readSubagents = Effect.fn("journey.claudeCode.subagents")(function* (
  home: string,
  session: string,
) {
  const transcript = transcriptPath(home, session) ?? "";
  const kept = path.join(transcript.slice(0, -".jsonl".length), "subagents");
  const metas = fsSync.existsSync(kept)
    ? fsSync.readdirSync(kept).filter((name) => name.endsWith(".meta.json"))
    : [];
  return yield* Effect.forEach(metas, (name) => {
    const stem = name.slice(0, -".meta.json".length);
    return transcriptRecords(path.join(kept, `${stem}.jsonl`)).pipe(
      Effect.map((records) => ({
        id: stem.replace(/^agent-/, ""),
        meta: JSON.parse(fsSync.readFileSync(path.join(kept, name), "utf8")) as {
          readonly agentType?: string;
          readonly name?: string;
        },
        records: records as ReadonlyArray<TranscriptRecord>,
      })),
    );
  });
});

const runSteps = Effect.fn("journey.claudeCode.steps")(function* (
  cc: ClaudeCode,
  user: User,
  place: Isolation,
) {
  const { page, leaf } = place;
  const client = yield* cc.pageClient;

  /** The named comments are answered, and the session is idle. */
  const answered = (...names: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      for (const name of names) {
        if (!(yield* user.answered(name))) return false;
      }
      return yield* cc.idle;
    });

  const closed = (turn: string) =>
    leaf.claim.pipe(Effect.map((claim) => !isTurnOpen(claim?.session, turn)));

  const since = (held: number) =>
    cc.transcript.pipe(Effect.map((records) => records.slice(held)));

  const hookContexts = (event: string, held = 0) =>
    since(held).pipe(
      Effect.map((records) =>
        records
          .filter(({ attachment }) => attachment?.hookEvent === event)
          .flatMap(hookTexts),
      ),
    );

  /** Whether a prompt since `held` named `updateId` as owed. */
  const remindedOf = (updateId: string, held = 0) =>
    hookContexts("UserPromptSubmit", held).pipe(
      Effect.map((texts) =>
        texts.some(
          (text) => text.includes(ATTENTION_OPENING) && text.includes(updateId),
        ),
      ),
    );

  const postedLine = Effect.fnUntraced(function* (name: string, updateId: string) {
    const fork = yield* requireValue(
      yield* lineFork(page, updateId),
      `${name}: no line fork ran on it`,
    );
    yield* checkFlag(
      fork["outcome"] === "posted",
      `${name}: the line fork posted no progress message: ${forkSummary(fork)}`,
    );
    return String(fork["line"]);
  });

  /** Hold `updateId` to one answer, from a fork subagent the session handed it to. */
  const delegated = Effect.fn("journey.claudeCode.delegated")(function* (
    name: string,
    updateId: string,
  ) {
    yield* cc.until(
      Effect.gen(function* () {
        return (yield* leaf.answersFor(updateId)).length > 0 && (yield* cc.idle);
      }),
      `${name}: nobody answered the message`,
      240,
    );
    const line = yield* postedLine(name, updateId);
    const refs = deliveries(yield* cc.transcript, updateId)
      .flatMap(deliveredEvents)
      .flatMap(({ id, answer }) =>
        id === updateId && answer?.ref !== undefined ? [answer.ref] : [],
      );
    yield* checkFlag(refs.length > 0, `${name}: no delivery handed it over`);
    const replies = yield* leaf.answersFor(updateId);
    yield* checkFlag(
      replies.length === 1,
      `${name}: the message has ${replies.length} answers`,
    );
    const answer = replies[0]!;
    const subagents = yield* readSubagents(cc.home, cc.session);
    const workers = subagents.filter(({ records }) => posted(records, answer.id));
    yield* checkFlag(
      workers.length === 1,
      `${name}: no subagent answered it; subagents: ${JSON.stringify(
        subagents.map(({ meta }) => meta.agentType),
      )}`,
    );
    const worker = workers[0]!;
    yield* checkFlag(
      worker.meta.agentType === "fork",
      `${name}: a ${String(worker.meta.agentType)} subagent answered it, not a fork of the session`,
    );
    yield* checkFlag(
      !worker.records
        .flatMap(hookTexts)
        .some((text) => inlineDelivery(text) !== undefined),
      `${name}: a Leaf hook handed the subagent a delivery`,
    );
    yield* checkFlag(
      !(yield* hookContexts("UserPromptSubmit")).some(
        (text) =>
          text.includes("with no answer") && refs.some((ref) => text.includes(ref)),
      ),
      `${name}: Leaf reminded the session of the message as owed, so it never started it`,
    );
    const events = yield* leaf.events;
    const sent = instantS(events.find(({ id }) => id === updateId)!.ts);
    const said = JSON.stringify((answer.text ?? "").slice(0, 200));
    return {
      worker,
      sent,
      line: instantS(events.find(({ id }) => id === line)!.ts) - sent,
      answer: `answered it ${(instantS(answer.ts) - sent).toFixed(1)} s after it was sent: ${said}`,
    };
  });

  /** Interrupt the turn that `updateId` is handed to while a slow hook still holds it,
   *  once `begin` has let it be handed over. Returns the transcript's length then. */
  const drop = Effect.fnUntraced(function* (
    updateId: string,
    begin: Effect.Effect<void> = Effect.void,
  ) {
    const slow = slowPromptPath(place);
    fsSync.writeFileSync(slow, "");
    yield* begin;
    yield* cc
      .until(
        cc
          .pickedUp(updateId)
          .pipe(Effect.map((handed) => handed && !fsSync.existsSync(slow))),
        `${updateId}: no hook handed it over`,
        90,
      )
      .pipe(Effect.ensuring(Effect.sync(() => fsSync.rmSync(slow, { force: true }))));
    yield* checkFlag(
      (yield* cc.state) === "busy",
      `${updateId}: the slow hook ended before Escape could land`,
    );
    const held = (yield* cc.transcript).length;
    yield* cc.press("Escape");
    return held;
  });

  yield* cc.release(user);
  const releaseFork = yield* requireValue(
    yield* user.fork("release"),
    "release: no line fork ran on the ask",
  );
  yield* cc.passed(
    user,
    "release",
    ["release"],
    `\`release\`: ${forkSummary(releaseFork)}`,
  );

  yield* cc.userTurn();
  const askedId = yield* user.comment("fork-busy");
  const busy = yield* delegated("fork-busy", askedId);
  const agent = busy.worker.id;
  yield* cc.settle(
    cc.transcript.pipe(
      Effect.map((records) =>
        records.some(
          (record) =>
            (record.type === "user" || record.attachment?.type === "queued_command") &&
            JSON.stringify(record).includes(`<task-id>${agent}</task-id>`),
        ),
      ),
    ),
    "fork-busy: Claude Code never told the session its subagent finished",
  );
  const woke = claudeCodeRecords(yield* cc.transcript).some(
    (r) =>
      r.type === "turn_start" &&
      instantS(r.received_at) > busy.sent &&
      r.origin === "task_notification",
  );
  yield* cc.passed(
    user,
    "fork-busy",
    ["fork-busy"],
    `\`fork-busy\`: the line fork's progress message came ${busy.line.toFixed(1)} s ` +
      `after the message, Claude Code's notice of the subagent's end ` +
      `${woke ? "started a turn" : "joined a running turn"}, and the session's fork ` +
      `subagent ${agent} ${busy.answer}`,
  );

  yield* cc.userTurn();
  const { id: more } = yield* client.post({
    kind: "reply",
    parent: askedId,
    attempt: attempt("fork-follow-up"),
    text: FOLLOW_UP,
  });
  const followed = yield* delegated("fork-follow-up", more);
  const same = followed.worker.id === agent;
  if (same) {
    const addresses = [agent, `agent-${agent}`, busy.worker.meta.name];
    yield* checkFlag(
      toolCalls(yield* cc.transcript, "SendMessage").some(
        ({ input }) =>
          typeof input?.["to"] === "string" && addresses.includes(input["to"]),
      ),
      `fork-follow-up: ${agent} answered it, but the session sent nothing to it`,
    );
  }
  yield* cc.passed(
    user,
    "fork-follow-up",
    [],
    "`fork-follow-up`: the session passed the message on to " +
      (same
        ? `${agent}, the thread's subagent`
        : `a new subagent ${followed.worker.id}`) +
      `, which ${followed.answer}`,
  );

  yield* cc.passed(user, "answered-twice", [], yield* cc.answeredTwice(user));

  const midTurnId = yield* cc.midTurn(user);
  yield* checkFlag(
    deliveries(yield* cc.transcript, midTurnId).some(
      ({ attachment }) => attachment?.hookName === "tool.call",
    ),
    "mid-turn: no tool call handed the exact input to the model",
  );
  const line = yield* postedLine("mid-turn", midTurnId);
  const firstReply = (yield* user.end.timings())[midTurnId]?.milestones["first_reply"];
  yield* checkFlag(
    firstReply?.event_id === line,
    "mid-turn: the fork's progress message was not the comment's first reply",
  );
  yield* cc.passed(
    user,
    "mid-turn",
    ["mid-turn"],
    `\`mid-turn\` had the line fork's progress message after ${firstReply!.elapsed_s.toFixed(1)} s`,
  );

  let turn = yield* cc.userTurn();
  const firstComment = yield* user.comment("first");
  yield* cc.until(cc.pickedUp(firstComment), "ending: `first` was not picked up");
  const endingComment = yield* user.comment("ending");
  yield* cc.until(
    answered("first", "ending"),
    "ending: the comments were not answered",
  );
  yield* checkFlag(
    (yield* leaf.pickedUpTurns(endingComment)).includes(turn),
    "ending: the running turn did not pick up `ending`",
  );
  yield* cc.passed(user, "ending", ["first", "ending"]);

  const stayed = yield* cc.escape(user);
  yield* cc.passed(
    user,
    "escape",
    ["escape"],
    `after Escape: turn ${stayed ? "open" : "closed"}`,
  );

  turn = yield* cc.userTurn();
  const wokenId = yield* user.comment("woken");
  yield* Effect.sleep("2 seconds");
  yield* checkFlag(
    (yield* cc.running(SLEEP)) &&
      (yield* cc.listening) &&
      !(yield* cc.pickedUp(wokenId)),
    "woken: the comment did not wait for the running turn",
  );
  const turnClosed = closed(turn);
  yield* cc.pressEscapeUntil(
    Effect.gen(function* () {
      return (yield* cc.idle) || (yield* turnClosed);
    }),
  );
  yield* cc.until(
    Effect.gen(function* () {
      return (yield* cc.listening) || (yield* turnClosed);
    }),
    "woken: no watch after Escape",
    30,
  );
  const { presence, state: reads } = (yield* leaf.pageState).activity;
  const escapedDetail =
    `after Escape: turn ${(yield* turnClosed) ? "closed" : "open"}, ` +
    `${(yield* cc.listening) ? "a" : "no"} watch running, the page reads ` +
    `${presence} and ${reads}`;
  yield* cc.until(answered("woken"), "woken: the watch after Escape did not answer it");
  yield* user.comment("after-wake");
  yield* cc.until(
    answered("woken", "after-wake"),
    "woken: the comments were not answered",
  );
  yield* cc.passed(user, "woken", ["woken", "after-wake"], escapedDetail);

  const droppedId = yield* user.comment("dropped");
  const droppedAt = yield* drop(droppedId);
  yield* cc.until(answered("dropped"), "dropped: the comment was not answered", 120);
  yield* checkFlag(
    deliveries(yield* since(droppedAt), droppedId).length > 0,
    "dropped: no hook delivered the comment again after Escape",
  );
  yield* cc.passed(user, "dropped", ["dropped"]);

  const { id: withdrawal } = yield* client.post({
    kind: "undo",
    undoes: yield* postComment(
      client,
      "withdrawn",
      "Never mind, I'll check this myself.",
    ),
    attempt: attempt("undo"),
  });
  const withdrawnAt = yield* drop(withdrawal);
  yield* cc.until(
    since(withdrawnAt).pipe(
      Effect.map((records) => deliveryEnded(records, withdrawal)),
    ),
    "withdrawn: the take-back Escape dropped never reached the agent",
    120,
  );
  yield* cc.passed(user, "withdrawn");

  const hold = toolHoldPath(place);
  const letGo = Effect.sync(() =>
    fsSync.rmSync(hold, { recursive: true, force: true }),
  );
  fsSync.mkdirSync(hold, { recursive: true });
  const [boundaryId, atEscape] = yield* Effect.gen(function* () {
    yield* user.comment("first-wake");
    // Let each tool call go until one is held after the answer.
    yield* cc.until(
      Effect.gen(function* () {
        const calls = fsSync.readdirSync(hold);
        if (calls.length > 0 && (yield* user.answered("first-wake"))) return true;
        for (const call of calls) fsSync.rmSync(path.join(hold, call), { force: true });
        return false;
      }),
      "boundary: the wake's turn did not answer its comment",
    );
    const id = yield* user.comment("boundary");
    return [id, yield* drop(id, letGo)] as const;
  }).pipe(Effect.ensuring(letGo));
  yield* cc.until(cc.idle, "boundary: Escape did not end the turn");
  yield* cc.say("Carry on.");
  yield* cc.until(
    answered("first-wake", "boundary"),
    "boundary: the comment Escape kept was not answered",
    150,
  );
  const handed = deliveries(yield* cc.transcript, boundaryId);
  yield* checkFlag(
    handed.length === 1,
    `boundary: the comment Escape kept was handed over ${handed.length} times`,
  );
  yield* checkFlag(
    handed[0]!.attachment?.hookName === "tool.call",
    "boundary: the comment reached the turn by a prompt, not a tool boundary",
  );
  yield* checkFlag(
    yield* remindedOf(boundaryId, atEscape),
    "boundary: no prompt after Escape named the comment as owed",
  );
  yield* cc.passed(user, "boundary", ["first-wake", "boundary"]);

  const beforeDeferred = (yield* cc.transcript).length;
  turn = yield* cc.userTurn(DEFERRING_TURN);
  const deferredId = yield* user.comment("deferred");
  yield* cc.until(closed(turn), "deferred: the user's turn did not end");
  yield* checkFlag(
    !(yield* user.answered("deferred")),
    "deferred: the user's turn answered the comment it was told to leave",
  );
  yield* cc.until(
    answered("deferred"),
    "deferred: the comment the turn left was not answered",
  );
  yield* checkFlag(
    !(yield* hookContexts("Stop", beforeDeferred)).some((text) =>
      text.includes(ATTENTION_OPENING),
    ),
    "deferred: a Stop hook continued the user's turn over the owed comment",
  );
  yield* checkFlag(
    yield* remindedOf(deferredId),
    "deferred: no prompt of a later turn named the owed comment",
  );
  yield* cc.passed(user, "deferred", ["deferred"]);

  yield* Effect.asVoid(cc.compact!);
  yield* cc.until(cc.compacting, "compacting: the compaction did not start", 30);
  yield* user.comment("compacting");
  yield* checkFlag(
    yield* cc.compacting,
    "compacting: the compaction ended before the comment",
  );
  yield* cc.until(answered("compacting"), "compacting: the comment was not answered");
  yield* cc.passed(user, "compacting", ["compacting"]);

  yield* cc.passed(user, "edited", [], yield* cc.edited(user));

  yield* cc.quit;
  yield* user.passed("quit");
});

export const answeringClaudeCode = Effect.fn("journey.claudeCode.answering")(function* (
  browser: Playwright.Browser | null,
  sandbox: boolean,
) {
  yield* checkFlag(Bun.which("tmux") !== null, "the claude-code journey drives tmux");
  const place = yield* withIsolated("claude-code", claudeCodeEnvironment);
  const hook = (command: string, timeout: number) => [
    { hooks: [{ type: "command", command, timeout }] },
  ];
  const slow = `if rm ${shellQuote(slowPromptPath(place))} 2>/dev/null; then sleep 6; fi`;
  const call = `${shellQuote(toolHoldPath(place))}/$$`;
  const settings = {
    hooks: {
      UserPromptSubmit: hook(slow, 20),
      PostToolBatch: hook(slow, 20),
      PostToolUse: hook(
        `touch ${call} 2>/dev/null || exit 0; while [ -e ${call} ]; do sleep 0.1; done`,
        120,
      ),
    },
    ...(sandbox
      ? {
          sandbox: {
            enabled: true,
            failIfUnavailable: true,
            network: { allowedDomains: ["127.0.0.1"] },
          },
        }
      : {}),
  };

  // The user's yes, which a sandboxed `leaf` waits for.
  if (sandbox) yield* runArmLeaf(REPO_ROOT, null, ["sandbox", "allow"], place);
  const cc = makeClaudeCode(place, place.leaf);
  yield* Effect.addFinalizer(() => cc.close);
  yield* cc.launch(place.env, MODELS["claude-code"], settings);
  const user = yield* withUserAt(browser, place, cc);
  return [user, runSteps(cc, user, place)] satisfies AnsweringTarget;
});
