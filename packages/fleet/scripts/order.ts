/**
 * Keep a Fleet page's sidebar in order, for the agent session holding the page.
 *
 * Fleet's sidebar lists sessions, each with the pages it holds, and the agent ranks the
 * sessions, grouped as the sidebar groups them (`bySession` in `widgets/listing.ts`). Run
 * through `leaf package run fleet order.ts COMMAND PAGE`, where PAGE is the Fleet page's
 * directory:
 *
 * - `rows PAGE` prints how to order Fleet's sessions, then the numbered sessions in the
 *   last order, each with its pages, marking new and changed ones.
 * - `set PAGE` reads `{"order": [{"row": N, "why": "...", "summary": "..."}]}` from
 *   standard input and writes the order as the page's `fleet-order` data, which
 *   `<lf-fleet source="fleet-order">` draws. A session given no words keeps those of the
 *   last order while what waits on the user there is what it was. N is a session's number in the last listing
 *   `rows` printed.
 * - `watch PAGE` waits for a page to ask the user a question it wasn't asking at the
 *   agent's last `set` or last wake, prints what changed on every page since, under each
 *   session's name, and exits. `changedRows` says which pages don't count, and why.
 *
 * A page no session holds has no session to rank, and keeps Fleet's own order. The
 * listing `set` numbers by and what the agent last read stay in the state home
 * (`pageRecord`), not in the page.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  DataFleetOrder,
  ServedLivePage,
  ServedPagesEvent,
} from "../../../browser/types/contract.js";
import {
  bySession,
  holder,
  NOTHING_WAITING,
  sessionWaiting,
  type Waiting,
  waitingChanged,
  waitingOn,
} from "../widgets/listing.js";
import {
  commandLine,
  expandHome,
  FleetError,
  isFile,
  linesOf,
  misused,
  pageRecord,
  runCommand,
} from "./lib/command.ts";
import { setData } from "./lib/harnesses.ts";
import { fetchFleet, fleetListing, pageData } from "./lib/page.ts";

const USAGE = `usage: leaf package run fleet order.ts {rows|set|watch} PAGE

Keep a Fleet page's sidebar in order, for the agent holding it. PAGE is the Fleet page's
directory.

  rows   print how to order the sessions, then the numbered sessions
  set    write the order given as JSON on standard input
  watch  wait until a page asks the user a question, and print what changed`;

const ORDER_INSTRUCTIONS = `\
You order the sessions of a sidebar listing a user's live agent sessions, so the
session most worth their attention comes first. Each session is listed by its name, its
agent, where it works and whether it is working now, then each page it holds: its title,
where the agent's work on it stands, and what waits on the user (the questions in their Questions, and threads with
messages they haven't read). The sidebar shows a session's pages beneath it in an order
of its own, so you rank sessions, not pages.

Put first what the user's answers unblock most: a question other sessions' work depends
on, a session that can't go on without it, a decision that takes one click. Put later
what can wait: threads that only report, and sessions with nothing waiting on the user.
Fleet itself lifts sessions that sit idle until the user answers above those whose agent
is working, the moment either changes, so rank each session by what answering it is
worth, not by whether its agent is working right now. Weigh how long something has
waited. Infer loosely from names, titles and questions which sessions work on related
things, and say so where one blocks another.

For each session write "why": at most 32 characters, which the sidebar shows on one line
under the session's name, to the user, saying what waits across its pages or what
answering unblocks, for example "merge #10230 is one click" or "FYI only; nothing to
decide". Don't restate the name or a page's title, and leave out whether its agent is
working now, which the row shows and which changes without a new order.

For each session with something waiting on the user, write "summary" too: one sentence,
or two short ones, that Fleet's summary shows beside the session's name. Say what the
work has come to and what it asks of the user, so that someone who has forgotten the
session can tell whether to open it. Name things as its pages do. Leave "summary" out
where nothing waits, since the session's own status line shows there.

Return every session exactly once.`;

const MAX_LISTED = 4;

type Readings = Readonly<Record<string, Waiting>>;
type Session = Readonly<{
  session: string;
  title: string;
  pages: readonly [ServedLivePage, ...ServedLivePage[]];
}>;
/** What the agent last did with a Fleet page's order: the sessions `rows` last listed,
 *  and what it has read of each page's waiting, by a `set` or a wake. */
type State = Readonly<{
  listed?: readonly Readonly<{
    session: string;
    title: string;
    waiting: Waiting;
    pages: Readings;
  }>[];
  read?: Readings;
}>;

/** The sessions holding `rows`' pages, in the order their first pages come. A one-page
 *  session takes its page's title, and another what its harness calls it, or else its
 *  working directory. Only the ordering agent reads the title, in the listing and the
 *  order's `title`, which the sidebar doesn't draw. */
const sessionsOf = (rows: readonly ServedLivePage[]): readonly Session[] =>
  bySession(rows).flatMap((pages) => {
    const [first] = pages;
    const session = holder(first);
    if (session === null) return [];
    const title =
      pages.length === 1
        ? first.title
        : first.session_name || first.session_cwd || "Untitled session";
    return [{ session, title, pages }];
  });

function readState(page: string): State {
  const path = pageRecord("fleet-order", page, ".json");
  return isFile(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

function writeState(page: string, state: State): void {
  const path = pageRecord("fleet-order", page, ".json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state));
}

/** The other live pages the Fleet server at `url` lists: the list as it stands, then the
 *  list again each time it changes, as the `pages` events of the news stream the server
 *  holds open for a tab bring them. It ends when the server does. */
async function* pagesListings(
  url: string,
): AsyncGenerator<readonly ServedLivePage[], void> {
  const { body } = await fetchFleet(url, "/api/news", { pages: "1" });
  let name = "";
  let data: string[] = [];
  const lines = linesOf(body!);
  try {
    for (;;) {
      // A server that stops mid-stream breaks the connection.
      const next = await lines.next().catch(() => undefined);
      if (!next || next.done) return;
      const line = next.value.replace(/\r$/, "");
      if (line.startsWith("event:")) name = line.slice("event:".length).trim();
      else if (line.startsWith("data:")) data.push(line.replace(/^data: ?/, ""));
      else if (!line) {
        if (name === "pages" && data.length)
          yield (JSON.parse(data.join("\n")) as ServedPagesEvent).pages;
        name = "";
        data = [];
      }
    }
  } finally {
    // The open stream would keep this process running.
    await lines.return();
  }
}

const words = (text: string) => text.trim().split(/\s+/).join(" ");

function clip(text: string, limit = 120): string {
  const letters = [...words(text)];
  return letters.length <= limit
    ? letters.join("")
    : `${letters.slice(0, limit - 1).join("")}…`;
}

function age(ts: string | null): string | null {
  if (!ts) return null;
  const seconds = (Date.now() - Date.parse(ts)) / 1000;
  for (const [unit, size] of [
    ["d", 86400],
    ["h", 3600],
    ["m", 60],
  ] as const)
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
  return "just now";
}

/** What the session holding `pages` is doing now, on whichever of them. */
function sessionDoing(pages: Session["pages"]): string {
  const step = pages.find(({ activity }) => activity.step)?.activity.step;
  const doing = !step
    ? "not working now"
    : step.kind === "terminal"
      ? "stopped at a question in its terminal"
      : "working";
  const when = age(step?.since ?? null);
  return `${doing}${when ? ` (began ${when})` : ""}`;
}

/** Where the agent's work on a page stands, its own status line, and since when. */
function agentDoing(activity: ServedLivePage["activity"]): string {
  const doing =
    activity.state === "stalled"
      ? "owes work but has gone quiet"
      : activity.state === "running"
        ? "has it in hand"
        : activity.state === "waiting"
          ? "has open tasks, none in hand"
          : "nothing in hand";
  const status = activity.detail ? `; status: ${clip(activity.detail)}` : "";
  const when = age(activity.ts);
  return `${doing}${status}${when ? ` (last activity ${when})` : ""}`;
}

function listed(label: string, titles: readonly string[]): string[] {
  if (!titles.length) return [];
  const shown = titles
    .slice(0, MAX_LISTED)
    .map((title) => `"${clip(title, 90)}"`)
    .join("; ");
  const more =
    titles.length > MAX_LISTED ? ` and ${titles.length - MAX_LISTED} more` : "";
  return [`      ${label}: ${shown}${more}`];
}

/** The request for one order: the instructions, then `sessions` as numbered. `previous`
 *  is the last order written, or undefined to order from scratch. */
function orderRequest(
  sessions: readonly Session[],
  previous: DataFleetOrder["order"] | undefined,
): string {
  const last = new Map(previous?.map((entry) => [entry.session, entry]));
  const lines = [ORDER_INSTRUCTIONS, ""];
  if (!previous) {
    lines.push(
      "Sessions are listed in the order they arrived, which says nothing about " +
        "importance. Order them from scratch.",
    );
  } else {
    lines.push(
      "Sessions are listed in your last order, each with the reason you gave. " +
        "Sessions marked (new) or (changed) are what changed since. Return the " +
        "whole order as it should stand now. Write words for the marked sessions, and " +
        "for any other whose words no longer hold: a session you give no why or no " +
        "summary keeps your last one, unless it is marked.",
    );
    const here = new Set(sessions.map(({ session }) => session));
    const gone = previous
      .filter(({ session }) => !here.has(session))
      .map(({ title, why }) => `"${title}" (your last reason: ${why})`);
    if (gone.length)
      lines.push(
        `Gone since your last order (answered, quiet or ended): ${gone.join("; ")}.`,
      );
  }
  lines.push(
    `There are ${sessions.length} sessions; return all ${sessions.length}.`,
    "",
  );
  for (const [index, { session, title, pages }] of sessions.entries()) {
    const before = last.get(session);
    const mark =
      previous && !before
        ? " (new)"
        : before && waitingChanged(before.waiting, sessionWaiting(pages))
          ? " (changed)"
          : "";
    const [first] = pages;
    lines.push(
      `[${index + 1}]${mark} ${clip(title, 90)}`,
      `    ${first.agent || "Agent"} · ${first.session_cwd || "no working directory"} · ${sessionDoing(pages)}`,
    );
    for (const row of pages)
      lines.push(
        `    page "${clip(row.title, 90)}"`,
        `      agent: ${agentDoing(row.activity)}`,
        ...listed(
          "waiting on the user",
          row.questions.map(
            ({ kind, title }) =>
              (kind === "message" ? "message: " : "") + (title || "untitled"),
          ),
        ),
        ...listed(
          "unread threads",
          row.unread_threads.map(({ id, title }) => title || id),
        ),
      );
    if (before) {
      lines.push(`    your last reason: ${before.why}`);
      if (before.summary) lines.push(`    your last summary: ${before.summary}`);
    }
  }
  return lines.join("\n");
}

async function rows(page: string): Promise<void> {
  const { url } = fleetListing(page).own;
  const previous = (await pageData<DataFleetOrder>(url, "fleet-order"))?.order;
  const rank = new Map(previous?.map(({ session }, index) => [session, index]));
  const place = ({ session }: Session) => rank.get(session) ?? rank.size;
  const listings = pagesListings(url);
  const listing = await listings.next();
  await listings.return();
  if (listing.done) throw new FleetError("Fleet's server stopped: run `rows` again");
  const sessions = sessionsOf(listing.value).toSorted((a, b) => place(a) - place(b));
  console.log(orderRequest(sessions, previous));
  writeState(page, {
    ...readState(page),
    listed: sessions.map(({ session, title, pages }) => ({
      session,
      title,
      waiting: sessionWaiting(pages),
      pages: Object.fromEntries(pages.map((row) => [row.page_key, waitingOn(row)])),
    })),
  });
}

async function set(page: string): Promise<void> {
  const { listed: sessions } = readState(page);
  if (!sessions)
    throw new FleetError(
      "No sessions listed yet: run `order.ts rows` first and number the answer by it",
    );
  const answer = (await Bun.stdin.json()) as {
    order: readonly { row?: unknown; why?: unknown; summary?: unknown }[];
  };
  const last = await pageData<DataFleetOrder>(
    fleetListing(page).own.url,
    "fleet-order",
  );
  const placed = new Set<string>();
  const order = answer.order.flatMap(({ row, why, summary }) => {
    const session = sessions[Number(row) - 1];
    if (typeof row !== "number" || !session || placed.has(session.session)) return [];
    placed.add(session.session);
    const { session: id, title, waiting } = session;
    const before = last?.order.find((entry) => entry.session === id);
    const kept = before && !waitingChanged(before.waiting, waiting) ? before : null;
    const says = words(String(summary ?? kept?.summary ?? ""));
    return [
      {
        session: id,
        title,
        why: words(String(why ?? kept?.why ?? "")),
        ...(says && { summary: says }),
        waiting,
      },
    ];
  });
  setData(page, "fleet-order", JSON.stringify({ order }));
  writeState(page, {
    listed: sessions,
    read: Object.assign({}, ...sessions.map(({ pages }) => pages)),
  });
  for (const [index, { title, why }] of order.entries())
    console.log(`${index + 1}. ${title} | ${why}`);
  const left = sessions.filter(({ session }) => !placed.has(session));
  if (left.length)
    console.log(
      "Left out, so Fleet puts them after the ranked sessions: " +
        left.map(({ title }) => title).join("; "),
    );
}

/** The listed rows whose waiting changed since `read`, apart from `own`, the keys of the
 *  pages the agent changed itself.
 *
 *  A change on a page no session holds (`holder`) doesn't wake the agent. Fleet puts such
 *  pages below every session with something waiting or running (`urgencyRank` in
 *  `widgets/model.ts`), so a change there moves no row above them, and agents' test
 *  copies come and go there with their questions. The change counts once a
 *  session holds the page again.
 *
 *  Nor does a page leaving the listing. The order names each session, so no other row
 *  moves, and a restart of the page's server takes its row out only until the restarted
 *  server lists it again. */
const changedRows = (
  read: Readings,
  rows: readonly ServedLivePage[],
  own: ReadonlySet<string>,
): ReadonlySet<ServedLivePage> =>
  new Set(
    rows.filter(
      (row) =>
        !own.has(row.page_key) &&
        holder(row) !== null &&
        waitingChanged(read[row.page_key], waitingOn(row)),
    ),
  );

/** The questions a row asks that it wasn't asking at `before`. */
const newQuestions = (before: Waiting = NOTHING_WAITING, row: ServedLivePage) =>
  row.questions.filter(({ id }) => !before.questions.includes(id));

/** What changed in a row since `before`, what the agent last read there, in words that
 *  let it judge whether the order still stands. */
function whatChanged(before: Waiting = NOTHING_WAITING, row: ServedLivePage): string {
  const after = waitingOn(row);
  const left = before.questions.filter((id) => !after.questions.includes(id));
  return [
    ...newQuestions(before, row).map(
      ({ title }) => `a question asked, "${clip(title || "untitled", 90)}"`,
    ),
    ...(left.length
      ? [`${left.length} question${left.length > 1 ? "s" : ""} left the queue`]
      : []),
    ...row.unread_threads
      .filter(({ last_unread }) => !before.unread.includes(last_unread))
      .map(
        ({ title }) => `new messages in "${clip(title || "an untitled thread", 90)}"`,
      ),
  ].join("; ");
}

/** An answer or a message alone wakes no one: Fleet itself moves a session nothing waits
 *  in any more, and each wake costs the agent a reading of its whole conversation. */
async function watch(page: string): Promise<void> {
  const { own: fleet, pages: listing } = fleetListing(page);
  const own = new Set(
    listing
      .filter(
        ({ claim_session }) => claim_session && claim_session === fleet.claim_session,
      )
      .map(({ page_key }) => page_key),
  );
  const { read = {} } = readState(page);
  for await (const rows of pagesListings(fleet.url)) {
    const changed = changedRows(read, rows, own);
    if (![...changed].some((row) => newQuestions(read[row.page_key], row).length))
      continue;
    const state = readState(page);
    // A row out of the listing while its server restarts keeps what was read there.
    writeState(page, {
      ...state,
      read: {
        ...state.read,
        ...Object.fromEntries(
          rows
            .filter((row) => holder(row) !== null)
            .map((row) => [row.page_key, waitingOn(row)]),
        ),
      },
    });
    console.log("What waits on the user changed since you last looked:");
    for (const { title, pages } of sessionsOf(rows)) {
      const said = pages
        .filter((row) => changed.has(row))
        .map(
          (row) =>
            // A session's one page goes by the session's title.
            (pages.length === 1 ? "" : `"${row.title}": `) +
            whatChanged(read[row.page_key], row),
        );
      if (said.length) console.log(`- ${title}: ${said.join("; ")}`);
    }
    return;
  }
  throw new FleetError(
    "Fleet's server stopped before a page asked anything: run `watch` again",
  );
}

const COMMANDS = new Map<string, (page: string) => Promise<void>>([
  ["rows", rows],
  ["set", set],
  ["watch", watch],
]);

await runCommand(() => {
  const [name, page] = commandLine(USAGE, {}, 2).positionals as [string, string];
  const command = COMMANDS.get(name) ?? misused(USAGE, `no command '${name}'`);
  return command(expandHome(page));
});
