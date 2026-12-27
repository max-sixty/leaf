/**
 * Where the time from a user's comment to the agent's reply went, read from the page's
 * log and the harness's record of the session.
 *
 * A reply runs from the comment's admission to the reply's, both on the page server's
 * clock. `computePhases` splits that span into:
 *
 * - `busy`: where a turn was already running at the admission, the time until that turn's
 *   next tool result that leaves no call out, or until the turn ends. Where neither comes
 *   before the pickup, there is no `busy`;
 * - `delivery`: Leaf handing the comment over, until its `opened` pickup in the page's
 *   log. Where the agent ran tools before that pickup, as with Codex's queue, the harness
 *   had handed it a pointer to read. Delivery then ends at the end of `busy`, or at the
 *   first turn to start after the admission, and the tools are the agent's work;
 * - `tool`: from a tool call until every call out has returned or the turn ends;
 * - `idle`: between turns, once `busy` or `delivery` is over;
 * - `model`: the rest.
 *
 * `replyBreakdown` adds the phases up and gives Leaf's share: delivery, its commands and
 * its hooks. `otherToolsMs` leaves out both commands and hooks, `modelMs` leaves out only
 * hooks, and `idleMs` leaves out neither. So a command that runs while the model works
 * counts in both `leafMs` and `modelMs`, and the parts then add up to more than the reply.
 *
 * `pickupWait` names what ended the wait before the pickup.
 *
 * All three read records in one form (`claudeCodeRecords` makes them from Claude
 * Code's transcript files). The caller passes them in order of
 * `received_at`, since these three don't sort them. They read these `type`s and ignore any
 * other:
 *
 * - `assistant` and `user`, whose content holds `tool_use` and `tool_result` parts;
 * - `turn_start`, with the `origin` of the turn where the harness names one, and
 *   `turn_end`;
 * - `model_response`, where the harness reports that a response ended, with its
 *   `outputTokens`. Some harnesses report it only once the response's calls have returned;
 * - `request`, where the harness reports sending the model a request;
 * - `first_output`, where the harness reports a response's first output;
 * - `leaf_hook`, where the harness reports that one of Leaf's hooks ended, with its `ms`.
 */
import { DateTime, Effect, FileSystem, Option, Predicate } from "effect";
import { Flag } from "effect/cli";
import hooksJson from "../../../hooks/hooks.json";
import { NUDGE_OPENING } from "../../../server/agents/harnesses/types.ts";
import { shellQuote } from "../../../server/platform/util.ts";
import { parseJsonlObjects } from "../../../server/records/events.ts";
import {
  type ObservationInstant,
  observationTime,
  parseAwareInstant,
} from "../../../server/records/observations.ts";
import { userError } from "./cli.ts";

const CD_PREFIX = /^cd \S+ && /;
const SHOWN = 200;
const REQUEST_LINE = /^(\S+) \[DEBUG\] \[API REQUEST\] \S+ .*source=(\S+)/;
const FIRST_BYTE_LINE = /^(\S+) \[DEBUG\] \[API:timing\] first byte after (\d+)ms/;
const LEAF_HOOK_LINE =
  /^(\S+) \[DEBUG\] Hooks: (\S+) .*\(plugin leaf@[^)]*\) finished with status \d+ \((\d+)ms\)/;
export const LEAF_WAKE =
  hooksJson.hooks.Stop.flatMap((g) => g.hooks).find(
    (h): h is typeof h & { readonly rewakeSummary: string } => "rewakeSummary" in h,
  )?.rewakeSummary ?? "Leaf wake";

export const WAIT_CAUSES = [
  "working",
  "woken",
  "nudged",
  "prompted",
  "other",
  "started",
] as const;

const ORIGIN_CAUSES: Readonly<Record<string, (typeof WAIT_CAUSES)[number]>> = {
  leaf_wake: "woken",
  leaf_nudge: "nudged",
  human: "prompted",
};

export interface ContentPart {
  readonly type: string;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly input?: Readonly<Record<string, unknown>> | undefined;
  readonly tool_use_id?: string | undefined;
  readonly text?: string | undefined;
}

export interface PhaseRecord {
  readonly type: string;
  readonly received_at: string;
  readonly origin?: string | undefined;
  readonly outputTokens?: number | undefined;
  readonly event?: string | undefined;
  readonly ms?: number | undefined;
  readonly message?: { readonly content: ReadonlyArray<ContentPart> } | undefined;
}

type Span = readonly [since: number, until: number];
type RawPhase = readonly [string, number, number, ReadonlyArray<string>];

const OMITTED_SECONDS_RE = /^(\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2})([Zz]|[+-]\d{2}:\d{2})$/;

/** An optional flag holding a timezone-qualified ISO time (seconds optional). */
export const timeFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(`${description} (YYYY-MM-DDTHH:MM[:SS]±HH:MM)`),
    Flag.mapEffect((value) =>
      observationTime(value.replace(OMITTED_SECONDS_RE, "$1:00$2")).pipe(
        Effect.mapError((e) =>
          userError(`${e.message} (expected e.g. 2026-10-20T00:00:00-07:00)`, e),
        ),
      ),
    ),
    Flag.optional,
  );

export const readDir = (dir: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as Array<string>)),
  );

export const readText = (filePath: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => undefined)),
  );

export const readJsonObject = (filePath: string) =>
  readText(filePath).pipe(
    Effect.map((text) => {
      const parsed =
        text !== undefined ? Option.getOrUndefined(parseJsonOption(text)) : undefined;
      return Predicate.isObject(parsed) ? parsed : undefined;
    }),
  );

const parseJsonOption = Option.liftThrowable((text: string): unknown =>
  JSON.parse(text),
);

/** The instant of a recorded `ts`, which `readObservations` has already checked. */
export const instantUs = (ts: string) => Option.getOrThrow(parseAwareInstant(ts));

/** `instant` as an ISO time in this machine's timezone. */
export const localIso = (instant: ObservationInstant): string =>
  DateTime.formatIsoOffset(
    DateTime.setZone(
      DateTime.makeUnsafe(Number(instant / 1_000n)),
      DateTime.zoneMakeLocal(),
    ),
  );

export const instantS = (ts: string): number => Number(instantUs(ts)) / 1_000_000;

const callLabel = (part: ContentPart): string => {
  const args = part.input ?? {};
  if (typeof args["command"] === "string")
    return args["command"].replace(CD_PREFIX, "");
  if (part.name?.startsWith("mcp__leaf__") && Array.isArray(args["args"])) {
    return ["leaf", ...args["args"].map(String)].map(shellQuote).join(" ");
  }
  return part.name ?? "";
};

const partsOf = (r: PhaseRecord): ReadonlyArray<ContentPart> =>
  r.type === "assistant" || r.type === "user" ? (r.message?.content ?? []) : [];

const computePhases = (
  records: ReadonlyArray<PhaseRecord>,
  admitted: string,
  pickedUp: string,
  replied: string,
): Array<RawPhase> => {
  const start = instantS(admitted);
  let began = instantS(pickedUp);
  const end = instantS(replied);
  const timed = records
    .map((r) => [instantS(r.received_at), r] as const)
    .filter(([at]) => at <= end);

  const first = (after: number, until: number, ...kinds: ReadonlyArray<string>) =>
    timed.find(
      ([at, r]) =>
        at > after &&
        at <= until &&
        (kinds.includes(r.type) || partsOf(r).some((p) => kinds.includes(p.type))),
    )?.[0];

  const drained = (after: number, until: number): number => {
    const out = new Set<string>();
    for (const [at, r] of timed) {
      if (at > until) break;
      if (at > after && r.type === "turn_end") return at;
      if (r.type === "turn_start" || r.type === "turn_end") out.clear();
      for (const p of partsOf(r)) {
        if (p.type === "tool_use" && p.id !== undefined) out.add(p.id);
        else if (p.type === "tool_result" && p.tool_use_id !== undefined) {
          out.delete(p.tool_use_id);
          if (at > after && out.size === 0) return at;
        }
      }
    }
    return after;
  };

  const lastTurn = (until: number) =>
    timed.findLast(
      ([at, r]) => at <= until && (r.type === "turn_start" || r.type === "turn_end"),
    )?.[1].type;

  const phases: Array<RawPhase> = [];
  let boundary = start;
  let took: number | undefined;
  if (lastTurn(start) === "turn_start") {
    boundary = drained(start, began);
    if (boundary > start) phases.push(["busy", start, boundary, []]);
    took = boundary > start ? boundary : undefined;
  } else {
    took = first(start, began, "turn_start");
  }

  let idle = false;
  if (took !== undefined && first(took, began, "tool_use") !== undefined) {
    if (took > boundary) phases.push(["delivery", boundary, took, []]);
    began = took;
    idle = lastTurn(began) === "turn_end";
  } else {
    phases.push(["delivery", boundary, began, []]);
  }

  const out = new Map<string, string>();
  for (const [at, r] of timed) {
    if (at > began) continue;
    if (r.type === "turn_start" || r.type === "turn_end") out.clear();
    for (const p of partsOf(r)) {
      if (p.type === "tool_use" && p.id !== undefined) out.set(p.id, callLabel(p));
      else if (p.type === "tool_result" && p.tool_use_id !== undefined)
        out.delete(p.tool_use_id);
    }
  }

  let phase = idle ? "idle" : out.size > 0 ? "tool" : "model";
  let since = began;
  let pending = new Set(out.keys());
  let calls = [...out.values()];
  for (const [at, r] of timed) {
    if (at <= began) continue;
    if (r.type === "turn_end" && phase !== "idle") {
      phases.push([phase, since, at, phase === "tool" ? calls : []]);
      phase = "idle";
      since = at;
      pending = new Set();
    } else if (r.type === "turn_start" && phase === "idle") {
      phases.push(["idle", since, at, []]);
      phase = "model";
      since = at;
    }
    for (const p of partsOf(r)) {
      if (p.type === "tool_use" && p.id !== undefined) {
        if (phase !== "tool") {
          phases.push([phase, since, at, []]);
          phase = "tool";
          since = at;
          calls = [];
        }
        pending.add(p.id);
        calls.push(callLabel(p));
      } else if (
        p.type === "tool_result" &&
        p.tool_use_id !== undefined &&
        pending.has(p.tool_use_id)
      ) {
        pending.delete(p.tool_use_id);
        if (pending.size === 0) {
          phases.push(["tool", since, at, calls]);
          phase = "model";
          since = at;
        }
      }
    }
  }
  phases.push([phase, since, end, phase === "tool" ? calls : []]);
  return phases;
};

const formatPhases = (raw: ReadonlyArray<RawPhase>, start: number) =>
  raw.map(([phase, since, until, calls]) => ({
    phase,
    startMs: Math.round((since - start) * 1000),
    ms: Math.round((until - since) * 1000),
    ...(phase === "tool" ? { calls: calls.map((c) => c.slice(0, SHOWN)) } : {}),
  }));

const commandSpans = (
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  start: number,
  end: number,
): Array<Span> =>
  commands.flatMap((c) => {
    if (typeof c["started"] !== "string" || typeof c["ts"] !== "string") return [];
    const began = instantS(c["started"]);
    return began >= start && began < end
      ? [[began, Math.min(instantS(c["ts"]), end)] as const]
      : [];
  });

const covered = (spans: ReadonlyArray<Span>): number => {
  let total = 0;
  let reached = Number.NEGATIVE_INFINITY;
  for (const [since, until] of [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (until > reached) {
      total += until - Math.max(since, reached);
      reached = until;
    }
  }
  return total;
};

const uncovered = (since: number, until: number, by: ReadonlyArray<Span>): number =>
  until -
  since -
  covered(
    by.flatMap(([a, b]) =>
      a < until && b > since ? [[Math.max(a, since), Math.min(b, until)] as const] : [],
    ),
  );

export const leafCommandsMs = (
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  since: string,
  replied: string,
): number =>
  Math.round(
    covered(commandSpans(commands, instantS(since), instantS(replied))) * 1000,
  );

export const replyBreakdown = (
  records: ReadonlyArray<PhaseRecord>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  admitted: string,
  pickedUp: string,
  replied: string,
) => {
  const phases = computePhases(records, admitted, pickedUp, replied);
  const ms = (s: number) => Math.round(s * 1000);
  const times = (kind: string) =>
    records
      .filter((r) => r.type === kind)
      .map((r) => instantS(r.received_at))
      .sort((a, b) => a - b);
  const requests = times("request");
  const outputs = times("first_output");
  const tokens = new Map(
    records
      .filter((r) => r.type === "model_response")
      .map((r) => [instantS(r.received_at), r.outputTokens] as const),
  );
  const ends = [...tokens.keys()].sort((a, b) => a - b);
  const total = (...kinds: ReadonlyArray<string>) =>
    ms(phases.reduce((acc, [p, s, u]) => (kinds.includes(p) ? acc + (u - s) : acc), 0));

  const admittedS = instantS(admitted);
  const repliedS = instantS(replied);
  const took = phases.find(([p]) => p === "busy")?.[2] ?? admittedS;
  const spans = commandSpans(commands, took, repliedS);
  const hooks: Array<Span> = records.flatMap((r) => {
    if (r.type !== "leaf_hook" || typeof r.ms !== "number") return [];
    const end = instantS(r.received_at);
    return end >= took && end <= repliedS ? [[end - r.ms / 1000, end] as const] : [];
  });
  const free = (s: number, u: number) => uncovered(s, u, hooks);

  let harness = 0;
  let wait = 0;
  let generation = 0;
  let unsplit = 0;
  const modelCalls: Array<{
    ms: number;
    harnessMs?: number;
    waitMs?: number;
    generationMs?: number;
    outputTokens?: number;
    calls: Array<string>;
  }> = [];
  let response: number | undefined;

  for (const [phase, since, until, calls] of phases) {
    if (phase === "model") {
      const ended = ends.find((at) => at >= until);
      let call = modelCalls.at(-1);
      if (call !== undefined && ended !== undefined && ended === response) {
        const span = free(since, until);
        if (call.generationMs !== undefined) {
          call.generationMs += ms(span);
          generation += span;
        } else {
          unsplit += span;
        }
      } else {
        call = { ms: 0, calls: [] };
        const sent = requests.find((at) => at > since && at <= until);
        const start = sent ?? since;
        const first = outputs.find((at) => at > start && at <= until);
        if (sent !== undefined) {
          const span = free(since, sent);
          call.harnessMs = ms(span);
          harness += span;
        }
        if (first === undefined) {
          unsplit += free(start, until);
        } else {
          const w = free(start, first);
          const g = free(first, until);
          call.waitMs = ms(w);
          call.generationMs = ms(g);
          wait += w;
          generation += g;
        }
        const outTokens = ended !== undefined ? tokens.get(ended) : undefined;
        if (outTokens !== undefined) call.outputTokens = outTokens;
        modelCalls.push(call);
      }
      call.ms += ms(until - since);
      response = ended;
    } else if (phase === "tool" && modelCalls.length > 0) {
      modelCalls.at(-1)!.calls.push(...calls.map((c) => c.slice(0, SHOWN)));
    }
  }

  const delivering: Array<Span> = phases
    .filter(([p]) => p === "delivery")
    .map(([, s, u]) => [s, u]);
  const spansAndHooks = [...spans, ...hooks];
  const otherTools = phases.reduce(
    (acc, [p, s, u]) => (p === "tool" ? acc + uncovered(s, u, spansAndHooks) : acc),
    0,
  );
  const leaf = covered([...spansAndHooks, ...delivering]);
  const produced = modelCalls
    .map((c) => c.outputTokens)
    .filter((v): v is number => v !== undefined);
  return {
    wholeMs: ms(repliedS - admittedS),
    leafMs: ms(leaf),
    busyMs: total("busy"),
    deliveryMs: total("delivery"),
    leafCommandsMs: ms(covered(spans)),
    leafHooksMs: ms(leaf - covered([...spans, ...delivering])),
    harnessMs: ms(harness),
    modelMs: ms(wait + generation + unsplit),
    waitMs: ms(wait),
    generationMs: ms(generation),
    otherToolsMs: ms(otherTools),
    idleMs: total("idle"),
    outputTokens: produced.length > 0 ? produced.reduce((a, b) => a + b, 0) : null,
    modelCalls,
    phases: formatPhases(phases, admittedS),
  };
};

export const pickupWait = (
  records: ReadonlyArray<PhaseRecord>,
  admitted: string,
  pickedUp: string,
) => {
  const start = instantS(admitted);
  const end = instantS(pickedUp);
  const timed = records.map((r) => [instantS(r.received_at), r] as const);
  const turns = timed.filter(
    ([, r]) => r.type === "turn_start" || r.type === "turn_end",
  );
  const missed = turns.filter(
    ([at, r]) => at > start && at < end && r.type === "turn_end",
  ).length;
  const took = turns.findLast(([at]) => at <= end)?.[1];
  const running = turns.findLast(([at]) => at <= start)?.[1];
  const base = { ms: Math.round((end - start) * 1000), missedTurns: missed };

  if (timed.length === 0 || timed[0]![0] > start)
    return { ...base, cause: "started" as const };
  if (running?.type === "turn_start" && missed === 0) {
    const out = new Map<string, string>();
    const calls: Array<string> = [];
    for (const [at, r] of timed) {
      if (at > end) continue;
      for (const p of partsOf(r)) {
        if (p.type === "tool_use" && p.id !== undefined)
          out.set(p.id, callLabel(p).slice(0, SHOWN));
        else if (
          p.type === "tool_result" &&
          p.tool_use_id !== undefined &&
          out.has(p.tool_use_id)
        ) {
          const label = out.get(p.tool_use_id)!;
          out.delete(p.tool_use_id);
          if (at >= start) calls.push(label);
        }
      }
    }
    calls.push(...out.values());
    return { ...base, cause: "working" as const, calls };
  }
  const origin = took?.type === "turn_start" ? (took.origin ?? null) : null;
  const cause =
    (origin !== null ? ORIGIN_CAUSES[origin] : undefined) ?? ("other" as const);
  return { ...base, cause, origin };
};

export const transcriptRecords = Effect.fn("logs.transcriptRecords")(function* (
  filePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs
    .readFile(filePath)
    .pipe(Effect.orElseSucceed(() => new Uint8Array(0)));
  const lastNl = raw.lastIndexOf(0x0a);
  return lastNl === -1
    ? []
    : parseJsonlObjects(raw.subarray(0, lastNl)).map(({ record }) => record);
});

const isContentPart = (value: unknown): value is ContentPart =>
  Predicate.isObject(value) && typeof value["type"] === "string";

/** Whether a Claude Code transcript record ends a turn. */
export const endsTurn = (record: Readonly<Record<string, unknown>>): boolean =>
  record["subtype"] === "turn_duration" || "interruptedMessageId" in record;

export const claudeCodeRecords = (
  native: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Array<PhaseRecord> => {
  const records: Array<PhaseRecord> = [];
  const responses = new Map<string, PhaseRecord>();
  for (const record of native) {
    const at = record["timestamp"];
    if (typeof at !== "string") continue;
    if (endsTurn(record)) {
      records.push({ type: "turn_end", received_at: at });
    }
    const type = record["type"];
    const message = record["message"];
    if ((type !== "user" && type !== "assistant") || !Predicate.isObject(message))
      continue;
    const rawContent = message["content"];
    const content: ReadonlyArray<ContentPart> =
      typeof rawContent === "string"
        ? [{ type: "text", text: rawContent }]
        : Array.isArray(rawContent)
          ? rawContent.filter(isContentPart)
          : [];
    if ("turnPosition" in record && !record["isCompactSummary"]) {
      const text = content.map((p) => p.text ?? "").join("");
      const origin = text.includes(`<summary>${LEAF_WAKE}</summary>`)
        ? "leaf_wake"
        : text.includes(NUDGE_OPENING)
          ? "leaf_nudge"
          : typeof record["turnOrigin"] === "string" && record["turnOrigin"]
            ? record["turnOrigin"]
            : undefined;
      records.push({
        type: "turn_start",
        received_at: at,
        ...(origin !== undefined ? { origin } : {}),
      });
    }
    records.push({ type, message: { content }, received_at: at });
    if (type === "assistant" && typeof message["id"] === "string") {
      const usage = message["usage"];
      const outputTokens =
        Predicate.isObject(usage) && typeof usage["output_tokens"] === "number"
          ? usage["output_tokens"]
          : undefined;
      responses.set(message["id"], {
        type: "model_response",
        received_at: at,
        ...(outputTokens !== undefined ? { outputTokens } : {}),
      });
    }
  }
  return [...records, ...responses.values()].sort(
    (a, b) => instantS(a.received_at) - instantS(b.received_at),
  );
};

export const claudeCodeDebugRecords = (log: string): Array<PhaseRecord> => {
  const records: Array<PhaseRecord> = [];
  const sent: Array<number> = [];
  for (const line of log.split(/\r?\n/)) {
    const req = REQUEST_LINE.exec(line);
    if (req !== null) {
      if (req[2] === "repl_main_thread") {
        sent.push(instantS(req[1]!));
        records.push({ type: "request", received_at: req[1]! });
      }
      continue;
    }
    const first = FIRST_BYTE_LINE.exec(line);
    if (first !== null) {
      const asked = instantS(first[1]!) - Number(first[2]!) / 1000;
      if (sent.some((at) => Math.abs(at - asked) <= 0.02)) {
        records.push({ type: "first_output", received_at: first[1]! });
      }
      continue;
    }
    const hook = LEAF_HOOK_LINE.exec(line);
    if (hook !== null) {
      records.push({
        type: "leaf_hook",
        event: hook[2]!,
        ms: Number(hook[3]!),
        received_at: hook[1]!,
      });
    }
  }
  return records;
};
