/** What the user asked of a Fleet page, and how each request stands there: the page's
 *  `fleet-answers` data, which `<lf-fleet answers="fleet-answers">` draws. */
import { dlopen } from "bun:ffi";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { DataFleetAnswers } from "../../registry.js";
import { promptTitle } from "../../widgets/listing.js";
import { FleetError, pageRecord } from "./command.ts";
import { HARNESS_NAMES, leaf, setData } from "./harnesses.ts";
import { pageData } from "./page.ts";

const ANSWERS = "fleet-answers";
const LOCK_EX = 2;

/** An image pasted into a prompt, as Leaf's text box writes it: a Markdown image of page
 *  media, which Leaf names by the digest of its bytes and the picture's size. */
export const PASTED_IMAGE = /\]\(\/media\/([0-9a-f]{16}(?:\.\d+x\d+)?\.[a-z0-9]+)\)/g;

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

type Answers = DataFleetAnswers["answers"];
type Answer = Answers[string];

/** A Fleet page's directory, and the address it is served at. */
export type Fleet = Readonly<{ page: string; url: string }>;

/** Write what `change` makes of a Fleet page's answers, and return them before and after. */
async function changeAnswers(
  { page, url }: Fleet,
  change: (answers: Answers) => Answers,
): Promise<Readonly<{ before: Answers; after: Answers }>> {
  // Every request's answer is one value, so answers given at once take turns to read it,
  // make their change and write it back.
  const lock = takeTurn(pageRecord("fleet-order", page, ".answers-lock"));
  try {
    const before = (await pageData<DataFleetAnswers>(url, ANSWERS))?.answers ?? {};
    const after = change(before);
    setData(page, ANSWERS, JSON.stringify({ answers: after }));
    return { before, after };
  } finally {
    closeSync(lock);
  }
}

/** Answer `request` as `answer` says, given the thread that held its answer before. Returns
 *  that thread and the answer. */
export async function putAnswer(
  fleet: Fleet,
  request: string,
  answer: (before: string | undefined) => Answer,
): Promise<Readonly<{ before: string | undefined; answer: Answer }>> {
  const { before, after } = await changeAnswers(fleet, (answers) => ({
    ...answers,
    [request]: answer(answers[request]?.thread),
  }));
  return { before: before[request]?.thread, answer: after[request]! };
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

/** Say that `asked` started `session` of `harness`, on a row that stands until the session
 *  has held a page (`dropRows`), and resolve the thread an earlier answer opened. */
export async function answerStarted(
  fleet: Fleet,
  asked: Asked,
  harness: string,
  session: string,
): Promise<void> {
  const line = startingLine(harness);
  const { before } = await putAnswer(fleet, asked.detail.request, () => ({
    line,
    failed: false,
    session,
  }));
  if (before !== undefined) leaf(["thread", "resolve", fleet.page, before]);
}

/** The sessions that launches started on the Fleet page at `url` and that have a row
 *  there. */
export const sessionsWithRows = async (url: string): Promise<readonly string[]> =>
  Object.values(
    (await pageData<DataFleetAnswers>(url, ANSWERS))?.answers ?? {},
  ).flatMap(({ line, session }) => (line && session ? [session] : []));

/** Take the launches that started `sessions` off their rows: each session has ended, or
 *  has held a page, whose row stands for it from then on. */
export const dropRows = (fleet: Fleet, sessions: readonly string[]) =>
  changeAnswers(fleet, (answers) =>
    Object.fromEntries(
      Object.entries(answers).map(([request, answer]) => {
        const { line: _, ...off } = answer;
        return [request, sessions.includes(answer.session ?? "") ? off : answer];
      }),
    ),
  );

/** How many ended sessions Fleet offers to reopen, the last ended first. */
const OFFERED = 30;

/** The folder in which the session that the request `ended` ended can be reopened. */
export const offeredFolder = async ({ url }: Fleet, ended: string) =>
  (await pageData<DataFleetAnswers>(url, ANSWERS))?.answers[ended]?.folder ?? homedir();

/** Say that `request` ended or reopened a session, which takes it off its row, resolving the
 *  thread an earlier answer opened. A session ended comes back in `folder`, for as long as
 *  Ended offers that; one reopened, which the request `reopened` ended, is offered no
 *  more. */
export async function settleEnd(
  fleet: Fleet,
  request: string,
  ended: Readonly<{ session: string; folder?: string }>,
  reopened?: string,
): Promise<void> {
  const { before } = await changeAnswers(fleet, (answers) => {
    const settled = { ...answers, [request]: { ...ended, failed: false } };
    const offered = Object.keys(settled).filter((id) => settled[id]?.folder);
    const past = [reopened, ...offered.slice(0, -OFFERED)];
    return Object.fromEntries(
      Object.entries(settled).map(([id, { folder, ...answer }]) => [
        id,
        folder && !past.includes(id) ? { ...answer, folder } : answer,
      ]),
    );
  });
  const thread = before[request]?.thread;
  if (thread !== undefined) leaf(["thread", "resolve", fleet.page, thread]);
}
