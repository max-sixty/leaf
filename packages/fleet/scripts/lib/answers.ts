/** What the user asked of a Fleet page, and how each request stands on its row: the
 *  page's `fleet-answers` data, which `<lf-fleet answers="fleet-answers">` draws, with the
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
import { fleetServer, pageData } from "./page.ts";

const ANSWERS = "fleet-answers";
const SESSIONS = "fleet-sessions";
const LOCK_EX = 2;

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

/** How a request stands on its row, and the session a launch started. */
type Row = Readonly<{ line: string; failed: boolean; session?: string }>;

/** Give `asked` its row's words, in the thread that answers it, which `open` names, given
 *  the one that did so before. Returns both. */
export async function putAnswer(
  page: string,
  asked: Asked,
  row: Row,
  open: (before: string | undefined) => string,
): Promise<Readonly<{ thread: string; before: string | undefined }>> {
  const { request } = asked.detail;
  const { url } = fleetServer(page);
  // Every request's answer is one value, so answers given at once take turns to read it,
  // add their own and write it back.
  const lock = takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
  try {
    const answers = (await pageData<DataFleetAnswers>(url, ANSWERS))?.answers ?? {};
    const before = answers[request]?.thread;
    const thread = open(before);
    const answered = { answers: { ...answers, [request]: { thread, ...row } } };
    setData(page, ANSWERS, JSON.stringify(answered));
    return { thread, before };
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

/** What the thread answering `asked` is called: the launch's name on its row, or the
 *  session to end, cut to a thread title's length. */
export const requestTitle = ({ verb, detail }: Asked): string => {
  const line =
    verb === "launch"
      ? promptTitle(String(detail["prompt"] ?? ""))
      : `End ${detail["title"]}`;
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

/** Say that `asked` started `started`, on a row that stands for the session until its own
 *  page takes its place. The threads that answer the request are resolved, since nothing
 *  in them is left for the user. */
export async function answerStarted(
  page: string,
  asked: Asked,
  started: Readonly<{ harness: string; session_id: string | null; cwd: string }>,
): Promise<void> {
  const { harness, session_id: id, cwd } = started;
  const name = HARNESS_NAMES[harness] ?? harness;
  const job =
    harness === "claude-code"
      ? claudeAgents(launchEnvironment(), "--all").find((one) => one.id === id)
      : undefined;
  const session = (harness === "claude-code" ? job?.sessionId : id) ?? undefined;
  const title = requestTitle(asked);
  const open =
    harness === "claude-code"
      ? `Open it from \`claude agents\`, or with \`claude attach ${id}\`.`
      : `It is in the ${name} app.`;
  const text = `Started in ${name}, in \`${cwd}\`. ${open}`;
  const { thread, before } = await putAnswer(
    page,
    asked,
    { line: `Started · ${name}`, failed: false, ...(session ? { session } : {}) },
    () => openThread(page, { title, text, question: false }),
  );
  if (session !== undefined) {
    // The row stands only for a session `fleet-sessions` lists, and `sessions.ts watch`
    // reads the harnesses' lists once a minute, so list this one now. The watcher's next
    // reading replaces this one, and drops a session that ended before it.
    const lock = takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
    try {
      const { url } = fleetServer(page);
      const listed = await pageData<DataFleetSessions>(url, SESSIONS);
      const others = listed?.sessions ?? [];
      if (!others.some((one) => one.session === session)) {
        const entry = { harness, session, name: job?.name || title, cwd, changes: [] };
        const value = { agent: listed?.agent ?? null, sessions: [...others, entry] };
        setData(page, SESSIONS, JSON.stringify(value));
      }
    } finally {
      closeSync(lock);
    }
  }
  for (const answering of new Set([thread, before ?? thread]))
    leaf(["thread", "resolve", page, answering]);
}
