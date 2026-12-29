/**
 * Answer what the user asked of Fleet's agent, and say how it stands on its row.
 *
 * Run as `leaf package run fleet answer.ts PAGE ACTION LINE [--failed]`: PAGE is the Fleet
 * page's directory, ACTION the id of the action that made the request, and LINE the few
 * words its row in Fleet's sidebar shows. The first answer to an action also takes
 * `--title` and `--text`, and `--question` where the user has to do something, and opens
 * the thread that holds it, as `leaf thread create` does. It also ends the task the action
 * opened, since that thread holds whatever is left. Later ones change the row's
 * words alone, as when a launch that failed has since started, and what the agent says of
 * it goes in that thread like any reply.
 *
 * It writes the page's `fleet-answers` data, which `<lf-fleet answers="fleet-answers">`
 * draws, and prints the thread's id.
 */
import { dlopen } from "bun:ffi";
import { mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import type { DataFleetAnswers } from "../../../browser/types/contract.js";
import {
  commandLine,
  expandHome,
  FleetError,
  misused,
  pageRecord,
  runCommand,
} from "./lib/command.ts";
import { leaf, setData } from "./lib/harnesses.ts";
import { fleetListing, pageData } from "./lib/page.ts";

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
const SOURCE = "fleet-answers";
const LOCK_EX = 2;

/** Wait for the lock on `path`, which this process then holds until it exits. */
function takeTurn(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const library = process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6";
  const { symbols } = dlopen(library, {
    flock: { args: ["i32", "i32"], returns: "i32" },
  });
  if (symbols.flock(openSync(path, "w"), LOCK_EX) !== 0)
    throw new FleetError(`couldn't lock ${path}`);
}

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
  const request: string | undefined = leaf(["page", "events", page])
    .split("\n")
    .filter(Boolean)
    .map((event) => JSON.parse(event))
    .find(
      (event) =>
        event.id === action &&
        typeof event.detail === "object" &&
        event.detail !== null &&
        "request" in event.detail,
    )?.detail.request;
  if (request == null) misused(USAGE, `the page holds no request ${action}`);
  const { url } = fleetListing(page).own;
  // Every request's answer is one value, so answers given at once take turns to read it,
  // add their own and write it back.
  takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
  const answers = (await pageData<DataFleetAnswers>(url, SOURCE))?.answers ?? {};
  const { title, text, question, failed } = values;
  let thread = answers[request]?.thread;
  const first = thread === undefined;
  if (!first) {
    if (title || text || question)
      misused(USAGE, `thread ${thread} holds this request's answer: reply there`);
  } else if (title && text) {
    const said = [
      "--title",
      title,
      "--text",
      text,
      ...(question ? ["--question"] : []),
    ];
    thread = JSON.parse(leaf(["thread", "create", page, ...said])).id as string;
  } else {
    misused(USAGE, "a request's first answer needs --title and --text");
  }
  setData(
    page,
    SOURCE,
    JSON.stringify({ answers: { ...answers, [request]: { thread, line, failed } } }),
  );
  if (first) leaf(["task", "status", page, action, "done"]);
  console.log(thread);
});
