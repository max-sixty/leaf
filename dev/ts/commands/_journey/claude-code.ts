/**
 * The `claude-code` journey: a real interactive Claude Code session in a tmux
 * pane with Leaf's plugin (`dev/leaf-dev journey run claude-code`).
 */
import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Duration, Effect, FileSystem, Path, Predicate, type Scope } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright";
import { INLINE_OPENING, inlineDelivery } from "../../../../server/agents/delivery.ts";
import { NUDGE_OPENING } from "../../../../server/agents/harnesses/types.ts";
import { ATTENTION_OPENING } from "../../../../server/agents/hook-transport.ts";
import { isTurnOpen } from "../../../../server/agents/sessions.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import { parseJsonlObjects } from "../../../../server/records/events.ts";
import { userError } from "../../lib/cli.ts";
import {
  claudeCodeDebugRecords,
  claudeCodeRecords,
  endsTurn,
  instantS,
  LEAF_WAKE,
  type PhaseRecord,
} from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  activityOf,
  answersFor,
  attempt,
  checkFlag,
  execCommand,
  forkSummary,
  type Isolation,
  type JourneyServices,
  type LeafState,
  MODELS,
  monotonicS,
  PageClient,
  pickedUpTurns,
  postComment,
  prepareReviewPage,
  readPageEvents,
  requireValue,
  SLEEP,
  Terminal,
  type User,
  USER_TURN,
  withIsolated,
} from "./shared.ts";
import { claudeEnvironment, claudeHome, withUserAt } from "./website.ts";

const FOLLOW_UP =
  "Hand this to a fork too and carry on: which card would they ask about last, " +
  "and why?";

const DEFERRING_TURN = USER_TURN.replace(
  "Then reply with the single word done.",
  "Leave any Leaf comment unanswered in this turn, then reply with the single word done.",
);

const MANAGED = { permissions: { deny: ["WebSearch"] } };
const GUARD_SEATED = "cc-plugin-sec-default@builtin seated outermost";

const LIVE_STATUS_MAP: Readonly<Record<string, "busy" | "terminal" | "idle">> = {
  busy: "busy",
  waiting: "terminal",
  idle: "idle",
  shell: "idle",
};

// ============================================================================
// Pure helpers & fresh Claude Code state/transcript readers
// ============================================================================

export const asked = (screen: string): string => {
  const lines = screen.split("\n").map((line) => line.trim());
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.startsWith("Do you want to ")) return lines[i]!;
  }
  return "a dialog";
};

/** Whether any recursive descendant of `pid` runs a command line containing `needle`. */
export const runs = Effect.fn("journey.claudeCode.runs")(function* (
  pid: number,
  needle: string,
): Effect.fn.Return<boolean, never, ChildProcessSpawner.ChildProcessSpawner> {
  const out = yield* execCommand("ps", ["-ww", "-eo", "pid=,ppid=,args="]).pipe(
    Effect.orElseSucceed(() => ({ status: 1, stdout: "", stderr: "" })),
  );
  const children = new Map<
    number,
    Array<{ readonly pid: number; readonly args: string }>
  >();
  for (const line of out.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const p = Number(m[1]!);
    const pp = Number(m[2]!);
    const list = children.get(pp) ?? [];
    list.push({ pid: p, args: m[3]! });
    children.set(pp, list);
  }
  const queue = [...(children.get(pid) ?? [])];
  const seen = new Set<number>([pid]);
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (seen.has(next.pid)) continue;
    seen.add(next.pid);
    if (next.args.includes(needle)) return true;
    for (const child of children.get(next.pid) ?? []) queue.push(child);
  }
  return false;
});

const pidIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Fresh uncached Claude Code turn status from `<configDir>/sessions/*.json`,
 * reading immediately without the server harness's 1 s TTL cache.
 */
export const readClaudeCodeState = (
  configDir: string,
  sessionId: string,
): "busy" | "terminal" | "idle" | null => {
  const sessionsDir = path.join(configDir, "sessions");
  if (!fsSync.existsSync(sessionsDir)) return null;
  let newest: { readonly status: string; readonly statusUpdatedAt: number } | undefined;
  for (const name of fsSync.readdirSync(sessionsDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(
        fsSync.readFileSync(path.join(sessionsDir, name), "utf8"),
      ) as Record<string, unknown>;
      if (parsed["sessionId"] !== sessionId) continue;
      if (typeof parsed["pid"] !== "number" || !pidIsAlive(parsed["pid"])) continue;
      if (typeof parsed["status"] !== "string") continue;
      const updated =
        typeof parsed["statusUpdatedAt"] === "number" ? parsed["statusUpdatedAt"] : 0;
      if (newest === undefined || updated > newest.statusUpdatedAt) {
        newest = { status: parsed["status"], statusUpdatedAt: updated };
      }
    } catch {
      // Ignore partial or concurrent rewrite.
    }
  }
  return newest !== undefined ? (LIVE_STATUS_MAP[newest.status] ?? null) : null;
};

const parseTranscriptBytes = (raw: Uint8Array): Array<Record<string, unknown>> => {
  const lastNl = raw.lastIndexOf(0x0a);
  if (lastNl === -1) return [];
  return parseJsonlObjects(raw.subarray(0, lastNl)).map(({ record }) => record);
};

const findSessionTranscript = (home: string, sessionId: string): string | undefined => {
  const projectsDir = path.join(home, ".claude", "projects");
  if (!fsSync.existsSync(projectsDir)) return undefined;
  for (const project of fsSync.readdirSync(projectsDir).sort()) {
    const candidate = path.join(projectsDir, project, `${sessionId}.jsonl`);
    if (fsSync.existsSync(candidate)) return candidate;
  }
  return undefined;
};

export const nativeRecords = (
  home: string,
  sessionId: string,
): Array<Record<string, unknown>> => {
  const filePath = findSessionTranscript(home, sessionId);
  if (filePath === undefined) return [];
  return parseTranscriptBytes(fsSync.readFileSync(filePath));
};

const contextRecord = (
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const attachment = Predicate.isObject(record["attachment"])
    ? (record["attachment"] as Readonly<Record<string, unknown>>)
    : {};
  if (attachment["type"] === "hook_additional_context") {
    const content = Array.isArray(attachment["content"]) ? attachment["content"] : [];
    return {
      type: "system",
      subtype: "hook_response",
      hook_event: attachment["hookEvent"],
      output: content.map(String).join("\n"),
    };
  }
  if (attachment["type"] === "queued_command") {
    return { type: "user", message: { content: attachment["prompt"] } };
  }
  return { ...record };
};

const inlineEvents = (
  content: string,
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const inline = inlineDelivery(content);
  if (inline === undefined) return [];
  const batches = Array.isArray(inline[0]["batches"])
    ? (inline[0]["batches"] as ReadonlyArray<unknown>)
    : [];
  const out: Array<Readonly<Record<string, unknown>>> = [];
  for (const batch of batches) {
    if (!Predicate.isObject(batch)) continue;
    const events = (batch as Readonly<Record<string, unknown>>)["events"];
    if (!Array.isArray(events)) continue;
    for (const ev of events) {
      if (Predicate.isObject(ev)) out.push(ev as Readonly<Record<string, unknown>>);
    }
  }
  return out;
};

const deliveries = (
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
  updateId: string,
): Array<number> => {
  const positions: Array<number> = [];
  for (let i = 0; i < records.length; i++) {
    const attachment = Predicate.isObject(records[i]!["attachment"])
      ? (records[i]!["attachment"] as Readonly<Record<string, unknown>>)
      : {};
    if (attachment["type"] !== "hook_additional_context") continue;
    const contents = Array.isArray(attachment["content"]) ? attachment["content"] : [];
    const hit = contents.some(
      (content) =>
        typeof content === "string" &&
        inlineEvents(content).some((ev) => ev["id"] === updateId),
    );
    if (hit) positions.push(i);
  }
  return positions;
};

const handsOver = (context: string): boolean =>
  inlineDelivery(context) !== undefined || context.includes("<leaf-delivery ");

export const stopContinued = (
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
): boolean =>
  records.some((record) => {
    const attachment = Predicate.isObject(record["attachment"])
      ? (record["attachment"] as Readonly<Record<string, unknown>>)
      : {};
    if (attachment["hookEvent"] !== "Stop") return false;
    const contents = Array.isArray(attachment["content"]) ? attachment["content"] : [];
    return contents.some((c) => typeof c === "string" && handsOver(c));
  });

export const deliveryEnded = (
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
  updateId: string,
): boolean => {
  const found = deliveries(records, updateId);
  if (found.length === 0) return false;
  return records.slice(found.at(-1)!).some((r) => endsTurn(r));
};

const leafRows = (
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Record<string, number> => {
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
    const origin = Predicate.isObject(record["origin"])
      ? (record["origin"] as Readonly<Record<string, unknown>>)
      : {};
    const attachment = Predicate.isObject(record["attachment"])
      ? (record["attachment"] as Readonly<Record<string, unknown>>)
      : {};
    const msg = Predicate.isObject(record["message"])
      ? (record["message"] as Readonly<Record<string, unknown>>)
      : {};
    const content =
      attachment["type"] === "queued_command"
        ? attachment["prompt"]
        : (msg["content"] ?? record["content"]);
    const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
    const kind = text.includes(`<summary>${LEAF_WAKE}</summary>`)
      ? "Stop hook wake"
      : text.includes(NUDGE_OPENING)
        ? "nudge"
        : null;
    if (
      kind !== null &&
      (record["type"] === "user" || attachment["type"] === "queued_command")
    ) {
      close();
      count(kind);
      opened = text.includes("has new input, which arrives with this message");
    } else if (record["type"] === "user" && origin["kind"] === "composer") {
      close();
    } else if (
      record["type"] === "system" &&
      String(record["content"] ?? "").startsWith("leaf:")
    ) {
      count("notice");
    } else if (
      attachment["type"] === "hook_non_blocking_error" ||
      attachment["type"] === "hook_blocking_error"
    ) {
      count("hook error");
    } else if (
      attachment["type"] === "hook_additional_context" &&
      (attachment["hookName"] === "prompt.submit" ||
        attachment["hookName"] === "tool.call") &&
      Array.isArray(attachment["content"]) &&
      attachment["content"].some((part) => String(part).trim().length > 0)
    ) {
      opened = false;
    }
  }
  close();
  return rows;
};

export const claudeCodeEnvironment = (paths: {
  readonly root: string;
  readonly state: string;
  readonly work: string;
  readonly payload: string;
}): Record<string, string> => {
  const home = claudeHome(path.join(paths.root, "home"));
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
};

const slowPromptPath = (place: Isolation): string =>
  path.join(place.root, "slow-prompt");
const toolHoldPath = (place: Isolation): string => path.join(place.root, "tool-hold");

// ============================================================================
// ClaudeCode interactive tmux terminal
// ============================================================================

export class ClaudeCode extends Terminal {
  readonly pane: string;
  readonly home: string;
  readonly exited: string;
  readonly kept: string;
  readonly debug: string;
  readonly evidence: string;
  private readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readCount = 0;
  rows: Record<string, number> = {};

  constructor(
    place: {
      readonly root: string;
      readonly work: string;
      readonly payload: string;
      readonly evidence: string;
    },
    leaf: LeafState,
    spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
    sessionId: string = crypto.randomUUID(),
  ) {
    super(leaf);
    this.session = sessionId;
    this.pane = `leaf-journey-claude-code-${process.pid}`;
    this.home = path.join(place.root, "home");
    this.exited = path.join(place.root, "exited");
    this.kept = path.join(place.evidence, "screen.txt");
    this.debug = path.join(place.evidence, "debug.log");
    this.evidence = place.evidence;
    this.spawner = spawner;
  }

  tmux(...args: ReadonlyArray<string>): Effect.Effect<string> {
    return execCommand("tmux", args).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, this.spawner),
      Effect.map((out) => out.stdout),
      Effect.orElseSucceed(() => ""),
    );
  }

  screen(): Effect.Effect<string> {
    return this.tmux("capture-pane", "-p", "-t", this.pane);
  }

  shown(): Effect.Effect<string> {
    return this.tmux("capture-pane", "-p", "-S", "-", "-t", this.pane);
  }

  keep(label: string): Effect.Effect<void> {
    return this.shown().pipe(
      Effect.map((text) => {
        if (text.length > 0) {
          fsSync.appendFileSync(this.kept, `──── ${label} ────\n${text}\n`);
        }
      }),
    );
  }

  launch(
    place: {
      readonly root: string;
      readonly work: string;
      readonly payload: string;
      readonly evidence: string;
    },
    env: Readonly<Record<string, string>>,
    model: string,
    settings?: Readonly<Record<string, unknown>>,
  ): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const argv = [
        "claude",
        "--session-id",
        this.session,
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
        this.debug,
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
        `echo $? > ${shellQuote(this.exited)}\n`;
      fsSync.writeFileSync(scriptPath, script);

      const assignments = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
      yield* this.tmux(
        "new-session",
        "-d",
        "-s",
        this.pane,
        "-x",
        "200",
        "-y",
        "50",
        "-c",
        place.work,
        ...assignments,
        `bash ${shellQuote(scriptPath)}`,
      );
      yield* this.until(
        () =>
          this.screen().pipe(
            Effect.map((s) => s.includes("? for shortcuts") || s.includes("❯")),
          ),
        "Claude Code did not start",
      );
      const debugText = fsSync.existsSync(this.debug)
        ? fsSync.readFileSync(this.debug, "utf8")
        : "";
      yield* checkFlag(
        debugText.includes(GUARD_SEATED),
        "Claude Code did not seat its guard, so this is no managed session",
      );
    });
  }

  override say(text: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const boxes = (yield* this.screen())
        .split("\n")
        .filter((line) => line.startsWith("❯"));
      if (boxes.length > 0 && boxes.at(-1)!.slice(1).trim().length > 0) {
        yield* this.tmux("send-keys", "-t", this.pane, "C-u");
      }
      yield* this.tmux("send-keys", "-t", this.pane, "-l", text);
      yield* Effect.sleep(Duration.millis(500));
      yield* this.tmux("send-keys", "-t", this.pane, "Enter");
    });
  }

  override pressEscape(
    ended?: () => Effect.Effect<boolean, CliError.UserError>,
  ): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const checkDone = ended ?? (() => this.idle());
      for (let i = 0; i < 3; i++) {
        yield* this.tmux("send-keys", "-t", this.pane, "Escape");
        const deadline = monotonicS() + 5;
        while (monotonicS() < deadline) {
          if (yield* checkDone()) return;
          yield* Effect.sleep(Duration.millis(250));
        }
      }
      return yield* userError(`the turn went on after Escape\n${yield* this.screen()}`);
    });
  }

  state(): "busy" | "terminal" | "idle" | null {
    return readClaudeCodeState(path.join(this.home, ".claude"), this.session);
  }

  override idle(): Effect.Effect<boolean> {
    return Effect.sync(() => this.state() === "idle");
  }

  running(command: string): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const panePid = (yield* this.tmux(
        "display-message",
        "-p",
        "-t",
        this.pane,
        "#{pane_pid}",
      )).trim();
      if (!/^\d+$/.test(panePid)) return false;
      return yield* runs(Number(panePid), command).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, this.spawner),
      );
    });
  }

  sleeping(): Effect.Effect<boolean> {
    return this.running(SLEEP);
  }

  override work(turn: string = USER_TURN): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.until(
        () => this.sleeping().pipe(Effect.map((s) => !s)),
        "an earlier turn's command still runs",
      );
      yield* this.say(turn);
      yield* this.until(
        () => this.sleeping(),
        "the user's turn did not start its command",
      );
    });
  }

  override awaitCommand(
    text: string,
    what: string,
  ): Effect.Effect<void, CliError.UserError> {
    return this.until(() => this.running(text), what);
  }

  approve(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (this.state() !== "terminal") return;
      const screen = yield* this.screen();
      yield* this.tmux("send-keys", "-t", this.pane, "Enter");
      const deadline = monotonicS() + 10;
      while (this.state() === "terminal" && monotonicS() < deadline) {
        yield* Effect.sleep(Duration.millis(100));
      }
      this.approved.push(asked(screen));
    });
  }

  override hear(seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      if (fsSync.existsSync(this.exited)) {
        return yield* userError(`Claude Code exited\n${yield* this.screen()}`);
      }
      yield* this.approve();
      yield* Effect.sleep(Duration.millis(Math.round(seconds * 1000)));
    });
  }

  compacting(): Effect.Effect<boolean> {
    return this.screen().pipe(Effect.map((s) => s.includes("Compacting conversation")));
  }

  override compact(): Effect.Effect<
    () => Effect.Effect<
      ReadonlyArray<Readonly<Record<string, unknown>>>,
      CliError.UserError
    >,
    CliError.UserError
  > {
    return Effect.gen({ self: this }, function* () {
      const before = nativeRecords(this.home, this.session).length;
      yield* this.say("/compact");
      return () =>
        Effect.gen({ self: this }, function* () {
          const records = nativeRecords(this.home, this.session).slice(before);
          const idx = records.findIndex((r) => r["subtype"] === "compact_boundary");
          yield* checkFlag(idx !== -1, "the session did not compact");
          return records.slice(idx).map(contextRecord);
        });
    });
  }

  override records(): Effect.Effect<ReadonlyArray<PhaseRecord>> {
    return Effect.sync(() => {
      const logged = fsSync.existsSync(this.debug)
        ? fsSync.readFileSync(this.debug, "utf8")
        : "";
      return [
        ...claudeCodeRecords(nativeRecords(this.home, this.session)),
        ...claudeCodeDebugRecords(logged),
      ].sort((a, b) => instantS(a.received_at) - instantS(b.received_at));
    });
  }

  override failure(what: string, limit: number): CliError.UserError {
    return userError(`${what} within ${limit.toFixed(0)} s`);
  }

  override between(
    pageDir: string,
    name: string,
    comments: Readonly<Record<string, string>> = {},
  ): Effect.Effect<Array<string>, CliError.UserError, JourneyServices> {
    const baseLines = super.between(pageDir, name, comments);
    return Effect.gen({ self: this }, function* () {
      const lines = yield* baseLines;
      const records = nativeRecords(this.home, this.session);
      yield* checkFlag(
        !stopContinued(records),
        `${name}: a Stop hook continued a turn with input`,
      );
      yield* checkFlag(
        !(yield* this.shown()).includes(INLINE_OPENING),
        `${name}: a delivery was printed in the terminal`,
      );
      this.rows = leafRows(records.slice(this.readCount));
      this.readCount = records.length;
      const barred =
        name === "dropped" || name === "withdrawn"
          ? new Set(["notice"])
          : new Set(["empty", "notice"]);
      yield* checkFlag(
        !Object.keys(this.rows).some((k) => barred.has(k)),
        `${name}: Leaf put an empty wake or a notice in the conversation: ${JSON.stringify(this.rows)}`,
      );
      yield* this.keep(name);
      const shown = Object.entries(this.rows)
        .map(([k, count]) => `${count} ${k}`)
        .join(", ");
      return [...lines, `shown: ${shown || "none"}`];
    });
  }

  override passed(
    user: User,
    pageDir: string,
    name: string,
    started: number,
    comments: ReadonlyArray<string> = [],
    detail?: string,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    const basePassed = super.passed(user, pageDir, name, started, comments, detail);
    return Effect.gen({ self: this }, function* () {
      yield* basePassed;
      const last = user.steps.at(-1);
      if (last !== undefined) last["shown"] = this.rows;
    });
  }

  override leave(): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.say("/exit");
      yield* this.until(
        () => Effect.sync(() => fsSync.existsSync(this.exited)),
        "quit: Claude Code did not exit",
        60,
      );
    });
  }

  close(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      yield* this.tmux("kill-session", "-t", this.pane);
      yield* Effect.sync(() => {
        const projectsDir = path.join(this.home, ".claude", "projects");
        if (!fsSync.existsSync(projectsDir)) return;
        const kept = path.join(this.evidence, "claude");
        for (const project of fsSync.readdirSync(projectsDir)) {
          const dir = path.join(projectsDir, project);
          if (!fsSync.statSync(dir).isDirectory()) continue;
          for (const entry of fsSync.readdirSync(dir)) {
            if (!entry.startsWith(this.session)) continue;
            fsSync.mkdirSync(kept, { recursive: true });
            fsSync.cpSync(path.join(dir, entry), path.join(kept, entry), {
              recursive: true,
            });
          }
        }
      });
    });
  }
}

// ============================================================================
// Claude Code journey steps
// ============================================================================

const runSteps = Effect.fn("journey.claudeCode.steps")(function* (
  cc: ClaudeCode,
  user: User,
  place: Isolation,
) {
  const { page, leaf } = place;
  const session = cc.session;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const step = (
    name: string,
    started: number,
    comments: ReadonlyArray<string> = [],
    detail?: string,
  ) => cc.passed(user, page, name, started, comments, detail);

  const answered =
    (...names: ReadonlyArray<string>) =>
    () =>
      Effect.gen(function* () {
        for (const name of names) {
          if (!(yield* user.answered(name))) return false;
        }
        return yield* cc.idle();
      });

  const closed = (turn: string) =>
    leaf.pageClaim(page).pipe(Effect.map((c) => !isTurnOpen(c?.session, turn)));

  const hookContexts = (event: string, sinceIdx = 0): Array<string> => {
    const out: Array<string> = [];
    for (const record of nativeRecords(cc.home, session).slice(sinceIdx)) {
      const attachment = Predicate.isObject(record["attachment"])
        ? (record["attachment"] as Readonly<Record<string, unknown>>)
        : {};
      if (attachment["hookEvent"] !== event) continue;
      if (Array.isArray(attachment["content"])) {
        for (const c of attachment["content"]) {
          if (typeof c === "string") out.push(c);
        }
      }
    }
    return out;
  };

  const lined = (name: string) =>
    Effect.gen(function* () {
      const fork = yield* requireValue(
        yield* user.fork(name),
        `${name}: no line fork ran on the comment`,
      );
      yield* checkFlag(
        fork["outcome"] === "posted",
        `${name}: the line fork posted no progress message: ${forkSummary(fork)}`,
      );
      const rows = yield* user.end.timings();
      const firstReply = rows[user.ids[name]!]?.milestones["first_reply"];
      yield* checkFlag(
        firstReply?.event_id === fork["line"],
        `${name}: the fork's progress message was not the comment's first reply`,
      );
      return firstReply!.elapsed_s;
    });

  const toolUses = (
    records: ReadonlyArray<Readonly<Record<string, unknown>>>,
    name: string,
  ): Array<Readonly<Record<string, unknown>>> => {
    const out: Array<Readonly<Record<string, unknown>>> = [];
    for (const record of records) {
      if (record["type"] !== "assistant") continue;
      const msg = Predicate.isObject(record["message"])
        ? (record["message"] as Readonly<Record<string, unknown>>)
        : {};
      const content = Array.isArray(msg["content"]) ? msg["content"] : [];
      for (const part of content) {
        if (
          Predicate.isObject(part) &&
          part["type"] === "tool_use" &&
          part["name"] === name
        ) {
          out.push({ ...part, at: record["timestamp"] });
        }
      }
    }
    return out;
  };

  const subagents = (): Record<
    string,
    {
      readonly meta: Record<string, unknown>;
      readonly records: Array<Record<string, unknown>>;
    }
  > => {
    const transcript = findSessionTranscript(cc.home, session);
    if (!transcript) return {};
    const kept = path.join(transcript.slice(0, -".jsonl".length), "subagents");
    if (!fsSync.existsSync(kept)) return {};
    const out: Record<
      string,
      {
        readonly meta: Record<string, unknown>;
        readonly records: Array<Record<string, unknown>>;
      }
    > = {};
    for (const name of fsSync.readdirSync(kept).sort()) {
      if (!name.endsWith(".meta.json")) continue;
      const stem = name.slice(0, -".meta.json".length);
      const id = stem.startsWith("agent-") ? stem.slice("agent-".length) : stem;
      const meta = JSON.parse(
        fsSync.readFileSync(path.join(kept, name), "utf8"),
      ) as Record<string, unknown>;
      const jsonl = path.join(kept, `${stem}.jsonl`);
      const records = fsSync.existsSync(jsonl)
        ? parseTranscriptBytes(fsSync.readFileSync(jsonl))
        : [];
      out[id] = { meta, records };
    }
    return out;
  };

  const posted = (
    records: ReadonlyArray<Readonly<Record<string, unknown>>>,
    answerId: string,
  ): boolean => {
    const calls = new Set(
      toolUses(records, "Bash")
        .filter((c) => {
          const inp = Predicate.isObject(c["input"])
            ? (c["input"] as Readonly<Record<string, unknown>>)
            : {};
          return String(inp["command"] ?? "").includes("thread reply");
        })
        .map((c) => c["id"]),
    );
    return records.some((record) => {
      if (record["type"] !== "user") return false;
      const msg = Predicate.isObject(record["message"])
        ? (record["message"] as Readonly<Record<string, unknown>>)
        : {};
      const content = Array.isArray(msg["content"]) ? msg["content"] : [];
      return content.some(
        (part) =>
          Predicate.isObject(part) &&
          calls.has(part["tool_use_id"]) &&
          JSON.stringify(part["content"]).includes(answerId),
      );
    });
  };

  const references = (updateId: string): Array<string> => {
    const records = nativeRecords(cc.home, session);
    const refs: Array<string> = [];
    for (const pos of deliveries(records, updateId)) {
      const attachment = Predicate.isObject(records[pos]!["attachment"])
        ? (records[pos]!["attachment"] as Readonly<Record<string, unknown>>)
        : {};
      const contents = Array.isArray(attachment["content"])
        ? attachment["content"]
        : [];
      for (const content of contents) {
        if (typeof content !== "string") continue;
        for (const ev of inlineEvents(content)) {
          if (
            ev["id"] === updateId &&
            Predicate.isObject(ev["answer"]) &&
            typeof (ev["answer"] as Readonly<Record<string, unknown>>)["ref"] ===
              "string"
          ) {
            refs.push(
              String((ev["answer"] as Readonly<Record<string, unknown>>)["ref"]),
            );
          }
        }
      }
    }
    return refs;
  };

  const delegated = Effect.fn("journey.claudeCode.delegated")(function* (
    name: string,
    updateId: string,
  ) {
    yield* cc.until(
      () =>
        Effect.gen(function* () {
          const reps = yield* answersFor(page, updateId).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
          );
          return reps.length > 0 && (yield* cc.idle());
        }),
      `${name}: nobody answered the message`,
      240,
    );
    const forks = user.readForksFn ? yield* user.readForksFn() : [];
    const lineFork = yield* requireValue(
      [...forks]
        .reverse()
        .find((r) => Array.isArray(r["inputs"]) && r["inputs"].includes(updateId)),
      `${name}: no line fork ran on the message`,
    );
    yield* checkFlag(
      lineFork["outcome"] === "posted",
      `${name}: the line fork posted no progress message: ${forkSummary(lineFork)}`,
    );
    const refs = references(updateId);
    yield* checkFlag(refs.length > 0, `${name}: no delivery handed it over`);
    const replies = yield* answersFor(page, updateId);
    yield* checkFlag(
      replies.length === 1,
      `${name}: the message has ${replies.length} answers`,
    );
    const allSubs = subagents();
    const workers = Object.entries(allSubs).filter(([, kept]) =>
      posted(kept.records, String(replies[0]!["id"])),
    );
    yield* checkFlag(
      workers.length === 1,
      `${name}: no subagent answered it; subagents: ${JSON.stringify(
        Object.values(allSubs).map((k) => k.meta["agentType"]),
      )}`,
    );
    const [agent, worker] = workers[0]!;
    yield* checkFlag(
      worker.meta["agentType"] === "fork",
      `${name}: a ${String(worker.meta["agentType"])} subagent answered it, not a fork of the session`,
    );
    const leaked = worker.records.some((rec) => {
      const att = Predicate.isObject(rec["attachment"])
        ? (rec["attachment"] as Readonly<Record<string, unknown>>)
        : {};
      const contents = Array.isArray(att["content"]) ? att["content"] : [];
      return contents.some(
        (c) => typeof c === "string" && inlineDelivery(c) !== undefined,
      );
    });
    yield* checkFlag(!leaked, `${name}: a Leaf hook handed the subagent a delivery`);
    const reminded = hookContexts("UserPromptSubmit").some(
      (content) =>
        content.includes("with no answer") && refs.some((ref) => content.includes(ref)),
    );
    yield* checkFlag(
      !reminded,
      `${name}: Leaf reminded the session of the message as owed, so it never started it`,
    );
    return [agent, worker] as const;
  });

  // 1. release
  let started = monotonicS();
  yield* cc.release(user);
  const releaseFork = yield* requireValue(
    yield* user.fork("release"),
    "release: no line fork ran on the ask",
  );
  yield* step(
    "release",
    started,
    ["release"],
    `\`release\`: ${forkSummary(releaseFork)}`,
  );

  // 2. fork-busy & fork-follow-up
  const server = yield* requireValue(
    yield* leaf.runningServer(page),
    "the page has no server",
  );
  started = monotonicS();
  yield* cc.userTurn(page);
  const askedId = yield* user.comment("fork-busy");
  const [agent, worker] = yield* delegated("fork-busy", askedId);
  const evsBefore = yield* readPageEvents(page);
  const sentTs = instantS(evsBefore.find((e) => e.id === askedId)!.ts);
  const [forkReply] = yield* answersFor(page, askedId);

  const notified = () =>
    Effect.sync(() =>
      nativeRecords(cc.home, session).some((record) => {
        const att = Predicate.isObject(record["attachment"])
          ? (record["attachment"] as Readonly<Record<string, unknown>>)
          : {};
        return (
          (record["type"] === "user" || att["type"] === "queued_command") &&
          JSON.stringify(record).includes(`<task-id>${agent}</task-id>`)
        );
      }),
    );
  yield* cc.settle(
    notified,
    "fork-busy: Claude Code never told the session its subagent finished",
  );
  const woke = claudeCodeRecords(nativeRecords(cc.home, session)).some(
    (r) =>
      r.type === "turn_start" &&
      instantS(r.received_at) > sentTs &&
      r.origin === "task_notification",
  );
  const evMap = new Map((yield* readPageEvents(page)).map((e) => [e.id, e]));
  const forkBusyRec = (yield* user.fork("fork-busy"))!;
  const afterS = (id: string) => instantS(evMap.get(id)!.ts) - sentTs;
  yield* step(
    "fork-busy",
    started,
    ["fork-busy"],
    `\`fork-busy\`: the line fork's progress message came ` +
      `${afterS(String(forkBusyRec["line"])).toFixed(1)} s after the message, and the ` +
      `session's ${String(worker.meta["agentType"])} subagent ${agent} ` +
      `answered it at ${afterS(String(forkReply!["id"])).toFixed(1)} s; Claude Code's notice of ` +
      `its end ${woke ? "started a turn" : "joined a running turn"}: ` +
      JSON.stringify(String(forkReply!["text"] ?? "").slice(0, 200)),
  );

  started = monotonicS();
  yield* cc.userTurn(page);
  const more = String(
    (yield* new PageClient(server.url).post({
      kind: "reply",
      parent: askedId,
      attempt: attempt("fork-follow-up"),
      text: FOLLOW_UP,
    }))["id"],
  );
  const [again] = yield* delegated("fork-follow-up", more);
  if (again === agent) {
    const addresses = new Set(
      [agent, `agent-${agent}`, worker.meta["name"]].filter(
        (v): v is string => typeof v === "string",
      ),
    );
    const sentMsg = toolUses(nativeRecords(cc.home, session), "SendMessage").some(
      (call) => {
        const inp = Predicate.isObject(call["input"])
          ? (call["input"] as Readonly<Record<string, unknown>>)
          : {};
        return typeof inp["to"] === "string" && addresses.has(inp["to"]);
      },
    );
    yield* checkFlag(
      sentMsg,
      `fork-follow-up: ${agent} answered it, but the session sent nothing to it`,
    );
  }
  const evMap2 = new Map((yield* readPageEvents(page)).map((e) => [e.id, e]));
  const [followReply] = yield* answersFor(page, more);
  yield* step(
    "fork-follow-up",
    started,
    [],
    "`fork-follow-up`: the session passed the message on to " +
      (again === agent
        ? `${agent}, the thread's subagent`
        : `a new subagent ${again}`) +
      `, which answered it ${(instantS(String(followReply!["ts"])) - instantS(evMap2.get(more)!.ts)).toFixed(1)} s after ` +
      `it was sent: ${JSON.stringify(String(followReply!["text"] ?? "").slice(0, 200))}`,
  );

  // 3. answered-twice
  started = monotonicS();
  const twiceDetail = yield* cc.answeredTwice(user, page);
  yield* step("answered-twice", started, [], twiceDetail);

  // 4. mid-turn
  started = monotonicS();
  const midTurnId = yield* cc.midTurn(user, page);
  const midRecords = nativeRecords(cc.home, session);
  yield* checkFlag(
    deliveries(midRecords, midTurnId).some((pos) => {
      const att = Predicate.isObject(midRecords[pos]!["attachment"])
        ? (midRecords[pos]!["attachment"] as Readonly<Record<string, unknown>>)
        : {};
      return att["hookName"] === "tool.call";
    }),
    "mid-turn: no tool call handed the exact input to the model",
  );
  const firstLineS = yield* lined("mid-turn");
  yield* step(
    "mid-turn",
    started,
    ["mid-turn"],
    `\`mid-turn\` had the line fork's progress message after ${firstLineS.toFixed(1)} s`,
  );

  // 5. ending
  started = monotonicS();
  let turn = yield* cc.userTurn(page);
  const firstComment = yield* user.comment("first");
  yield* cc.until(
    () =>
      pickedUpTurns(page, firstComment).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
        Effect.map((t) => t.length > 0),
      ),
    "ending: `first` was not picked up",
  );
  const endingComment = yield* user.comment("ending");
  yield* cc.until(
    answered("first", "ending"),
    "ending: the comments were not answered",
  );
  yield* checkFlag(
    (yield* pickedUpTurns(page, endingComment)).includes(turn),
    "ending: the running turn did not pick up `ending`",
  );
  yield* step("ending", started, ["first", "ending"]);

  // 6. escape
  started = monotonicS();
  const stayed = yield* cc.escape(user, page);
  yield* step(
    "escape",
    started,
    ["escape"],
    `after Escape: turn ${stayed ? "open" : "closed"}`,
  );

  // 7. woken
  started = monotonicS();
  turn = yield* cc.userTurn(page);
  const wokenId = yield* user.comment("woken");
  yield* Effect.sleep(Duration.seconds(2));
  yield* checkFlag(
    (yield* cc.sleeping()) &&
      (yield* cc.listening()) &&
      (yield* pickedUpTurns(page, wokenId)).length === 0,
    "woken: the comment did not wait for the running turn",
  );
  yield* cc.pressEscape(() =>
    Effect.gen(function* () {
      return (yield* cc.idle()) || (yield* closed(turn));
    }),
  );
  yield* cc.until(
    () =>
      Effect.gen(function* () {
        return (yield* cc.listening()) || (yield* closed(turn));
      }),
    "woken: no watch after Escape",
    30,
  );
  const actAfterEscape = yield* activityOf(leaf, page);
  const escapedDetail =
    `after Escape: turn ${(yield* closed(turn)) ? "closed" : "open"}, ` +
    `${(yield* cc.listening()) ? "a" : "no"} watch running, the page reads ` +
    actAfterEscape.join(" and ");
  yield* cc.until(answered("woken"), "woken: the watch after Escape did not answer it");
  yield* user.comment("after-wake");
  yield* cc.until(
    answered("woken", "after-wake"),
    "woken: the comments were not answered",
  );
  yield* step("woken", started, ["woken", "after-wake"], escapedDetail);

  const drop = (
    updateId: string,
    releaseFn: () => Effect.Effect<void> = () => Effect.void,
  ) =>
    Effect.gen(function* () {
      const slow = slowPromptPath(place);
      fsSync.writeFileSync(slow, "");
      yield* Effect.ensuring(
        Effect.gen(function* () {
          yield* releaseFn();
          yield* cc.until(
            () =>
              pickedUpTurns(page, updateId).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Path.Path, pathService),
                Effect.map((turns) => turns.length > 0 && !fsSync.existsSync(slow)),
              ),
            `${updateId}: no hook handed it over`,
            90,
          );
        }),
        Effect.sync(() => fsSync.rmSync(slow, { force: true })),
      );
      yield* checkFlag(
        cc.state() === "busy",
        `${updateId}: the slow hook ended before Escape could land`,
      );
      const held = nativeRecords(cc.home, session).length;
      yield* cc.tmux("send-keys", "-t", cc.pane, "Escape");
      return held;
    });

  const since = (held: number) => nativeRecords(cc.home, session).slice(held);

  // 8. dropped
  started = monotonicS();
  const droppedId = yield* user.comment("dropped");
  let held = yield* drop(droppedId);
  yield* cc.until(answered("dropped"), "dropped: the comment was not answered", 120);
  yield* checkFlag(
    deliveries(since(held), droppedId).length > 0,
    "dropped: no hook delivered the comment again after Escape",
  );
  yield* step("dropped", started, ["dropped"]);

  // 9. withdrawn
  started = monotonicS();
  const wdComment = yield* postComment(
    server.url,
    "withdrawn",
    "Never mind, I'll check this myself.",
  );
  const withdrawal = String(
    (yield* new PageClient(server.url).post({
      kind: "undo",
      undoes: wdComment,
      attempt: attempt("undo"),
    }))["id"],
  );
  held = yield* drop(withdrawal);
  yield* cc.until(
    () => Effect.sync(() => deliveryEnded(since(held), withdrawal)),
    "withdrawn: the take-back Escape dropped never reached the agent",
    120,
  );
  yield* step("withdrawn", started);

  // 10. boundary
  started = monotonicS();
  const hold = toolHoldPath(place);
  fsSync.mkdirSync(hold, { recursive: true });
  const escaped = yield* Effect.ensuring(
    Effect.gen(function* () {
      const answerHeld = () =>
        Effect.gen(function* () {
          const calls = fsSync.existsSync(hold) ? fsSync.readdirSync(hold) : [];
          if (calls.length > 0 && (yield* user.answered("first-wake"))) {
            return true;
          }
          for (const call of calls) {
            fsSync.rmSync(path.join(hold, call), { force: true });
          }
          return false;
        });
      yield* user.comment("first-wake");
      yield* cc.until(
        answerHeld,
        "boundary: the wake's turn did not answer its comment",
      );
      const boundaryId = yield* user.comment("boundary");
      const atEscape = yield* drop(boundaryId, () =>
        Effect.sync(() => fsSync.rmSync(hold, { recursive: true, force: true })),
      );
      return [boundaryId, atEscape] as const;
    }),
    Effect.sync(() => fsSync.rmSync(hold, { recursive: true, force: true })),
  );
  const [boundaryId, atEscape] = escaped;
  yield* cc.until(() => cc.idle(), "boundary: Escape did not end the turn");
  yield* cc.say("Carry on.");
  yield* cc.until(
    answered("first-wake", "boundary"),
    "boundary: the comment Escape kept was not answered",
    150,
  );
  const bRecords = nativeRecords(cc.home, session);
  const handed = deliveries(bRecords, boundaryId);
  yield* checkFlag(
    handed.length === 1,
    `boundary: the comment Escape kept was handed over ${handed.length} times`,
  );
  const firstHandedAtt = Predicate.isObject(bRecords[handed[0]!]!["attachment"])
    ? (bRecords[handed[0]!]!["attachment"] as Readonly<Record<string, unknown>>)
    : {};
  yield* checkFlag(
    firstHandedAtt["hookName"] === "tool.call",
    "boundary: the comment reached the turn by a prompt, not a tool boundary",
  );
  yield* checkFlag(
    hookContexts("UserPromptSubmit", atEscape).some(
      (c) => c.includes(ATTENTION_OPENING) && c.includes(boundaryId),
    ),
    "boundary: no prompt after Escape named the comment as owed",
  );
  yield* step("boundary", started, ["first-wake", "boundary"]);

  // 11. deferred
  started = monotonicS();
  const beforeDeferred = nativeRecords(cc.home, session).length;
  turn = yield* cc.userTurn(page, DEFERRING_TURN);
  const deferredId = yield* user.comment("deferred");
  yield* cc.until(() => closed(turn), "deferred: the user's turn did not end");
  yield* checkFlag(
    !(yield* user.answered("deferred")),
    "deferred: the user's turn answered the comment it was told to leave",
  );
  yield* cc.until(
    answered("deferred"),
    "deferred: the comment the turn left was not answered",
  );
  yield* checkFlag(
    !hookContexts("Stop", beforeDeferred).some((c) => c.includes(ATTENTION_OPENING)),
    "deferred: a Stop hook continued the user's turn over the owed comment",
  );
  yield* checkFlag(
    hookContexts("UserPromptSubmit").some(
      (c) => c.includes(ATTENTION_OPENING) && c.includes(deferredId),
    ),
    "deferred: no prompt of a later turn named the owed comment",
  );
  yield* step("deferred", started, ["deferred"]);

  // 12. compacting
  started = monotonicS();
  yield* cc.compact();
  yield* cc.until(
    () => cc.compacting(),
    "compacting: the compaction did not start",
    30,
  );
  yield* user.comment("compacting");
  yield* checkFlag(
    yield* cc.compacting(),
    "compacting: the compaction ended before the comment",
  );
  yield* cc.until(answered("compacting"), "compacting: the comment was not answered");
  yield* step("compacting", started, ["compacting"]);

  // 13. edited
  started = monotonicS();
  const editedDetail = yield* cc.edited(user, page);
  yield* step("edited", started, [], editedDetail);

  // 14. quit
  started = monotonicS();
  yield* cc.quit(page);
  yield* user.passed("quit", started);
});

export const answeringClaudeCode = Effect.fn("journey.claudeCode.answering")(function* (
  browser: Playwright.Browser | null,
  sandbox: boolean,
): Effect.fn.Return<
  readonly [User, () => Effect.Effect<void, CliError.UserError, JourneyServices>],
  CliError.UserError,
  JourneyServices | Scope.Scope
> {
  yield* checkFlag(Bun.which("tmux") !== null, "the claude-code journey drives tmux");
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const place = yield* withIsolated("claude-code", (paths) =>
    Effect.sync(() => claudeCodeEnvironment(paths)),
  );
  yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
  const slow = shellQuote(slowPromptPath(place));
  const call = `${shellQuote(toolHoldPath(place))}/$$`;
  const hooks: Record<string, Array<Record<string, unknown>>> = {
    UserPromptSubmit: [
      {
        hooks: [
          {
            type: "command",
            command: `if rm ${slow} 2>/dev/null; then sleep 6; fi`,
            timeout: 20,
          },
        ],
      },
    ],
    PostToolBatch: [
      {
        hooks: [
          {
            type: "command",
            command: `if rm ${slow} 2>/dev/null; then sleep 6; fi`,
            timeout: 20,
          },
        ],
      },
    ],
    PostToolUse: [
      {
        hooks: [
          {
            type: "command",
            command: `touch ${call} 2>/dev/null || exit 0; while [ -e ${call} ]; do sleep 0.1; done`,
            timeout: 120,
          },
        ],
      },
    ],
  };
  const settings: Record<string, unknown> = { hooks };
  if (sandbox) {
    settings["sandbox"] = {
      enabled: true,
      failIfUnavailable: true,
      network: { allowedDomains: ["127.0.0.1"] },
    };
  }

  const cc = new ClaudeCode(place, place.leaf, spawner);
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* cc.keep("end");
      yield* cc.close();
    }),
  );
  yield* cc.launch(place, place.env, MODELS["claude-code"], settings);
  const started = monotonicS();
  yield* cc.setup(place.page);
  const user = yield* withUserAt(browser, place, cc, started);
  return [user, () => runSteps(cc, user, place)] as const;
});
