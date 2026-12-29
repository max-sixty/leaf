/**
 * `leaf-dev logs timeline` — a page's events, observations, and Claude Code
 * session records in one time-ordered timeline.
 */
import { Console, DateTime, Effect, FileSystem, Option, Path, Predicate } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { runsLeafCommand } from "../../../../hooks/shell-command.ts";
import { inlineDelivery } from "../../../../server/agents/delivery.ts";
import {
  claudeCodeConfigDir,
  claudeCodeTranscriptPath,
} from "../../../../server/agents/harnesses/claude-code.ts";
import { type EventRecord, readEvents } from "../../../../server/records/events.ts";
import {
  type ObservationInstant,
  type ObservationRecord,
  readObservations,
} from "../../../../server/records/observations.ts";
import { isAnswer, threadNames } from "../../../../server/records/threads.ts";
import { kindsDeclaring } from "../../../../server/source/registry.ts";
import { localNowIso } from "../../../../server/platform/refusals.ts";
import {
  canonicalPath,
  EVENTS_FILE,
  statIfExists,
} from "../../../../server/storage/files.ts";
import { userError } from "../../lib/cli.ts";
import {
  pageTimings,
  type SampleRow,
  type SessionRecordsLoader,
} from "../../lib/page-timings.ts";
import {
  claudeCodeDebugRecords,
  claudeCodeRecords,
  type ContentPart,
  instantUs,
  localIso,
  type PhaseRecord,
  readDir,
  readJsonObject,
  readText,
  timeFlag,
  transcriptRecords,
} from "../../lib/reply-phases.ts";

const DIAGNOSTICS = [
  "event",
  "fork_asked",
  "fork_outcome",
  "turn_end_check",
  "leaf_command",
  "follower",
  "watch",
  "event_submit",
  "reply_visible",
] as const;
const QUIET = new Set(["seen", "read", "ack"]);
const UNANSWERED_WINDOW_US = 10n * 60n * 1_000_000n;
const MARGIN_US = 5n * 1_000_000n;

interface TimelineEntry {
  readonly at: string;
  readonly source: string;
  readonly what: string;
  readonly thread?: string | null | undefined;
  readonly message?: string | undefined;
  readonly session?: string | null | undefined;
}

const clip = (text: unknown, width = 90): string => {
  const line = (typeof text === "string" ? text : "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  return line.length <= width ? line : `${line.slice(0, width - 1)}…`;
};

const inTurn = (turn: unknown): string =>
  typeof turn === "string" && turn.length > 0 ? ` in turn ${turn.slice(0, 8)}` : "";

const entry = (
  at: string,
  source: string,
  what: string,
  ctx: {
    readonly thread?: string | null;
    readonly message?: string;
    readonly session?: string | null;
  } = {},
): TimelineEntry => ({ at, source, what, ...ctx });

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

const eventEntry = (
  event: EventRecord,
  threads: ReadonlyMap<string, string>,
  messages: ReadonlySet<string>,
  lines: ReadonlySet<string>,
): TimelineEntry | null => {
  const { kind, author, ts: at, id } = event;
  const thread = threads.get(id) ?? null;
  if (QUIET.has(kind)) return null;
  if (author === "user") {
    if ((messages.has(kind) || kind === "edit") && event.attention) {
      return entry(at, "user", `${kind} ${id}: “${clip(event.text, 80)}”`, {
        thread: threads.get(event.message ?? id) ?? null,
        message: id,
      });
    }
    if (kind === "action") return entry(at, "user", `${event.verb} on ${event.widget}`);
    if (kind === "resolve") return entry(at, "user", "resolved the thread", { thread });
    return entry(at, "user", kind, { thread });
  }
  if (kind === "pickup") {
    return entry(
      at,
      "leaf",
      `pickup ${event.phase} of ${event.events.join(", ")}${inTurn(event.turn)}`,
      { session: event.session ?? null },
    );
  }
  if (kind === "reply") {
    const said = lines.has(id)
      ? "fork's progress message"
      : event.ephemeral
        ? "progress message"
        : isAnswer(event)
          ? `answer to ${event.responds}`
          : event.failure !== undefined
            ? "failure"
            : "reply";
    const started =
      event.task?.state === "running"
        ? ` (started${event.task.detail ? `: “${clip(event.task.detail, 50)}”` : ""})`
        : "";
    return entry(
      at,
      "agent",
      `${said}${inTurn(event.turn)}: “${clip(event.text, 70)}”${started}`,
      { thread },
    );
  }
  if (kind === "thread_title") {
    return entry(at, "leaf", `thread titled “${clip(event.title, 60)}”`, {
      thread: event.thread,
    });
  }
  if (kind === "activation")
    return entry(at, "leaf", `revision ${event.revision} live`);
  if (kind === "handover") return entry(at, "agent", "handed the page over");
  if (kind === "comment" || kind === "version") {
    return entry(at, "agent", `${kind}: “${clip(event.title || event.text, 70)}”`);
  }
  if (kind === "task") {
    if (event.state === "running") {
      return entry(
        at,
        "agent",
        `started ${id}${inTurn(event.turn)}: “${clip(event.detail || event.title, 70)}”`,
        { thread: event.subject.kind === "thread" ? event.subject.id : null },
      );
    }
    return entry(
      at,
      "agent",
      `task ${id}: “${clip(event.title, 70)}”${event.state ? ` (${event.state})` : ""}`,
      { thread: event.subject.kind === "thread" ? event.subject.id : null },
    );
  }
  if (kind === "task_status") {
    if (event.state === "running") {
      return entry(
        at,
        "agent",
        `started ${event.item}${inTurn(event.turn)}${event.detail ? `: “${clip(event.detail, 70)}”` : ""}`,
        { thread: threads.get(event.item) ?? null },
      );
    }
    return entry(
      at,
      "agent",
      `set ${event.item}: ${event.state}${event.detail ? ` (${clip(event.detail, 60)})` : ""}`,
    );
  }
  return entry(at, author || "page", kind, { thread });
};

const forkEntries = (row: ObservationRecord): Array<TimelineEntry> => {
  const thread = str(row["thread"]);
  const elapsed = typeof row["elapsedMs"] === "number" ? row["elapsedMs"] : undefined;
  const out: Array<TimelineEntry> = [];
  if (elapsed !== undefined) {
    const began = DateTime.formatIso(
      DateTime.makeUnsafe(Math.round(Number(instantUs(row.ts)) / 1000 - elapsed)),
    );
    out.push(entry(began, "fork", "forked the conversation", { thread }));
  }
  const said = [
    ...(typeof row["why"] === "string" ? [row["why"]] : []),
    ...(typeof row["text"] === "string" ? [`line “${clip(row["text"], 60)}”`] : []),
  ].join("; ");
  const took = elapsed !== undefined ? ` in ${(elapsed / 1000).toFixed(1)} s` : "";
  out.push(
    entry(row.ts, "fork", `${String(row["outcome"])}${took}: ${said}`, { thread }),
  );
  return out;
};

const pageEntries = Effect.fn("logs.pageEntries")(function* (
  pageDir: string,
  since: ObservationInstant | undefined,
  until: ObservationInstant,
) {
  const threads = threadNames(yield* readEvents(pageDir));
  const messages = kindsDeclaring("message");
  const rows = yield* readObservations(pageDir, { since, until, types: DIAGNOSTICS });
  const lines = new Set(
    rows.flatMap((r) =>
      r.type === "fork_outcome" && typeof r["line"] === "string" ? [r["line"]] : [],
    ),
  );
  const sessions = new Set<string>();
  const out: Array<TimelineEntry> = [];

  for (const row of rows) {
    if (typeof row["session"] === "string" && row["session"])
      sessions.add(row["session"]);
    const { ts: at, type: kind } = row;
    if (kind === "event" && Predicate.isObject(row.event)) {
      if (typeof row.event["session"] === "string" && row.event["session"])
        sessions.add(row.event["session"]);
      const shown = eventEntry(
        row.event as unknown as EventRecord,
        threads,
        messages,
        lines,
      );
      if (shown !== null) out.push(shown);
    } else if (kind === "fork_asked") {
      const running =
        Array.isArray(row["running"]) && row["running"].length > 0
          ? row["running"].join(", ")
          : "nothing";
      const inputs = Array.isArray(row["inputs"]) ? row["inputs"].join(", ") : "";
      out.push(
        entry(at, "fork", `asked for ${inputs} (session running ${running})`, {
          thread: str(row["thread"]),
        }),
      );
    } else if (kind === "fork_outcome") {
      out.push(...forkEntries(row));
    } else if (kind === "turn_end_check") {
      const parts = (["asks", "refused", "failed"] as const).flatMap((k) => {
        const v = row[k];
        if (!v || (Array.isArray(v) && v.length === 0)) return [];
        return [Array.isArray(v) ? `${v.length} ${k}` : `${k}: ${clip(v, 60)}`];
      });
      out.push(
        entry(at, "check", `turn-end check: ${parts.join(", ") || "nothing to say"}`),
      );
    } else if (kind === "leaf_command") {
      const duration = typeof row["durationMs"] === "number" ? row["durationMs"] : 0;
      const refused =
        typeof row["refused"] === "string"
          ? ` refused: ${clip(row["refused"], 80)}`
          : "";
      out.push(
        entry(
          typeof row["started"] === "string" ? row["started"] : at,
          "leaf",
          `leaf ${String(row["command"])} (${duration.toFixed(0)} ms)${inTurn(row["turn"])}${refused}`,
          { session: str(row["session"]) },
        ),
      );
    } else if (kind === "follower") {
      out.push(
        entry(at, "leaf", "pages follower lists line forks", {
          session: str(row["session"]),
        }),
      );
    } else if (kind === "watch") {
      const session = str(row["session"]);
      if (typeof row["started"] === "string")
        out.push(entry(row["started"], "leaf", "watch started", { session }));
      out.push(entry(at, "leaf", `watch ended: ${String(row["ended"])}`, { session }));
    } else if (kind === "event_submit") {
      out.push(entry(at, "browser", `sent: ${String(row["kind"] ?? "a gesture")}`));
    } else if (kind === "reply_visible") {
      const inputId = typeof row["input_id"] === "string" ? row["input_id"] : undefined;
      out.push(
        entry(
          at,
          "browser",
          `agent's ${String(row["presentation_kind"])}${inputId ? ` on ${inputId}` : ""} visible in the ${String(row["surface"])}`,
          { thread: inputId !== undefined ? (threads.get(inputId) ?? null) : null },
        ),
      );
    }
  }
  return { entries: out, sessions, threads };
});

const transcriptPathFor = Effect.fn("logs.transcriptPathFor")(function* (
  pageDir: string,
  session: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const kept = pathService.join(pageDir, "claude", `${session}.jsonl`);
  return (yield* fs.exists(kept).pipe(Effect.orElseSucceed(() => false)))
    ? kept
    : yield* claudeCodeTranscriptPath(session);
});

const debugLogFor = Effect.fn("logs.debugLogFor")(function* (
  pageDir: string,
  session: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const keptTranscript = pathService.join(pageDir, "claude", `${session}.jsonl`);
  const candidates = [
    ...((yield* fs.exists(keptTranscript).pipe(Effect.orElseSucceed(() => false)))
      ? [pathService.join(pageDir, "debug.log")]
      : []),
    pathService.join(yield* claudeCodeConfigDir, "debug", `${session}.txt`),
  ];
  for (const candidate of candidates) {
    const content = yield* readText(candidate);
    if (content !== undefined) return content;
  }
  return "";
});

const told = (text: string): Array<string> => {
  const parsed = inlineDelivery(text);
  if (parsed === undefined) {
    return text
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => `said “${clip(l, 90)}”`);
  }
  const [delivery, after] = parsed;
  const ids = (Array.isArray(delivery["batches"]) ? delivery["batches"] : []).flatMap(
    (b) =>
      Predicate.isObject(b) && Array.isArray(b["events"])
        ? b["events"].flatMap((e) =>
            Predicate.isObject(e) && typeof e["id"] === "string" ? [e["id"]] : [],
          )
        : [],
  );
  return [
    `carried delivery ${String(delivery["id"])}: ${ids.join(", ") || "no events"}`,
    ...told(after),
  ];
};

const toolCall = (part: ContentPart, calls: boolean): string | null => {
  const tool = part.name ?? "";
  const given = part.input ?? {};
  if (tool === "Bash") {
    const cmd = typeof given["command"] === "string" ? given["command"] : "";
    return calls || runsLeafCommand(cmd) ? `runs \`${clip(cmd, 90)}\`` : null;
  }
  if (tool === "Agent" || tool === "Task" || tool === "SendMessage") {
    return `${tool} ${clip(given["description"] || given["to"] || "", 60)}`;
  }
  return calls ? `${tool} ${clip(JSON.stringify(given), 70)}` : null;
};

const hookContextsOf = (record: Readonly<Record<string, unknown>>) => {
  const att = record["attachment"];
  return Predicate.isObject(att) &&
    att["type"] === "hook_additional_context" &&
    Array.isArray(att["content"])
    ? {
        event: String(att["hookEvent"]),
        content: att["content"].filter((c): c is string => typeof c === "string"),
      }
    : undefined;
};

const subagentEntries = Effect.fn("logs.subagentEntries")(function* (
  metaPath: string,
  session: string,
) {
  const about = yield* readJsonObject(metaPath);
  if (about === undefined) return [] as Array<TimelineEntry>;
  const dated = (yield* transcriptRecords(
    `${metaPath.slice(0, -".meta.json".length)}.jsonl`,
  )).filter((r) => typeof r["timestamp"] === "string");
  if (dated.length === 0) return [];

  const name = `${String(about["agentType"] ?? "agent")} “${clip(about["description"], 50)}”`;
  let tools = 0;
  let last = "";
  const done: Array<TimelineEntry> = [];
  for (const record of dated) {
    const at = record["timestamp"] as string;
    if (
      record["type"] === "assistant" &&
      Predicate.isObject(record["message"]) &&
      Array.isArray(record["message"]["content"])
    ) {
      for (const rawPart of record["message"]["content"]) {
        if (!Predicate.isObject(rawPart)) continue;
        const part = rawPart as unknown as ContentPart;
        if (part.type === "tool_use") {
          if (!String(part.id ?? "").startsWith("toolu_plugin_")) tools++;
          const shown = toolCall(part, false);
          if (shown !== null) done.push(entry(at, "subagent", shown, { session }));
        } else if (part.type === "text" && typeof part.text === "string") {
          last = part.text;
        }
      }
    }
    const hook = hookContextsOf(record);
    if (hook !== undefined) {
      for (const text of hook.content) {
        if (inlineDelivery(text) !== undefined) {
          for (const line of told(text))
            done.push(entry(at, "subagent", `${hook.event} hook ${line}`, { session }));
        }
      }
    }
  }
  return [
    entry(dated[0]!["timestamp"] as string, "subagent", `${name} started`, { session }),
    ...done,
    entry(
      dated.at(-1)!["timestamp"] as string,
      "subagent",
      `${name} ${about["finished"] ? "ended" : "last wrote"} after ${tools} tool calls: “${clip(last, 60)}”`,
      { session },
    ),
  ];
});

const sessionEntries = Effect.fn("logs.sessionEntries")(function* (
  transcriptPath: string,
  native: ReadonlyArray<Readonly<Record<string, unknown>>>,
  parsed: ReadonlyArray<PhaseRecord>,
  session: string,
  calls: boolean,
) {
  const pathService = yield* Path.Path;
  const short = session.slice(0, 8);
  const out: Array<TimelineEntry> = [];

  for (const r of parsed) {
    const at = r.received_at;
    if (r.type === "turn_start")
      out.push(
        entry(at, "session", `turn started (${r.origin ?? "prompt"})`, {
          session: short,
        }),
      );
    else if (r.type === "turn_end")
      out.push(entry(at, "session", "turn ended", { session: short }));
    else if (r.type === "assistant") {
      for (const part of r.message?.content ?? []) {
        if (part.type === "tool_use") {
          const shown = toolCall(part, calls);
          if (shown !== null) out.push(entry(at, "session", shown, { session: short }));
        } else if (calls && part.type === "text" && part.text?.trim()) {
          out.push(
            entry(at, "session", `says “${clip(part.text, 80)}”`, { session: short }),
          );
        }
      }
    }
  }

  for (const record of native) {
    const at = record["timestamp"];
    if (typeof at !== "string") continue;
    const hook = hookContextsOf(record);
    if (hook !== undefined) {
      for (const text of hook.content) {
        if (!text.slice(0, 200).includes("Leaf")) continue;
        for (const line of told(text))
          out.push(
            entry(at, "session", `${hook.event} hook ${line}`, { session: short }),
          );
      }
    } else if (
      record["type"] === "queue-operation" &&
      record["operation"] === "enqueue" &&
      typeof record["content"] === "string"
    ) {
      const content = record["content"];
      if (
        content.includes("<agent-message") ||
        content.slice(0, 300).includes("Leaf")
      ) {
        out.push(
          entry(at, "session", `queued “${clip(content, 80)}”`, { session: short }),
        );
      }
    }
  }

  const subagentsDir = pathService.join(
    transcriptPath.replace(/\.[^/.]+$/, ""),
    "subagents",
  );
  const metaFiles = (yield* readDir(subagentsDir))
    .filter((n) => n.endsWith(".meta.json"))
    .sort();
  for (const name of metaFiles)
    out.push(...(yield* subagentEntries(pathService.join(subagentsDir, name), short)));
  return out;
});

const debugEntries = (
  log: string,
  session: string,
  calls: boolean,
): Array<TimelineEntry> => {
  const short = session.slice(0, 8);
  const out = log
    .split(/\r?\n/)
    .filter((l) => l.includes("$.ui.log") && l.includes("Leaf:"))
    .map((l) => {
      const sp = l.indexOf(" ");
      return entry(
        sp === -1 ? l : l.slice(0, sp),
        "module",
        clip(l.slice(l.indexOf("Leaf:") + 5), 100),
        {
          session: short,
        },
      );
    });
  if (calls) {
    for (const r of claudeCodeDebugRecords(log)) {
      if (r.type === "leaf_hook") {
        out.push(
          entry(
            r.received_at,
            "module",
            `${String(r.event)} hook took ${String(r.ms)} ms`,
            { session: short },
          ),
        );
      }
    }
  }
  return out;
};

const messageLine = (row: SampleRow): string => {
  const at = (n: string) =>
    n in row.milestones ? `${row.milestones[n]!.elapsed_s.toFixed(1)}s` : "—";
  const fork = row.fork;
  const toldFork =
    fork === null
      ? "no fork"
      : `fork ${fork.outcome}${fork.elapsed_s !== null ? ` ${fork.elapsed_s.toFixed(1)}s` : ""}${fork.why ? ` (${clip(fork.why, 50)})` : ""}`;
  const pickup = row.pickup;
  const cause = pickup?.cause
    ? ` (${pickup.cause}${"calls" in pickup && pickup.calls && pickup.calls.length > 0 ? `: ${clip(pickup.calls.join(", "), 50)}` : ""})`
    : "";
  return `${row.input_id} ${row.input_kind.padEnd(8)} ${toldFork} · first words ${at("first_reply")} (${row.first_reply_kind ?? "—"}) · picked up ${at("opened")}${cause} · started ${at("started")} · answered ${at("answered")}`;
};

const showTimeline = Effect.fn("logs.showTimeline")(function* (
  pageDir: string,
  focus: readonly [string, ObservationInstant] | undefined,
  beginning: ObservationInstant | undefined,
  cutoff: ObservationInstant,
  options: { readonly calls: boolean; readonly asJson: boolean },
) {
  const {
    entries: found,
    sessions,
    threads,
  } = yield* pageEntries(pageDir, beginning, cutoff);
  const held = yield* Effect.forEach([...sessions].sort(), (session) =>
    Effect.gen(function* () {
      const path = yield* transcriptPathFor(pageDir, session);
      const native = path === undefined ? [] : yield* transcriptRecords(path);
      const debug = yield* debugLogFor(pageDir, session);
      return { session, path, native, parsed: claudeCodeRecords(native), debug };
    }),
  );

  const recordsLoader: SessionRecordsLoader = (m) => {
    const holder = held.find((h) => h.session === m.session);
    return Effect.succeed(holder?.path === undefined ? undefined : holder.parsed);
  };
  const timings = yield* pageTimings(pageDir, {
    since: beginning,
    until: cutoff,
    records: recordsLoader,
  });
  const rows = timings.samples.filter(
    (r) => focus === undefined || r.input_id === focus[0],
  );

  for (const { session, path, native, parsed, debug } of held) {
    if (path !== undefined)
      found.push(
        ...(yield* sessionEntries(path, native, parsed, session, options.calls)),
      );
    found.push(...debugEntries(debug, session, options.calls));
  }

  const focusThread = focus !== undefined ? threads.get(focus[0]) : undefined;
  const shown = found
    .filter((item) => {
      const stamp = instantUs(item.at);
      return (
        (beginning === undefined || stamp >= beginning) &&
        stamp < cutoff &&
        (focusThread === undefined ||
          item.thread === undefined ||
          item.thread === null ||
          item.thread === focusThread)
      );
    })
    .sort((a, b) => {
      const ta = instantUs(a.at);
      const tb = instantUs(b.at);
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });

  if (options.asJson) {
    for (const item of shown) yield* Console.log(JSON.stringify(item));
    return;
  }

  const lines = [
    pageDir,
    ...held.map(
      (h) =>
        `  session ${h.session}: ${h.path ?? "no transcript here"}; ${h.debug ? "debug log" : "no debug log"}`,
    ),
    ...rows.map((r) => `  ${messageLine(r)}`),
    "",
  ];
  let sent = focus?.[1];
  for (const item of shown) {
    const stamp = instantUs(item.at);
    if (item.source === "user" && item.message && focus === undefined) sent = stamp;
    const offset =
      sent !== undefined && stamp >= sent
        ? `+${(Number(stamp - sent) / 1_000_000).toFixed(1).padStart(6)}s`
        : "        ";
    const who =
      item.session &&
      (item.source === "session" ||
        item.source === "subagent" ||
        item.source === "module")
        ? `${item.source}:${item.session.slice(0, 8)}`
        : item.source;
    lines.push(
      `${localIso(stamp).slice(11, 23)} ${offset}  ${who.padEnd(17)} ${item.what}`,
    );
  }
  yield* Console.log(lines.join("\n"));
});

export const timelineCommand = Command.make(
  "timeline",
  {
    pages: Argument.Directory("pages", { mustExist: true }).pipe(
      Argument.variadic({ min: 1 }),
    ),
    message: Flag.String("message").pipe(
      Flag.optional,
      Flag.withDescription(
        "Keep one message's story, from its admission to its answer.",
      ),
    ),
    since: timeFlag("since", "Start at this timezone-qualified ISO time."),
    until: timeFlag(
      "until",
      "Stop before this timezone-qualified ISO time; defaults to now.",
    ),
    calls: Flag.Boolean("calls").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Add every tool call and the agent's words."),
    ),
    asJson: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print the entries as JSON lines."),
    ),
  },
  Effect.fn(function* ({ asJson, calls, message, pages, since, until }) {
    const pathService = yield* Path.Path;
    const cutoff = Option.isSome(until) ? until.value : instantUs(yield* localNowIso);
    for (const rawPage of pages) {
      const page = yield* canonicalPath(rawPage);
      if ((yield* statIfExists(pathService.join(page, EVENTS_FILE)))?.type !== "File")
        return yield* userError(`${page} holds no events.jsonl`);
      if (Option.isNone(message)) {
        yield* showTimeline(page, undefined, Option.getOrUndefined(since), cutoff, {
          calls,
          asJson,
        });
        continue;
      }
      const events = yield* readEvents(page);
      const target = events.find((e) => e.id === message.value);
      if (target === undefined)
        return yield* userError(`${page} has no event ${message.value}`);
      const admitted = instantUs(target.ts);
      const answer = events.find((e) => isAnswer(e) && e.responds === message.value);
      const answered =
        answer === undefined ? admitted + UNANSWERED_WINDOW_US : instantUs(answer.ts);
      yield* showTimeline(
        page,
        [message.value, admitted],
        admitted - MARGIN_US,
        answered + MARGIN_US,
        { calls, asJson },
      );
    }
  }),
).pipe(
  Command.withDescription(
    "A page's and its Claude Code sessions' records in one time-ordered timeline.",
  ),
);
