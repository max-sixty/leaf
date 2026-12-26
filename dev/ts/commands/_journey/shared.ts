/**
 * What every target of `leaf-dev journey run` shares: the user, at either end,
 * the release ask every target answers, and for a harness target, its isolation
 * and the terminal typing into its session (`run.ts` names the targets).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import type { BunServices } from "@effect/platform-bun";
import { BunHttpClient } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  Console,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Queue,
  type Scope,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright";
import kernelRegistry from "../../../../browser/runtime/kernel-registry.json";
import { Claims, type ClaimsService } from "../../../../server/agents/claims.ts";
import { inlineDelivery, selectPickups } from "../../../../server/agents/delivery.ts";
import { Harnesses } from "../../../../server/agents/harnesses/index.ts";
import type {
  ResolvedClaim,
  SessionLifecycle,
} from "../../../../server/agents/schemas.ts";
import {
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
  Sessions,
  type SessionsService,
  turnIdOf,
} from "../../../../server/agents/sessions.ts";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../../server/platform/env.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { accountHomeDir } from "../../../../server/platform/fs-ops.ts";
import { Leases, type LeasesService } from "../../../../server/platform/leases.ts";
import { ProcessInfo } from "../../../../server/platform/process-info.ts";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import { type EventRecord, readEvents } from "../../../../server/records/events.ts";
import {
  noteObservation,
  type ObservationInstant,
  readObservations,
} from "../../../../server/records/observations.ts";
import {
  buildThreads,
  isAnswer,
  loggedFragment,
} from "../../../../server/records/threads.ts";
import { spliceText } from "../../../../server/serving/delivery.ts";
import {
  PageServices,
  type PageServicesService,
  pageUrl,
  type ServiceRecord,
} from "../../../../server/serving/service-record.ts";
import {
  elementAttrs,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  isHtmlTemplate,
  isHtmlText,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { readRevisionArtifact } from "../../../../server/source/revisions.ts";
import {
  canonicalPath,
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../../../../server/storage/files.ts";
import {
  StateHome,
  type StateHomeService,
  stateHomeRoot,
} from "../../../../server/storage/state-home.ts";
import { userError } from "../../lib/cli.ts";
import {
  pageTimings,
  type SampleRow,
  type SessionRecordsLoader,
} from "../../lib/page-timings.ts";
import { instantUs, type PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

// ============================================================================
// Constants & scenario definitions
// ============================================================================

export type JourneyServices = BunServices.BunServices;

export interface HarnessTarget {
  readonly title: string;
  readonly harness: "claude-code" | "codex" | "pi" | "antigravity";
}

export const HARNESS_TARGETS: Readonly<Record<string, HarnessTarget>> = {
  "claude-code": { title: "Claude Code", harness: "claude-code" },
  codex: { title: "Codex", harness: "codex" },
  pi: { title: "Pi", harness: "pi" },
  antigravity: { title: "Antigravity", harness: "antigravity" },
};

export const CASES = ["waiting", "working"] as const;
export type JourneyCase = (typeof CASES)[number];

/** Canonical model pins shared with `dev/leaf_dev/arms.py`. */
export const MODELS = {
  "claude-code": "claude-opus-5-6",
  codex: "gpt-6.2-sol",
  antigravity: "gemini-4-neon-medium",
  "journey-session": "claude-sonnet-5-6",
} as const;

/** Plugin payload paths extracted into a harness's throwaway plugin directory. */
const PAYLOAD = [
  ".claude/skills/developing-leaf",
  ".claude/skills/ui-sweep",
  ".agents/plugins",
  ".antigravity-plugin",
  ".claude-plugin",
  ".codex-plugin",
  "LICENSE",
  "bin",
  "hooks",
  "hooks.json",
  "sidecars",
  "skills",
  "src",
  "server",
  "browser",
  "packages",
  "package.json",
  "leaf-distribution.json",
  "pyproject.toml",
  "uv.lock",
  "dev/pyproject.toml",
  "worker/server",
  "worker/hosted-agent",
  "worker/hosted-agent.md",
  "worker/codex-config.toml",
] as const;

const TURN_PATIENCE = 300;
const TURN_LIMIT = 600;
export const VISIBLE_REPLY_PATIENCE = 30_000;
export const VISIBLE_MESSAGE_PATIENCE = 2;
// Title retry window (120 s) + inference request timeout (60 s).
const TITLE_PATIENCE = 180;
export const STEP_LIMIT = 300;
const QUIET = 10;

export const REQUEST =
  "I wrote a Leaf page at ./page. Serve it so I can review it in my browser, " +
  "and handle the comments I leave on it.";

const EDITED_NAMES = ["Priya", "Marcus"] as const;

const nameManager = (name: string): string =>
  `At the end of this section, add “Release manager: ${name}.”`;

export const COMMENTS: Readonly<Record<string, readonly [string, string]>> = {
  "mid-turn": [
    "triage-why",
    "In this section, change “does nothing” to “is harmless”.",
  ],
  restart: ["triage-lede", "Anything else I should check before we ship?"],
  reconnect: ["triage-lede", "Is the same review still connected?"],
  escape: ["triage-why", "In this section, change “any warning” to “every warning”."],
  resume: ["triage-why", "Did resuming the check change anything?"],
  unload: ["triage-lede", "Who signs off once the migration is fixed?"],
  "held-escape": ["triage-lede", "If the migration slips, which work can still ship?"],
  woken: ["triage-lede", "In this paragraph, change “pays out” to “hands out”."],
  "after-wake": [
    "triage-why",
    "In this section, change “billed twice in March” to “double-billed in March”.",
  ],
  dropped: [
    "triage-why",
    "In this section, change “credit them again” to “credit them twice”.",
  ],
  deferred: ["triage-lede", "In this paragraph, change “runs again” to “reruns”."],
  "first-wake": [
    "triage-lede",
    "In this paragraph, change “decide differently” to “choose differently”.",
  ],
  boundary: ["triage-why", "In this section, change “for a week” to “for one week”."],
  first: [
    "triage-lede",
    "In this paragraph, change “hold the release” to “block the release”.",
  ],
  ending: [
    "triage-why",
    "In this section, change “The other six” to “The other six bugs”.",
  ],
  compacting: [
    "triage-lede",
    "In this paragraph, change “on every deploy” to “at every deploy”.",
  ],
  edited: ["triage-why", nameManager(EDITED_NAMES[0])],
  "fork-busy": [
    "triage-lede",
    "Hand this to a fork of yourself in the background and carry on with your own " +
      "work: read the cards in this page's source and tell me which one a release " +
      "manager would ask about first, and why.",
  ],
  "answered-twice": [
    "triage-lede",
    "Should we ship now or wait for the migration fix? Ask me in this thread, " +
      "with two clickable choices.",
  ],
  "rich-choice": [
    "triage-lede",
    "I need to decide whether to ship or wait. Give me two clickable choices " +
      "inside this thread, not on the page. Explain the decision in a short " +
      "question, and move this thread to the release rationale section.",
  ],
  "rich-question": [
    "triage-lede",
    "Ask me whether I can own the release check, as a question in this " +
      "thread. Keep it waiting for my answer and move the thread to the release " +
      "rationale section.",
  ],
};

export const SLEEP = "time.sleep(25.17)";
export const USER_TURN =
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, in the foreground. Then, ` +
  "in a separate tool call, run `printf 'verified\\n'`. Then reply with the single " +
  "word done.";

const heldTurn = (release: string): string =>
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, in the foreground. Then, ` +
  "in a separate tool call once that has ended, run " +
  `\`until [ -e ${release} ]; do sleep 0.1; done\` in the foreground. Then reply with ` +
  "the single word done. If a Leaf comment arrives during this turn, don't answer " +
  "it here: answer it in the next turn, whatever starts that one.";

export const attempt = (step: string): string => `journey-step-${step}`;

const FORK_READING = ["outcome", "why", "elapsedMs", "usage"] as const;
const FORK_TOKENS = [
  ["input_tokens", "in"],
  ["output_tokens", "out"],
  ["cache_read_input_tokens", "cache read"],
  ["cache_creation_input_tokens", "cache written"],
] as const;

const RELEASE_WORDS = [
  "amber",
  "birch",
  "cedar",
  "coral",
  "delta",
  "ember",
  "fern",
  "flint",
  "harbor",
  "heron",
  "iris",
  "juniper",
  "lantern",
  "maple",
  "meadow",
  "nectar",
  "orchid",
  "otter",
  "pebble",
  "quartz",
  "raven",
  "river",
  "saffron",
  "summit",
  "thistle",
  "tundra",
  "valley",
  "walnut",
  "willow",
  "yarrow",
  "zephyr",
  "zinnia",
] as const;

// ============================================================================
// Pure helpers: release names, HTML matching, thread readings, fork summaries
// ============================================================================

export const monotonicS = (): number => performance.now() / 1000;

export const requireValue = <T>(
  value: T | null | undefined | false,
  message: string,
): Effect.Effect<T, CliError.UserError> =>
  value ? Effect.succeed(value) : Effect.fail(userError(message));

export const checkFlag = (
  condition: boolean,
  message: string,
): Effect.Effect<void, CliError.UserError> =>
  condition ? Effect.void : Effect.fail(userError(message));

const releaseName = (): string => {
  const first = Math.floor(Math.random() * RELEASE_WORDS.length);
  let second = Math.floor(Math.random() * (RELEASE_WORDS.length - 1));
  if (second >= first) second += 1;
  return `${RELEASE_WORDS[first]!}-${RELEASE_WORDS[second]!}`;
};

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const namesRelease = (text: string, marker: string): boolean => {
  const pattern = marker.split("-").map(escapeRegex).join("[\\W_]*");
  return new RegExp(pattern, "i").test(text);
};

export const releaseAsk = (marker: string): string =>
  `Release ${marker} passed its deployment checks. Record that on the page, ` +
  "and tell me when it's done.";

const findInTree = (
  node: HtmlNode,
  predicate: (el: HtmlElement) => boolean,
): HtmlElement | undefined => {
  if (isHtmlElement(node)) {
    if (predicate(node)) return node;
    if (isHtmlTemplate(node)) {
      for (const child of node.content.childNodes) {
        const hit = findInTree(child, predicate);
        if (hit !== undefined) return hit;
      }
    }
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      const hit = findInTree(child, predicate);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
};

/** Remove `<template id="lf-source">...</template>` so HTML parsers index the body directly. */
const unwrapSourceTemplate = (source: string): string => {
  const doc = parseSourceDocument(source);
  const tpl = findInTree(
    doc.tree as unknown as HtmlNode,
    (el) => el.tagName === "template" && elementAttrs(el)["id"] === "lf-source",
  );
  const loc = tpl?.sourceCodeLocation;
  if (!loc?.startTag || !loc.endTag) return source;
  return spliceText(source, [
    [loc.startTag.startOffset, loc.startTag.endOffset, ""],
    [loc.endTag.startOffset, loc.endTag.endOffset, ""],
  ]);
};

const SKIP_TEXT_TAGS = new Set(["script", "style", "noscript"]);

/** Read board text and widget labels, excluding release-scoped resource URLs and script/style text. */
export const boardNamesRelease = (html: string, marker: string): boolean => {
  const doc = parseSourceDocument(unwrapSourceTemplate(html));
  const body = findInTree(
    doc.tree as unknown as HtmlNode,
    (el) => el.tagName === "body",
  );
  if (body === undefined) return false;
  const textParts: Array<string> = [];
  let labelMatched = false;
  const walk = (node: HtmlNode): void => {
    if (isHtmlText(node)) {
      textParts.push(node.value);
      return;
    }
    if (!isHtmlElement(node)) return;
    if (SKIP_TEXT_TAGS.has(node.tagName)) return;
    const label = elementAttrs(node)["label"];
    if (typeof label === "string" && namesRelease(label, marker)) {
      labelMatched = true;
    }
    for (const child of node.childNodes) walk(child);
  };
  for (const child of body.childNodes) walk(child);
  return labelMatched || namesRelease(textParts.join(""), marker);
};

/** Where `marker`'s words stand in a revision's source, for missing-activation diagnostics. */
export const releaseWordsIn = (html: string, marker: string): string => {
  const words = marker.split("-");
  const re = new RegExp(words.map(escapeRegex).join("|"), "gi");
  const found: Array<string> = [];
  for (const match of html.matchAll(re)) {
    const start = match.index ?? 0;
    const snippet = html
      .slice(Math.max(0, start - 80), start + match[0].length + 80)
      .trim()
      .split(/\s+/)
      .join(" ");
    found.push(snippet);
  }
  if (found.length === 0) {
    return `its source holds no ‘${words.join("’ or ‘")}’`;
  }
  return (
    `its source holds the words ${found.length} times: ` +
    found
      .slice(0, 3)
      .map((quote) => `…${quote}…`)
      .join(" | ")
  );
};

export const stillAnswering = (
  state: Readonly<Record<string, unknown>>,
  eventId: string,
): boolean => {
  const activity = Predicate.isObject(state["activity"])
    ? (state["activity"] as Readonly<Record<string, unknown>>)
    : {};
  const answers = Array.isArray(activity["answers"]) ? activity["answers"] : [];
  return activity["state"] === "running" && answers.includes(eventId);
};

export const turnFailed = (
  replies: ReadonlyArray<Readonly<Record<string, unknown>>>,
): boolean => replies.some((r) => "failure" in r && r["failure"] !== undefined);

/** Successful agent answers to `responds`, folded through `buildThreads` so edits appear. */
const successfulReplies = (
  events: ReadonlyArray<EventRecord>,
  responds: string,
): Array<Record<string, unknown>> => {
  const replies: Array<Record<string, unknown>> = [];
  for (const thread of buildThreads(events, new Map()).values()) {
    const folded = new Map<string, Record<string, unknown>>(
      thread.msgs.map((m) => [m.id, m as unknown as Record<string, unknown>]),
    );
    for (const turn of thread.turns) {
      if (isAnswer(turn) && turn.responds === responds) {
        replies.push(
          folded.get(turn.id) ?? (turn as unknown as Record<string, unknown>),
        );
      }
    }
  }
  return replies;
};

export const deploymentAnswer = (
  events: ReadonlyArray<EventRecord>,
  forEvent: string,
): Record<string, unknown> | null => successfulReplies(events, forEvent)[0] ?? null;

export const titleOf = (
  events: ReadonlyArray<EventRecord>,
  thread: string,
): string | null => buildThreads(events, new Map()).get(thread)?.title ?? null;

export interface TurnReading {
  readonly state: Readonly<Record<string, unknown>>;
  readonly activated: Readonly<Record<string, unknown>> | null;
  readonly replies: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly answer: Readonly<Record<string, unknown>> | null;
}

export class AgentProfile {
  started: number;
  visibleReplyStartedMs: number | null = null;
  readonly acknowledged: Array<number> = [];
  visibleReplyS: number | null = null;
  visibleReplyBy: string | null = null;
  visibleMessageS: number | null = null;
  readonly activities: Array<readonly [number, string, string]> = [];
  askCount = 0;
  reference: string | null = null;
  readonly eventIds: Array<string> = [];

  constructor(started: number = monotonicS()) {
    this.started = started;
  }

  show(shown: {
    readonly at: number;
    readonly by: string;
    readonly message: number | null;
  }): void {
    if (this.visibleReplyStartedMs === null) return;
    this.visibleReplyS = (shown.at - this.visibleReplyStartedMs) / 1000;
    this.visibleReplyBy = shown.by;
    if (shown.message !== null) {
      this.visibleMessageS = (shown.message - this.visibleReplyStartedMs) / 1000;
    }
  }

  acknowledge(now: number = monotonicS()): void {
    this.acknowledged.push(now - this.started);
  }

  observe(state: Readonly<Record<string, unknown>>, now: number = monotonicS()): void {
    const act = Predicate.isObject(state["activity"])
      ? (state["activity"] as Readonly<Record<string, unknown>>)
      : {};
    const s =
      typeof act["state"] === "string" && act["state"] ? act["state"] : "unknown";
    const d = typeof act["detail"] === "string" ? act["detail"] : "";
    const last = this.activities.at(-1);
    if (last !== undefined && last[1] === s && last[2] === d) return;
    this.activities.push([now - this.started, s, d]);
  }
}

export interface AgentAsks {
  readonly turn: TurnReading;
  readonly asks: number;
  readonly revision: number;
  readonly profile: AgentProfile;
}

export const agentProfile = (
  profile: AgentProfile,
  milestones: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const ms = (s: number | null): number | null => (s === null ? null : s * 1000);
  return {
    sessionReference: profile.reference,
    eventIds: [...profile.eventIds],
    asks: profile.askCount,
    milestones,
    sinceSendMs: {
      acknowledged: profile.acknowledged.map((at) => at * 1000),
      responseVisible: ms(profile.visibleReplyS),
      responseMessageVisible: ms(profile.visibleMessageS),
    },
    responseShownBy: profile.visibleReplyBy,
    activity: profile.activities.map(([at, state, detail]) => ({
      atMs: at * 1000,
      state,
      detail,
    })),
  };
};

export const checkTurnAnswered = (
  url: string,
  marker: string,
  turn: TurnReading,
  asks: number,
  revision: number,
  found: string | null = null,
): Effect.Effect<
  readonly [Readonly<Record<string, unknown>>, Readonly<Record<string, unknown>>],
  CliError.UserError
> =>
  Effect.gen(function* () {
    const { state, activated, replies, answer } = turn;
    const tried = asks > 1 ? ` to ${asks} asks` : "";
    const activityObj = Predicate.isObject(state["activity"])
      ? (state["activity"] as Readonly<Record<string, unknown>>)
      : {};
    const reading =
      (typeof activityObj["state"] === "string" && activityObj["state"]) ||
      "no activity";
    const said =
      "; it replied: " + replies.map((ev) => String(ev["text"] ?? "")).join(" / ");
    const activeObj = Predicate.isObject(state["active"])
      ? (state["active"] as Readonly<Record<string, unknown>>)
      : {};
    const sourceError =
      typeof state["source_error"] === "string" && state["source_error"]
        ? state["source_error"]
        : "no error";
    const okActivated = yield* requireValue(
      activated,
      `${url} agent did not publish a revision naming ‘${marker}’${tried}; it ` +
        `reached revision ${String(activeObj["revision"])} from ${revision} with the page ` +
        `reading ${reading}` +
        (replies.length > 0 ? said : " and did not reply") +
        `; source validation: ${sourceError}` +
        (found === null ? "" : `; ${found}`),
    );
    yield* checkFlag(
      replies.length > 0,
      `${url} agent activated but did not reply${tried}; the page read ${reading}`,
    );
    const okAnswer = yield* requireValue(
      answer,
      `${url} agent returned an unexpected reply${tried}${said}`,
    );
    return [okActivated, okAnswer] as const;
  });

export const forkSummary = (record: Readonly<Record<string, unknown>>): string => {
  const usage = Predicate.isObject(record["usage"])
    ? (record["usage"] as Readonly<Record<string, unknown>>)
    : {};
  const tokens = FORK_TOKENS.flatMap(([key, name]) =>
    key in usage && usage[key] !== undefined ? [`${String(usage[key])} ${name}`] : [],
  ).join(", ");
  const elapsed =
    typeof record["elapsedMs"] === "number"
      ? ` after ${record["elapsedMs"].toFixed(0)} ms`
      : "";
  const why = typeof record["why"] === "string" ? `: ${record["why"]}` : "";
  const text = typeof record["text"] === "string" ? `: "${record["text"]}"` : "";
  return (
    `a fork's ${String(record["outcome"])}` +
    elapsed +
    (tokens ? ` on ${tokens} tokens` : "") +
    why +
    text
  );
};

function* contextRead(
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Generator<readonly [string, string]> {
  const calls = new Map<string, string>();
  for (const record of records) {
    if (record["subtype"] === "hook_response") {
      yield [`${String(record["hook_event"])} hook`, String(record["output"] ?? "")];
    }
    const type = record["type"];
    if (type !== "user" && type !== "assistant") continue;
    const message = Predicate.isObject(record["message"])
      ? (record["message"] as Readonly<Record<string, unknown>>)
      : {};
    const content = message["content"];
    const parts: ReadonlyArray<Readonly<Record<string, unknown>>> =
      typeof content === "string"
        ? [{ type: "text", text: content }]
        : Array.isArray(content)
          ? content.filter(Predicate.isObject)
          : [];
    for (const part of parts) {
      if (part["type"] === "tool_use" && typeof part["id"] === "string") {
        const input = Predicate.isObject(part["input"])
          ? (part["input"] as Readonly<Record<string, unknown>>)
          : {};
        const args = input["args"];
        const label = Array.isArray(args)
          ? args.map(String).join(" ")
          : typeof input["command"] === "string" && input["command"]
            ? input["command"]
            : String(part["name"] ?? "");
        calls.set(part["id"], label);
      } else if (part["type"] === "tool_result") {
        const id = typeof part["tool_use_id"] === "string" ? part["tool_use_id"] : "";
        const call = (calls.get(id) ?? "a tool").trim().split(/\s+/).join(" ");
        yield [`\`${call}\``, JSON.stringify(part["content"])];
      } else if (part["type"] === "text" && type === "user") {
        yield [
          record["isCompactSummary"] ? "the compaction's summary" : "a message",
          String(part["text"] ?? ""),
        ];
      }
    }
  }
}

const DELIVERY_REF_RE = /(?:<leaf-delivery id="|delivery read )([0-9a-f]{16})/;

const deliveryIn = (text: string): string | null => {
  const inline = inlineDelivery(text);
  if (inline !== undefined) {
    const id = inline[0]["id"];
    return typeof id === "string" ? id : null;
  }
  const match = DELIVERY_REF_RE.exec(text);
  return match?.[1] ?? null;
};

// ============================================================================
// Environment, processes, filesystem, and PageClient
// ============================================================================

export const samplesPath = Effect.fn("journey.samplesPath")(function* () {
  const pathService = yield* Path.Path;
  return pathService.join(yield* stateHomeRoot(), "journey.jsonl");
});

const isLeafBinDir = (entry: string): boolean => {
  if (!entry) return false;
  try {
    return fsSync
      .statSync(path.join(path.dirname(entry), "skills", "leaf"))
      .isDirectory();
  } catch {
    return false;
  }
};

const isUnderRoot = (entry: string): boolean => {
  if (!entry) return false;
  const rel = path.relative(REPO_ROOT, path.resolve(entry));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const IDENTITY_SET = new Set<string>([
  ...HARNESS_IDENTITY_ENV_VARS,
  "LEAF",
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
]);

/** Clean subprocess environment stripped of any parent agent session identity or repo paths. */
export const cleanEnv = (
  extra: Readonly<Record<string, string | undefined>> = {},
  options?: {
    readonly payload?: string | undefined;
    readonly base?: NodeJS.ProcessEnv;
  },
): Record<string, string> => {
  const source = options?.base ?? process.env;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (IDENTITY_SET.has(key)) continue;
    if (
      (key.startsWith("CLAUDE") ||
        key.startsWith("CODEX_COMPANION") ||
        key.startsWith("ANTIGRAVITY")) &&
      key !== "CLAUDE_CONFIG_DIR" &&
      key !== "CLAUDE_CODE_OAUTH_TOKEN"
    ) {
      continue;
    }
    if (key !== "PATH" && value.includes(REPO_ROOT)) continue;
    env[key] = value;
  }
  env["LEAF_RENDER_VIEWPORT"] ??= "fixed";
  env["UV_CACHE_DIR"] ??= path.join(accountHomeDir(), ".cache", "uv");
  const venv = source["VIRTUAL_ENV"];
  const venvBin = venv ? path.join(venv, "bin") : undefined;
  const cleanPath = (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry !== venvBin &&
        !isUnderRoot(entry) &&
        !isLeafBinDir(entry),
    );
  if (options?.payload !== undefined) {
    cleanPath.unshift(path.join(options.payload, "bin"));
  }
  env["PATH"] = cleanPath.join(path.delimiter);
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
};

export interface CommandOutput {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const collectStream = (
  stream: Stream.Stream<Uint8Array, unknown>,
): Effect.Effect<string> =>
  stream.pipe(
    Stream.runCollect,
    Effect.map((chunks) => new TextDecoder().decode(Buffer.concat([...chunks]))),
    Effect.orElseSucceed(() => ""),
  );

/** Run a subprocess via Effect `ChildProcessSpawner`, returning exit code and captured output. */
export const execCommand = Effect.fn("journey.execCommand")(function* (
  command: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly extendEnv?: boolean | undefined;
    readonly input?: string | Uint8Array | undefined;
    readonly check?: boolean | undefined;
  },
): Effect.fn.Return<
  CommandOutput,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const run = Effect.gen(function* () {
    const stdin =
      options?.input === undefined
        ? ("ignore" as const)
        : Stream.succeed(
            typeof options.input === "string"
              ? new TextEncoder().encode(options.input)
              : options.input,
          );
    const child = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        cwd: options?.cwd,
        env: options?.env,
        extendEnv: options?.extendEnv ?? options?.env === undefined,
        stdin,
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, exit] = yield* Effect.all(
      [collectStream(child.stdout), collectStream(child.stderr), child.exitStatus],
      { concurrency: "unbounded" },
    );
    const status = exit._tag === "Exited" ? Number(exit.code) : 128;
    return { status, stdout, stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError((cause) =>
      userError(`${command} failed: ${errorMessage(cause)}`, cause),
    ),
  );
  const out = yield* run;
  if (options?.check && out.status !== 0) {
    return yield* userError(
      `${command} ${args.join(" ")} exited ${out.status}:\n${out.stdout}${out.stderr}`,
    );
  }
  return out;
});

/** Run `<arm>/bin/leaf` with a clean environment (and optional state home). */
export const runLeaf = Effect.fn("journey.runLeaf")(function* (
  arm: string,
  state: string | null,
  args: ReadonlyArray<string>,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly check?: boolean | undefined;
    readonly input?: string | undefined;
  },
) {
  const base = options?.env ? { ...options.env } : cleanEnv();
  if (state !== null) base["XDG_STATE_HOME"] = state;
  return yield* execCommand(path.join(arm, "bin", "leaf"), args, {
    cwd: REPO_ROOT,
    env: base,
    extendEnv: false,
    input: options?.input,
    check: options?.check,
  });
});

/** Current local wall-clock instant as an ISO-8601 offset string. */
export const nowLocalIso = (): string =>
  DateTime.formatIsoOffset(
    DateTime.setZone(DateTime.nowUnsafe(), DateTime.zoneMakeLocal()),
  );

/** Allocate a fresh timestamped evidence directory `run-YYYYMMDD-HHMMSS-...` under `parent`. */
export const runDirectory = Effect.fn("journey.runDirectory")(function* (
  parent: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const nowMs = yield* Clock.currentTimeMillis;
  const stamp = DateTime.formatLocal(DateTime.makeUnsafe(nowMs), {
    locale: "sv",
    dateStyle: "short",
    timeStyle: "medium",
  })
    .replace(/[-:]/g, "")
    .replace(" ", "-");
  yield* fs
    .makeDirectory(parent, { recursive: true })
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  return yield* fs
    .makeTempDirectory({ directory: parent, prefix: `run-${stamp}-` })
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
});

/** Extract the working tree's plugin `PAYLOAD` into `dest`, preserving symlinks. */
export const extractPayload = Effect.fn("journey.extractPayload")(function* (
  dest: string,
  paths: ReadonlyArray<string> = PAYLOAD,
) {
  const fs = yield* FileSystem.FileSystem;
  const listed = yield* execCommand(
    "git",
    [
      "-C",
      REPO_ROOT,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ],
    { check: true },
  );
  const files = [...new Set(listed.stdout.split("\0").filter(Boolean))];
  yield* fs
    .remove(dest, { recursive: true, force: true })
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  yield* fs
    .makeDirectory(dest, { recursive: true })
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  yield* Effect.try({
    try: () => {
      for (const rel of files) {
        const src = path.join(REPO_ROOT, rel);
        let st: fsSync.Stats;
        try {
          st = fsSync.lstatSync(src);
        } catch {
          continue;
        }
        if (!st.isFile() && !st.isSymbolicLink()) continue;
        const dst = path.join(dest, rel);
        fsSync.mkdirSync(path.dirname(dst), { recursive: true });
        if (st.isSymbolicLink()) {
          fsSync.symlinkSync(fsSync.readlinkSync(src), dst);
        } else {
          fsSync.copyFileSync(src, dst);
          fsSync.chmodSync(dst, st.mode);
        }
      }
    },
    catch: (e) => userError(`extracting payload failed: ${errorMessage(e)}`, e),
  });
});

/** HEAD commit hash, marked `+working-tree` when the working tree's plugin payload differs. */
export const checkoutVersion = Effect.fn("journey.checkoutVersion")(function* () {
  const commit = (yield* execCommand(
    "git",
    ["-C", REPO_ROOT, "rev-parse", "HEAD^{commit}"],
    {
      check: true,
    },
  )).stdout.trim();
  const changed = (yield* execCommand(
    "git",
    ["-C", REPO_ROOT, "status", "--porcelain", "--", ...PAYLOAD],
    { check: true },
  )).stdout.trim();
  return changed.length > 0 ? `${commit}+working-tree` : commit;
});

/** Prepare the shared release-review starting page using `arm`'s launcher. */
export const prepareReviewPage = Effect.fn("journey.prepareReviewPage")(function* (
  arm: string,
  state: string,
  pageDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* runLeaf(arm, state, ["page", "init", "--package", "reading", pageDir], {
    check: true,
  });
  yield* fs
    .copyFile(
      path.join(REPO_ROOT, "examples", "triage-board.html"),
      path.join(pageDir, "index.html"),
    )
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  yield* runLeaf(
    arm,
    state,
    ["page", "stamp", pageDir, "--text", "Release triage for review."],
    { check: true },
  );
});

/** Record a developer run's declared purpose in the page's observations log. */
export const recordRunContext = Effect.fn("journey.recordRunContext")(function* (
  pageDir: string,
  options: {
    readonly purpose: "test" | "automated" | "user-review" | "author-preview";
    readonly run: string;
    readonly authoredSource?: string | undefined;
    readonly test?: string | undefined;
  },
) {
  const resolvedRun = path.resolve(options.run);
  yield* noteObservation(
    pageDir,
    {
      type: "run_context",
      purpose: options.purpose,
      run: resolvedRun,
      ...(options.authoredSource !== undefined
        ? { authored_source: path.resolve(options.authoredSource) }
        : {}),
      ...(options.test !== undefined ? { test: options.test } : {}),
    },
    { source: "developer" },
  ).pipe(Effect.provide(FileLock.layer));
});

/** Copy `events.jsonl`, `observations.jsonl`, and `observations/` into `evidence`. */
const copyPageLogs = Effect.fn("journey.copyPageLogs")(function* (
  pageDir: string,
  evidence: string,
) {
  yield* Effect.sync(() => {
    for (const name of [EVENTS_FILE, OBSERVATIONS_FILE]) {
      const src = path.join(pageDir, name);
      if (fsSync.existsSync(src)) {
        fsSync.copyFileSync(src, path.join(evidence, name));
      }
    }
    const archive = path.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
    if (fsSync.existsSync(archive) && fsSync.statSync(archive).isDirectory()) {
      fsSync.cpSync(archive, path.join(evidence, OBSERVATIONS_ARCHIVE_DIR), {
        recursive: true,
      });
    }
  });
});

/** Find and stop processes whose `HOME` or `XDG_STATE_HOME` lies under `root`. */
export const sendSignal = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
};

/** Decode newline-delimited JSON objects from a byte stream into a queue. */
export const readJsonLines = <E, R>(
  stream: Stream.Stream<Uint8Array, E, R>,
  queue: Queue.Queue<Record<string, unknown>>,
): Effect.Effect<void, never, R> => {
  let buf = "";
  const decoder = new TextDecoder();
  const parseLine = (line: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  return stream.pipe(
    Stream.runForEach((chunk) =>
      Effect.gen(function* () {
        buf += decoder.decode(chunk, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line.length > 0) {
            const parsed = parseLine(line);
            if (parsed !== null) yield* Queue.offer(queue, parsed);
          }
          nl = buf.indexOf("\n");
        }
      }),
    ),
    Effect.ignore,
  );
};

export const stopLeftRunning = Effect.fn("journey.stopLeftRunning")(function* (
  root: string,
) {
  const resolved = fsSync.existsSync(root)
    ? fsSync.realpathSync(root)
    : path.resolve(root);
  const selfPid = process.pid;
  const matches: Array<{ readonly pid: number; readonly name: string }> = [];

  if (process.platform === "linux") {
    yield* Effect.sync(() => {
      for (const entry of fsSync.readdirSync("/proc")) {
        if (!/^\d+$/.test(entry)) continue;
        const pid = Number(entry);
        if (pid === selfPid) continue;
        try {
          const envRaw = fsSync.readFileSync(`/proc/${pid}/environ`, "utf8");
          const envMap = new Map<string, string>();
          for (const kv of envRaw.split("\0")) {
            const eq = kv.indexOf("=");
            if (eq > 0) envMap.set(kv.slice(0, eq), kv.slice(eq + 1));
          }
          const inside = ["HOME", "XDG_STATE_HOME"].some((k) => {
            const v = envMap.get(k);
            if (!v) return false;
            const r = fsSync.existsSync(v) ? fsSync.realpathSync(v) : path.resolve(v);
            return r === resolved || r.startsWith(`${resolved}${path.sep}`);
          });
          if (inside) {
            const comm = fsSync.readFileSync(`/proc/${pid}/comm`, "utf8").trim();
            matches.push({ pid, name: comm || "process" });
          }
        } catch {
          // Process exited or access denied.
        }
      }
    });
  } else {
    const out = yield* execCommand("ps", ["eww", "-axo", "pid=,comm="], {}).pipe(
      Effect.orElseSucceed(() => ({ status: 1, stdout: "", stderr: "" })),
    );
    for (const line of out.stdout.split("\n")) {
      const m = /^\s*(\d+)\s+(\S+)(.*)$/.exec(line);
      if (!m) continue;
      const pid = Number(m[1]!);
      if (pid === selfPid) continue;
      const rest = m[3] ?? "";
      const hit = ["HOME=", "XDG_STATE_HOME="].some((prefix) => {
        const idx = rest.indexOf(` ${prefix}`);
        if (idx === -1) return false;
        const tail = rest.slice(idx + 1 + prefix.length);
        const val = tail.split(/\s+/)[0] ?? "";
        return val === resolved || val.startsWith(`${resolved}/`);
      });
      if (hit) matches.push({ pid, name: path.basename(m[2]!) });
    }
  }

  const stopped: Array<string> = [];
  for (const { pid, name } of matches) {
    if (sendSignal(pid, "SIGTERM")) {
      stopped.push(`${name} (pid ${pid})`);
    }
  }
  if (matches.length > 0) {
    const deadline = monotonicS() + 10;
    while (monotonicS() < deadline && matches.some((m) => sendSignal(m.pid, 0))) {
      yield* Effect.sleep(Duration.millis(100));
    }
    for (const { pid } of matches) {
      if (sendSignal(pid, 0)) sendSignal(pid, "SIGKILL");
    }
  }
  return stopped;
});

/** Served page API client matching a browser tab's token and cookies. */
export class PageClient {
  readonly origin: string;
  readonly token: string;
  private cookies = new Map<string, string>();

  constructor(url: string) {
    const parsed = new URL(url);
    this.origin = parsed.origin;
    const token = parsed.searchParams.get("t");
    if (!token) throw new Error(`PageClient URL missing ?t= token: ${url}`);
    this.token = token;
  }

  get stateUrl(): string {
    return `${this.origin}/api/state?t=${encodeURIComponent(this.token)}`;
  }

  private cookieHeader(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private captureCookies(headers: Headers): void {
    const setCookies =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : headers.get("set-cookie")
          ? [headers.get("set-cookie")!]
          : [];
    for (const raw of setCookies) {
      const pair = raw.split(";")[0]?.trim();
      const eq = pair?.indexOf("=") ?? -1;
      if (pair && eq > 0) {
        this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    }
  }

  state(): Effect.Effect<Record<string, unknown>, CliError.UserError> {
    return Effect.tryPromise({
      try: async () => {
        const cookie = this.cookieHeader();
        const res = await fetch(this.stateUrl, {
          headers: cookie ? { Cookie: cookie } : undefined,
          signal: AbortSignal.timeout(20_000),
        });
        this.captureCookies(res.headers);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${await res.text()}`);
        }
        return (await res.json()) as Record<string, unknown>;
      },
      catch: (e) => userError(`reading ${this.stateUrl}: ${errorMessage(e)}`, e),
    });
  }

  post(
    event: Readonly<Record<string, unknown>>,
  ): Effect.Effect<Record<string, unknown>, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const payload: Record<string, unknown> = { ...event };
      const kind = typeof payload["kind"] === "string" ? payload["kind"] : "";
      const kinds = kernelRegistry.$events.kinds as Readonly<
        Record<
          string,
          { readonly record?: { readonly properties?: Record<string, unknown> } }
        >
      >;
      const contract = kinds[kind];
      if (contract !== undefined) {
        const madeOn = payload["revision"];
        delete payload["revision"];
        if (contract.record?.properties && "revision" in contract.record.properties) {
          if (madeOn !== undefined && madeOn !== null) {
            payload["revision"] = madeOn;
          } else {
            const current = yield* this.state();
            const active = current["active"] as Readonly<Record<string, unknown>>;
            payload["revision"] = active["revision"];
          }
        }
      }
      return yield* Effect.tryPromise({
        try: async () => {
          const cookie = this.cookieHeader();
          const res = await fetch(
            `${this.origin}/api/event?t=${encodeURIComponent(this.token)}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(cookie ? { Cookie: cookie } : {}),
              },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(20_000),
            },
          );
          this.captureCookies(res.headers);
          if (!res.ok) {
            throw new Error(
              `posting ${JSON.stringify(payload)}: HTTP ${res.status} ${await res.text()}`,
            );
          }
          const data = (await res.json()) as {
            readonly event: Record<string, unknown>;
          };
          return data.event;
        },
        catch: (e) => userError(errorMessage(e), e),
      });
    });
  }
}

export const postComment = (
  url: string,
  step: string,
  text?: string,
): Effect.Effect<string, CliError.UserError> =>
  Effect.gen(function* () {
    const entry = COMMENTS[step];
    const [section, body] =
      text === undefined ? [entry?.[0], entry?.[1] ?? ""] : [undefined, text];
    const event = yield* new PageClient(url).post({
      kind: "comment",
      attempt: attempt(step),
      text: body,
      ...(section !== undefined ? { anchor: { element: section } } : {}),
    });
    return String(event["id"]);
  });

// ============================================================================
// Direct server/ Leaf state access scoped to an isolated environment
// ============================================================================

interface RunningServerInfo {
  readonly url: string;
  readonly server_id: string;
  readonly service: ServiceRecord;
}

export interface LeafState {
  readonly home: StateHomeService;
  readonly claims: ClaimsService;
  readonly sessions: SessionsService;
  readonly pageServices: PageServicesService;
  readonly leases: LeasesService;
  readonly proc: Context.Service.Shape<typeof ProcessInfo>;
  readonly runningServer: (
    pageDir: string,
  ) => Effect.Effect<
    RunningServerInfo | null,
    CliError.UserError,
    FileSystem.FileSystem | Path.Path
  >;
  readonly readService: (
    pageDir: string,
  ) => Effect.Effect<ServiceRecord | undefined, CliError.UserError>;
  readonly pageClaim: (
    pageDir: string,
  ) => Effect.Effect<ResolvedClaim | null, CliError.UserError>;
  readonly claimIsActive: (
    resolved: ResolvedClaim | null | undefined,
  ) => Effect.Effect<boolean>;
  readonly sessionRecord: (
    sessionId: string,
  ) => Effect.Effect<SessionLifecycle | null, CliError.UserError>;
  readonly hooksRan: (sessionId: string) => Effect.Effect<boolean>;
  readonly waitIsLive: (sessionId: string) => Effect.Effect<boolean>;
  readonly adapterIsLive: (sessionId: string) => Effect.Effect<boolean>;
  readonly antigravityEndpointLive: (sessionId: string) => Effect.Effect<boolean>;
  readonly readPageState: (
    pageDir: string,
  ) => Effect.Effect<
    Record<string, unknown>,
    CliError.UserError,
    ChildProcessSpawner.ChildProcessSpawner
  >;
}

/** Build direct `server/` services scoped to `env` (never mutating global `process.env`). */
export const makeLeafState = Effect.fn("journey.makeLeafState")(function* (
  env: Readonly<Record<string, string | undefined>>,
): Effect.fn.Return<LeafState, CliError.UserError, JourneyServices | Scope.Scope> {
  const infraLayer = Layer.mergeAll(
    StateHome.layer,
    FileLock.layer,
    ProcessInfo.layer,
    BunHttpClient.layerOptions({ proxy: false }),
  );
  const baseLayer = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infraLayer));
  const envRecord: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined) envRecord[k] = v;
  }
  const fullLayer = Claims.layer.pipe(
    Layer.provideMerge(Harnesses.layer),
    Layer.provideMerge(baseLayer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: envRecord }))),
  );
  const ctx = yield* Layer.build(fullLayer).pipe(
    Effect.mapError((e) =>
      userError(`building Leaf state layer: ${errorMessage(e)}`, e),
    ),
  );
  const home = Context.get(ctx, StateHome);
  const claims = Context.get(ctx, Claims);
  const sessions = Context.get(ctx, Sessions);
  const pageServices = Context.get(ctx, PageServices);
  const leases = Context.get(ctx, Leases);
  const proc = Context.get(ctx, ProcessInfo);

  return {
    home,
    claims,
    sessions,
    pageServices,
    leases,
    proc,
    runningServer: (pageDir) =>
      Effect.gen(function* () {
        const canonical = yield* canonicalPath(pageDir);
        const service = yield* pageServices.runningServer(canonical);
        if (service === undefined) return null;
        const token = yield* pageServices.readHostKey;
        if (token === undefined) return null;
        return {
          url: pageUrl(canonical, service.host, service.port, token),
          server_id: service.serverId,
          service,
        };
      }).pipe(Effect.mapError((e) => userError(errorMessage(e), e))),
    readService: (pageDir) =>
      pageServices
        .readService(pageDir)
        .pipe(Effect.mapError((e) => userError(errorMessage(e), e))),
    pageClaim: (pageDir) =>
      claims.read(pageDir).pipe(Effect.mapError((e) => userError(errorMessage(e), e))),
    claimIsActive: (resolved) => claims.isActive(resolved),
    sessionRecord: (sessionId) =>
      sessions
        .readLifecycle(sessionId)
        .pipe(Effect.mapError((e) => userError(errorMessage(e), e))),
    hooksRan: (sessionId) =>
      sessions.readState(sessionId).pipe(
        Effect.map((s) => s?.hooksRan === true),
        Effect.orElseSucceed(() => false),
      ),
    waitIsLive: (sessionId) =>
      leases.leaseSpeaksHere(home.sessionLeasePath(sessionId, "wait")),
    adapterIsLive: (sessionId) =>
      leases.leaseSpeaksHere(home.sessionLeasePath(sessionId, "adapter")),
    antigravityEndpointLive: (sessionId) =>
      Effect.gen(function* () {
        const state = yield* sessions.readState(sessionId);
        const ep = state?.antigravityEndpoint;
        return ep !== undefined ? yield* proc.pidAlive(ep.pid) : false;
      }).pipe(Effect.orElseSucceed(() => false)),
    readPageState: (pageDir) =>
      runLeaf(REPO_ROOT, env["XDG_STATE_HOME"] ?? null, ["page", "state", pageDir], {
        env,
        check: true,
      }).pipe(
        Effect.flatMap((out) =>
          Effect.try({
            try: () => JSON.parse(out.stdout) as Record<string, unknown>,
            catch: (e) => userError(`invalid page state JSON: ${errorMessage(e)}`, e),
          }),
        ),
      ),
  };
});

// ============================================================================
// Page state readings shared across harnesses
// ============================================================================

export const readPageEvents = (
  pageDir: string,
): Effect.Effect<
  ReadonlyArray<EventRecord>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> => readEvents(pageDir).pipe(Effect.mapError((e) => userError(errorMessage(e), e)));

export const answersFor = (
  pageDir: string,
  commentId: string,
): Effect.Effect<
  Array<Record<string, unknown>>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> => readPageEvents(pageDir).pipe(Effect.map((ev) => successfulReplies(ev, commentId)));

export const pickedUpTurns = (
  pageDir: string,
  commentId: string,
): Effect.Effect<
  Array<string>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  readPageEvents(pageDir).pipe(
    Effect.map((ev) =>
      selectPickups(ev, { phase: "opened", inputId: commentId })
        .map((p) => p["turn"])
        .filter((t): t is string => typeof t === "string"),
    ),
  );

export const claimedOf = (
  leaf: LeafState,
  pageDir: string,
): Effect.Effect<ResolvedClaim, CliError.UserError> =>
  leaf
    .pageClaim(pageDir)
    .pipe(Effect.flatMap((claim) => requireValue(claim, "the page has no claim")));

export const activityOf = (
  leaf: LeafState,
  pageDir: string,
): Effect.Effect<
  readonly [string, string],
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  leaf.readPageState(pageDir).pipe(
    Effect.map((state) => {
      const act = (state["activity"] ?? {}) as Readonly<Record<string, unknown>>;
      return [String(act["presence"] ?? ""), String(act["state"] ?? "")] as const;
    }),
  );

const settledBetween = Effect.fn("journey.settledBetween")(function* (
  leaf: LeafState,
  pageDir: string,
  sessionId: string,
  sent: Readonly<Record<string, string>>,
) {
  for (const [step, commentId] of Object.entries(sent)) {
    const replies = yield* answersFor(pageDir, commentId);
    yield* checkFlag(
      replies.length === 1,
      `comment \`${step}\` has ${replies.length} replies, not one`,
    );
    const turns = yield* pickedUpTurns(pageDir, commentId);
    yield* checkFlag(
      turns.length > 0,
      `comment \`${step}\` has a reply but never entered the harness context`,
    );
  }
  const resolved = yield* claimedOf(leaf, pageDir);
  yield* checkFlag(
    resolved.claim.id === sessionId,
    `the page is claimed by ${resolved.claim.id}, not the task ${sessionId}`,
  );
  yield* checkFlag(
    isTurnClosed(resolved.session),
    `turn ${String(turnIdOf(resolved.session))} has ended, but the claim holds it open`,
  );
  return resolved;
});

export const noRecord: SessionRecordsLoader = () => Effect.undefined;

export const inputRows = Effect.fn("journey.inputRows")(function* (
  pageDir: string,
  until: ObservationInstant,
  records: SessionRecordsLoader = noRecord,
): Effect.fn.Return<
  Record<string, SampleRow>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> {
  const reading = yield* pageTimings(pageDir, {
    since: undefined,
    until,
    records,
  }).pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  return Object.fromEntries(reading.samples.map((row) => [row.input_id, row]));
});

// ============================================================================
// Isolation
// ============================================================================

export interface Isolation {
  readonly root: string;
  readonly state: string;
  readonly work: string;
  readonly page: string;
  readonly payload: string;
  readonly evidence: string;
  readonly env: Record<string, string>;
  readonly leaf: LeafState;
}

export const makeIsolationPaths = (root: string, payload: string, evidence: string) => {
  const work = path.join(root, "work");
  fsSync.mkdirSync(work, { recursive: true });
  return {
    root,
    state: path.join(root, "state"),
    work,
    page: path.join(work, "page"),
    payload,
    evidence,
  };
};

/**
 * Scope-managed harness isolation: allocates temp root & evidence dir, extracts
 * plugin payload, builds isolated `LeafState`, and on release stops server and
 * stray processes, copies page logs into evidence, and deletes root only if passed.
 */
export const withIsolated = Effect.fn("journey.withIsolated")(function* (
  target: string,
  makeEnv: (
    paths: ReturnType<typeof makeIsolationPaths>,
  ) => Effect.Effect<Record<string, string>, CliError.UserError, JourneyServices>,
): Effect.fn.Return<Isolation, CliError.UserError, JourneyServices | Scope.Scope> {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const evidence = yield* runDirectory(path.join(REPO_ROOT, ".tmp", "journey"));
  const rawRoot = yield* fs
    .makeTempDirectory({ prefix: `leaf-journey-${target}-` })
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  const root = fsSync.realpathSync(rawRoot);
  const paths = makeIsolationPaths(root, path.join(root, "plugin"), evidence);
  yield* extractPayload(paths.payload);
  const env = yield* makeEnv(paths);
  const leaf = yield* makeLeafState(env);

  yield* Effect.addFinalizer((exit) =>
    Effect.gen(function* () {
      yield* runLeaf(REPO_ROOT, paths.state, ["server", "stop", paths.page], {
        env,
      }).pipe(Effect.ignore);
      const left = yield* stopLeftRunning(paths.root).pipe(
        Effect.orElseSucceed(() => [] as Array<string>),
      );
      if (left.length > 0) {
        yield* Console.error(
          "Stopped what the session left running:\n" +
            left.map((c) => `  ${c}`).join("\n"),
        );
      }
      yield* copyPageLogs(paths.page, paths.evidence).pipe(Effect.ignore);
      if (Exit.isSuccess(exit)) {
        yield* fs.remove(root, { recursive: true, force: true }).pipe(Effect.ignore);
      } else {
        yield* Console.error(
          `Kept the session, its page and its state home in ${root}`,
        );
      }
      yield* Console.error(`The run's evidence is in ${evidence}`);
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    ),
  );

  return { ...paths, env, leaf };
});

// ============================================================================
// User ends (HttpEnd / BrowserEnd), release ask, and Terminal base
// ============================================================================

export interface BrowserSession {
  readonly context: Playwright.BrowserContext;
  readonly page: Playwright.Page;
  readonly failures: Array<unknown>;
  readonly url: string;
  readonly stateUrl: string;
  readonly state: Readonly<Record<string, unknown>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly afterPost:
    | ((
        comment: Readonly<Record<string, unknown>>,
      ) => Effect.Effect<void, CliError.UserError>)
    | null;
  readonly pause: (seconds: number) => Effect.Effect<void, CliError.UserError>;
}

export interface UserEnd {
  readonly name: "http" | "browser";
  readonly url: string;
  readonly pause: (seconds: number) => Effect.Effect<void, CliError.UserError>;
  readonly state: Effect.Effect<Record<string, unknown>, CliError.UserError>;
  readonly events: Effect.Effect<ReadonlyArray<EventRecord>, CliError.UserError>;
  readonly source: (
    active: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<string | null, CliError.UserError>;
  readonly names: (
    active: Readonly<Record<string, unknown>>,
    marker: string,
  ) => Effect.Effect<boolean, CliError.UserError>;
  readonly ask: (
    marker: string,
    profile: AgentProfile,
    ask: number,
  ) => Effect.Effect<Record<string, unknown>, CliError.UserError>;
  readonly opening: Effect.Effect<Record<string, unknown>, CliError.UserError>;
  readonly closing: (
    activated: Readonly<Record<string, unknown>>,
    answer: Readonly<Record<string, unknown>>,
    marker: string,
  ) => Effect.Effect<Record<string, unknown>, CliError.UserError>;
  readonly write: (
    name: string,
  ) => Effect.Effect<
    () => Effect.Effect<readonly [string, AgentProfile], CliError.UserError>,
    CliError.UserError
  >;
  readonly wait: (comment: string) => Effect.Effect<void, CliError.UserError>;
  readonly timings: (
    records?: SessionRecordsLoader,
  ) => Effect.Effect<Record<string, SampleRow>, CliError.UserError>;
  readonly reading: (
    profile: AgentProfile,
    milestones: Readonly<Record<string, unknown>>,
    answer: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Record<string, unknown>, CliError.UserError>;
  readonly close: Effect.Effect<void>;
}

export const makeHttpEnd = (
  url: string,
  pageDir: string,
  pause: (seconds: number) => Effect.Effect<void, CliError.UserError>,
  fs: FileSystem.FileSystem,
  pathService: Path.Path,
): UserEnd => {
  const withFsPath = <A, E>(
    eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
  ) =>
    eff.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
    );
  const client = new PageClient(url);

  const source = (active: Readonly<Record<string, unknown>>) =>
    withFsPath(readRevisionArtifact(pageDir, Number(active["revision"]))).pipe(
      Effect.map((artifact) => new TextDecoder().decode(artifact.html)),
      Effect.mapError((e) => userError(errorMessage(e), e)),
    );

  return {
    name: "http",
    url,
    pause,
    state: client.state(),
    events: withFsPath(readPageEvents(pageDir)),
    source,
    names: (active, marker) =>
      source(active).pipe(Effect.map((html) => boardNamesRelease(html, marker))),
    ask: (marker, profile, ask) =>
      Effect.gen(function* () {
        profile.started = monotonicS();
        const step = ask === 1 ? "release" : `release-${ask}`;
        const posted = yield* postComment(url, step, releaseAsk(marker));
        const state = yield* client.state();
        profile.observe(state);
        profile.eventIds.push(posted);
        const events = Array.isArray(state["events"])
          ? (state["events"] as ReadonlyArray<Record<string, unknown>>)
          : [];
        return yield* requireValue(
          events.find((e) => e["id"] === posted),
          `admitted release comment ${posted} missing from state`,
        );
      }),
    opening: Effect.succeed({}),
    closing: () => Effect.succeed({}),
    write: (name) =>
      Effect.succeed(() =>
        Effect.gen(function* () {
          const profile = new AgentProfile();
          profile.askCount = 1;
          profile.started = monotonicS();
          const id = yield* postComment(url, name);
          profile.eventIds.push(id);
          return [id, profile] as const;
        }),
      ),
    wait: () => Effect.void,
    timings: (records = noRecord) =>
      Effect.gen(function* () {
        const until = instantUs(yield* localNowIso);
        return yield* withFsPath(inputRows(pageDir, until, records));
      }),
    reading: (profile, milestones) =>
      Effect.sync(() => {
        const r = agentProfile(profile, milestones);
        delete r["sinceSendMs"];
        delete r["responseShownBy"];
        return r;
      }),
    close: Effect.void,
  };
};

const markerFound = (
  end: UserEnd,
  state: Readonly<Record<string, unknown>>,
  marker: string,
): Effect.Effect<string, CliError.UserError> =>
  Effect.gen(function* () {
    const active = state["active"] as Readonly<Record<string, unknown>>;
    const source = yield* end.source(active);
    if (source === null) {
      return `revision ${String(active["revision"])} was not served`;
    }
    return releaseWordsIn(source, marker);
  });

export const awaitTurn = Effect.fn("journey.awaitTurn")(function* (
  end: UserEnd,
  comment: Readonly<Record<string, unknown>>,
  revision: number,
  marker: string,
  initialActivated: Readonly<Record<string, unknown>> | null,
  deadline: number,
  profile: AgentProfile,
): Effect.fn.Return<TurnReading, CliError.UserError> {
  const started = monotonicS();
  const commentId = String(comment["id"]);
  let activated = initialActivated;
  let replies: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
  let answer: Readonly<Record<string, unknown>> | null = null;
  let current: Record<string, unknown> = {};
  while (true) {
    current = yield* end.state;
    profile.observe(current);
    const events = yield* end.events;
    replies = events.filter(
      (ev) => ev.kind === "reply" && ev.parent === commentId,
    ) as unknown as ReadonlyArray<Readonly<Record<string, unknown>>>;
    answer = deploymentAnswer(events, commentId);
    const active = current["active"] as Readonly<Record<string, unknown>>;
    if (
      activated === null &&
      Number(active["revision"]) > revision &&
      (yield* end.names(active, marker))
    ) {
      activated = active;
    }
    if (activated !== null && answer !== null) break;
    if (turnFailed(replies)) break;
    if (monotonicS() >= deadline) break;
    const waited = monotonicS() - started;
    if (waited >= TURN_PATIENCE && !stillAnswering(current, commentId)) break;
    yield* end.pause(2);
  }
  return { state: current, activated, replies, answer };
});

export const awaitTitle = Effect.fn("journey.awaitTitle")(function* (
  end: UserEnd,
  thread: string,
  nowFn: () => number = monotonicS,
) {
  const deadline = nowFn() + TITLE_PATIENCE;
  while (titleOf(yield* end.events, thread) === null && nowFn() < deadline) {
    yield* end.pause(1);
  }
});

export const askUntilAnswered = Effect.fn("journey.askUntilAnswered")(function* (
  end: UserEnd,
  marker: string,
): Effect.fn.Return<AgentAsks, CliError.UserError> {
  const state = yield* end.state;
  const revision = Number(
    (state["active"] as Readonly<Record<string, unknown>>)["revision"],
  );
  const profile = new AgentProfile();
  profile.askCount = 1;
  const deadline = monotonicS() + TURN_LIMIT;
  const comment = yield* end.ask(marker, profile, 1);
  const turn = yield* awaitTurn(
    end,
    comment,
    revision,
    marker,
    null,
    deadline,
    profile,
  );
  return { turn, asks: 1, revision, profile };
});

export interface RunJourneyDeps {
  readonly releaseName?: () => string;
  readonly askUntilAnswered?: (
    end: UserEnd,
    marker: string,
  ) => Effect.Effect<AgentAsks, CliError.UserError>;
  readonly now?: () => number;
}

export const runJourney = Effect.fn("journey.runJourney")(function* (
  end: UserEnd,
  version: string,
  deps?: RunJourneyDeps,
): Effect.fn.Return<Record<string, unknown>, CliError.UserError> {
  const marker = (deps?.releaseName ?? releaseName)();
  const opening = yield* end.opening;
  const { turn, asks, revision, profile } = yield* (
    deps?.askUntilAnswered ?? askUntilAnswered
  )(end, marker);
  const found = turn.activated ? null : yield* markerFound(end, turn.state, marker);
  const [activated, answer] = yield* checkTurnAnswered(
    end.url,
    marker,
    turn,
    asks,
    revision,
    found,
  );
  yield* awaitTitle(end, String(answer["parent"]), deps?.now);
  const rows = yield* end.timings();
  const responds = String(answer["responds"]);
  const comment = yield* end.reading(profile, rows[responds]?.milestones ?? {}, answer);
  yield* Console.error(JSON.stringify(comment, null, 2));
  yield* Console.error(
    `✓ the agent activated revision ${String(activated["revision"])} and replied: ` +
      String(answer["text"] ?? ""),
  );
  return {
    version,
    ...opening,
    comment,
    change: {
      marker,
      revision: activated["revision"],
      reply: answer["text"],
    },
    ...(yield* end.closing(activated, answer, marker)),
  };
});

// ============================================================================
// User & Terminal
// ============================================================================

export class User {
  readonly end: UserEnd;
  readonly version: string;
  readonly readEventsFn:
    | (() => Effect.Effect<ReadonlyArray<EventRecord>, CliError.UserError>)
    | null;
  readonly terminal: Terminal | null;
  readonly readForksFn:
    | (() => Effect.Effect<
        ReadonlyArray<Readonly<Record<string, unknown>>>,
        CliError.UserError
      >)
    | null;
  case: JourneyCase = "waiting";
  readonly ids: Record<string, string> = {};
  readonly profiles: Record<string, AgentProfile> = {};
  sent: Array<string> = [];
  readonly steps: Array<Record<string, unknown>> = [];
  releaseReading: Record<string, unknown> = {};

  constructor(
    end: UserEnd,
    version: string,
    readEventsFn:
      | (() => Effect.Effect<ReadonlyArray<EventRecord>, CliError.UserError>)
      | null = null,
    terminal: Terminal | null = null,
    readForksFn:
      | (() => Effect.Effect<
          ReadonlyArray<Readonly<Record<string, unknown>>>,
          CliError.UserError
        >)
      | null = null,
  ) {
    this.end = end;
    this.version = version;
    this.readEventsFn = readEventsFn;
    this.terminal = terminal;
    this.readForksFn = readForksFn;
  }

  release(deps?: RunJourneyDeps): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      this.releaseReading = yield* runJourney(this.end, this.version, deps);
      const comment = this.releaseReading["comment"] as Readonly<
        Record<string, unknown>
      >;
      const ids = comment["eventIds"] as ReadonlyArray<string>;
      this.ids["release"] = ids.at(-1)!;
    });
  }

  releaseAlone(deps?: RunJourneyDeps): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const started = monotonicS();
      yield* this.release(deps);
      yield* this.passed("release", started);
    });
  }

  write(
    name: string,
  ): Effect.Effect<
    () => Effect.Effect<string, CliError.UserError>,
    CliError.UserError
  > {
    return Effect.gen({ self: this }, function* () {
      const send = yield* this.end.write(name);
      return () =>
        Effect.gen({ self: this }, function* () {
          const [id, profile] = yield* send();
          this.ids[name] = id;
          this.profiles[name] = profile;
          this.sent.push(name);
          return id;
        });
    });
  }

  comment(name: string): Effect.Effect<string, CliError.UserError> {
    return this.write(name).pipe(Effect.flatMap((send) => send()));
  }

  answered(name: string): Effect.Effect<boolean, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const id = this.ids[name]!;
      yield* this.end.wait(id);
      const events = yield* this.readEventsFn!();
      return deploymentAnswer(events, id) !== null;
    });
  }

  fork(
    name: string,
  ): Effect.Effect<Readonly<Record<string, unknown>> | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      if (this.readForksFn === null) return null;
      const forks = yield* this.readForksFn();
      const target = this.ids[name];
      for (let i = forks.length - 1; i >= 0; i--) {
        const record = forks[i]!;
        const inputs = record["inputs"];
        if (Array.isArray(inputs) && inputs.includes(target)) return record;
      }
      return null;
    });
  }

  timing(name: string): Effect.Effect<string, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const rows = yield* this.end.timings();
      const milestones = rows[this.ids[name]!]?.milestones ?? {};
      const fork = yield* this.fork(name);
      const opened = milestones["opened"];
      const answered = milestones["answered"];
      return (
        `\`${name}\` ` +
        (opened !== undefined
          ? `picked up after ${opened.elapsed_s.toFixed(1)} s`
          : "never picked up") +
        `, answered after ${answered !== undefined ? answered.elapsed_s.toFixed(1) : "—"} s` +
        (fork !== null ? `; ${forkSummary(fork)}` : "")
      );
    });
  }

  passed(
    name: string,
    started: number,
    ...details: ReadonlyArray<string>
  ): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const approved = this.terminal ? this.terminal.approved : [];
      const seconds = monotonicS() - started;
      const step: Record<string, unknown> = {
        step: name,
        seconds: Math.round(seconds * 10) / 10,
        comments: [...this.sent],
      };
      if (approved.length > 0) {
        step["approved"] = [...approved];
        approved.length = 0;
      }
      this.steps.push(step);
      const timings: Array<string> = [];
      for (const s of this.sent) timings.push(yield* this.timing(s));
      this.sent = [];
      const approvedLines = (
        (step["approved"] as ReadonlyArray<string> | undefined) ?? []
      )
        .map((p) => `\n  approved: ${p}`)
        .join("");
      const detailLines = [...timings, ...details].map((l) => `\n  ${l}`).join("");
      yield* Console.error(
        `${name}: passed in ${seconds.toFixed(0)} s${approvedLines}${detailLines}`,
      );
    });
  }

  sample(): Effect.Effect<Record<string, unknown>, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const events = this.readEventsFn ? yield* this.readEventsFn() : [];
      let rows: Record<string, SampleRow> = {};
      if (this.terminal !== null) {
        const session = this.terminal.session;
        const records = yield* this.terminal.records();
        rows = yield* this.end.timings((milestone) =>
          Effect.succeed(milestone.session === session ? records : undefined),
        );
      }

      const replied = (name: string) =>
        Effect.gen({ self: this }, function* () {
          const fork = yield* this.fork(name);
          const reading: Record<string, unknown> = {};
          if (fork !== null) {
            const kept: Record<string, unknown> = {};
            for (const key of FORK_READING) {
              if (key in fork && fork[key] !== undefined) kept[key] = fork[key];
            }
            reading["fork"] = kept;
          }
          if (this.terminal !== null) {
            reading["reply"] = rows[this.ids[name]!]?.reply ?? null;
          }
          return reading;
        });

      const comments: Record<string, Record<string, unknown>> = {};
      for (const [name, profile] of Object.entries(this.profiles)) {
        const answer = yield* requireValue(
          deploymentAnswer(events, this.ids[name]!),
          `\`${name}\` has no answer`,
        );
        const reading = yield* this.end.reading(
          profile,
          rows[this.ids[name]!]?.milestones ?? {},
          answer,
        );
        comments[name] = { ...reading, ...(yield* replied(name)) };
      }

      let release: Record<string, unknown> = { ...this.releaseReading };
      if ("release" in this.ids && Predicate.isObject(release["comment"])) {
        release = {
          ...release,
          comment: {
            ...(release["comment"] as Record<string, unknown>),
            ...(yield* replied("release")),
          },
        };
      }
      for (const step of this.steps) {
        const approved = step["approved"];
        const names = (step["comments"] as ReadonlyArray<string>) ?? [];
        if (approved !== undefined) {
          for (const name of names) {
            if (comments[name]) comments[name]!["approved"] = approved;
          }
          if (step["step"] === "release" && Predicate.isObject(release["comment"])) {
            release = {
              ...release,
              comment: {
                ...(release["comment"] as Record<string, unknown>),
                approved,
              },
            };
          }
        }
      }
      const steps = this.steps.map((step) => ({
        ...step,
        comments: Object.fromEntries(
          ((step["comments"] as ReadonlyArray<string>) ?? []).map((n) => [
            n,
            comments[n]!,
          ]),
        ),
      }));
      return {
        userEnd: this.end.name,
        case: this.case,
        ...release,
        steps,
      };
    });
  }
}

export class Terminal {
  session = "";
  readonly trace: Array<PhaseRecord> = [];
  readonly approved: Array<string> = [];
  runningCommands = new Map<string, string>();
  commands: Array<string> = [];
  readonly counted: Record<string, string> = {};
  readonly leaf: LeafState | null;

  constructor(leaf: LeafState | null = null) {
    this.leaf = leaf;
  }

  hear(_seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.fail(userError("Terminal.hear not implemented"));
  }

  idle(): Effect.Effect<boolean, CliError.UserError> {
    return Effect.fail(userError("Terminal.idle not implemented"));
  }

  say(_text: string): Effect.Effect<void, CliError.UserError> {
    return Effect.fail(userError("Terminal.say not implemented"));
  }

  work(_turn: string = USER_TURN): Effect.Effect<void, CliError.UserError> {
    return Effect.fail(userError("Terminal.work not implemented"));
  }

  pressEscape(): Effect.Effect<void, CliError.UserError> {
    return Effect.fail(userError("Terminal.pressEscape not implemented"));
  }

  compact(): Effect.Effect<
    () => Effect.Effect<
      ReadonlyArray<Readonly<Record<string, unknown>>>,
      CliError.UserError
    >,
    CliError.UserError
  > {
    return Effect.fail(userError("Terminal.compact not implemented"));
  }

  leave(): Effect.Effect<void, CliError.UserError> {
    return Effect.fail(userError("Terminal.leave not implemented"));
  }

  listening(): Effect.Effect<boolean, CliError.UserError> {
    return this.leaf ? this.leaf.waitIsLive(this.session) : Effect.succeed(false);
  }

  records(): Effect.Effect<ReadonlyArray<PhaseRecord>, CliError.UserError> {
    return Effect.succeed(this.trace);
  }

  failure(what: string, limit: number): CliError.UserError {
    return userError(
      `${what} within ${limit.toFixed(0)} s. The agent's last commands:\n` +
        this.commands
          .slice(-8)
          .map((c) => `  ${c}`)
          .join("\n"),
    );
  }

  until(
    done: () => Effect.Effect<boolean, CliError.UserError>,
    what: string,
    limit: number = STEP_LIMIT,
  ): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = monotonicS() + limit;
      while (!(yield* done())) {
        if (monotonicS() >= deadline) return yield* this.failure(what, limit);
        yield* this.hear(0.5);
      }
    });
  }

  settle(
    done: () => Effect.Effect<boolean, CliError.UserError>,
    what: string,
  ): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = monotonicS() + STEP_LIMIT;
      while (monotonicS() < deadline) {
        yield* this.hear(0.5);
        if ((yield* this.idle()) && (yield* done())) {
          yield* this.hear(QUIET);
          if ((yield* this.idle()) && (yield* done())) return;
        }
      }
      return yield* this.failure(what, STEP_LIMIT);
    });
  }

  titled(
    pageDir: string,
    name: string,
    thread: string,
  ): Effect.Effect<string, CliError.UserError, FileSystem.FileSystem | Path.Path> {
    return Effect.gen({ self: this }, function* () {
      const deadline = monotonicS() + TITLE_PATIENCE;
      while (true) {
        const obs = yield* readObservations(pageDir, {
          types: ["thread_title_generated", "thread_title_failed"],
        }).pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
        for (const record of obs) {
          if (record["thread"] !== thread) continue;
          if (record.type === "thread_title_failed") {
            const detail = typeof record["detail"] === "string" ? record["detail"] : "";
            return yield* userError(
              `the page server failed to title \`${name}\`'s thread: ` +
                `${String(record["error"] ?? "")} ${detail}`.trim(),
            );
          }
          const cost =
            typeof record["costUsd"] === "number"
              ? `, $${record["costUsd"].toFixed(5)}`
              : "";
          return (
            `titled in ${String(record["durationMs"])} ms by ${String(record["model"])}, ` +
            `${String(record["inputTokens"])} input tokens${cost}`
          );
        }
        if (monotonicS() > deadline) {
          return yield* userError(`the page server did not title \`${name}\`'s thread`);
        }
        yield* this.hear(0.5);
      }
    });
  }

  between(
    pageDir: string,
    name: string,
    comments: Readonly<Record<string, string>> = {},
  ): Effect.Effect<Array<string>, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      Object.assign(this.counted, comments);
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const holds = () =>
        settledBetween(leaf, pageDir, this.session, this.counted).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      yield* this.settle(holds, `${name}: the session did not settle`).pipe(
        Effect.catch(() =>
          settledBetween(leaf, pageDir, this.session, this.counted).pipe(
            Effect.andThen(
              Effect.fail(userError(`${name}: the session did not settle`)),
            ),
          ),
        ),
      );
      yield* this.until(
        () => this.listening(),
        `${name}: Leaf does not listen for the session`,
        60,
      );
      const lines: Array<string> = [];
      for (const [step, thread] of Object.entries(comments)) {
        lines.push(`\`${step}\` ${yield* this.titled(pageDir, step, thread)}`);
      }
      return lines;
    });
  }

  passed(
    user: User,
    pageDir: string,
    name: string,
    started: number,
    comments: ReadonlyArray<string> = [],
    detail?: string,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const map = Object.fromEntries(comments.map((each) => [each, user.ids[each]!]));
      const lines = yield* this.between(pageDir, name, map);
      yield* user.passed(
        name,
        started,
        ...lines,
        ...(detail !== undefined ? [detail] : []),
      );
    });
  }

  awaitCommand(text: string, what: string): Effect.Effect<void, CliError.UserError> {
    return this.until(
      () =>
        Effect.sync(() =>
          [...this.runningCommands.values()].some((cmd) => cmd.includes(text)),
        ),
      what,
    );
  }

  userTurn(
    pageDir: string,
    turn: string = USER_TURN,
  ): Effect.Effect<string, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      yield* this.work(turn);
      yield* this.until(
        () => leaf.pageClaim(pageDir).pipe(Effect.map((c) => isTurnOpen(c?.session))),
        "the page's claim did not hold the user's turn open",
      );
      const claim = yield* claimedOf(leaf, pageDir);
      return yield* requireValue(turnIdOf(claim.session), "claim has no open turn id");
    });
  }

  setup(
    pageDir: string,
    request: string = REQUEST,
  ): Effect.Effect<void, CliError.UserError, FileSystem.FileSystem | Path.Path> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      yield* this.say(request);
      yield* this.settle(
        () =>
          Effect.gen({ self: this }, function* () {
            const server = yield* leaf
              .runningServer(pageDir)
              .pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Path.Path, pathService),
              );
            return server !== null && (yield* this.listening());
          }),
        "setup: the page was not served with Leaf listening for the session",
      );
    });
  }

  release(user: User): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      if (user.case === "working") yield* this.work();
      yield* user.release();
      yield* this.settle(
        () => Effect.succeed(true),
        "release: the turn that answered did not end",
      );
    });
  }

  midTurn(
    user: User,
    pageDir: string,
  ): Effect.Effect<string, CliError.UserError, FileSystem.FileSystem | Path.Path> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const turn = yield* this.userTurn(pageDir);
      const comment = yield* user.comment("mid-turn");
      yield* this.until(() => this.idle(), "mid-turn: the user's turn did not end");
      yield* checkFlag(
        yield* user.answered("mid-turn"),
        "mid-turn: the user's turn ended without answering the comment",
      );
      yield* checkFlag(
        (yield* pickedUpTurns(pageDir, comment)).includes(turn),
        `mid-turn: the comment was not picked up in the user's turn ${turn}`,
      );
      yield* this.settle(
        () => user.answered("mid-turn"),
        "mid-turn: the comment was not answered",
      );
      const claim = yield* claimedOf(leaf, pageDir);
      yield* checkFlag(
        turnIdOf(claim.session) === turn,
        "mid-turn: the comment started a turn of its own",
      );
      return comment;
    });
  }

  answeredTwice(
    user: User,
    pageDir: string,
  ): Effect.Effect<string, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const asked = yield* user.comment("answered-twice");
      yield* this.settle(
        () => user.answered("answered-twice"),
        "answered-twice: the agent did not ask its question",
      );
      const questionReplies = yield* answersFor(pageDir, asked);
      const question = yield* requireValue(
        questionReplies[0],
        "answered-twice: the question has no answer",
      );
      const fragment = yield* requireValue(
        loggedFragment(question),
        "answered-twice: the question has no choices",
      );
      const tags = fragment.lfElements.map((r) => r.tag);
      const at = tags.indexOf("lf-options");
      yield* checkFlag(at !== -1, "answered-twice: the question has no lf-options");
      const optIdx = tags.indexOf("lf-option", at);
      yield* checkFlag(optIdx !== -1, "answered-twice: the question has no lf-option");
      const choice = fragment.lfElements[at]!;
      const option = fragment.lfElements[optIdx]!;
      const label = option.attrs["label"] ?? option.attrs["id"] ?? "";
      const server = yield* requireValue(
        yield* leaf.runningServer(pageDir),
        "no page server",
      );
      const client = new PageClient(server.url);
      const words = String(
        (yield* client.post({
          kind: "reply",
          parent: asked,
          attempt: attempt("answered-twice-words"),
          text: `Let's go with “${label}”.`,
        }))["id"],
      );
      yield* this.until(
        () =>
          pickedUpTurns(pageDir, words).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.map((turns) => turns.length > 0),
          ),
        "answered-twice: the session did not take the words in",
      );
      yield* checkFlag(
        (yield* answersFor(pageDir, words)).length === 0,
        "answered-twice: the agent answered the words before the user picked, so the case did not arise",
      );
      const pick = String(
        (yield* client.post({
          kind: "action",
          attempt: attempt("answered-twice-pick"),
          widget: choice.attrs["id"],
          verb: "choose",
          detail: { value: [option.attrs["id"]] },
          answered: true,
        }))["id"],
      );
      yield* this.settle(
        () =>
          Effect.gen(function* () {
            const w = yield* answersFor(pageDir, words).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, pathService),
            );
            const p = yield* answersFor(pageDir, pick).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, pathService),
            );
            return w.length > 0 || p.length > 0;
          }),
        "answered-twice: the agent did not answer",
      );
      yield* checkFlag(
        (yield* answersFor(pageDir, words)).length === 0,
        "answered-twice: the agent answered the words, which the pick had overtaken",
      );
      const replies = yield* answersFor(pageDir, pick);
      yield* checkFlag(
        replies.length === 1,
        `answered-twice: the pick has ${replies.length} answers, not one`,
      );
      const pageState = yield* leaf.readPageState(pageDir);
      const workflows = (pageState["workflows"] ?? []) as ReadonlyArray<
        Readonly<Record<string, unknown>>
      >;
      const owed = workflows
        .map((item) => item["input"])
        .filter((inp) => inp === words || inp === pick);
      yield* checkFlag(
        owed.length === 0,
        `answered-twice: the thread still owes ${JSON.stringify(owed)}`,
      );
      const together = selectPickups(yield* readPageEvents(pageDir), {
        phase: "opened",
      }).some(
        (p) =>
          Array.isArray(p["events"]) &&
          p["events"].includes(words) &&
          p["events"].includes(pick),
      );
      return (
        "`answered-twice`: " +
        (together
          ? "one delivery carried the words and the pick"
          : "the pick reached the session after the words") +
        `; the one answer: ${JSON.stringify(String(replies[0]!["text"] ?? "").slice(0, 200))}`
      );
    });
  }

  escape(
    user: User,
    pageDir: string,
  ): Effect.Effect<boolean, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const turn = yield* this.userTurn(pageDir);
      yield* this.pressEscape();
      yield* this.settle(
        () => this.listening(),
        "escape: the session did not settle listened for after Escape",
      );
      const claim = yield* claimedOf(leaf, pageDir);
      yield* checkFlag(
        turnIdOf(claim.session) === turn,
        "escape: a turn opened after Escape with no new input",
      );
      const [presence, state] = yield* activityOf(leaf, pageDir);
      yield* checkFlag(
        presence === "here" && (state === "waiting" || state === "idle"),
        `escape: the page reads ${presence} and ${state}, not here and idle, after Escape`,
      );
      const stayed = isTurnOpen((yield* leaf.pageClaim(pageDir))?.session, turn);
      yield* user.comment("escape");
      yield* this.settle(
        () => user.answered("escape"),
        "escape: the comment was not answered",
      );
      return stayed;
    });
  }

  edited(
    user: User,
    pageDir: string,
  ): Effect.Effect<string, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const [first, second] = EDITED_NAMES;
      const release = pathService.join(pathService.dirname(pageDir), ".leaf-edited");
      const turn = yield* this.userTurn(pageDir, heldTurn(release));
      const server = yield* requireValue(
        yield* leaf.runningServer(pageDir),
        "no page server",
      );
      const comment = yield* postComment(server.url, "edited");
      yield* this.until(
        () =>
          pickedUpTurns(pageDir, comment).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.map((turns) => turns.includes(turn)),
          ),
        "edited: the user's turn was not handed the comment",
      );
      yield* this.awaitCommand(
        pathService.basename(release),
        "edited: the user's turn did not go on to its second command",
      );
      yield* checkFlag(
        (yield* answersFor(pageDir, comment)).length === 0,
        "edited: the user's turn answered the comment it was told to leave",
      );
      const edit = String(
        (yield* new PageClient(server.url).post({
          kind: "edit",
          message: comment,
          base: comment,
          attempt: attempt("edited-again"),
          text: nameManager(second),
        }))["id"],
      );
      const since = yield* this.compact();
      yield* fs
        .writeFileString(release, "")
        .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
      yield* this.settle(
        () =>
          answersFor(pageDir, edit).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.map((r) => r.length > 0),
          ),
        "edited: the edit was not answered",
      );
      const entered = [...contextRead(yield* since())];
      yield* checkFlag(
        entered.some(([source]) => source.includes("thread reply")),
        "edited: the comment was answered before the session compacted, so the case did not arise",
      );
      const read: Array<string> = [];
      for (const [source, text] of entered) {
        const held = EDITED_NAMES.filter((name) => text.includes(name));
        const delivery = deliveryIn(text) ?? deliveryIn(source);
        if (held.length > 0 || delivery !== null) {
          read.push(
            `${source.slice(0, 160)}${delivery ? `, delivery ${delivery}` : ""}: ` +
              `${held.join(" and ") || "neither name"}`,
          );
        }
      }
      const events = yield* readPageEvents(pageDir);
      const thread = buildThreads(events, new Map()).get(comment);
      const said = (thread?.msgs ?? []).filter((m) => m.author === "agent");
      const active = (yield* user.end.state)["active"] as Readonly<
        Record<string, unknown>
      >;
      const detail = [
        `\`edited\` asked for ${first}, then ${second}; after compacting, the session read:`,
        ...read,
        "and said in the thread:",
        ...said.map(
          (m) =>
            `${m.ephemeral ? "progress" : "answer"}: ${JSON.stringify(m.text ?? "")}`,
        ),
      ].join("\n    ");
      const replies = said.filter((m) => !m.ephemeral).map((m) => String(m.text ?? ""));
      yield* checkFlag(
        (yield* user.end.names(active, second)) &&
          !(yield* user.end.names(active, first)),
        `edited: the page does not name ${second} alone\n${detail}`,
      );
      yield* checkFlag(
        replies.length === 1,
        `edited: the thread has ${replies.length} answers, not one\n${detail}`,
      );
      yield* checkFlag(
        replies[0]!.includes(second),
        `edited: the answer does not name ${second}\n${detail}`,
      );
      return detail;
    });
  }

  quit(pageDir: string): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const leaf = yield* requireValue(this.leaf, "Terminal has no LeafState");
      yield* this.leave();
      yield* checkFlag(
        !isSessionLive(yield* leaf.sessionRecord(this.session)),
        "quit: the session ended without Leaf's SessionEnd",
      );
      yield* checkFlag(
        !(yield* leaf.claimIsActive(yield* leaf.pageClaim(pageDir))),
        "quit: the ended session's claim on the page is still active",
      );
      yield* checkFlag(
        !(yield* this.listening()),
        "quit: Leaf still listens for the ended session",
      );
    });
  }
}
