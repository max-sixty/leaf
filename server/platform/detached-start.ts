/**
 * What a detached process and whoever starts it agree on, for Leaf's own commands
 * (`detached.ts`) and for the hooks' small client (`hooks/scripts/session-client.ts`).
 *
 * Kept free of `bun:*` and `effect` imports, as `env.ts` is, so that the client stays
 * small.
 */

/** Where the process writes one line of JSON once it is up, or why it isn't (`error`). */
export const DETACHED_ANSWER_FD = 3;

/**
 * The arguments with which `/bin/sh` starts `command`. The shell exits at once, so the
 * process is no descendant of whoever started it: a harness that stops its background
 * watch may stop every descendant of it.
 */
export const detachedShellArgs = (command: string, args: ReadonlyArray<string>) => [
  "-c",
  '"$@" &',
  "leaf",
  command,
  ...args,
  "--starter",
  String(DETACHED_ANSWER_FD),
];

/** The answer in the `line` that `what` wrote, if any. */
export const readDetachedAnswer = (
  what: string,
  line: string | undefined,
): Readonly<Record<string, unknown>> => {
  if (!line?.trim()) return { error: `${what} did not start` };
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch (cause) {
    return { error: `${what} sent an unreadable startup answer: ${String(cause)}` };
  }
};
