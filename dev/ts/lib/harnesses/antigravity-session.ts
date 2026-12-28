/**
 * An eval's live Antigravity session, over `agy acp` (`antigravity.ts`).
 *
 * `agy` reports no end for a turn that Leaf's page server wakes, so this reads one from
 * Leaf's record of the session and from `agy`'s own index, each with the code of the arm
 * under test, loaded into this process (`arm-modules.ts`). So it runs on Bun alone.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Effect, Layer, Option, Queue } from "effect";
import type * as AntigravityMod from "../../../../server/agents/harnesses/antigravity.ts";
import type * as LiveLayerMod from "../../../../server/agents/live-layer.ts";
import type * as SessionsMod from "../../../../server/agents/sessions.ts";
import { armModule, underState } from "../arm-modules.ts";
import { REPO_ROOT } from "../repo.ts";
import {
  ACP_USAGE,
  acpResult,
  acpUpdate,
  addDirs,
  authorRuntime,
  openAcp,
  reply,
  toolCall,
  transcriptUsage,
  usageOf,
} from "./antigravity.ts";
import {
  asRecord,
  type ChildOptions,
  type JsonRecord,
  type LiveChild,
  liveRecords,
  nativeRecords,
  nowMs,
} from "./child.ts";
import { childState } from "./sandbox.ts";

/** Leaf's record of `session`, as the arm wrote it under the state home `state`. */
const readLifecycle = Effect.fnUntraced(function* (
  arm: string,
  state: string,
  session: string,
) {
  const [{ Sessions }, { LiveAgentsLayer }] = yield* Effect.all([
    armModule<typeof SessionsMod>(arm, "agents/sessions.ts"),
    armModule<typeof LiveLayerMod>(arm, "agents/live-layer.ts"),
  ]);
  return yield* underState(
    state,
    LiveAgentsLayer,
    Sessions.pipe(Effect.flatMap((sessions) => sessions.readLifecycle(session))),
  );
});

/** Whether `agy`'s index in `appData` says `session` is running, or null where it says
 *  neither. */
const summaryIsBusy = Effect.fnUntraced(function* (
  arm: string,
  state: string,
  session: string,
  appData: string,
) {
  const mod = yield* armModule<typeof AntigravityMod>(
    arm,
    "agents/harnesses/antigravity.ts",
  );
  return yield* underState(
    state,
    Layer.empty,
    mod.readSummaryRow(session, appData).pipe(Effect.map(mod.summaryBusy)),
  );
});

/**
 * An isolated `agy acp` session. A turn it is prompted for ends with that prompt's
 * response. A turn that Leaf's page server wakes has no such response: it begins with the
 * session's first activity, or with a new turn in Leaf's record of the session, and ends
 * once Leaf's `Stop` hook has closed that turn and `agy`'s own index says the
 * conversation is idle. Its usage is read from `agy`'s transcript.
 */
export const antigravityChild = Effect.fn("antigravity.child")(function* (
  options: ChildOptions,
) {
  const { cwd, model, payload, resume, stderr } = options;
  const { home, launcher, env } = yield* authorRuntime(options);
  const rawPath = nativeRecords(stderr, "agy");
  fsSync.writeFileSync(rawPath, "");
  const appData = path.join(home, ".gemini", "antigravity-cli");
  const arm = payload ?? REPO_ROOT;
  const state = env["XDG_STATE_HOME"] ?? childState(cwd);
  const live = yield* liveRecords("antigravity", options);

  let session = "";
  let prompted: number | null = null;
  let woken = false;
  let ended = false;
  let started = nowMs();
  let chunks = "";
  let last = "";
  let transcriptRead = 0;

  const transcript = () =>
    path.join(
      appData,
      "brain",
      session,
      ".system_generated",
      "logs",
      "transcript_full.jsonl",
    );
  /** What the transcript has gained since it was last read. */
  const newTranscript = (): string => {
    if (!fsSync.existsSync(transcript())) return "";
    const bytes = fsSync.readFileSync(transcript());
    const gained = bytes.subarray(transcriptRead).toString("utf8");
    transcriptRead = bytes.length;
    return gained;
  };
  const flush = (): void => {
    if (chunks) {
      live.emit(reply(chunks));
      last = chunks;
    }
    chunks = "";
  };
  const begin = (): void => {
    started = nowMs();
    chunks = "";
    live.emit({ type: "turn_started", session_id: session });
  };
  const finish = (error: unknown, usage: object): void => {
    flush();
    live.emit({
      type: "result",
      session_id: session,
      model,
      is_error: error !== null,
      result: last,
      error,
      num_turns: 1,
      duration_ms: nowMs() - started,
      ...usage,
    });
    last = "";
    woken = false;
    prompted = null;
    ended = true;
  };

  const hear = (message: JsonRecord): void => {
    if (prompted !== null && message["id"] === prompted) {
      newTranscript();
      const { usage } = asRecord(message["result"]);
      finish(message["error"] ?? null, usageOf(usage, ACP_USAGE));
      return;
    }
    const update = acpUpdate(message);
    if (update === null) return;
    const { kind, text } = update;
    const activity =
      kind === "tool_call" ||
      kind === "tool_call_update" ||
      kind === "agent_message_chunk" ||
      kind === "agent_thought_chunk";
    if (activity && prompted === null && !woken) {
      woken = true;
      begin();
    }
    if (kind === "tool_call") {
      flush();
      const name = String(update.update["name"] || update.name);
      live.emit(toolCall(update.callId, name, update.input));
    } else if (kind === "tool_call_update" && update.ended) {
      live.emit(acpResult(update));
    } else if (kind === "agent_message_chunk" && typeof text === "string") {
      chunks += text;
    }
  };

  const acp = yield* openAcp(launcher, {
    args: addDirs(options.dirs),
    cwd,
    env,
    stderrPath: stderr,
    rawPath,
    hear,
    resume,
    model,
  });
  session = acp.session;
  newTranscript();

  const ask = (text: string) =>
    acp.prompt(text, (id) => {
      prompted = id;
      begin();
    });
  /** The last turn in Leaf's record of the session, and whether it is open. */
  const leafTurn = readLifecycle(arm, state, session).pipe(
    Effect.map((found) =>
      found === null || found.turn.kind === "unstarted"
        ? { turn: null, open: false }
        : {
            turn: found.turn.id,
            open: found.turn.kind === "open" && found.endedAt === null,
          },
    ),
  );
  let lastTurn: string | null = null;

  /** Begin or finish a turn that Leaf woke, by what Leaf and `agy` recorded of it. */
  const followWake = Effect.gen(function* () {
    const { turn, open } = yield* leafTurn;
    if (ended) {
      ended = false;
      lastTurn = turn;
    } else if (!woken) {
      if (open && turn !== lastTurn) {
        woken = true;
        begin();
      }
    } else if (!open) {
      const busy = yield* summaryIsBusy(arm, state, session, appData);
      if (busy === false) finish(null, transcriptUsage(newTranscript()));
    }
  });

  const outbox = yield* Queue.unbounded<string>();
  let closing = false;
  yield* live.run(
    Effect.gen(function* () {
      yield* ask(options.prompt);
      while (true) {
        if (prompted === null && !woken) {
          const next = yield* Queue.poll(outbox);
          if (Option.isSome(next)) yield* ask(next.value);
        }
        const heard = yield* acp.receive(0.25);
        if (heard === null && prompted === null) yield* followWake;
      }
    }).pipe(
      // A closed session's process has stopped, once its last records are read.
      Effect.catch((error) => (closing ? Effect.void : Effect.fail(error))),
    ),
  );
  return {
    records: live.records,
    send: (text) => Queue.offer(outbox, text).pipe(Effect.asVoid),
    close: Effect.suspend(() => {
      closing = true;
      return acp.terminate;
    }),
    nativeSessions: path.join(appData, "brain"),
  } satisfies LiveChild;
});
