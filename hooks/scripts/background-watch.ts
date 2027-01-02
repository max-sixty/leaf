/**
 * Claude Code's background watch (`leaf _watch-rewake hook … --watch`), run in the
 * session's process (`session-client.ts`).
 *
 * Claude's asyncRewake wakes the session on exit 2 with what the hook wrote to stderr. A
 * failure to start can also exit 2, so only a watch that ended well with something to say
 * does so here. Failures exit 1 with diagnostics, which Claude Code keeps out of the
 * conversation, and a watch that Claude Code ends stays quiet. Stands down unless
 * `LEAF_DELIVERS === CLAUDE_PID`, which the registration for a resume sets itself, since
 * the module has yet to start.
 */
import { readFileSync } from "node:fs";
import { runInSession } from "./session-client.ts";

const delivers = process.env["LEAF_DELIVERS"];
if (!delivers || delivers !== process.env["CLAUDE_PID"]) process.exit(0);

for (const signal of ["SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => process.exit(0));

const say = (text: string, code: number) =>
  process.stderr.write(text, () => process.exit(code));

let woke = "";
try {
  const { error, exit } = await runInSession(
    process.argv.slice(2),
    readFileSync(0, "utf8"),
    (line) => (woke += `${line}\n`),
  );
  if (exit !== 0) say(`Leaf watch failed (exit ${exit}): ${error ?? ""}\n`, 1);
  else if (woke.trim()) say(woke, 2);
  else process.exit(0);
} catch (error) {
  say(`Leaf watch failed: ${String(error)}\n`, 1);
}
