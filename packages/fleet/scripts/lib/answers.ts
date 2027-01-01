/** What the user asked of a Fleet page, and how each request stands there: the page's
 *  `fleet-answers` data, which `<lf-fleet answers="fleet-answers">` draws, with the
 *  sessions that launches started (`fleet-sessions`). */
import { dlopen } from "bun:ffi";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import type { DataFleetAnswers, DataFleetSessions } from "../../registry.js";
import { promptTitle } from "../../widgets/listing.js";
import { FleetError, pageRecord } from "./command.ts";
import {
  claudeAgents,
  HARNESS_NAMES,
  launchEnvironment,
  leaf,
  setData,
} from "./harnesses.ts";
import { pageData } from "./page.ts";

const ANSWERS = "fleet-answers";
const SESSIONS = "fleet-sessions";
const LOCK_EX = 2;

/** An image pasted into a prompt, as Leaf's text box writes it: a Markdown image of page
 *  media, which Leaf names by the digest of its bytes. */
export const PASTED_IMAGE = /\]\(\/media\/([0-9a-f]{16}\.[a-z0-9]+)\)/g;

/** What the row of a session of `harness` says until the session says more. */
export const startingLine = (harness: string): string =>
  `${HARNESS_NAMES[harness] ?? harness} is starting on this`;

/** An action by which the user asked for something, whose detail names the request. */
export type Asked = Readonly<{
  id: string;
  verb: string;
  detail: Readonly<Record<string, unknown> & { request: string }>;
}>;

/** The action `id` of `page`, or undefined where it asked for nothing. */
export const askedBy = (page: string, id: string): Asked | undefined =>
  leaf(["page", "events", page])
    .split("\n")
    .filter(Boolean)
    .map((event) => JSON.parse(event))
    .find((event) => event.id === id && typeof event.detail?.request === "string");

/** Wait for the lock on `path`, and return the descriptor that holds it until closed. */
function takeTurn(path: string): number {
  mkdirSync(dirname(path), { recursive: true });
  const library = process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6";
  const { symbols } = dlopen(library, {
    flock: { args: ["i32", "i32"], returns: "i32" },
  });
  const lock = openSync(path, "w");
  if (symbols.flock(lock, LOCK_EX) !== 0) throw new FleetError(`couldn't lock ${path}`);
  return lock;
}

type Answer = DataFleetAnswers["answers"][string];

/** A Fleet page's directory, and the address it is served at. */
export type Fleet = Readonly<{ page: string; url: string }>;

/** Answer `asked` as `answer` says, given the thread that held its answer before. Returns
 *  that thread. */
export async function putAnswer(
  { page, url }: Fleet,
  asked: Asked,
  answer: (before: string | undefined) => Answer,
): Promise<string | undefined> {
  const { request } = asked.detail;
  // Every request's answer is one value, so answers given at once take turns to read it,
  // add their own and write it back.
  const lock = takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
  try {
    const answers = (await pageData<DataFleetAnswers>(url, ANSWERS))?.answers ?? {};
    const before = answers[request]?.thread;
    const answered = { answers: { ...answers, [request]: answer(before) } };
    setData(page, ANSWERS, JSON.stringify(answered));
    return before;
  } finally {
    closeSync(lock);
  }
}

/** Open a thread on `page` in Fleet's agent's voice, and return its id. */
export const openThread = (
  page: string,
  said: Readonly<{ title: string; text: string; question: boolean }>,
): string =>
  JSON.parse(
    leaf([
      ...["thread", "create", page, "--title", said.title, "--text", said.text],
      ...(said.question ? ["--question"] : []),
    ]),
  ).id;

/** The launch's name on its row, cut to a thread title's length. */
export const requestTitle = ({ detail }: Asked): string => {
  const line = promptTitle(String(detail["prompt"] ?? ""));
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

/** Say that `asked` started a session, on a row that stands until the session holds its
 *  page, and resolve the thread an earlier answer opened. Returns the session's id in its
 *  harness, as its pages' listings name it. */
export async function answerStarted(
  fleet: Fleet,
  asked: Asked,
  started: Readonly<{ harness: string; session_id: string | null; cwd: string }>,
): Promise<string> {
  const { page, url } = fleet;
  const { harness, session_id: id, cwd } = started;
  const job =
    harness === "claude-code"
      ? claudeAgents(launchEnvironment(), "--all").find((one) => one.id === id)
      : undefined;
  const session = harness === "claude-code" ? job?.sessionId : id;
  if (!session) throw new FleetError(`${harness} doesn't list the session it started`);
  // The row stands only for a session `fleet-sessions` lists, and `sessions.ts watch`
  // reads the harnesses' lists once a minute, so list this one now. The watcher's next
  // reading replaces this one, and drops a session that ended before it.
  const lock = takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
  try {
    const listed = await pageData<DataFleetSessions>(url, SESSIONS);
    const others = listed?.sessions ?? [];
    if (!others.some((one) => one.session === session)) {
      const name = job?.name || requestTitle(asked);
      const entry = { harness, session, name, cwd, changes: [] };
      const value = { agent: listed?.agent ?? null, sessions: [...others, entry] };
      setData(page, SESSIONS, JSON.stringify(value));
    }
  } finally {
    closeSync(lock);
  }
  const line = startingLine(harness);
  const before = await putAnswer(fleet, asked, () => ({
    line,
    failed: false,
    session,
  }));
  if (before !== undefined) leaf(["thread", "resolve", page, before]);
  return session;
}

/** Take `asked` off its row, whose session's page stands for it from here on. */
export const answerShown = (fleet: Fleet, asked: Asked, session: string) =>
  putAnswer(fleet, asked, () => ({ failed: false, session }));
