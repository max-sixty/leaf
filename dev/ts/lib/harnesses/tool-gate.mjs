/**
 * The `PreToolUse` hook that holds an Antigravity judge to its evidence: it allows
 * `read_file` on files inside the directories its arguments name, and `finish`, which
 * returns a structured answer. `agy`'s own `permissions.deny` can't name every tool, such
 * as `search_web`, and ignores a rule it doesn't know.
 *
 * `antigravity.ts` copies this file into the judge's home, so it imports nothing of Leaf's.
 */
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import { json } from "node:stream/consumers";

const directories = process.argv.slice(2);

const refusal = ({ toolCall }) => {
  const { name, args } = toolCall ?? {};
  if (name === "finish") return null;
  if (name !== "read_file") return `${name} is disabled`;
  // A path that names no file throws, which refuses it too.
  const file = realpathSync(args.Path);
  return directories.some((directory) => file.startsWith(`${directory}${sep}`))
    ? null
    : `${args.Path} is outside this task's files`;
};

let reason;
try {
  reason = refusal(/** @type {any} */ (await json(process.stdin)));
} catch (error) {
  reason = String(error);
}
console.log(
  JSON.stringify({
    decision: reason === null ? "allow" : "deny",
    reason: reason ?? "ok",
  }),
);
