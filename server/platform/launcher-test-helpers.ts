/** What the tests that run `bin/leaf` share: a clean environment, stubs, registrations. */
import { assert } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import antigravityHooks from "../../hooks.json";
import claudeCodeHooks from "../../hooks/hooks.json";
import codexHooks from "../../hooks/codex.json";
import type { EnvironmentHarnessName } from "../agents/harnesses/types";
import { runProcess } from "../commands/cli-test-helpers";
import { launcher } from "../storage/files";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "./env";

export const SCRUBBED_ENV: Readonly<Record<string, undefined>> = Object.fromEntries(
  [
    ...HARNESS_IDENTITY_ENV_VARS,
    ...SANDBOX_ENV_VARS,
    "CLAUDE_PLUGIN_ROOT",
    "PLUGIN_ROOT",
    "LEAF_DELIVERS",
    "LEAF_PI_WATCH",
    "WSL_DISTRO_NAME",
    "WSL_INTEROP",
    "OS",
    "NO_PROXY",
    "no_proxy",
    "UV",
  ].map((name) => [name, undefined]),
);

export const runScrubbed: typeof runProcess = (command, args, options) =>
  runProcess(command, args, {
    ...options,
    env: { ...SCRUBBED_ENV, ...options?.env },
  });

export const writeFile = Effect.fn(function* (filePath: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
  yield* fs.writeFileString(filePath, text);
});

export const writeStub = Effect.fn(function* (filePath: string, body: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* writeFile(filePath, `#!/bin/sh\n${body}\n`);
  yield* fs.chmod(filePath, 0o755);
  return filePath;
});

export const writeBunStub = (filePath: string, body: string, version = "1.4.5") =>
  writeStub(
    filePath,
    `case "$*" in --version | *"--print Bun.version") echo "${version}"; exit 0 ;; esac\n${body}`,
  );

/** A plugin folder holding the launcher and a stand-in for the program it starts. */
export const copyLauncher = Effect.fn(function* (
  project: string,
  startJs = "// Leaf\n",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const copy = pathService.join(project, "bin/leaf");
  yield* writeStub(copy, "");
  yield* fs.copyFile(yield* launcher(), copy);
  yield* writeFile(pathService.join(project, "server/platform/start.js"), startJs);
  return copy;
});

interface HookEntry {
  readonly command: string;
  readonly timeout?: number;
  readonly async?: boolean;
  readonly asyncRewake?: boolean;
  readonly statusMessage?: string;
}

interface HookGroup {
  readonly matcher?: string;
  readonly hooks: ReadonlyArray<HookEntry>;
}

type Registrations = Readonly<Record<string, ReadonlyArray<HookGroup>>>;

/** Every harness that registers Leaf's hooks in a file; Pi's are its extension's calls. */
export const REGISTRATIONS: Readonly<
  Record<Exclude<EnvironmentHarnessName, "pi">, Registrations>
> = {
  "claude-code": claudeCodeHooks.hooks,
  codex: codexHooks.hooks,
  // Antigravity groups hooks under a named key, each a bare command or a group.
  antigravity: Object.fromEntries(
    Object.entries(antigravityHooks.leaf).map(([event, entries]) => [
      event,
      entries.map((entry: HookEntry | HookGroup) =>
        "hooks" in entry ? entry : { hooks: [entry] },
      ),
    ]),
  ),
};

export type RegisteredHarness = keyof typeof REGISTRATIONS;

/** The synchronous hook the installed harness runs for this event. */
export const registeredHook = (
  harness: RegisteredHarness,
  event: string,
): HookEntry => {
  const hooks = REGISTRATIONS[harness]
    [event]!.flatMap((group) => group.hooks)
    .filter((hook) => !hook.asyncRewake);
  assert.strictEqual(hooks.length, 1, `${harness}:${event}`);
  return hooks[0]!;
};
