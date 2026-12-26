import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Config, DateTime, Effect, FileSystem, Option } from "effect";
import { CliError } from "effect/cli";

/** Build a `CliError.UserError` with a user-facing message and optional cause. */
export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });

export const tryUser = <A>(fn: () => A): Effect.Effect<A, CliError.UserError> =>
  Effect.try({ try: fn, catch: (cause) => userError(String(cause), cause) });

/** Extract `-r` / `--require` module specifiers from a `NODE_OPTIONS` string. */
export const parseNodeOptionRequires = (raw: string): Array<string> => {
  const tokens: Array<string> = [];
  let current = "";
  let inQuotes = false;
  let hasToken = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (
        ch === "\\" &&
        i + 1 < raw.length &&
        (raw[i + 1] === '"' || raw[i + 1] === "\\")
      ) {
        current += raw[++i]!;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }
  if (hasToken) tokens.push(current);

  const modules: Array<string> = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === "-r" || tok === "--require") {
      const next = tokens[i + 1];
      if (next !== undefined && next.length > 0) {
        modules.push(next);
        i += 1;
      }
    } else if (tok.startsWith("--require=")) {
      const val = tok.slice("--require=".length);
      if (val.length > 0) modules.push(val);
    } else if (tok.startsWith("-r=")) {
      const val = tok.slice("-r=".length);
      if (val.length > 0) modules.push(val);
    }
  }
  return modules;
};

/**
 * Load any `-r` / `--require` modules named in `NODE_OPTIONS`, matching Node's
 * preload contract on Bun (which ignores `NODE_OPTIONS`).
 */
export const loadNodeOptionRequires: Effect.Effect<void, CliError.UserError> =
  Effect.gen(function* () {
    const raw = yield* Config.option(Config.String("NODE_OPTIONS")).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );
    if (Option.isNone(raw) || raw.value.trim().length === 0) return;
    const modules = parseNodeOptionRequires(raw.value);
    if (modules.length === 0) return;
    const req = createRequire(path.join(process.cwd(), "package.json"));
    for (const specifier of modules) {
      yield* tryUser(() => {
        req(specifier);
      });
    }
  });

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

/** Allocate one invocation's evidence dir named `run-YYYYMMDD-HHMMSS-…`, and a scratch
 * directory in it that is removed when the scope closes. */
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
