/* Pure data normalization, standing classification, rail ordering, park signatures,
 * Sweep's stops, and deep-link and address helpers for `<lf-fleet>`.
 *
 * Kept free of DOM globals so runtime tests can exercise every rule directly.
 *
 * The rail's unit is the session (maintainer choice, "How should Fleet's sidebar show
 * sessions?", 22 Dec 2026): each session holding pages Fleet lists is one entry, its
 * pages beneath it in Fleet's own order of urgency, and a page no session holds is an
 * entry of its own, since it has no session to sit under (`railEntries`). An entry
 * stands where its most urgent page would, shows one mark and status line for its
 * session (`leadPage`: a question in the agent's window or a stall on any page first, else the
 * newest status line), and parks, ranks and ends as one.
 *
 * Rail order in Attention grouping (maintainer choice, Fleet agent-order page, 18 Dec
 * 2026): the listing settles an entry's band and, within Needs attention, whether it
 * only has messages to read (`onlyNews`), which puts it after the entries that need an
 * answer or have gone quiet. So answering a session's last question moves it down at
 * once, without waiting for the agent. The agent holding Fleet ranks the sessions
 * within each of those groups (`agentOrder`, from the `fleet-order` data that
 * `scripts/order.ts` writes); a page no session holds keeps Fleet's own order. Whether
 * a session's agent is at work moves no row there, since the rank weighs that beside
 * how much the user's answer matters. One move rule covers both: a change of an
 * existing entry's band or `onlyNews`, like a new order, applies whenever the reader is
 * outside the sidebar, and while their pointer or focus is in it, or it stands open
 * over the page as on a phone, the move is held (`syncRailOrder`'s `held`) until they
 * leave or look away (`lf-fleet.ts`). An entry held above its own band draws a muted
 * title (`isHeld`), and one held in a folded band draws its row under that band's
 * heading (`drawn`), since the fold would hide a session that has come to need the
 * user. A new entry is the exception: it places at once, at the end of its group until
 * the agent ranks it, since holding it would hide it. A filter shows the entries it
 * matches in that same order.
 *
 * The agent also names the goals the user is working towards and files each session under
 * one (the maintainer's pick, 29 Dec 2026, on the drawings of Fleet's Summary). Once it
 * has, the rail groups by goal until the user picks another grouping: each goal's
 * sessions stand as they would in Attention, those that need the user first, and the
 * folded bands stay as they are, below every goal.
 *
 * An entry in Needs attention shows the agent's reason for its place as its second line
 * while something waits on the user there and nothing changed since the agent read it
 * (`agentReason`): a question asked or answered, or a thread gaining unread messages
 * (`waitingChanged`, which reads a thread's newest unread message, so any reply counts,
 * read thread or not), on any of its pages (`sessionWaiting`). Reading a thread is no
 * change, since the order stands. `scripts/order.ts` wakes the agent for new questions.
 * Until the agent gives a new reason, the line is the title of what waits
 * (`waitingTitle`). A question in its agent's window or a stall takes it over both
 * (`rowSubtitle`), since it says what the session needs now.
 *
 * The standing words are Fleet Hub's, which match the floating panel's status
 * (`runtime/state/activity-words.ts`) for a silence ("Claude went quiet", "Stopped"),
 * where the age that follows them is a live `<lf-age>` the view draws (`dated`). The
 * band of unheld pages says "no agent", as the panel does, and stays folded until
 * opened (the maintainer's pick on the package's decision page, over opening it when
 * nothing needs attention). Fleet offers nothing that waits on those pages, their
 * questions and unread threads included, since nobody is there to act on an answer
 * (`offered`; maintainer choice, 23 Dec 2026).
 *
 * A page's row ends in the Questions count and unread dot of the page's own icon
 * (maintainer choice), on each page beneath its session's row as on a session's one
 * row. Either can show without the other. Fleet adds one mark of its own
 * (`priorityCounters`, 23 Dec 2026): `>_` beside the count when a question waits in the
 * agent's window. That a session is working is said by the turning ring before its name alone,
 * and the count looks the same either way (the maintainer's pick, 24 Dec 2026, over a
 * paler count).
 * A number that counted unread threads whenever nothing waited on the user would keep
 * its figure, with a new meaning, after the user answered the page's last question.
 * Unread threads also put a row in the Needs attention band (`urgencyRank`).
 *
 * What the user asks of Fleet's agent stands in the rail from the press until the thread
 * that answers it is resolved (`fleetRequests`; the maintainer's pick, 20 Dec 2026, over
 * a notice, which is gone before an answer that takes the agent a minute). A new session
 * has nowhere else to show, so its request is a row, in a band that leads the rail. The
 * end of a session, the close of one of its pages or a page from one is about a row
 * already there (`about`), which says how the request stands, so the list stays where it
 * is as the user asks, as they leave the sidebar and as the agent answers (the
 * maintainer's pick, 28 Dec 2026, over a row for every request; a page beneath its
 * session's row says it after the title, on its one line). A request
 * that failed or waits on the user leads Needs attention with a row of its own
 * (`requestNeedsUser`), moving by the same rule as a page's row: while the reader is in
 * the sidebar, those there are the ones that stood there as they entered
 * (`requestJoins`). */
import type { ParkedMap } from "/runtime/lib/parked.js";
import { counted } from "/runtime/lib/words.js";
import {
  buildPageTargetUrl,
  rewriteSameHostUrl,
  type HostBase,
} from "/runtime/lib/same-host-url.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
  DataFleetSessions,
  ServedLivePage,
} from "../../../browser/types/contract.js";
import type { WidgetState } from "../../../browser/types/domain.js";
import {
  bySession,
  holder,
  sessionWaiting,
  type Waiting,
  waitingChanged,
  waitingOn,
} from "./listing.js";

export { buildPageTargetUrl, type HostBase };

export type RailGroup = "attention" | "goal" | "repo";

export type RailBand = "needs_attention" | "working" | "stranded" | "quiet";

export type StandingMark =
  | "detached"
  | "terminal"
  | "stalled"
  | "running"
  | "waiting_me"
  | "idle";

/** Where a page stands, in words. `dated` words read with the page's age after them,
 *  as "Claude went quiet 20m ago". */
export type Standing = Readonly<{
  mark: StandingMark;
  text: string;
  dated: boolean;
}>;

export type FleetPage = ServedLivePage &
  Readonly<{
    repo: string;
    worktree: string;
    standing: Standing;
    band: RailBand;
    rank: number;
    waiting: Waiting;
    parkSignature: string;
  }>;

/** One entry of the rail: a session with the pages Fleet lists of it, most urgent
 *  first, or a page no session holds. `key` is the session's id in its harness
 *  (`claim_session`), or the page's key where no session holds it; `session` is null
 *  there. `title` is the session's name (`railEntries`), or a one-page entry's page
 *  title, since that page's row stands for its session. `lead` is the page whose standing the entry's row
 *  shows (`leadPage`). */
export type RailEntry = Readonly<{
  key: string;
  session: string | null;
  title: string;
  pages: readonly [FleetPage, ...FleetPage[]];
  lead: FleetPage;
  band: RailBand;
  /** Whether it stands in Needs attention only for messages the user hasn't read. */
  onlyNews: boolean;
  waiting: Waiting;
  parkSignature: string;
}>;

export type RailSlot = Readonly<{
  band: RailBand;
  onlyNews: boolean;
  seq: number;
}>;

/** A session's place in the agent's order: its rank, its reason, the goal it serves, and
 *  what waited on the user in its pages when the agent read them. */
export type AgentPlace = Readonly<{
  rank: number;
  why: string;
  goal: string | null;
  waiting: Waiting;
}>;

export type AgentOrder = Readonly<Record<string, AgentPlace>>;

/** What the user is working towards, as the agent puts it, and where it stands. */
export type Goal = DataFleetOrder["goals"][number];

export type RailOrder = Readonly<Record<string, RailSlot>>;

export type FleetSession = DataFleetSessions["sessions"][number];

/** Each harness Fleet starts, lists and messages sessions of, by its name. */
const HARNESS_NAMES: Readonly<Record<FleetSession["harness"], string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

export type CollapsibleBand = "quiet" | "stranded" | "parked" | "sessions";

export type RailSection = Readonly<{
  id: string;
  label: string;
  requests: readonly FleetRequest[];
  entries: readonly RailEntry[];
  // The entries whose rows stand: an open band's all, and a folded one's held there
  // though they now belong in another band.
  drawn: readonly RailEntry[];
  // Running sessions holding no page Fleet lists, in the band of their own.
  sessions: readonly FleetSession[];
  /** What a band that folds is remembered by, and how many it holds. */
  fold: Readonly<{ toggle: CollapsibleBand; count: number }> | null;
  open: boolean;
  showInlineUnpark: boolean;
}>;

/** What the user asked of Fleet's agent, as its row says it: the agent's `line` once it
 *  has answered (null until then), and the `thread` holding the answer. `about` is the
 *  page or session it was asked of, by `page_key` or `sessionKey`, and null for a new
 *  session. */
export type FleetRequest = Readonly<{
  id: string;
  verb: string;
  about: string | null;
  title: string;
  asked: string;
  line: string | null;
  failed: boolean;
  thread: string | null;
  onUser: boolean;
  unread: boolean;
}>;

/** How each of the page's threads stands, by its id. */
export type ThreadStandings = Readonly<
  Record<string, Readonly<{ resolved: boolean; onUser: boolean; unread: boolean }>>
>;

/** The threads with messages the user hasn't read: how many, and whether one of them is
 *  a question's. */
export type Unread = Readonly<{ count: number; onUser: boolean }>;

export type PriorityCounter = Readonly<{
  kind: "terminal" | "questions";
  text: string;
  title: string;
}>;

export type RowSubtitle = Readonly<{
  text: string;
  voice: "agent" | "leaf" | "interface";
  tone: "default" | "warn" | "danger";
  dated: boolean;
}>;

/** One stop of a Sweep: an open question on the user, or a question waiting in an
 *  agent's window, which opens its page at its target. */
export type SweepStop = Readonly<{
  pageKey: string;
  pageTitle: string;
  item: string | null;
  label: string;
  target: string | null;
  thread: string | null;
}>;

const UNATTACHED_REPO = "No repository";

const BAND_PRIORITY: Readonly<Record<RailBand, number>> = {
  needs_attention: 0,
  working: 1,
  stranded: 2,
  quiet: 3,
};

export function parseRepoWorktree(cwd: string | null): {
  repo: string;
  worktree: string;
} {
  if (!cwd) return { repo: UNATTACHED_REPO, worktree: "" };
  const parts = cwd.split("/").filter(Boolean);
  const wtIdx = parts.indexOf("worktrees");
  if (wtIdx >= 0 && parts.length > wtIdx + 1) {
    if (parts[wtIdx - 1] === ".codex" && parts.length > wtIdx + 2) {
      return {
        repo: parts[wtIdx + 2] ?? UNATTACHED_REPO,
        worktree: parts[wtIdx + 1] ?? "",
      };
    }
    return {
      repo: parts[wtIdx + 1] ?? UNATTACHED_REPO,
      worktree: parts[wtIdx + 2] ?? "",
    };
  }
  const last = parts[parts.length - 1] ?? UNATTACHED_REPO;
  const parent = parts[parts.length - 2] ?? "";
  if (parent === "workspace" && last.includes(".")) {
    const dot = last.indexOf(".");
    return { repo: last.slice(0, dot), worktree: last.slice(dot + 1) };
  }
  return { repo: last, worktree: "" };
}

/** Where a session works, as its repository and worktree, or null where nothing says. */
function repoLocation(cwd: string | null): string | null {
  if (!cwd) return null;
  const { repo, worktree } = parseRepoWorktree(cwd);
  return worktree ? `${repo} · ${worktree}` : repo;
}

export function isTerminalBlocked(page: Pick<ServedLivePage, "activity">): boolean {
  return page.activity.intervention === "terminal";
}

function pageParkSignature(page: ServedLivePage, waiting: Waiting): string {
  const act = page.activity;
  return `${act.ts ?? ""}|${act.state}|${act.reason ?? ""}|${act.intervention ?? ""}|${waiting.questions.join(",")}|${waiting.unread.join(",")}`;
}

export function describeStanding(page: ServedLivePage): Standing {
  const act = page.activity;
  const said = (mark: StandingMark, text: string): Standing => ({
    mark,
    text,
    dated: false,
  });

  if (act.presence === "gone") return said("detached", "No agent on the page");
  if (isTerminalBlocked(page)) {
    // The agent's window may be a terminal, an editor's panel or a desktop app, so its
    // name says where.
    return said("terminal", `Question waiting in ${page.agent}`);
  }
  if (act.state === "stalled") {
    return act.reason === "stopped"
      ? { mark: "stalled", text: "Stopped", dated: Boolean(act.ts) }
      : act.ts
        ? { mark: "stalled", text: `${page.agent} went quiet`, dated: true }
        : said("stalled", `Not heard from ${page.agent} yet`);
  }
  if (act.state === "running") return said("running", act.detail || "Working");
  if (page.questions.length > 0) {
    return said("waiting_me", page.agent ? `${page.agent} awaits` : "Waiting on me");
  }
  if (act.presence === "here") return said("idle", "Idle");
  return said("idle", "Away");
}

/** Whether a row draws its title heavier: something on the page waits on the user,
 *  its agent has gone quiet, or it holds unread threads. */
export function needsAttention(page: FleetPage): boolean {
  return (
    isTerminalBlocked(page) ||
    page.activity.state === "stalled" ||
    page.questions.length > 0 ||
    page.threads.unread > 0
  );
}

/** Whether an entry stands in a higher band than its own, held there while the reader
 *  is in the sidebar (`syncRailOrder`). */
export function isHeld(entry: RailEntry, railOrder: RailOrder): boolean {
  const slot = railOrder[entry.key];
  return slot !== undefined && BAND_PRIORITY[slot.band] < BAND_PRIORITY[entry.band];
}

const UNREAD_RANK = 4;

function urgencyRank(page: ServedLivePage): number {
  const act = page.activity;
  const onUser = page.questions.length;
  const unread = page.threads.unread;

  if (act.presence === "gone") return 8;
  if (isTerminalBlocked(page)) return 0;
  if (onUser > 0) return 2;
  if (act.state === "stalled") return 3;
  if (unread > 0) return UNREAD_RANK;
  if (act.state === "running") return 6;
  if (act.presence === "here") return 7;
  return 9;
}

function bandForRank(rank: number): RailBand {
  if (rank <= 5) return "needs_attention";
  if (rank === 6) return "working";
  if (rank === 8) return "stranded";
  return "quiet";
}

/** The agent's order as ranks by session, from the `fleet-order` data. */
export function agentOrder(value: DataFleetOrder | null | undefined): AgentOrder {
  const order: Record<string, AgentPlace> = {};
  for (const [rank, place] of (value?.order ?? []).entries()) {
    const { session, why, goal = null, waiting } = place;
    order[session] ??= { rank, why, goal, waiting };
  }
  return order;
}

/** The agent's goals, from the `fleet-order` data. */
export const agentGoals = (value: DataFleetOrder | null | undefined): readonly Goal[] =>
  value?.goals ?? [];

/** The agent's reason for an entry's place, while something waits on the user in it and
 *  `waiting`, what the reader saw there, is what the agent read. */
export function agentReason(
  key: string,
  order: AgentOrder,
  waiting: Waiting,
): string | null {
  const place = order[key];
  const somethingWaits = waiting.questions.length + waiting.unread.length > 0;
  return place && somethingWaits && !waitingChanged(place.waiting, waiting)
    ? place.why
    : null;
}

function compareTitleThenKey(
  a: Pick<FleetPage, "title" | "page_key">,
  b: Pick<FleetPage, "title" | "page_key">,
): number {
  const byTitle = a.title.localeCompare(b.title);
  return byTitle !== 0 ? byTitle : a.page_key.localeCompare(b.page_key);
}

/** The page with what Fleet offers the user on it: nothing once no session holds it. */
function offered(page: ServedLivePage): ServedLivePage {
  return page.activity.presence === "gone"
    ? {
        ...page,
        questions: [],
        unread_threads: [],
        threads: { ...page.threads, unread: 0 },
      }
    : page;
}

export function normalizePages(
  rawList: readonly ServedLivePage[],
  base: HostBase,
): readonly FleetPage[] {
  return rawList
    .map(offered)
    .map((raw): FleetPage => {
      const { repo, worktree } = parseRepoWorktree(raw.session_cwd);
      const rank = urgencyRank(raw);
      const band = bandForRank(rank);
      const waiting = waitingOn(raw);
      return {
        ...raw,
        title: raw.title || "Untitled page",
        url: rewriteSameHostUrl(raw.url, base),
        repo,
        worktree,
        standing: describeStanding(raw),
        band,
        rank,
        waiting,
        parkSignature: pageParkSignature(raw, waiting),
      };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : compareTitleThenKey(a, b)));
}

// The order in which a session's row shows its pages' standings: the first a page
// shows wins, so a question in the agent's window or a stall on any page marks the session.
const STANDING_ORDER: readonly StandingMark[] = [
  "detached",
  "terminal",
  "stalled",
  "running",
  "waiting_me",
  "idle",
];

const lastActed = (page: FleetPage) =>
  page.activity.ts ? Date.parse(page.activity.ts) : Number.NEGATIVE_INFINITY;

/** The page whose standing a session's row shows: the one whose mark comes first in
 *  `STANDING_ORDER`, and among those the one its agent acted on last, which holds the
 *  newest status line. */
function leadPage(pages: readonly [FleetPage, ...FleetPage[]]): FleetPage {
  const place = (page: FleetPage) => STANDING_ORDER.indexOf(page.standing.mark);
  return pages.reduce((lead, page) =>
    place(page) < place(lead) ||
    (place(page) === place(lead) && lastActed(page) > lastActed(lead))
      ? page
      : lead,
  );
}

/** The rail's entries, in order of their most urgent page: each session holding pages
 *  in `pages`, with those pages, and each page no session holds alone. `pages` comes
 *  in Fleet's order of urgency (`normalizePages`), which each entry keeps. A session of
 *  several pages goes by what its harness calls it (`session_name`), or else where it
 *  works (`repoLocation`). */
export function railEntries(pages: readonly FleetPage[]): readonly RailEntry[] {
  return bySession(pages).map((group): RailEntry => {
    const [first] = group;
    const session = holder(first);
    const lead = leadPage(group);
    const band = group.reduce(
      (best, page) =>
        BAND_PRIORITY[page.band] < BAND_PRIORITY[best] ? page.band : best,
      first.band,
    );
    return {
      key: session ?? first.page_key,
      session,
      title:
        group.length === 1
          ? first.title
          : first.session_name || repoLocation(first.session_cwd) || "Untitled session",
      pages: group,
      lead,
      band,
      onlyNews: first.rank === UNREAD_RANK,
      waiting: sessionWaiting(group),
      parkSignature: [...group]
        .sort((a, b) => a.page_key.localeCompare(b.page_key))
        .map((page) => `${page.page_key}=${page.parkSignature}`)
        .join(";"),
    };
  });
}

export function isParked(entry: RailEntry, parked: ParkedMap): boolean {
  return parked[entry.key] === entry.parkSignature;
}

/** The keys of the pages of parked entries, which a Sweep and the Questions total pass
 *  over. */
export function parkedPages(
  entries: readonly RailEntry[],
  parked: ParkedMap,
): ReadonlySet<string> {
  return new Set(
    entries
      .filter((entry) => isParked(entry, parked))
      .flatMap((entry) => entry.pages.map((page) => page.page_key)),
  );
}

function pageMatches(page: FleetPage, needle: string): boolean {
  return (
    page.title.toLowerCase().includes(needle) ||
    page.repo.toLowerCase().includes(needle) ||
    page.worktree.toLowerCase().includes(needle) ||
    page.agent.toLowerCase().includes(needle) ||
    page.standing.text.toLowerCase().includes(needle) ||
    page.questions.some((item) => (item.title ?? "").toLowerCase().includes(needle)) ||
    page.unread_threads.some((thread) =>
      (thread.title ?? "").toLowerCase().includes(needle),
    )
  );
}

/** The entries a filter's words match, in their title or any of their pages. */
function filterEntries(
  entries: readonly RailEntry[],
  query: string,
): readonly RailEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter(
    (entry) =>
      entry.title.toLowerCase().includes(needle) ||
      entry.pages.some((page) => pageMatches(page, needle)),
  );
}

function filterRequests(
  requests: readonly FleetRequest[],
  query: string,
): readonly FleetRequest[] {
  const needle = query.trim().toLowerCase();
  return requests.filter(
    ({ title, line }) =>
      title.toLowerCase().includes(needle) ||
      (line ?? "").toLowerCase().includes(needle),
  );
}

/** Each unparked entry's slot: a new entry joins the end of its group, and an existing
 *  entry whose band or `onlyNews` changed moves to the end of its new group unless `held`,
 *  when it keeps its slot until a later sync. */
export function syncRailOrder(
  entries: readonly RailEntry[],
  parked: ParkedMap,
  current: RailOrder,
  seq: number,
  held = false,
): { readonly order: RailOrder; readonly seq: number } {
  const next: Record<string, RailSlot> = {};
  let nextSeq = seq;
  for (const entry of entries) {
    if (isParked(entry, parked)) continue;
    const slot = current[entry.key];
    const moved =
      slot && (slot.band !== entry.band || slot.onlyNews !== entry.onlyNews);
    if (!slot || (moved && !held)) {
      nextSeq += 1;
      next[entry.key] = { band: entry.band, onlyNews: entry.onlyNews, seq: nextSeq };
    } else {
      next[entry.key] = slot;
    }
  }
  return { order: next, seq: nextSeq };
}

/** The keys `j` and `k` step through. Answering the shown page's last question moves its
 *  row away, so from there they go on from where it stood as the reader went into the
 *  page (`entered`): after the nearest page above it then that is still listed. */
export function steppingOrder(
  visible: readonly FleetPage[],
  shown: string | null,
  entered: readonly string[] | null,
): readonly string[] {
  const keys = visible.map((page) => page.page_key);
  const needed = visible.some(
    (page) => page.page_key === shown && needsAttention(page),
  );
  if (shown === null || entered === null || needed) return keys;
  const others = keys.filter((key) => key !== shown);
  const above = entered
    .slice(0, entered.indexOf(shown))
    .findLast((key) => others.includes(key));
  const at = above === undefined ? 0 : others.indexOf(above) + 1;
  return others.toSpliced(at, 0, shown);
}

const compareEntries = (a: RailEntry, b: RailEntry) => {
  const byTitle = a.title.localeCompare(b.title);
  return byTitle !== 0 ? byTitle : a.key.localeCompare(b.key);
};

/** Whether a request stands in Needs attention: it needs the user, or did as the reader
 *  entered the sidebar (`held`). */
const inAttention = (
  request: FleetRequest,
  held: Readonly<Record<string, boolean>> | null,
) => (held ? held[request.id] === true : requestNeedsUser(request));

/** Whether a request has a row of its own: one for a new session does, and one about a
 *  page or session only where it needs the user. Until then the row it is about says how
 *  it stands, and that row leaving the list is what the user asked for. */
export const requestJoins = (
  request: FleetRequest,
  held: Readonly<Record<string, boolean>> | null,
) => request.about === null || inAttention(request, held);

// The groups that are no goal of the agent's: entries that serve none, and what the
// summary's questions gained since the reader came among them. No goal's id starts so.
const NO_GOAL = "_";
const SINCE = "_since";

/** `entries` under the agent's goals, and last those of none: a session the agent hasn't
 *  placed, or a page no session holds. */
const inGoals = (
  entries: readonly RailEntry[],
  goals: readonly Goal[],
  order: AgentOrder,
) => {
  const serves = ({ key }: RailEntry) =>
    goals.find(({ id }) => id === order[key]?.goal)?.id ?? NO_GOAL;
  const served = Map.groupBy(entries, serves);
  return [...goals, { id: NO_GOAL, title: "Everything else", says: null }].map(
    (goal) => ({ ...goal, entries: served.get(goal.id) ?? [] }),
  );
};

export function buildRailSections(
  entries: readonly RailEntry[],
  options: {
    readonly group: RailGroup;
    readonly search: string;
    readonly parked: ParkedMap;
    readonly railOrder: RailOrder;
    readonly agentOrder: AgentOrder;
    readonly goals: readonly Goal[];
    readonly requests: readonly FleetRequest[];
    // The requests that stood as the reader entered the sidebar, each with whether it
    // stood in Needs attention, while they are in it.
    readonly heldRequests: Readonly<Record<string, boolean>> | null;
    readonly quietOpen: boolean;
    readonly strandedOpen: boolean;
    readonly parkedOpen: boolean;
    // The machine's running sessions (`fleet-sessions`), of which those holding no page
    // listed stand in a band of their own at the foot.
    readonly sessions: readonly FleetSession[];
    /** The session holding the Fleet page. */
    readonly agent: string | null;
    readonly sessionsOpen: boolean;
  },
): readonly RailSection[] {
  const { heldRequests } = options;
  const filtered = filterEntries(entries, options.search);
  const requests = filterRequests(options.requests, options.search).filter((request) =>
    requestJoins(request, heldRequests),
  );
  const searching = options.search.trim().length > 0;
  const parkedList = filtered.filter((entry) => isParked(entry, options.parked));
  const unparked = filtered.filter((entry) => !isParked(entry, options.parked));
  const leads = (request: FleetRequest) =>
    options.group === "attention" && inAttention(request, heldRequests);
  const urgent = requests.filter(leads);
  const asked = requests.filter((request) => !leads(request));
  const sections: RailSection[] = [];
  const add = (id: string, label: string, holds: Partial<RailSection>) => {
    if (!holds.requests?.length && !holds.entries?.length && !holds.sessions?.length) {
      return;
    }
    sections.push({
      id,
      label,
      requests: [],
      entries: [],
      drawn: (holds.open ?? true) ? (holds.entries ?? []) : [],
      sessions: [],
      fold: null,
      open: true,
      showInlineUnpark: false,
      ...holds,
    });
  };

  add("requests", "Requests", { requests: asked });
  if (options.group === "repo") {
    const byRepo = new Map<string, RailEntry[]>();
    for (const entry of unparked) {
      const repo = entry.lead.repo || UNATTACHED_REPO;
      const list = byRepo.get(repo);
      if (list) list.push(entry);
      else byRepo.set(repo, [entry]);
    }
    const repoNames = [...byRepo.keys()].sort((a, b) => {
      if (a === UNATTACHED_REPO) return 1;
      if (b === UNATTACHED_REPO) return -1;
      return a.localeCompare(b);
    });
    for (const repo of repoNames) {
      const list = (byRepo.get(repo) ?? []).sort(compareEntries);
      add(`repo:${repo}`, repo, { entries: list });
    }
  } else {
    const buckets: Record<RailBand, RailEntry[]> = {
      needs_attention: [],
      working: [],
      stranded: [],
      quiet: [],
    };
    const slot = (entry: RailEntry): RailSlot =>
      options.railOrder[entry.key] ?? {
        band: entry.band,
        onlyNews: entry.onlyNews,
        seq: 0,
      };
    for (const entry of unparked) buckets[slot(entry).band].push(entry);
    const rank = (entry: RailEntry) =>
      options.agentOrder[entry.key]?.rank ?? Number.MAX_SAFE_INTEGER;
    const byPlace = (a: RailEntry, b: RailEntry) =>
      Number(slot(a).onlyNews) - Number(slot(b).onlyNews) ||
      rank(a) - rank(b) ||
      slot(a).seq - slot(b).seq ||
      compareEntries(a, b);
    for (const list of Object.values(buckets)) list.sort(byPlace);
    const folding = (band: "stranded" | "quiet", open: boolean) => {
      const held = buckets[band].filter((entry) => entry.band !== band);
      return {
        entries: buckets[band],
        drawn: open ? buckets[band] : held,
        fold: { toggle: band, count: buckets[band].length - held.length },
        open,
      };
    };

    if (options.group === "goal") {
      const active = [...buckets.needs_attention, ...buckets.working];
      for (const goal of inGoals(active, options.goals, options.agentOrder))
        add(`goal:${goal.id}`, goal.title, { entries: goal.entries });
    } else {
      add("needs_attention", "Needs attention", {
        entries: buckets.needs_attention,
        requests: urgent,
      });
      add("working", "Running", { entries: buckets.working });
    }
    add(
      "stranded",
      "Open · no agent",
      folding("stranded", searching || options.strandedOpen),
    );
    add(
      "quiet",
      "Quiet",
      folding(
        "quiet",
        searching ||
          options.quietOpen ||
          (buckets.needs_attention.length === 0 &&
            buckets.working.length === 0 &&
            buckets.stranded.length === 0),
      ),
    );
  }

  add("parked", "Parked", {
    entries: parkedList.sort(compareEntries),
    fold: { toggle: "parked", count: parkedList.length },
    open: searching || options.parkedOpen,
    showInlineUnpark: true,
  });
  const unpaged = sessionsWithoutPage(
    options.sessions,
    [options.agent, ...entries.map((entry) => entry.session)],
    options.search,
  );
  add("sessions", "Sessions without a page", {
    sessions: unpaged,
    fold: { toggle: "sessions", count: unpaged.length },
    open: searching || options.sessionsOpen,
  });
  return sections;
}

/** Where a session runs: its harness, and its repository and worktree. */
export function sessionPlace(session: FleetSession): string {
  const where = repoLocation(session.cwd);
  return where
    ? `${HARNESS_NAMES[session.harness]} · ${where}`
    : HARNESS_NAMES[session.harness];
}

/** What tells a session from every other, across harnesses. */
export const sessionKey = ({
  harness,
  session,
}: Pick<FleetSession, "harness" | "session">) => `${harness}:${session}`;

/** The running sessions but those `holding` a page, the Fleet page or one Fleet lists,
 *  as each page's listing names its session (`claim_session`), in the order
 *  `fleet-sessions` gives them, that a filter's words match as they match a row: in
 *  the session's name, where it runs or its directory. Each harness lists its sessions
 *  apart from any Leaf, so this shows a session whose page Fleet's Leaf can't read
 *  beside one that never opened a page. */
function sessionsWithoutPage(
  sessions: readonly FleetSession[],
  holding: readonly (string | null)[],
  search: string,
): readonly FleetSession[] {
  const needle = search.trim().toLowerCase();
  return sessions.filter(
    (session) =>
      !holding.includes(session.session) &&
      [session.name, sessionPlace(session), session.cwd ?? ""].some((text) =>
        text.toLowerCase().includes(needle),
      ),
  );
}

/** The rows an entry draws, by the key each row's press goes by: a session of several
 *  pages draws its own row, by its key, over a row for each page; a one-page entry draws
 *  its page's row alone. */
export const entryRows = (entry: RailEntry): readonly string[] =>
  entry.pages.length > 1
    ? [entry.key, ...entry.pages.map((page) => page.page_key)]
    : [entry.pages[0].page_key];

/** The rows a reader can act on, in the rail's order: each request that opens a thread
 *  by its id, and each entry's rows (`entryRows`). */
export const railRows = (sections: readonly RailSection[]): readonly string[] =>
  sections.flatMap(({ requests, drawn }) => [
    ...requests.filter(({ thread }) => thread !== null).map(({ id }) => id),
    ...drawn.flatMap(entryRows),
  ]);

export const visiblePagesInSections = (
  sections: readonly RailSection[],
): readonly FleetPage[] =>
  sections.flatMap(({ drawn }) => drawn.flatMap((entry) => entry.pages));

export function dedupedUnreadThreads(
  page: Pick<ServedLivePage, "questions" | "unread_threads">,
): ServedLivePage["unread_threads"] {
  const questionThreads = new Set(
    page.questions.map((item) => item.thread).filter((id): id is string => id !== null),
  );
  return page.unread_threads.filter((thread) => !questionThreads.has(thread.id));
}

export const unreadIn = (...pages: readonly FleetPage[]): Unread => ({
  count: pages.reduce((sum, page) => sum + page.threads.unread, 0),
  onUser: pages.some(
    (page) => dedupedUnreadThreads(page).length < page.unread_threads.length,
  ),
});

const IMAGE_LINE = /^!\[[^\]]*\]\([^)]*\)$/;

/** A launch's name: its prompt's first line of words. */
const promptTitle = (prompt: string) =>
  prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !IMAGE_LINE.test(line)) ?? "New session";

/** What each verb that asks for something of Fleet's agent calls its request, and what
 *  the request is about. */
const REQUEST_KINDS: Readonly<
  Record<
    string,
    (detail: Readonly<Record<string, unknown>>) => Pick<FleetRequest, "title" | "about">
  >
> = {
  launch: ({ prompt }) => ({ title: promptTitle(String(prompt)), about: null }),
  end: ({ title, page_key }) => ({ title: `End ${title}`, about: String(page_key) }),
  close: ({ title, page_key }) => ({
    title: `Close ${title}`,
    about: String(page_key),
  }),
  ask: ({ name, harness, session }) => ({
    title: `Ask ${name} for a page`,
    about: sessionKey({
      harness: harness as FleetSession["harness"],
      session: String(session),
    }),
  }),
};

/** The user's requests whose answer stands unresolved or is still to come, newest
 *  first. */
export function fleetRequests(
  state: WidgetState | undefined,
  data: DataFleetAnswers | null | undefined,
  threads: ThreadStandings,
): readonly FleetRequest[] {
  const requests = Object.entries(REQUEST_KINDS).flatMap(
    ([verb, kind]): readonly FleetRequest[] => {
      const reading = state?.[verb];
      if (!reading || !("units" in reading)) return [];
      return Object.entries(reading.units).flatMap(([id, { detail }]) => {
        const answer = data?.answers[id];
        const thread = answer && threads[answer.thread];
        if (thread?.resolved) return [];
        return [
          {
            id,
            verb,
            ...kind(detail),
            asked: String(detail.asked),
            line: answer?.line ?? null,
            failed: answer?.failed ?? false,
            thread: thread ? answer.thread : null,
            onUser: thread?.onUser ?? false,
            unread: thread?.unread ?? false,
          },
        ];
      });
    },
  );
  return requests.sort((a, b) => Date.parse(b.asked) - Date.parse(a.asked));
}

/** Whether a request stands in Needs attention: it failed, or waits on the user. */
export const requestNeedsUser = ({ failed, onUser }: FleetRequest) => failed || onUser;

/** What waits on the user from a page's row, per the header's mark rules. */
export function priorityCounters(
  ...pages: readonly FleetPage[]
): readonly PriorityCounter[] {
  const counters: PriorityCounter[] = [];
  const blocked = pages.find(isTerminalBlocked);
  if (blocked) {
    counters.push({
      kind: "terminal",
      text: ">_",
      title: blocked.standing.text,
    });
  }
  const count = pages.reduce((sum, page) => sum + page.questions.length, 0);
  if (count > 0) {
    counters.push({
      kind: "questions",
      text: String(count),
      title: counted(count, "question"),
    });
  }
  return counters;
}

/** The title of what waits on the user in an entry's pages: the first question, or else
 *  the first thread with messages they haven't read. */
export function waitingTitle(pages: readonly FleetPage[]): string | null {
  const waiting = [
    ...pages.flatMap((page) => page.questions),
    ...pages.flatMap(dedupedUnreadThreads),
  ];
  return waiting.find((item) => item.title)?.title ?? null;
}

/** A question as the summary shows it (`summary.ts`): where a Sweep would stop for it,
 *  with its session's name. */
export type SummaryQuestion = Pick<
  SweepStop,
  "pageKey" | "label" | "target" | "thread"
> &
  Readonly<{
    key: string;
    session: string;
    /** Whether it has left the list since the reader came among the questions. */
    left: boolean;
  }>;

export type SummaryGoal = Readonly<{
  id: string;
  title: string;
  says: string | null;
  questions: readonly SummaryQuestion[];
}>;

/** What waits on the user under each of the agent's goals, in the order the rail draws
 *  the sessions: `sections` is the rail in Goal grouping. */
export const summaryGoals = (
  sections: readonly RailSection[],
  goals: readonly Goal[],
  order: AgentOrder,
): readonly SummaryGoal[] =>
  inGoals(
    sections.filter(({ id }) => id !== "parked").flatMap(({ drawn }) => drawn),
    goals,
    order,
  )
    .map(({ entries, ...goal }) => ({
      ...goal,
      questions: entries.flatMap(({ pages, title: session }) =>
        sweepStops(pages, new Set()).map(
          ({ pageKey, item, label, target, thread }) => ({
            key: `${pageKey}:${item ?? "terminal"}`,
            pageKey,
            label,
            target,
            thread,
            session,
            left: false,
          }),
        ),
      ),
    }))
    .filter(({ id, questions }) => id !== NO_GOAL || questions.length > 0);

/** The goals as the reader has seen them since coming among the questions (`seen`), so
 *  nothing moves under them: a question that has left the list stands marked in its
 *  place, and those asked since come below every goal, in the order they came. */
export function heldGoals(
  seen: readonly SummaryGoal[],
  now: readonly SummaryGoal[],
): readonly SummaryGoal[] {
  const asked = (goals: readonly SummaryGoal[]) =>
    goals.flatMap(({ questions }) => questions);
  const standing = new Set(asked(now).map(({ key }) => key));
  const known = new Set(asked(seen).map(({ key }) => key));
  const since = [
    ...asked(seen.filter(({ id }) => id === SINCE)),
    ...asked(now).filter(({ key }) => !known.has(key)),
  ];
  return [
    ...seen.filter(({ id }) => id !== SINCE),
    ...(since.length
      ? [{ id: SINCE, title: "Just asked", says: null, questions: since }]
      : []),
  ].map((goal) => ({
    ...goal,
    questions: goal.questions.map((one) => ({ ...one, left: !standing.has(one.key) })),
  }));
}

/** A row's second line. `reason` says why the row needs the user, where it does
 *  (`agentReason`, or else `waitingTitle`); it gives way only to a question in the
 *  agent's window and a stall, and stands in for a running agent's status line, since the
 *  row's mark already says it runs. */
export function rowSubtitle(
  page: FleetPage,
  group: RailGroup,
  reason: string | null = null,
): RowSubtitle {
  const waitsTerminal = isTerminalBlocked(page);
  const running = page.activity.state === "running" && !waitsTerminal;
  const { standing } = page;

  if (waitsTerminal) {
    return { text: standing.text, voice: "leaf", tone: "danger", dated: false };
  }
  if (page.activity.state === "stalled") {
    return { text: standing.text, voice: "leaf", tone: "warn", dated: standing.dated };
  }
  if (reason !== null) {
    return { text: reason, voice: "agent", tone: "default", dated: false };
  }
  if (running && page.activity.detail) {
    return {
      text: page.activity.detail,
      voice: "agent",
      tone: "default",
      dated: false,
    };
  }
  if (running) {
    return { text: "Working", voice: "leaf", tone: "default", dated: false };
  }
  const label =
    group === "repo"
      ? page.worktree || page.agent || standing.text
      : (repoLocation(page.session_cwd) ?? (page.agent || standing.text));
  const standingWords = label === standing.text;
  return {
    text: label,
    voice: standingWords ? "leaf" : "interface",
    tone: "default",
    dated: standingWords && standing.dated,
  };
}

export function pageMetaParts(page: FleetPage): readonly string[] {
  const parts: string[] = [];
  const loc = repoLocation(page.session_cwd);
  if (loc) parts.push(loc);
  if (page.agent) parts.push(page.agent);
  return parts;
}

/** What a row's tooltip says of where its page is, and the word for its turning ring. */
export const rowPlaceParts = (page: FleetPage): readonly string[] =>
  page.standing.mark === "running"
    ? [...pageMetaParts(page), "Working"]
    : pageMetaParts(page);

/** The line a page's row's tooltip adds to its title: where the page is and what waits on
 *  the user there. The view ends it with the page's live age. */
export function rowTooltipDetail(page: FleetPage): string {
  const meta = [
    ...rowPlaceParts(page),
    ...priorityCounters(page).map(({ title }) => title),
  ];
  if (page.threads.unread > 0) meta.push(`${page.threads.unread} unread`);
  return meta.join(" · ");
}

/** What waits on the user across the rail's pages but those `parked`
 *  (`parkedPages`), for the top bar a hidden rail leaves: open questions, and questions
 *  in the agents' windows. */
export function questionTotal(
  pages: readonly FleetPage[],
  parked: ReadonlySet<string>,
): number {
  return pages
    .filter((page) => !parked.has(page.page_key))
    .reduce(
      (count, page) =>
        count + page.questions.length + (isTerminalBlocked(page) ? 1 : 0),
      0,
    );
}

/** A Sweep's stops, in the rail's order of urgency: the question in its agent's
 *  window of each page but those `parked` (`parkedPages`), then its open questions. */
export function sweepStops(
  pages: readonly FleetPage[],
  parked: ReadonlySet<string>,
): readonly SweepStop[] {
  const stops: SweepStop[] = [];
  for (const page of pages) {
    if (parked.has(page.page_key)) continue;
    const stop = { pageKey: page.page_key, pageTitle: page.title };
    if (isTerminalBlocked(page)) {
      stops.push({
        ...stop,
        item: null,
        label: page.standing.text,
        target: null,
        thread: null,
      });
    }
    for (const item of page.questions) {
      stops.push({
        ...stop,
        item: item.id,
        label: item.title || "Untitled question",
        target: item.target,
        thread: item.thread,
      });
    }
  }
  return stops;
}

/** Whether a Sweep's stop has left the queue since the Sweep began: its question left
 *  the page's Questions, or its agent's window stopped waiting. The listing doesn't say
 *  why, and a question also leaves when a task gates it or its agent withdraws it, so
 *  this isn't an answer. */
export function sweepStopLeft(stop: SweepStop, pages: readonly FleetPage[]): boolean {
  const page = pages.find((entry) => entry.page_key === stop.pageKey);
  if (!page) return false;
  if (stop.item === null) return !isTerminalBlocked(page);
  return !page.questions.some((item) => item.id === stop.item);
}

/** The Sweep's next stop from `from` in `direction`, wrapping, passing over the stops
 *  of pages parked since it began (`parkedPages`), or null where every stop's page is
 *  parked. */
export function nextSweepStop(
  stops: readonly SweepStop[],
  from: number,
  direction: 1 | -1,
  parked: ReadonlySet<string>,
): number | null {
  const count = stops.length;
  for (let step = 1; step <= count; step += 1) {
    const at = (((from + direction * step) % count) + count) % count;
    const stop = stops[at];
    if (stop && !parked.has(stop.pageKey)) return at;
  }
  return null;
}

/** The page shown once the user parks the entry holding the shown page `key`: the next
 *  page after it in order of urgency but those `parked` (`parkedPages`), wrapping,
 *  preferring one that needs attention, then one at work. */
export function pageAfterPark(
  pages: readonly FleetPage[],
  parked: ReadonlySet<string>,
  key: string,
): FleetPage | null {
  const at = pages.findIndex((page) => page.page_key === key);
  const after = at < 0 ? pages : [...pages.slice(at + 1), ...pages.slice(0, at)];
  const candidates = after.filter(
    (page) => page.page_key !== key && !parked.has(page.page_key),
  );
  return (
    candidates.find((page) => page.band === "needs_attention") ??
    candidates.find((page) => page.band === "working") ??
    candidates[0] ??
    null
  );
}

/** The address names the shown page by the start of its key (`?page=`), so a reload,
 *  a bookmark or a copied address comes back to Fleet showing that page. A page can
 *  put only its own origin in the address bar, and each framed page is an origin of
 *  its own, so the framed page's own address is the row menu's Open tab. */
export const PAGE_PARAM = "page";

/** What stands for the summary where a page's key would, in the Model, the rail's rows
 *  and the address. No page's key starts so, since each is a hash. */
export const SUMMARY = "summary";

export function pageId(key: string): string {
  return key.slice(0, 12);
}

/** The page a key names, or the start of one, as the address does. */
export function addressedPage(
  pages: readonly FleetPage[],
  id: string | null,
): FleetPage | null {
  return (id && pages.find((page) => page.page_key.startsWith(id))) || null;
}
