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
 * - `set PAGE` reads `{"goals": [{"id": "...", "title": "...", "says": "..."}],
 *   "order": [{"row": N, "why": "...", "goal": "...", "finished": true}]}` from standard
 *   input and writes it as the page's `fleet-order` data, which `<lf-fleet
 *   source="fleet-order">` draws. N is a session's number in the last listing `rows`
 *   printed. Without `goals`, the last ones stand; a session given no goal keeps its last,
 *   and one given no reason keeps its last while what waits on the user there is what it
 *   was. `finished` stands only while each order gives it.
 * - `watch PAGE` waits for a page to ask the user a question it wasn't asking at the
 *   agent's last `set` or last wake, prints what changed on every page since, under each
 *   session's name, and exits. `changedRows` says which pages don't count, and why.
 *   Meanwhile it takes the finished mark from any session that works again (`unmark`).
 *
 * A page no session holds has no session to rank, and keeps Fleet's own order. The
 * listing `set` numbers by and what the agent last read stay in the state home
 * (`pageRecord`), not in the page.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ServedLivePage,
  ServedPagesEvent,
} from "../../../browser/types/contract.js";
import type { DataFleetOrder } from "../registry.js";
import {
  bySession,
  holder,
  NOTHING_WAITING,
  sessionStep,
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
agent, where it works and, where that shows, what it is doing now, then each page it
holds: its title, where the agent's work on it stands, and what waits on the user (the
questions in their Questions, and threads with messages they haven't read). The sidebar
shows a session's pages beneath it in an order of its own, so you rank sessions, not
pages.

Where most of the listed sessions belong to one piece of work, that is probably what the
user is on now, and a session on something else matters less unless its question is
urgent or holds up that work.

Rank each session by what the user's answer would set going now. One that has stopped
until they answer needs them. One still working on what its questions turn on, or that
has said it will come back with more, can wait until it does, unless other work waits on
the answer.

For each session write "why": at most 32 characters, which the sidebar shows on one line
under the session's name, to the user, saying what waits across its pages or what
answering unblocks, for example "merge #10230 is one click" or "FYI only; nothing to
decide". Don't restate the name or a page's title, and leave out whether its agent is
working now, which the row shows and which changes without a new order.

Mark a session "finished": true once it has done what the user asked of it and nothing it
started is still going: its changes are merged or dropped, and it waits on no review, check
or other session. The sidebar gathers these under Finished, each with your "why", where the
user ends one with a single press and nobody checks it again. So go by how the session left
its work, since one with nothing in hand may still have a pull request in review, and look
at its page where this listing doesn't say. The "why" of a finished session says what came
of it, such as "your pick, merged". An order that leaves the mark out takes it away.

Group the sessions under "goals", which the sidebar and Fleet's summary show them by: a
few broad things the user is working towards, that someone who has forgotten the sessions
would recognize as theirs. A goal outlives the sessions under it, so keep the last ones,
with their ids, while they fit, and add, split or drop one when the work changes. The user's
own words for a goal win over yours. Each has:

- "id": a short word, the same from order to order;
- "title": what the user wants, in a few words, for example "Make checkout faster";
- "says": one or two short sentences on where it stands now, across its sessions: what is
  done, what is under way, what comes next. Its questions show beside it, so leave them out.

Give the goals in order, most worth the user's attention first, and each session the id
of its "goal", or null for a session that serves none.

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
 *  list again each time it changes, as the `pages` events of the freshness stream the server
 *  holds open for a tab bring them. It ends when the server does. */
async function* pagesListings(
  url: string,
): AsyncGenerator<readonly ServedLivePage[], void> {
  const { body } = await fetchFleet(url, "/api/stream", { pages: "1" });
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

/** What the session holding `pages` is doing now, where its harness shows it. */
function sessionDoing(pages: Session["pages"]): string {
  const step = sessionStep(pages);
  if (step === null) return "";
  const when = age(step.since);
  return (
    (step.kind === "awaiting_user"
      ? " · stopped at a question in its terminal"
      : " · working") + (when ? ` (began ${when})` : "")
  );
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
 *  is the last order written, or null to order from scratch. */
function orderRequest(
  sessions: readonly Session[],
  last: DataFleetOrder | null,
): string {
  const previous = last?.order;
  const placed = new Map(previous?.map((entry) => [entry.session, entry]));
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
        "whole order as it should stand now. Write a why for the marked sessions, and " +
        "for any other whose reason no longer holds: a session you give none keeps " +
        "your last one, unless it is marked. A session keeps its last goal, and " +
        "leaving out goals keeps them all, so give them again when what one says no " +
        "longer holds.",
      "",
      "Your last goals:",
      ...(last?.goals ?? []).map(
        ({ id, title, says }) => `- ${id}: "${title}". ${says}`,
      ),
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
    const before = placed.get(session);
    const mark =
      previous && !before
        ? " (new)"
        : before && waitingChanged(before.waiting, sessionWaiting(pages))
          ? " (changed)"
          : "";
    const [first] = pages;
    lines.push(
      `[${index + 1}]${mark} ${clip(title, 90)}`,
      `    ${first.agent || "Agent"} · ${first.session_cwd || "no working directory"}${sessionDoing(pages)}`,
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
      const mark = before.finished ? " (finished)" : "";
      lines.push(`    your last reason: ${before.why}${mark}`);
      if (before.goal) lines.push(`    your last goal: ${before.goal}`);
    }
  }
  return lines.join("\n");
}

async function rows(page: string): Promise<void> {
  const { url } = fleetListing(page).own;
  const last = (await pageData<DataFleetOrder>(url, "fleet-order")) ?? null;
  const rank = new Map(last?.order.map(({ session }, index) => [session, index]));
  const place = ({ session }: Session) => rank.get(session) ?? rank.size;
  const listings = pagesListings(url);
  const listing = await listings.next();
  await listings.return();
  if (listing.done) throw new FleetError("Fleet's server stopped: run `rows` again");
  const sessions = sessionsOf(listing.value).toSorted((a, b) => place(a) - place(b));
  console.log(orderRequest(sessions, last));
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
    goals?: DataFleetOrder["goals"];
    order: readonly {
      row?: unknown;
      why?: unknown;
      goal?: unknown;
      finished?: unknown;
    }[];
  };
  const last = await pageData<DataFleetOrder>(
    fleetListing(page).own.url,
    "fleet-order",
  );
  const goals = answer.goals ?? last?.goals ?? [];
  if (new Set(goals.map(({ id }) => id)).size < goals.length)
    throw new FleetError("Two goals have one id: give each its own");
  const placed = new Set<string>();
  const order = answer.order.flatMap(({ row, why, goal, finished }) => {
    const session = sessions[Number(row) - 1];
    if (typeof row !== "number" || !session || placed.has(session.session)) return [];
    placed.add(session.session);
    const { session: id, title, waiting } = session;
    const before = last?.order.find((entry) => entry.session === id);
    const kept = before && !waitingChanged(before.waiting, waiting) ? before : null;
    const serves = goal === undefined ? before?.goal : goal;
    if (goal && !goals.some(({ id }) => id === goal))
      throw new FleetError(`Row ${row} serves "${goal}", which is none of the goals`);
    return [
      {
        session: id,
        title,
        why: words(String(why ?? kept?.why ?? "")),
        ...(goals.some(({ id }) => id === serves) && { goal: String(serves) }),
        ...(finished === true && { finished }),
        waiting,
      },
    ];
  });
  setData(page, "fleet-order", JSON.stringify({ goals, order }));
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

/** Take the finished mark from each of the `working` sessions in the page's order, and
 *  return those that keep it. A session that works again has taken up more than the agent
 *  judged, and would read as finished once more when it stops. */
async function unmark(
  page: string,
  url: string,
  working: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const last = await pageData<DataFleetOrder>(url, "fleet-order");
  if (!last) return new Set();
  const order = last.order.map(({ finished, ...place }) =>
    finished && !working.has(place.session) ? { ...place, finished } : place,
  );
  const marked = (places: DataFleetOrder["order"]) =>
    new Set(places.flatMap(({ finished, session }) => (finished ? session : [])));
  const kept = marked(order);
  if (kept.size < marked(last.order).size)
    setData(page, "fleet-order", JSON.stringify({ ...last, order }));
  return kept;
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
  let finished = await unmark(page, fleet.url, new Set());
  for await (const rows of pagesListings(fleet.url)) {
    const working = new Set(
      sessionsOf(rows)
        // Codex shows no step while it works, only what it has in hand on a page.
        .filter(
          ({ pages }) =>
            sessionStep(pages) !== null ||
            pages.some(({ activity }) => activity.state === "running"),
        )
        .map(({ session }) => session),
    );
    if (!finished.isDisjointFrom(working))
      finished = await unmark(page, fleet.url, working);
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
