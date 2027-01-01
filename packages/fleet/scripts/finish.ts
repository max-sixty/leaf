/**
 * End the finished session whose × the user pressed in Fleet, and keep how its
 * conversation comes back.
 *
 * The page's server runs it as `finish.ts PAGE ACTION` for each `finish` action (`runs` in
 * `registry.json`). Fleet's agent judged the session finished when it marked it so in its
 * order (`order.ts`), so nothing is checked again here, and the session ends while that
 * agent is busy or gone. The row leaves Fleet with the session, and the thread that says
 * what ended is resolved, since nothing in it is left for the user. A session that
 * couldn't be ended stands under Needs attention, with a question.
 */
import { askedBy, openThread, putAnswer, requestTitle } from "./lib/answers.ts";
import {
  canonical,
  commandLine,
  FleetError,
  message,
  misused,
  runCommand,
} from "./lib/command.ts";
import { leaf } from "./lib/harnesses.ts";
import { fleetListing } from "./lib/page.ts";
import { endSession } from "./end.ts";

const USAGE = `usage: leaf package run fleet finish.ts PAGE ACTION

End the finished session whose × the user pressed in Fleet.

  PAGE        the Fleet page's directory
  ACTION      the id of the \`finish\` action
  -h, --help  show this message`;

/** End the session holding the page `key` names, unless it holds the Fleet page too. */
async function end(fleet: string, key: string): Promise<string> {
  const { own, pages } = fleetListing(fleet);
  const page = pages.find((listed) => listed.page_key === key);
  if (!page) return "Nothing to end: its page had already closed.";
  if (page.claim_session === own.claim_session)
    throw new FleetError("it runs Fleet too, and ending it would leave Fleet no agent");
  return endSession(page);
}

await runCommand(async () => {
  const { positionals } = commandLine(USAGE, {}, 2);
  const [directory, action] = positionals as [string, string];
  const page = canonical(directory);
  const asked = askedBy(page, action);
  if (asked?.verb !== "finish") misused(USAGE, `the page holds no finish ${action}`);
  const title = requestTitle(asked);
  const key = String(asked.detail["page_key"]);
  const result = await end(page, key).then(
    (text) => ({ text, line: "Ended", failed: false }),
    (error) => ({
      text:
        `This session didn't end:\n\n> ${message(error).replaceAll("\n", "\n> ")}\n\n` +
        "Once you've seen to that, reply here and I'll end it.",
      line: "Couldn’t end",
      failed: true,
    }),
  );
  const { text, line, failed } = result;
  const { thread } = await putAnswer(
    page,
    asked,
    { line, failed },
    (before) => before ?? openThread(page, { title, text, question: failed }),
  );
  if (!failed) leaf(["thread", "resolve", page, thread]);
});
