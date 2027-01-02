/**
 * Answer what the user asked of Fleet's agent, and say how it stands on its row.
 *
 * Run as `leaf package run fleet answer.ts PAGE ACTION LINE [--failed]`: PAGE is the Fleet
 * page's directory, ACTION the id of the action that made the request, and LINE the few
 * words its row in Fleet's sidebar shows. The first answer to an action also takes
 * `--title` and `--text`, and `--question` where the user has to do something, and opens
 * the thread that holds it, as `leaf thread create` does. It also ends the task the action
 * opened, since that thread holds whatever is left. Later ones change the row's
 * words alone, as when the session the user asked to end has since ended, and what the
 * agent says of it goes in that thread like any reply.
 *
 * It writes the page's `fleet-answers` data, which `<lf-fleet answers="fleet-answers">`
 * draws, and prints the thread's id.
 */
import { askedBy, openThread, putAnswer } from "./lib/answers.ts";
import { commandLine, expandHome, misused, runCommand } from "./lib/command.ts";
import { leaf } from "./lib/harnesses.ts";
import { fleetServer } from "./lib/page.ts";

const USAGE = `usage: leaf package run fleet answer.ts PAGE ACTION LINE [--failed] [--title TITLE --text TEXT [--question]]

Answer what the user asked, and say how it stands on its row.

  PAGE           the Fleet page's directory
  ACTION         the id of the action that made the request
  LINE           how the request stands, in a few words
  --failed       the request couldn't be carried out
  --title TITLE  the new thread's title
  --text TEXT    the new thread's message
  --question     put the message in Questions
  -h, --help     show this message`;

await runCommand(async () => {
  const { values, positionals } = commandLine(
    USAGE,
    {
      failed: { type: "boolean", default: false },
      title: { type: "string" },
      text: { type: "string" },
      question: { type: "boolean", default: false },
    },
    3,
  );
  const [directory, action, line] = positionals as [string, string, string];
  const page = expandHome(directory);
  const asked = askedBy(page, action);
  if (!asked) misused(USAGE, `the page holds no request ${action}`);
  const { title, text, question, failed } = values;
  const url = fleetServer(page);
  const { before, answer } = await putAnswer(
    { page, url },
    asked.detail.request,
    (before) => {
      if (before !== undefined) {
        if (title || text || question)
          misused(USAGE, `thread ${before} holds this request's answer: reply there`);
        return { thread: before, line, failed };
      }
      if (!title || !text)
        misused(USAGE, "a request's first answer needs --title and --text");
      return { thread: openThread(page, { title, text, question }), line, failed };
    },
  );
  // A launch gives the agent no task: `new-session.ts` starts it.
  if (before === undefined && asked.verb !== "launch")
    leaf(["task", "status", page, action, "done"]);
  console.log(answer.thread);
});
