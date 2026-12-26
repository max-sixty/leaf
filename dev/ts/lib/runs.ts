/**
 * Per-invocation evidence directories (`run-YYYYMMDD-HHMMSS-…`) shared by
 * `leaf-dev suite` and `leaf-dev journey`.
 */
import fs from "node:fs";
import path from "node:path";
import { DateTime, Effect, FileSystem } from "effect";
import type { CliError } from "effect/cli";
import { userError } from "./cli.ts";

export const tryUser = <A>(fn: () => A): Effect.Effect<A, CliError.UserError> =>
  Effect.try({ try: fn, catch: (cause) => userError(String(cause), cause) });

/** Allocate one evidence directory named `run-YYYYMMDD-HHMMSS-…` under `parent`. */
export const evidenceDirectory = Effect.fn("dev.evidenceDirectory")(function* (
  parent: string,
) {
  const stamp = DateTime.formatLocal(DateTime.nowUnsafe(), {
    locale: "sv",
    dateStyle: "short",
    timeStyle: "medium",
  });
  return yield* tryUser(() => {
    fs.mkdirSync(parent, { recursive: true });
    const name = stamp.replace(/[-:]/g, "").replace(" ", "-");
    return fs.mkdtempSync(path.join(parent, `run-${name}-`));
  });
});

/**
 * Allocate one invocation's evidence dir under `<root>/.tmp/<command>`, plus a
 * scratch directory inside it removed when the scope closes.
 */
export const runDirectory = Effect.fn("dev.runDirectory")(function* (
  root: string,
  command: string,
) {
  const outDir = yield* evidenceDirectory(path.join(root, ".tmp", command));
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ directory: outDir, prefix: "work-" })
    .pipe(Effect.mapError((cause) => userError(String(cause), cause)));
  return { outDir, scratch };
});
