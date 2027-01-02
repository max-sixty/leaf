/**
 * End the session a press of Fleet's End session or × names, at once where nothing would
 * be left behind, and bring one back for a press of Reopen.
 *
 * The page's server runs it as `end-asked.ts PAGE ACTION` for each `end` and `reopen`
 * action (`runs` in `registry.json`), so neither waits for Fleet's agent. It reads afresh
 * what the session's row can only have read up to a minute before: what Git says of its
 * worktrees and branches (`atStake`), whether a question on its pages waits on the user,
 * and whether Claude Code shows it at work. Where any of that is so, it ends nothing and
 * asks the user in a thread. Fleet's agent reads the reply, and runs this again with
 * `--anyway` where the user says to end it.
 *
 * What no fact settles, whether the session did all the user asked, is the agent's to
 * judge before the press, as it marks a session finished.
 *
 * An end's answer keeps the folder its conversation reopens in, which Ended offers Reopen
 * by (`settleEnd`).
 */
import { homedir } from "node:os";
import { dirname } from "node:path";
import { atStake, LEFT_BEHIND } from "../widgets/listing.js";
import {
  askedBy,
  openThread,
  putAnswer,
  settleEnd,
  offeredFolder,
} from "./lib/answers.ts";
import { Changes, namedPlaces, placeKey, placesOf, unreadable } from "./lib/changes.ts";
import { canonical, commandLine, message, misused, runCommand } from "./lib/command.ts";
import { claudeAgents, launchEnvironment, type ListedPage } from "./lib/harnesses.ts";
import { fleetListing } from "./lib/page.ts";
import { endSession, reopenSession } from "./end.ts";

const USAGE = `usage: leaf package run fleet end-asked.ts PAGE ACTION [--anyway]

End or reopen the session that a press in Fleet names.

  PAGE        the Fleet page's directory
  ACTION      the id of the \`end\` or \`reopen\` action
  --anyway    end it whatever that leaves, as the user said to
  -h, --help  show this message`;

/** What ending the session holding `pages` would leave, in a few words and then whole, or
 *  null where nothing would be, and the folder its conversation reopens in. */
function leaves(pages: readonly ListedPage[]) {
  const { claim_session, harness, session_cwd: cwd } = pages[0]!;
  const session = claim_session!;
  const named = namedPlaces().get(session);
  const places = placesOf(cwd, named);
  const readings = new Changes();
  const found = readings.read(places, new Set());
  const changes = places.flatMap((place) => found.get(placeKey(place)) ?? []);
  const unknown = unreadable(cwd, places, found, named);
  const asks = pages.reduce((sum, { questions }) => sum + (questions ?? 0), 0);
  const busy =
    harness === "claude-code" &&
    claudeAgents(launchEnvironment()).some(
      ({ sessionId, status }) => sessionId === session && status === "busy",
    );
  const words = busy
    ? "Still working"
    : asks > 0
      ? "Question open"
      : atStake({ changes, unreadable: unknown });
  const whole = [
    busy ? "a turn it is in the middle of" : [],
    asks > 0 ? `${asks} question${asks > 1 ? "s" : ""} waiting on you` : [],
    changes.flatMap(({ state, branch, path, added, removed }) =>
      state in LEFT_BEHIND
        ? `\`${branch ?? path}\`, ${LEFT_BEHIND[state as keyof typeof LEFT_BEHIND].toLowerCase()} (+${added} −${removed})`
        : [],
    ),
    unknown ? `files in \`${cwd}\`, which Git can't read` : [],
  ].flat();
  // Claude Code finds a conversation from any checkout of its repository, and `claude rm`
  // deletes a job's own worktree, so the main checkout is where it can still reopen.
  const repository = places.map(readings.repositoryOf).find((found) => found !== null);
  return {
    words,
    whole,
    folder: repository ? dirname(repository) : (cwd ?? homedir()),
  };
}

/** The pages held by the session that holds, or last held, the page `key` names. */
function pagesOf(pages: readonly ListedPage[], key: unknown): readonly ListedPage[] {
  const page = pages.find(({ page_key }) => page_key === key);
  return page?.claim_session
    ? pages.filter(({ claim_session }) => claim_session === page.claim_session)
    : [];
}

await runCommand(async () => {
  const { positionals, values } = commandLine(
    USAGE,
    { anyway: { type: "boolean", default: false } },
    2,
  );
  const [directory, action] = positionals as [string, string];
  const page = canonical(directory);
  const asked = askedBy(page, action);
  if (asked?.verb !== "end" && asked?.verb !== "reopen")
    misused(USAGE, `the page holds no end or reopen ${action}`);
  const { own, pages } = fleetListing(page);
  const fleet = { page, url: own.url };
  const title = String(asked.detail["title"]);
  const held = pagesOf(pages, asked.detail["page_key"]);
  const [first] = held;
  const session = first?.claim_session ?? String(asked.detail["page_key"]);
  const ask = (line: string, text: string, failed: boolean) =>
    putAnswer(fleet, asked, (before) => ({
      thread:
        before ??
        openThread(page, {
          title: `${asked.verb === "end" ? "End" : "Reopen"} ${title}`,
          text,
          question: true,
        }),
      line,
      failed,
    }));
  try {
    if (asked.verb === "reopen") {
      if (!first) throw new Error("Leaf no longer lists its page");
      if (!first.session_alive)
        await reopenSession(first, await offeredFolder(fleet, asked));
      return void (await settleEnd(fleet, asked, { session }));
    }
    // A session that has gone needs no end.
    if (!first?.session_alive) return void (await settleEnd(fleet, asked, { session }));
    if (session === own.claim_session)
      throw new Error("it holds Fleet, so ending it would leave Fleet with no agent");
    const { words, whole, folder } = leaves(held);
    if (words !== null && !values.anyway) {
      const list = whole.map((each) => `- ${each}`).join("\n");
      const text = `Ending **${title}** would leave:\n\n${list}\n\nEnd it anyway?`;
      return void (await ask(`End it? ${words}`, text, false));
    }
    await endSession(first);
    await settleEnd(fleet, asked, { session, folder });
  } catch (error) {
    // Fleet's agent ran it, and says so in the thread the user answered.
    if (values.anyway) throw error;
    const line = `Couldn’t ${asked.verb} it`;
    await ask(line, `${line}:\n\n> ${message(error).replaceAll("\n", "\n> ")}`, true);
  }
});
