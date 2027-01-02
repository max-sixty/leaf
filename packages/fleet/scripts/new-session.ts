/**
 * Start the session a press of Fleet's New session asks for, on a page that holds the user's
 * words.
 *
 * The page's server runs it as `new-session.ts PAGE ACTION` for each `launch` action
 * (`runs` in `registry.json`), so a session starts while Fleet's agent is busy or gone.
 * The session starts in the user's home folder, which holds no one repository's
 * instructions, in the harness New session's box showed: the one they picked, or else the
 * usual one (`usualHarness`). Claude Code starts a background session only in a folder
 * whose trust it has on record, and its trust dialog records none for the home folder, so
 * it refuses there unless the user wrote that record by hand. The session then starts in
 * the folder Fleet's agent works in, which the user has trusted. The user's words are its
 * first message, and `note` tells it, beside them, to find where the work belongs, and
 * `shownOn` how the user follows it.
 *
 * The request's row stands until the session holds its page (`launchAsked`), or goes under
 * Needs attention with a question that says what to do. Once the user has seen to that,
 * Fleet's agent runs this again for the same action. Whatever goes wrong here ends in that
 * question, or in a nonzero exit where it already stands or can't be asked, which the
 * agent hears from the server or from its own run.
 */
import { homedir } from "node:os";
import type { DataFleetSessions } from "../registry.js";
import { usualHarness } from "../widgets/listing.js";
import { askedBy, openThread, putAnswer, requestTitle } from "./lib/answers.ts";
import {
  canonical,
  commandLine,
  FleetError,
  isDirectory,
  message,
  misused,
  runCommand,
} from "./lib/command.ts";
import { HARNESS_NAMES } from "./lib/harnesses.ts";
import { fleetServer, pageData } from "./lib/page.ts";
import { launchAsked } from "./launch.ts";

const USAGE = `usage: leaf package run fleet new-session.ts PAGE ACTION

Start the session that a press of Fleet's New session asks for.

  PAGE        the Fleet page's directory
  ACTION      the id of the \`launch\` action
  -h, --help  show this message`;

/** The shell command that runs one of Fleet's scripts with this Leaf. */
const command = (...words: readonly string[]) =>
  [process.env["LEAF_BIN"]!, "package", "run", "fleet", ...words]
    .map((word) => `'${word.replaceAll("'", "'\\''")}'`)
    .join(" ");

/** What the session is told beside the user's words. One they picked a harness or a model
 *  for (`settled`) is the one they want, so it isn't told to start another. */
const note = (
  harness: string,
  page: string,
  action: string,
  settled: boolean,
): string => {
  const end =
    harness === "claude-code"
      ? 'Then end this session with `claude rm "$(basename "$CLAUDE_JOB_DIR")"`.'
      : "Then end your turn, and leave the work to that session.";
  const where = `\
Fleet, the user's list of agent sessions, started this session from its New session box.
Their first message is what they typed there. No agent has read it before you.

The folder you start in says nothing about the task. Work out where it belongs: the
repository they name, or else the one it is about. Work there in a worktree of its own,
and read that repository's CLAUDE.md or AGENTS.md first if you started outside it. If you
can't tell which repository they mean, ask them.`;
  if (settled) return where;
  return `${where}

If they name another harness, or a model other than yours, start the session there instead,
before anything else. Pipe this JSON to \`${command("launch.ts", page, action)}\`:

{"repo": "<the repository's path>", "harness": "<claude-code, codex or antigravity>",
 "branch": null, "model": null}

Give a branch or a model only where they name one. The command sends that session their
message and hands it the page below, and prints \`"ok": true\` once it has. ${end}`;
};

await runCommand(async () => {
  const { positionals } = commandLine(USAGE, {}, 2);
  const [directory, action] = positionals as [string, string];
  const page = canonical(directory);
  const asked = askedBy(page, action);
  if (asked?.verb !== "launch") misused(USAGE, `the page holds no launch ${action}`);
  const { url, session_cwd: trusted, session_alive } = fleetServer(page);
  const fleet = { page, url };
  // What the user picked in the box, where they did.
  const { harness: picked, model } = asked.detail as Partial<Record<string, string>>;
  const harness =
    picked ??
    usualHarness(await pageData<DataFleetSessions>(fleet.url, "fleet-sessions"));
  const settled = picked !== undefined || model !== undefined;
  const home = homedir();
  const elsewhere =
    harness === "claude-code" &&
    trusted !== null &&
    isDirectory(trusted) &&
    canonical(trusted) !== canonical(home)
      ? trusted
      : undefined;
  const result = await launchAsked(
    fleet,
    asked,
    { repo: home, harness, model },
    note(harness, page, action, settled),
    elsewhere,
  ).catch((error) => ({ ok: false as const, error: message(error) }));
  if (result.ok) {
    if ("unshown" in result)
      throw new FleetError(
        `${HARNESS_NAMES[harness]} started session ${result.session_id}, which Fleet ` +
          `doesn't show: ${result.unshown}`,
      );
    return;
  }
  const name = HARNESS_NAMES[harness]!;
  const text =
    `${name} didn't start this session. It said:\n\n` +
    `> ${result.error.replaceAll("\n", "\n> ")}\n\n` +
    (session_alive
      ? "Once you've seen to that, reply here and I'll start it."
      : "Fleet has no agent running to read a reply. " +
        (harness === "claude-code"
          ? "Run `claude` once in a project's folder and trust that folder, then start " +
            "Fleet from there:"
          : "Once you've seen to that, start Fleet from a project's folder:") +
        "\n\n" +
        `\`\`\`\n${command("start.ts", "--page", page)}\n\`\`\`\n\n` +
        "Once “No agent” goes, reply here and I'll start this session.");
  const { before } = await putAnswer(fleet, asked, (before) => ({
    thread:
      before ?? openThread(page, { title: requestTitle(asked), text, question: true }),
    line: `Couldn’t start · ${name}`,
    failed: true,
  }));
  // The thread an earlier failure opened keeps its words, so whoever ran this again hears.
  if (before !== undefined)
    throw new FleetError(`${name} didn't start this session: ${result.error}`);
});
