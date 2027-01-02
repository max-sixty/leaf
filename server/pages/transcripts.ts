/**
 * What the user and Claude said in Claude Code's sessions, for the search that looks
 * through this machine's pages (`find.ts`): a session keeps the words typed in its window
 * in a transcript, and nowhere on a page. Tool calls and what they answered are left out,
 * since they are most of a transcript and nobody remembers their words.
 *
 * A transcript only grows, so each is read from where the last reading ended.
 */
import { Effect, FileSystem, Path } from "effect";
import { claudeCodeConfigDir } from "../agents/harnesses/claude-code";

export interface Transcript {
  readonly stamp: string;
  readonly cwd: string;
  /** What was said, in order. */
  readonly said: ReadonlyArray<{
    readonly voice: "user" | "agent";
    readonly text: string;
    readonly ts: string;
  }>;
}

interface Line {
  readonly type?: string;
  readonly isMeta?: boolean;
  readonly isSidechain?: boolean;
  readonly timestamp?: string;
  readonly cwd?: string;
  readonly message?: {
    readonly content?:
      | string
      | ReadonlyArray<{ readonly type: string; readonly text?: string }>;
  };
}

const SAID = /^\{[^\n]*"type":"(?:user|assistant)"[^\n]*$/gm;

/** The words of a line, or "" where it holds a tool's or the harness's own. */
const wordsIn = ({ isMeta, isSidechain, message }: Line): string => {
  const content = message?.content ?? "";
  if (isMeta || isSidechain) return "";
  const text =
    typeof content === "string"
      ? content
      : content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  // A hook's, a command's and a notification's words come wrapped in a tag.
  return text.trimStart().startsWith("<") ? "" : text.trim();
};

/** Reads the transcripts that have grown, and gives all of them by session id. */
export const makeTranscripts = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join, basename } = yield* Path.Path;
  const projects = join(yield* claudeCodeConfigDir, "projects");
  const held = new Map<string, Transcript & { readonly end: number }>();
  const read = Effect.gen(function* () {
    const files = yield* fs.readDirectory(projects).pipe(
      Effect.flatMap(
        Effect.forEach((project) =>
          fs.readDirectory(join(projects, project)).pipe(
            Effect.map((names) => names.map((name) => join(projects, project, name))),
            Effect.orElseSucceed((): ReadonlyArray<string> => []),
          ),
        ),
      ),
      Effect.orElseSucceed(() => []),
    );
    yield* Effect.forEach(
      files.flat().filter((file) => file.endsWith(".jsonl")),
      (file) =>
        Effect.gen(function* () {
          const session = basename(file, ".jsonl");
          const size = Number((yield* fs.stat(file)).size);
          const was = held.get(session);
          if (was?.stamp === `${size}`) return;
          const from = was && was.end <= size ? was : undefined;
          const text = yield* Effect.promise(() =>
            Bun.file(file)
              .slice(from?.end ?? 0, size)
              .text(),
          );
          const whole = text.slice(0, text.lastIndexOf("\n") + 1);
          const said = [...(from?.said ?? [])];
          let cwd = from?.cwd ?? "";
          for (const [line] of whole.matchAll(SAID)) {
            const read = JSON.parse(line) as Line;
            cwd = read.cwd ?? cwd;
            const words = wordsIn(read);
            if (words)
              said.push({
                voice: read.type === "user" ? "user" : "agent",
                text: words,
                ts: read.timestamp ?? "",
              });
          }
          const end = (from?.end ?? 0) + Buffer.byteLength(whole);
          held.set(session, { stamp: `${size}`, end, cwd, said });
        }).pipe(Effect.ignore),
      { concurrency: 8 },
    );
    return held as ReadonlyMap<string, Transcript>;
  });
  return { read };
});
