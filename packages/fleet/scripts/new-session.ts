/**
 * Start the session a press of Fleet's New session asks for, and say on its row how that
 * went.
 *
 * The page's server runs it as `new-session.ts PAGE ACTION` for each `launch` action
 * (`runs` in `registry.json`), so a session starts while Fleet's agent is busy or gone.
 * The session starts in the user's home folder, in the harness of the live session holding
 * Fleet, or else in Claude Code. The user's words are its first message, and `note` tells
 * it, beside them, to find where the work belongs, and `SHOWN` how the user follows it.
 *
 * The request's row goes on to say that the session started (`answerStarted`), or stands
 * under Needs attention with a question that says what to do. Whatever goes wrong here
 * ends in that question or in a nonzero exit, which the server reports to the agent.
 */
import { homedir } from "node:os";
import {
  answerStarted,
  askedBy,
  openThread,
  putAnswer,
  requestTitle,
} from "./lib/answers.ts";
import { canonical, commandLine, message, misused, runCommand } from "./lib/command.ts";
import { HARNESS_NAMES } from "./lib/harnesses.ts";
import { fleetServer } from "./lib/page.ts";
import { launchSession, SHOWN } from "./launch.ts";

const USAGE = `usage: leaf package run fleet new-session.ts PAGE ACTION

Start the session that a press of Fleet's New session asks for.

  PAGE        the Fleet page's directory
  ACTION      the id of the \`launch\` action
  -h, --help  show this message`;

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** What the session is told beside the user's words. One they picked a harness or a model
 *  for (`settled`) is the one they want, so it isn't told to start another. */
const note = (
  harness: string,
  page: string,
  action: string,
  settled: boolean,
): string => {
  const launcher = [process.env["LEAF_BIN"]!, "package", "run", "fleet", "launch.ts"];
  const end =
    harness === "claude-code"
      ? 'Then end this session with `claude rm "$(basename "$CLAUDE_JOB_DIR")"`.'
      : "Then end your turn, and leave the work to that session.";
  const where = `\
Fleet, the user's list of agent sessions, started this session from its New session box.
Their first message is what they typed there. No agent has read it before you.

You are in their home folder. Work out where the task belongs: the repository they name,
or else the one it is about. Work there in a worktree of its own, and read that
repository's CLAUDE.md or AGENTS.md first, since you started outside it. If you can't tell
which repository they mean, ask them.`;
  if (settled) return where;
  return `${where}

If they name another harness, or a model other than yours, start the session there instead.
Pipe this JSON to \`${[...launcher, page, action].map(quoted).join(" ")}\`:

{"repo": "<the repository's path>", "harness": "<claude-code, codex or antigravity>",
 "branch": null, "model": null}

Give a branch or a model only where they name one. The command sends that session their
message itself, and prints \`"ok": true\` once it has. ${end}`;
};

await runCommand(async () => {
  const { positionals } = commandLine(USAGE, {}, 2);
  const [directory, action] = positionals as [string, string];
  const page = canonical(directory);
  const asked = askedBy(page, action);
  if (asked?.verb !== "launch") misused(USAGE, `the page holds no launch ${action}`);
  const holding = fleetServer(page).harness ?? "";
  // What the user picked from the box's ⋯, where they did.
  const { harness: picked, model } = asked.detail as Partial<Record<string, string>>;
  const harness = picked ?? (holding in HARNESS_NAMES ? holding : "claude-code");
  const request = { prompt: asked.detail["prompt"], repo: homedir(), harness, model };
  const settled = picked !== undefined || model !== undefined;
  const notes = { place: note(harness, page, action, settled), shown: SHOWN };
  const result = await launchSession(request, page, notes).catch((error) => ({
    ok: false as const,
    error: message(error),
  }));
  if (result.ok) {
    const { session_id, cwd } = result;
    await answerStarted(page, asked, { harness, session_id, cwd });
    return;
  }
  const name = HARNESS_NAMES[harness]!;
  const text =
    `${name} didn't start this session. It said:\n\n` +
    `> ${result.error.replaceAll("\n", "\n> ")}\n\n` +
    "Once you've seen to that, reply here and I'll start it.";
  await putAnswer(
    page,
    asked,
    { line: `Couldn’t start · ${name}`, failed: true },
    (before) =>
      before ?? openThread(page, { title: requestTitle(asked), text, question: true }),
  );
});
