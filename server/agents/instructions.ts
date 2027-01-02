/**
 * The contract between Leaf's server code and the code that runs model calls for it in
 * the user's session: Claude Code's hooks module (`hooks/claude-code.ts`) and Pi's
 * extension (`hooks/pi.ts`). The server code decides each call and writes it as an
 * instruction. The module or extension runs the instruction and reports what came of
 * it, and the server code decides what happens next. Pi runs completions only.
 *
 * A light fork answers from the conversation in a request or two and can call no tool,
 * which suits a question the conversation settles. A spawn fork runs in the background
 * as the agent would, with the session's tools and permissions, which suits work such
 * as repairing a page.
 *
 * An instruction holds:
 *
 * - `id`, unique in the session. The module runs each id once, however often it is
 *   listed.
 * - `do`, what to run (below).
 * - `request`, passed to that call unchanged.
 * - `basis`, handed back unchanged with every report. Its `kind` names the step that
 *   takes the result (`Hooks.cmdFork`). A newer Leaf can receive a basis that an older
 *   one wrote, so a change to a basis's shape changes this contract.
 *
 * | `do` | the module runs `request` through | its report adds |
 * | --- | --- | --- |
 * | `report` | nothing | nothing more |
 * | `light-fork` | `$.model.fork` (`lightFork`) | `answer`, or why there is none (`failed`); `usage`, `elapsed_ms` |
 * | `spawn-fork` | `$.agent.spawn` with `subagentType: "fork"` (`spawnFork`), only in the permission modes that keep the fork's calls from asking the user (`UNASKED_MODES` in `hooks/claude-code.ts`) | once the fork ends, `answer`, its final text, or `failed`; `usage`, `elapsed_ms` |
 * | `prompt` | `$.prompt.submit` with `asUser`, which starts a turn on the user's own words once the session is idle (`promptInstruction`) | nothing more, or why it was refused (`failed`) |
 * | `complete` | `$.model.complete` (Claude Code) or `ctx.modelRegistry.streamSimple` (Pi), on the session's model client | `text` (and `model` on Pi), or `failed` with an API error's `status` and `error`; `usage`, `elapsed_ms` |
 *
 * A report is a run of `leaf hook --fork` (`Hooks.cmdFork`). Its payload carries
 * `running`, the calls the main thread is running, each `{"tool", "input"}`, and one of
 * two things:
 *
 * - `turn_end`, sent when a main-loop turn that the model answered ends. The module
 *   reports one turn end at a time, and finishes the instructions in Leaf's reply, with
 *   their reports, before it reports the next. Turns that end meanwhile share that next
 *   report.
 * - the instruction's id (`done`), its `do` and `basis`, and what came of it.
 *
 * Leaf's reply may list instructions to run next (`do`) and a line for the debug log
 * (`log`). The pages follower lists instructions too (`Hooks.cmdPages`), such as a
 * completion that a page server wants.
 *
 * When the step that takes a result fails, Claude Code's module reports the instruction
 * once more, with `failed` and `step_failed`, so that whatever waits on it moves on.
 * Some steps, such as the turn-end check's `written`, still do work when a call failed.
 * On a `step_failed` report such a step applies nothing, since its first run may have
 * applied part of the result.
 *
 * The maintainer chose that the module only carry instructions, rather than run each
 * kind of fork's steps itself. Claude Code keeps the module it loaded while the Leaf it
 * reports to can change, so the module may be the older of the two. A change to what
 * Leaf forks for, asks or does with an answer then needs no change to the module. The
 * module changes only for a call or an event that Leaf starts to use, and an
 * instruction whose `do` it doesn't know comes back `failed`.
 *
 * How the agent hears what a call did is in `agent-queue.ts`.
 */
import { Effect, FileSystem, Path, type PlatformError, Schema } from "effect";
import MarkdownIt from "markdown-it";
import { RefusedError } from "../platform/refusals";
import { pluginRoot } from "../storage/files";

const md = new MarkdownIt();

export type ForkInstruction =
  | {
      readonly id: string;
      readonly do: "report";
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "light-fork";
      readonly request: Readonly<{ readonly prompt: string }>;
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "spawn-fork";
      readonly request: Readonly<{ readonly prompt: string }>;
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "prompt";
      readonly request: Readonly<{ readonly text: string }>;
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "complete";
      readonly request: Readonly<Record<string, unknown>>;
      readonly basis: Readonly<Record<string, unknown>>;
    };

export const lightFork = (
  id: string,
  prompt: string,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "light-fork",
  request: { prompt },
  basis,
});

export const completeInstruction = (
  id: string,
  request: Readonly<Record<string, unknown>>,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "complete",
  request,
  basis,
});

export const spawnFork = (
  id: string,
  prompt: string,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "spawn-fork",
  request: { prompt },
  basis,
});

/**
 * Start a turn on words the user typed on a page, in a session where a call was refused
 * in the turn that took them in.
 *
 * In auto mode Claude Code's check judges a call by what the user said, and it takes
 * nothing that a plugin adds to a running turn as theirs: a hook's context, a wake and
 * `$.prompt.submit` with `wait: false` all arrive as the system's (measured at 2.1.358).
 * `asUser` is Claude Code's way for a plugin to pass on what the person typed, and it
 * waits for the turn to end.
 *
 * `text` is the user's typed messages and nothing else. A picked option's label is the
 * agent's writing, so Leaf never submits one as the user's. Whatever can post on the page
 * as the user can also speak to the check as them this way. Leaf submits only after a
 * refusal, since otherwise the turn that took the words in could act on them.
 */
export const promptInstruction = (id: string, text: string): ForkInstruction => ({
  id,
  do: "prompt",
  request: { text },
  basis: { kind: "prompt" },
});

/** Extract optional `{ usage, elapsedMs }` diagnostics from a module report payload. */
export const runFacts = (
  payload: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  if (payload["usage"] !== undefined && payload["usage"] !== null) {
    out["usage"] = payload["usage"];
  }
  if (payload["elapsed_ms"] !== undefined && payload["elapsed_ms"] !== null) {
    out["elapsedMs"] = payload["elapsed_ms"];
  }
  return out;
};

/** A string that isn't blank. */
export const Words = Schema.String.pipe(Schema.check(Schema.isPattern(/\S/)));

/**
 * The JSON object in a model's reply, from its first `{` to its last `}`, so that a
 * fenced or prefaced one still reads. It may hold no field that `schema` doesn't.
 */
export const readAnswer = <A, I>(
  text: string,
  schema: Schema.Codec<A, I>,
): Effect.Effect<A, RefusedError> => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    return Effect.fail(new RefusedError({ reason: "the answer holds no JSON object" }));
  }
  return Schema.decodeEffect(Schema.fromJsonString(schema))(
    text.slice(start, end + 1),
    { onExcessProperty: "error" },
  ).pipe(
    Effect.mapError(
      (error) =>
        new RefusedError({
          reason: `the answer doesn't fit its schema: ${error.message}`,
        }),
    ),
  );
};

/**
 * Extract one top-level Markdown paragraph opening with `opening`, together with
 * any fenced code blocks (` ``` `, ` ```` `, `~~~`) immediately following it.
 */
export const extractReferenceParagraph = (
  text: string,
  opening: string,
): string | undefined => {
  const lines = text.split(/\r?\n/);
  const tokens = md.parse(text, {});
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type !== "paragraph_open" || token.level !== 0 || token.map === null) {
      continue;
    }
    const [pStart, pEnd] = token.map;
    if (!lines.slice(pStart, pEnd).join("\n").startsWith(opening)) continue;

    let j = i + 1;
    while (
      j < tokens.length &&
      !(tokens[j]!.type === "paragraph_close" && tokens[j]!.level === 0)
    ) {
      j++;
    }
    j++;

    let endLine = pEnd;
    while (
      j < tokens.length &&
      tokens[j]!.type === "fence" &&
      tokens[j]!.level === 0 &&
      tokens[j]!.map !== null
    ) {
      endLine = tokens[j]!.map![1]!;
      j++;
    }
    return lines.slice(pStart, endLine).join("\n").replace(/\n+$/, "");
  }
  return undefined;
};

/**
 * Extract one paragraph (plus any fenced code block immediately after it) from
 * `skills/leaf/references/<name>` opening with `opening`.
 */
export const referenceParagraph = Effect.fn("instructions.referenceParagraph")(
  function* (
    name: string,
    opening: string,
  ): Effect.fn.Return<
    string,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const refPath = pathService.join(root, "skills", "leaf", "references", name);
    const text = yield* fs.readFileString(refPath);
    const found = extractReferenceParagraph(text, opening);
    if (found === undefined) {
      return yield* new RefusedError({
        reason: `${name} has no paragraph opening ${JSON.stringify(opening)}`,
      });
    }
    return found;
  },
);

/** Read several guidance paragraphs from `skills/leaf/references/`. */
export const guidance = (
  passages: ReadonlyArray<readonly [name: string, opening: string]>,
): Effect.Effect<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> => Effect.forEach(passages, ([name, opening]) => referenceParagraph(name, opening));
