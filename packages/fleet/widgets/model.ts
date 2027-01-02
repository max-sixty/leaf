/* Pure data normalization, standing classification, rail ordering, the line of what
 * waits on the user, and deep-link and address helpers for `<lf-fleet>`.
 *
 * Kept free of DOM globals so runtime tests can exercise every rule directly.
 *
 * The rail's unit is the session (maintainer choice, "How should Fleet's sidebar show
 * sessions?", 22 Dec 2026): each session holding pages Fleet lists is one entry, its
 * pages beneath it in Fleet's own order of urgency, and a page no session holds is an
 * entry of its own, since it has no session to sit under (`railEntries`). An entry
 * ranks and ends as one.
 *
 * Each fact shows on the row of what it is true of. A session works, or stops at a
 * dialog in its own window, and no harness says which page that is for
 * (`activity.step`), so only the session's entry says it, once, however many pages it
 * holds (`sessionWorkStatus`). A page says what the agent has in hand there or what has
 * stalled there (`pageWorkStatus`), beside its questions and threads, and nothing of its
 * session: a finished page of a busy session shows no ring. Where a session holds one
 * page, their one row says both. The halo is the harness's word that the session works. An
 * agent can say it has something in hand and end its turn, to wait for a test run or because
 * it stopped, so once the turn is over (`activity.rest`) the row keeps the agent's words
 * beside the mark of an idle session, or of one with a command still running, which may be
 * what it waits for.
 *
 * Rail order (maintainer choice, Fleet agent-order page, 18 Dec
 * 2026): the listing settles an entry's band. Needs attention holds the entries that need
 * an answer or have gone quiet, and Unread, below it, those that only have messages to
 * read. So answering a session's last question moves it down at once, without waiting for
 * the agent. The agent holding Fleet ranks the sessions within each band
 * (`agentOrder`, from the `fleet-order` data that
 * `scripts/order.ts` writes); a page no session holds keeps Fleet's own order. Whether
 * a session's agent is at work moves no row there, since the rank weighs that beside
 * how much the user's answer matters. One move rule covers both: a change of an
 * existing entry's band, like a new order, applies whenever the reader is
 * outside the sidebar, and while their pointer or keys are in it, or it stands open
 * over the page as on a phone, the rows stand as the reader found them (`asSeen`) until
 * they leave or look away (`lf-fleet.ts`), so what they aimed at is what they press. The
 * head of the list then says what waits to move, and a press there brings it (`newsIn`).
 * An entry held above its own band draws a muted title (`isHeld`), and one held in a
 * folded band draws its row under that band's heading (`drawn`), since the fold would
 * hide a session that has come to need the user. A session or page that leaves the
 * listing keeps its row too, and a session's reads "Gone". A new entry waits below
 * everything, under Just arrived, and a page opened since by a session already there
 * shows once they leave. A filter shows the entries it
 * matches in that same order.
 *
 * New leads the list: the sessions the user started from New
 * session, latest first, from the press until they have opened a page of each (the
 * maintainer's pick, 1 Jan 2027, over Requests and over Running, where a new row stood
 * below everything that needed attention). Opening one moves it by the rule above.
 *
 * The agent also names the goals the user is working towards and files each session under
 * one, which Summary shows (`summaryGoals`). The rail has the one order, by need, and the
 * strip's line goes by the same ranks.
 *
 * Finished, below those at work, is the band of quiet sessions the agent marked `finished`
 * in its order, each with its reason, which says what came of the session, and an ×
 * (`leftAs`). The mark is the agent's, since a session with nothing in hand may still
 * have a pull request in review, and it lapses once the session takes another turn
 * (`stillSaid`). The × ends the session at once, as End session does, and the row left
 * in its place offers Reopen, as the session does afterwards among those without a page.
 * The agent never ends one unasked (the maintainer's pick, 30 Dec 2026).
 *
 * The row of a session in Finished or Quiet says first how far its work is from landing
 * (`atStake`), and that of a session at rest what the agent says it
 * left (`leftAs`).
 *
 * An entry in Needs attention or Unread shows the agent's reason for its place as its
 * second line while something waits on the user there and nothing changed since the agent
 * read it (`agentReason`): a turn of its session's, a question asked or answered, or a thread gaining unread messages
 * (`waitingChanged`, which reads a thread's newest unread message, so any reply counts,
 * read thread or not), on any of its pages (`sessionWaiting`). Reading a thread is no
 * change, since the order stands. `scripts/order.ts` wakes the agent for new questions.
 * Until the agent gives a new reason, the line is the title of what waits
 * (`waitingTitle`). A question in its agent's window or a stall takes it over both
 * (`rowSubtitle`), since it says what the session needs now.
 *
 * The standing words are Fleet Hub's, which match the floating panel's status
 * (`runtime/state/status-copy.ts`) for a silence ("Claude went quiet", "Stopped"),
 * where the age that follows them is a live `<lf-age>` the view draws (`dated`). The
 * band of unclaimed pages says "no agent", as the panel does, and stays folded until
 * opened (the maintainer's pick on the package's decision page, over opening it when
 * nothing needs attention). Fleet offers nothing that waits on those pages, their
 * questions and unread threads included, since nobody is there to act on an answer
 * (`offered`; maintainer choice, 23 Dec 2026).
 *
 * What waits on the user stands in one line (`waitingLine`), which the strip over a page
 * walks (`lf-fleet.ts`): each question and each stop in an agent's window, by the agent's
 * rank of the sessions. Not now puts one off: it goes
 * to the end, after those put off before it, so each comes back once nothing else waits,
 * and Next goes round them.
 * It takes its own place again as soon as its words or choices change or its session
 * says something the user hasn't read (`stillOff`). No clock brings one back, since no
 * hour Leaf could pick is when the user will be ready. An entry with nothing else to
 * ask folds under Not now meanwhile (`isPutOff`).
 *
 * A page's row ends in the Questions count and unread dot of the page's own icon
 * (maintainer choice), on each page beneath its session's row as on a session's one
 * row. Either can show without the other. Fleet adds one mark of its own
 * (`priorityCounters`, 23 Dec 2026): `>_` beside the count when a question waits in the
 * agent's window. That a session is working is said by the mark before its name alone,
 * and the count looks the same either way (the maintainer's pick, 24 Dec 2026, over a
 * paler count).
 * A number that counted unread threads whenever nothing waited on the user would keep
 * its figure, with a new meaning, after the user answered the page's last question.
 * An entry where only unread threads wait stands in the Unread band (`urgencyRank`).
 *
 * What the user asks of Fleet stands in the rail from the press until the thread
 * that answers it is resolved (`fleetRequests`; the maintainer's pick, 20 Dec 2026, over
 * a notice, which is gone before an answer that takes the agent a minute). A new session
 * has nowhere else to show, so its request is a row, under New, until the page the session
 * starts with takes its place there or the session no longer runs. The
 * end of a session, the close of one of its pages or a page from one is about a row
 * already there (`about`), which says how the request stands, so the list stays where it
 * is as the user asks, as they leave the sidebar and as the agent answers (the
 * maintainer's pick, 28 Dec 2026, over a row for every request; a page beneath its
 * session's row says it after the title, on its one line). A request
 * that failed or waits on the user leads Needs attention with a row of its own
 * (`leads`), moving by the same rule as a page's row. */
import { counted } from "/runtime/lib/text-format.js";
import {
  buildPageTargetUrl,
  rewriteSameHostUrl,
  type HostBase,
} from "/runtime/lib/same-host-url.js";
import type { Atom } from "/vendor/effect-ui.js";
import type { LivePages } from "/runtime/leaf.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
  DataFleetSessions,
  LfFleet,
} from "../registry.js";
import type { FleetState } from "./lf-fleet.js";
import {
  NOTHING_WAITING,
  bySession,
  holder,
  promptTitle,
  sessionStep,
  sessionWaiting,
  stillSaid,
  type Waiting,
  waitingChanged,
} from "./listing.js";

type ServedLivePage = NonNullable<Atom.Type<typeof LivePages.atom>>[number];

export { buildPageTargetUrl, type HostBase };

type RailBand =
  | "new"
  | "needs_attention"
  | "unread"
  | "working"
  | "finished"
  | "stranded"
  | "quiet"
  | "sessions"
  // Come since the reader did (`asSeen`).
  | "since";

export type StatusMark =
  | "detached"
  | "awaiting_user"
  | "stalled"
  | "running"
  | "command"
  | "waiting_me"
  | "idle";

/** Where a page or session stands, in words, and whose words they are. `ts` is since
 *  when, or null where nothing dates it, and `dated` words read with that age after
 *  them, as "Claude went quiet 20m ago". */
export type WorkStatus = Readonly<{
  mark: StatusMark;
  text: string;
  voice: "agent" | "leaf";
  dated: boolean;
  ts: string | null;
}>;

export type FleetPage = ServedLivePage &
  Readonly<{
    repo: string;
    worktree: string;
    // Null where the agent has nothing of the page in hand and nothing stalled there.
    standing: WorkStatus | null;
    rank: number;
  }>;

/** One entry of the rail: a session with the pages Fleet lists of it, most urgent
 *  first, or a page no session holds. `key` is the session's id in its harness
 *  (`claim_session`), or the page's key where no session holds it; `session` is null
 *  there. `title` is the session's name (`railEntries`), or a one-page entry's page
 *  title, since that page's row stands for its session. `launched` is when the user asked
 *  for the session in New session, or null where they didn't. A running session that holds
 *  no page is an entry with no `pages`, and is its `unpaged` (`unpagedEntries`). */
export type RailEntry = Readonly<{
  key: string;
  session: string | null;
  launched: string | null;
  title: string;
  pages: readonly FleetPage[];
  unpaged?: FleetSession | undefined;
  standing: WorkStatus;
  band: RailBand;
  waiting: Waiting;
}>;

type RailSlot = Readonly<{
  band: RailBand;
  seq: number;
}>;

/** A session's place in the agent's order: its rank, its reason, the goal it serves, and
 *  what waited on the user in its pages when the agent read them, and its word that the
 *  session has finished its work. */
type AgentPlace = Readonly<{
  rank: number;
  why: string;
  goal: string | null;
  finished: boolean;
  turn: string | null;
  waiting: Waiting;
}>;

export type AgentOrder = Readonly<Record<string, AgentPlace>>;

/** What the user is working towards, as the agent puts it, and where it stands. */
export type Goal = Omit<DataFleetOrder["goals"][number], "says"> &
  Readonly<{ says: string | null }>;

export type RailOrder = Readonly<Record<string, RailSlot>>;

export type FleetSession = DataFleetSessions["sessions"][number];

/** A page on this machine, whether or not it has ended, with every title it has had. */
export type KnownPage = NonNullable<DataFleetSessions["pages"]>[number];

/** Each harness Fleet starts, lists and messages sessions of, by its name. */
export const HARNESS_NAMES: Readonly<Record<FleetSession["harness"], string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

type CollapsibleBand = "finished" | "quiet" | "stranded" | "putOff" | "sessions";

export type RailSection = Readonly<{
  id: string;
  label: string;
  requests: readonly FleetRequest[];
  entries: readonly RailEntry[];
  // The entries whose rows stand: an open band's all, and a folded one's held there
  // though they now belong in another band.
  drawn: readonly RailEntry[];
  // Pages that have ended, which a search finds.
  ended: readonly KnownPage[];
  /** What a band that folds is remembered by, and how many it holds. */
  fold: Readonly<{ toggle: CollapsibleBand; count: number }> | null;
  open: boolean;
}>;

/** What the user asked of Fleet, as its row says it: the `line` once it is answered (null
 *  until then), and the `thread` holding the answer. `about` is the page or session it was
 *  asked of, by `page_key` or `sessionKey`, and null for a new session, whose `session`
 *  is the one it started. */
export type FleetRequest = Readonly<{
  id: string;
  verb: string;
  about: string | null;
  title: string;
  /** What its row says until it is answered. */
  words: string;
  /** Whether it ended a session, which Fleet can reopen. */
  ended: boolean;
  asked: string;
  line: string | null;
  failed: boolean;
  thread: string | null;
  session: string | null;
  userTurn: boolean;
  unread: boolean;
  /** Whether it stands in Needs attention, as one does that failed or waits on the user. */
  leads: boolean;
}>;

/** How each of the page's threads stands, by its id. */
export type ThreadStatuses = Readonly<
  Record<string, Readonly<{ resolved: boolean; userTurn: boolean; unread: boolean }>>
>;

/** The threads with messages the user hasn't read: how many, and whether one of them is
 *  a question's. */
export type Unread = Readonly<{ count: number; userTurn: boolean }>;

export type PriorityCounter = Readonly<{
  kind: "awaiting_user" | "questions";
  text: string;
  title: string;
}>;

export type RowSubtitle = Readonly<{
  stake?: string | null;
  text: string;
  voice: "agent" | "leaf" | "interface";
  tone: "default" | "warn" | "danger";
  dated: boolean;
}>;

/** What waits on the user: an open question, or one in an agent's window, which opens its
 *  page at its target. */
export type Waits = Readonly<{
  key: string;
  pageKey: string;
  item: string | null;
  label: string;
  target: string | null;
  thread: string | null;
  /** What the user puts off: its words and choices as they stand, and what they haven't
   *  read in its session (`stillOff`). */
  says: string;
  unread: readonly string[];
  /** Whether it stands at a message that came since the user put it off. */
  news?: boolean;
}>;

/** What the user put off, by `Waits.key`, each as it stood then. The latest has the
 *  highest `turn`. */
export type PutOff = Readonly<
  Record<string, Omit<LfFleet["defer"]["detail"], "question">>
>;

const UNATTACHED_REPO = "No repository";

const BAND_PRIORITY: Readonly<Record<RailBand, number>> = {
  new: 0,
  needs_attention: 1,
  unread: 2,
  working: 3,
  finished: 4,
  stranded: 5,
  quiet: 6,
  sessions: 7,
  since: 8,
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
export function repoLocation(cwd: string | null): string | null {
  if (!cwd) return null;
  const { repo, worktree } = parseRepoWorktree(cwd);
  return worktree ? `${repo} · ${worktree}` : repo;
}

const leafSaid = (
  mark: StatusMark,
  text: string,
  ts: string | null,
  dated = false,
): WorkStatus => ({ mark, text, voice: "leaf", dated, ts });

/** Where the agent's work on a page stands: in hand, or stalled, or else null. */
export function pageWorkStatus({ activity, agent }: ServedLivePage): WorkStatus | null {
  const { state, reason, intervention, detail, doing, ts } = activity;
  if (state === "stalled") {
    return intervention === "nudge"
      ? leafSaid("stalled", `Won't wake ${agent} — ask in ${agent}`, ts)
      : reason === "stopped"
        ? leafSaid("stalled", "Stopped", ts, Boolean(ts))
        : ts
          ? leafSaid("stalled", `${agent} went quiet`, ts, true)
          : leafSaid("stalled", `Not heard from ${agent} yet`, ts);
  }
  if (state !== "running") return null;
  const { text, since } = doing ?? { text: detail, since: ts };
  return text
    ? { mark: "running", text, voice: "agent", dated: false, ts: since }
    : leafSaid("running", "Working", ts);
}

const lastMoved = ({ ts }: Pick<WorkStatus, "ts">) => (ts ? Date.parse(ts) : 0);

/** Where the session holding `pages` stands, `step` being what its harness shows it doing:
 *  at a question in its agent's window, else its newest stall on any page, else its
 *  newest work, where what the agent says of an item comes before Leaf's word that it
 *  works, and else whether it awaits the user. A page no session holds says so. */
function sessionWorkStatus(
  pages: readonly [FleetPage, ...FleetPage[]],
  step: ReturnType<typeof sessionStep>,
): WorkStatus {
  const [{ agent }] = pages;
  const { ts } = pages
    .map((page) => page.activity)
    .reduce((a, b) => (lastMoved(b) > lastMoved(a) ? b : a));
  const present = pages.map((page) => page.activity.presence);
  if (present.includes("gone")) return leafSaid("detached", "No agent on the page", ts);
  if (step?.kind === "awaiting_user") {
    // The agent's window may be a terminal, an editor's panel or a desktop app, so its
    // name says where.
    return leafSaid("awaiting_user", `Waiting for you in ${agent}`, step.since);
  }
  const own = pages
    .flatMap((page) => page.standing ?? [])
    .sort((a, b) => lastMoved(b) - lastMoved(a));
  const at = (mark: StatusMark) => own.filter((standing) => standing.mark === mark);
  const [stalled] = at("stalled");
  if (stalled) return stalled;
  const working = at("running");
  if (step) working.push(leafSaid("running", "Working", step.since));
  const said = working.find(({ voice }) => voice === "agent") ?? working[0];
  const rest = step ? null : pages[0].activity.rest;
  if (!rest && said) return said;
  const mark = rest?.command ? "command" : "idle";
  if (rest && said?.voice === "agent")
    return { ...said, mark, dated: true, ts: rest.since };
  if (pages.some((page) => page.questions.length > 0)) {
    return leafSaid("waiting_me", agent ? `${agent} awaits` : "Waiting on me", ts);
  }
  if (rest?.command) return leafSaid(mark, "Command running", rest.since);
  return leafSaid("idle", present.includes("here") ? "Idle" : "Away", ts);
}

/** Whether a page's row draws its title heavier: something on the page waits on the
 *  user, its agent has gone quiet there, or it holds unread threads. */
export function needsAttention(page: FleetPage): boolean {
  return (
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
  const questionCount = page.questions.length;
  const unread = page.threads.unread;

  if (act.presence === "gone") return 8;
  if (questionCount > 0) return 2;
  if (act.state === "stalled") return 3;
  if (unread > 0) return UNREAD_RANK;
  if (act.state === "running") return 6;
  if (act.presence === "here") return 7;
  return 9;
}

function bandForRank(rank: number): RailBand {
  if (rank === UNREAD_RANK) return "unread";
  if (rank <= 5) return "needs_attention";
  if (rank === 6) return "working";
  if (rank === 8) return "stranded";
  return "quiet";
}

/** The agent's order as ranks by session, from the `fleet-order` data. */
export function agentOrder(value: DataFleetOrder | null | undefined): AgentOrder {
  const order: Record<string, AgentPlace> = {};
  for (const [rank, place] of (value?.order ?? []).entries()) {
    const { session, why, goal = null, finished = false, turn, waiting } = place;
    order[session] ??= { rank, why, goal, finished, turn, waiting };
  }
  return order;
}

/** The agent's goals, from the `fleet-order` data. */
export const agentGoals = (value: DataFleetOrder | null | undefined): readonly Goal[] =>
  value?.goals ?? [];

/** The agent's reason for an entry's place, while something waits on the user in it,
 *  `waiting`, what the reader saw there, is what the agent read, and its session has taken
 *  no turn since. */
export function agentReason(
  { key, waiting, pages }: Pick<RailEntry, "key" | "waiting" | "pages">,
  order: AgentOrder,
): string | null {
  const place = order[key];
  const somethingWaits = waiting.questions.length + waiting.unread.length > 0;
  return place &&
    somethingWaits &&
    stillSaid(place, pages) &&
    !waitingChanged(place.waiting, waiting)
    ? place.why
    : null;
}

/** What an entry's session left as it finished or came to rest, in the agent's words, until
 *  it takes another turn, or null for any other. */
export function leftAs(
  { key, band, standing, pages }: RailEntry,
  order: AgentOrder,
): string | null {
  const place = order[key];
  const rests = band === "finished" || standing.mark === "idle";
  return place && rests && stillSaid(place, pages) ? place.why : null;
}

const LEFT_BEHIND = [
  ["uncommitted", "Not committed"],
  ["unpushed", "Not pushed"],
  ["pushed", "Not merged"],
] as const;

/** How far the work of a session in Finished or Quiet is from landing, by what of it is
 *  nearest to being lost. */
export function atStake(
  { band, session }: RailEntry,
  changes: FleetSession["changes"] | undefined,
): string | null {
  if (!changes || session === null || (band !== "finished" && band !== "quiet"))
    return null;
  const states = new Set<string>(changes.map(({ state }) => state));
  return LEFT_BEHIND.find(([state]) => states.has(state))?.[1] ?? null;
}

function compareTitleThenKey(
  a: Pick<FleetPage, "title" | "page_key">,
  b: Pick<FleetPage, "title" | "page_key">,
): number {
  const byTitle = a.title.localeCompare(b.title);
  return byTitle !== 0 ? byTitle : a.page_key.localeCompare(b.page_key);
}

/** The page with what Fleet offers the user on it: nothing once no session holds it. */
const offered = (page: ServedLivePage): ServedLivePage =>
  page.activity.presence === "gone" ? offeringNothing(page) : page;

const offeringNothing = <Page extends ServedLivePage>(page: Page): Page => ({
  ...page,
  activity: { ...page.activity, presence: "gone" },
  questions: [],
  unread_threads: [],
  threads: { ...page.threads, unread: 0 },
});

export function normalizePages(
  rawList: readonly ServedLivePage[],
  base: HostBase,
): readonly FleetPage[] {
  return rawList
    .map(offered)
    .map((raw): FleetPage => {
      const { repo, worktree } = parseRepoWorktree(raw.session_cwd);
      return {
        ...raw,
        title: raw.title || "Untitled page",
        url: rewriteSameHostUrl(raw.url, base),
        repo,
        worktree,
        standing: pageWorkStatus(raw),
        rank: urgencyRank(raw),
      };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : compareTitleThenKey(a, b)));
}

/** The rail's entries, most urgent first: each session holding pages in `pages`, with
 *  those pages, and each page no session holds alone. `pages` comes in Fleet's order of
 *  urgency (`normalizePages`), which each entry keeps. A session of
 *  several pages goes by what its harness calls it (`session_name`), or else where it
 *  works (`repoLocation`). `launches` is when each session New session started was asked
 *  for (`launchedSessions`), and `order` says which have finished. */
export function railEntries(
  pages: readonly FleetPage[],
  launches: Readonly<Record<string, string>> = {},
  order: AgentOrder = {},
): readonly RailEntry[] {
  const ranked = bySession(pages).map((group) => {
    const step = sessionStep(group);
    const own = step === null ? Infinity : step.kind === "awaiting_user" ? 0 : 6;
    return { group, step, rank: Math.min(group[0].rank, own) };
  });
  ranked.sort((a, b) => a.rank - b.rank || compareTitleThenKey(a.group[0], b.group[0]));
  return ranked.map(({ group, step, rank }): RailEntry => {
    const [first] = group;
    const session = holder(first);
    const key = session ?? first.page_key;
    const standing = sessionWorkStatus(group, step);
    const band = bandForRank(rank);
    const launched = session === null ? null : (launches[session] ?? null);
    const unopened = launched !== null && !group.some((page) => page.opened);
    return {
      key,
      session,
      launched,
      title:
        group.length === 1
          ? first.title
          : first.session_name || repoLocation(first.session_cwd) || "Untitled session",
      pages: group,
      standing,
      band: unopened
        ? "new"
        : band === "quiet" && order[key]?.finished && stillSaid(order[key], group)
          ? "finished"
          : band === "quiet" && standing.mark === "command"
            ? "working"
            : band,
      waiting: sessionWaiting(group),
    };
  });
}

/** An entry for each running session of `sessions` but those `holding` a page, the Fleet
 *  page or one Fleet lists, as each page's listing names its session (`claim_session`): in
 *  the band a page's row would have for what the session is doing, or in one at the foot
 *  where its harness doesn't say. Each harness lists its sessions apart from any Leaf, so
 *  this shows a session whose page Fleet's Leaf can't read beside one that never opened a
 *  page. */
export const unpagedEntries = (
  sessions: readonly FleetSession[],
  holding: readonly (string | null)[],
): readonly RailEntry[] =>
  sessions.flatMap((unpaged): readonly RailEntry[] => {
    const { harness, session, state = "unsaid", since = null } = unpaged;
    if (holding.includes(session)) return [];
    const places: Record<typeof state, readonly [RailBand, WorkStatus]> = {
      awaiting_user: [
        "needs_attention",
        leafSaid(
          "awaiting_user",
          `Waiting for you in ${HARNESS_NAMES[harness]}`,
          since,
        ),
      ],
      working: ["working", leafSaid("running", "Working", since)],
      command: ["working", leafSaid("command", "Command running", since)],
      stopped: [
        "needs_attention",
        leafSaid("stalled", "Stopped", since, Boolean(since)),
      ],
      idle: ["quiet", leafSaid("idle", "Idle", since)],
      unsaid: ["sessions", leafSaid("idle", "", null)],
    };
    const [band, standing] = places[state];
    return [
      {
        key: session,
        session,
        launched: null,
        title: sessionName(unpaged),
        pages: [],
        unpaged,
        standing,
        band,
        waiting: NOTHING_WAITING,
      },
    ];
  });

const GONE = leafSaid("detached", "Gone", null);

/** Whether an entry has left the listing and keeps its row (`asSeen`): there is nothing to
 *  open or end there. */
export const isGone = ({ standing }: Pick<RailEntry, "standing">) => standing === GONE;

/** The entries of `now` in the places the reader saw them in as they came among the rows
 *  (`seen`): each with the pages it had then, where one that has left the listing offers
 *  nothing, and then those come since. */
export function asSeen(
  seen: readonly RailEntry[],
  now: readonly RailEntry[],
): readonly RailEntry[] {
  const listed = new Map(now.map((entry) => [entry.key, entry]));
  const known = new Set(seen.flatMap(({ key, pages }) => [key, ...pageKeys(pages)]));
  return [
    ...seen.map((was): RailEntry => {
      const entry = listed.get(was.key);
      return {
        ...(entry ?? { ...was, session: null, standing: GONE }),
        title: was.title,
        pages: was.pages.map(
          (page) =>
            entry?.pages.find((one) => one.page_key === page.page_key) ??
            offeringNothing(page),
        ),
        unpaged: was.unpaged,
        waiting: was.waiting,
      };
    }),
    ...now
      .filter(
        ({ key, pages }) => ![key, ...pageKeys(pages)].some((one) => known.has(one)),
      )
      // A session the user started takes the place of its request.
      .map((entry) =>
        entry.band === "new" ? entry : { ...entry, band: "since" as const },
      ),
  ];
}

const pageKeys = (pages: readonly FleetPage[]) => pages.map((page) => page.page_key);

/** What `state` records as put off, whether or not it still is. */
export const readPutOff = (state: FleetState | undefined): PutOff =>
  Object.fromEntries(
    Object.entries(state?.defer?.units ?? {}).map(([key, { detail }]) => [key, detail]),
  );

/** Whether what waits is as it stood when the user put it off. A message they
 *  haven't read brings it back, and once read, without an answer, it is put off as before. */
export const stillOff = ({ key, says, unread }: Waits, off: PutOff): boolean => {
  const then = off[key];
  return then?.says === says && unread.every((id) => then.unread.includes(id));
};

/** Whether everything an entry asks of the user is put off. One whose agent has stalled
 *  needs them for that too. */
export function isPutOff(entry: RailEntry, off: PutOff): boolean {
  const asked = waitsIn(entry);
  return (
    entry.standing.mark !== "stalled" &&
    asked.length > 0 &&
    asked.every((one) => stillOff(one, off))
  );
}

/** What a filter finds an entry by: what Fleet holds of it, its row's second line and the
 *  agent's reason included. */
const entryText = (
  entry: RailEntry,
  order: AgentOrder,
  titles: ReadonlyMap<string, readonly string[]>,
): string =>
  [
    entry.title,
    entry.standing.text,
    order[entry.key]?.why,
    ...(entry.unpaged ? [sessionPlace(entry.unpaged), entry.unpaged.cwd] : []),
    ...entry.pages.flatMap((page) => [
      ...[page.title, page.session_name, page.repo, page.worktree, page.agent],
      ...[page.standing?.text, ...(titles.get(page.page_key) ?? [])],
      ...[...page.questions, ...page.unread_threads].map(({ title }) => title),
    ]),
  ].join("\n");

/** Whether a text is among those of `texts` that hold the most of `query`'s words, in any
 *  order: every word, or else no fewer than half, since a word the user misremembers would
 *  otherwise hide the row they want. */
export const matching = (query: string, texts: readonly string[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const held = (text: string) => {
    const searched = text.toLowerCase();
    return words.filter((word) => searched.includes(word)).length;
  };
  const most = Math.max(0, ...texts.map(held));
  return (text: string) => held(text) === most && 2 * most >= words.length;
};

/** The slot of each entry but those put off: a new entry joins the end of its group, and an existing
 *  entry whose band changed moves to the end of its new one unless `held`, when it keeps
 *  its slot until a later sync. */
export function syncRailOrder(
  entries: readonly RailEntry[],
  putOff: ReadonlySet<string>,
  current: RailOrder,
  seq: number,
  held = false,
): { readonly order: RailOrder; readonly seq: number } {
  const next: Record<string, RailSlot> = {};
  let nextSeq = seq;
  for (const entry of entries) {
    if (putOff.has(entry.key)) continue;
    const slot = current[entry.key];
    if (!slot || (slot.band !== entry.band && !held)) {
      nextSeq += 1;
      next[entry.key] = { band: entry.band, seq: nextSeq };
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

/** Compares entries by the agent's order, those it hasn't ranked last. */
const byRank = (order: AgentOrder) => {
  const rank = ({ key }: RailEntry) => order[key]?.rank ?? Number.MAX_SAFE_INTEGER;
  return (a: RailEntry, b: RailEntry) => rank(a) - rank(b);
};

/** Whether a request has a row of its own: one for a new session does, and one about a
 *  page or session only where it needs the user. Until then the row it is about says how
 *  it stands, and that row leaving the list is what the user asked for. */
export const requestJoins = ({ about, leads }: FleetRequest) => about === null || leads;

// What the entries serve that serve no goal of the agent's: a session it hasn't placed or a
// page no session holds. No goal's id starts so.
const NO_GOAL: Goal = { id: "_", title: "Everything else", says: null };

/** The goal an entry serves. */
const goalOf = ({ key }: RailEntry, goals: readonly Goal[], order: AgentOrder) =>
  goals.find(({ id }) => id === order[key]?.goal) ?? NO_GOAL;

// How many of the sessions Fleet ended it goes on offering to reopen.
const ENDED_SHOWN = 20;

export function buildRailSections(
  entries: readonly RailEntry[],
  options: {
    readonly search: string;
    /** The keys of the entries that stand in Not now. */
    readonly putOff: ReadonlySet<string>;
    readonly railOrder: RailOrder;
    readonly agentOrder: AgentOrder;
    readonly requests: readonly FleetRequest[];
    readonly finishedOpen: boolean;
    readonly quietOpen: boolean;
    readonly strandedOpen: boolean;
    readonly putOffOpen: boolean;
    readonly sessionsOpen: boolean;
    /** Every page on this machine. */
    readonly known: readonly KnownPage[];
  },
): readonly RailSection[] {
  const titles = new Map(options.known.map((page) => [page.page_key, page.titles]));
  const textOf = (entry: RailEntry) => entryText(entry, options.agentOrder, titles);
  const requestText = ({ title, line }: FleetRequest) => `${title}\n${line ?? ""}`;
  const holds = matching(options.search, [
    ...entries.map(textOf),
    ...options.requests.map(requestText),
    ...options.known.map((page) => page.titles.join("\n")),
  ]);
  const listed = new Set(entries.flatMap(({ pages }) => pageKeys(pages)));
  const filtered = entries.filter((entry) => holds(textOf(entry)));
  const asked = options.requests.filter((request) => holds(requestText(request)));
  const requests = asked.filter(requestJoins);
  const searching = options.search.trim().length > 0;
  const putOff = filtered.filter((entry) => options.putOff.has(entry.key));
  const standing = filtered.filter((entry) => !options.putOff.has(entry.key));
  const slot = (entry: RailEntry): RailSlot =>
    options.railOrder[entry.key] ?? {
      band: entry.band,
      seq: 0,
    };
  const buckets: Record<RailBand, RailEntry[]> = {
    new: [],
    needs_attention: [],
    unread: [],
    working: [],
    finished: [],
    stranded: [],
    quiet: [],
    sessions: [],
    since: [],
  };
  for (const entry of standing) buckets[slot(entry).band].push(entry);
  const sections: RailSection[] = [];
  const add = (id: string, label: string, holds: Partial<RailSection>) => {
    const { requests, entries, ended } = holds;
    if (![requests, entries, ended].some((rows) => rows?.length)) return;
    sections.push({
      id,
      label,
      requests: [],
      entries: [],
      drawn: (holds.open ?? true) ? (holds.entries ?? []) : [],
      ended: [],
      fold: null,
      open: true,
      ...holds,
    });
  };
  const folding = (
    band: "finished" | "stranded" | "quiet" | "sessions",
    open: boolean,
  ) => {
    const held = buckets[band].filter((entry) => entry.band !== band);
    return {
      entries: buckets[band],
      drawn: open ? buckets[band] : held,
      fold: { toggle: band, count: buckets[band].length - held.length },
      open,
    };
  };

  add("new", "New", {
    requests: requests.filter(({ leads }) => !leads),
    entries: buckets.new,
  });
  const ranked = byRank(options.agentOrder);
  const byPlace = (a: RailEntry, b: RailEntry) =>
    ranked(a, b) || slot(a).seq - slot(b).seq || compareEntries(a, b);
  for (const [band, list] of Object.entries(buckets))
    if (band !== "new" && band !== "since") list.sort(byPlace);

  add("needs_attention", "Needs attention", {
    entries: buckets.needs_attention,
    requests: requests.filter(({ leads }) => leads),
  });
  add("unread", "Unread", { entries: buckets.unread });
  add("working", "Running", { entries: buckets.working });
  add("finished", "Finished", folding("finished", searching || options.finishedOpen));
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
        buckets.quiet.length + buckets.sessions.length + buckets.since.length ===
          standing.length,
    ),
  );

  add("put_off", "Not now", {
    entries: putOff.sort(byRank(options.agentOrder)),
    fold: { toggle: "putOff", count: putOff.length },
    open: searching || options.putOffOpen,
  });
  // The sessions Fleet ended stand there too, the last first, once their rows have gone.
  const shown = new Set(entries.map(({ key }) => key));
  const ended = asked
    .filter((one) => one.verb === "end" && !one.failed && !shown.has(one.about ?? ""))
    .slice(0, ENDED_SHOWN);
  const unpaged = folding("sessions", searching || options.sessionsOpen);
  add(
    "sessions",
    ended.length ? "Ended, or without a page" : "Sessions without a page",
    {
      ...unpaged,
      requests: ended,
      fold: { ...unpaged.fold, count: ended.length + unpaged.fold.count },
    },
  );
  // A session just ended has its Reopen above.
  const offered = new Set(ended.map(({ about }) => about));
  add("ended", "Ended", {
    ended: options.known.filter(
      ({ page_key, session, titles }) =>
        searching &&
        !listed.has(page_key) &&
        !offered.has(session) &&
        holds(titles.join("\n")),
    ),
  });
  add("since", "Just arrived", { entries: buckets.since });
  return sections;
}

/** Where a session runs: its harness, and its repository and worktree. */
export function sessionPlace(session: FleetSession): string {
  const where = repoLocation(session.cwd);
  return where
    ? `${HARNESS_NAMES[session.harness]} · ${where}`
    : HARNESS_NAMES[session.harness];
}

export const sessionName = (session: FleetSession) =>
  session.name || "Untitled session";

/** What tells a session from every other, across harnesses. */
export const sessionKey = ({
  harness,
  session,
}: Pick<FleetSession, "harness" | "session">) => `${harness}:${session}`;

/** The rows an entry draws, by the key each row's press goes by: a session of several
 *  pages draws its own row, by its key, over a row for each page; a one-page entry draws
 *  its page's row alone, and one with no page a row that opens nothing. */
export const entryRows = (entry: RailEntry): readonly string[] => [
  ...(entry.pages.length > 1 ? [entry.key] : []),
  ...entry.pages.map((page) => page.page_key),
];

/** The requests and entries a section draws, in the order they stand: its requests first,
 *  but under New one list of both, the latest asked for first, where a session's page
 *  takes the place of the request for it. */
export const sectionRows = ({
  id,
  requests,
  drawn,
}: RailSection): readonly (FleetRequest | RailEntry)[] => {
  const rows = [...requests, ...drawn];
  const asked = (row: FleetRequest | RailEntry) =>
    ("pages" in row ? row.launched : row.asked) ?? "";
  return id === "new" ? rows.sort((a, b) => asked(b).localeCompare(asked(a))) : rows;
};

/** What waits to move while the reader holds the rows in `held`, which would stand as in
 *  `now`: how many have come, or come to need the user, or else that they stand otherwise. */
export function newsIn(
  held: readonly RailSection[],
  now: readonly RailSection[],
): string | null {
  const keys = (sections: readonly RailSection[], ...ids: readonly string[]) =>
    sections
      .filter(({ id }) => ids.includes(id))
      .flatMap(sectionRows)
      .map((row) => ("pages" in row ? row.key : row.id));
  const yours = ["new", "needs_attention", "unread"];
  const [shown, then] = [keys(held, ...yours), keys(now, ...yours)];
  const fresh = new Set([...then, ...keys(held, "since")]).difference(new Set(shown));
  if (fresh.size > 0) return `${fresh.size} new for you`;
  const stay = shown.filter((key) => then.includes(key));
  return stay.join() === then.join() ? null : "New order";
}

/** The rows a reader can act on, in the rail's order: each request that opens a thread
 *  by its id, and each entry's rows (`entryRows`). */
export const railRows = (sections: readonly RailSection[]): readonly string[] =>
  sections.flatMap((section) => [
    ...sectionRows(section).flatMap((row) =>
      "pages" in row ? entryRows(row) : row.thread === null ? [] : [row.id],
    ),
    ...section.ended.map(({ page_key }) => page_key),
  ]);

export const visiblePagesInSections = (
  sections: readonly RailSection[],
): readonly FleetPage[] =>
  sections.flatMap(sectionRows).flatMap((row) => ("pages" in row ? row.pages : []));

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
  userTurn: pages.some(
    (page) => dedupedUnreadThreads(page).length < page.unread_threads.length,
  ),
});

/** When the user asked for each session New session started, by the session's id. */
export const launchedSessions = (
  state: FleetState | undefined,
  data: DataFleetAnswers | null | undefined,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(state?.launch?.units ?? {}).flatMap(([id, { detail }]) => {
      const session = data?.answers[id]?.session;
      return session === undefined ? [] : [[session, detail.asked]];
    }),
  );

/** The user's requests whose answer stands unresolved or is still to come, newest first,
 *  and each session they ended and haven't reopened.
 *  A launch that started a session stands until that session is among `holding`, those
 *  that hold a page Fleet lists, or its answer loses its words for the row, as it does once
 *  the session has held a page or ended. Those `seen` as the reader came among the rows
 *  say which lead. */
export function fleetRequests(
  state: FleetState | undefined,
  data: DataFleetAnswers | null | undefined,
  threads: ThreadStatuses,
  holding: readonly (string | null)[] = [],
  seen: readonly FleetRequest[] | null = null,
): readonly FleetRequest[] {
  // Carried out, with nothing left to say.
  const settled = (id: string) =>
    data?.answers[id] !== undefined && data.answers[id].line === undefined;
  const collect = <Detail extends { readonly asked: string }>(
    verb: string,
    reading:
      | { readonly units: Readonly<Record<string, { readonly detail: Detail }>> }
      | undefined,
    describe: (
      detail: Detail,
      id: string,
    ) => Pick<FleetRequest, "title" | "about" | "words"> &
      Partial<Pick<FleetRequest, "ended">>,
  ): readonly FleetRequest[] =>
    Object.entries(reading?.units ?? {}).flatMap(([id, { detail }]) => {
      const answer = data?.answers[id];
      const thread = answer?.thread === undefined ? undefined : threads[answer.thread];
      const session = answer?.session ?? null;
      // A row the reader found stays as its request is settled.
      const was = seen?.find((one) => one.id === id);
      const stays = was !== undefined && requestJoins(was);
      const stands =
        session === null
          ? stays || !thread?.resolved
          : (stays || answer?.line !== undefined) && !holding.includes(session);
      if (!stands) return [];
      return [
        {
          id,
          verb,
          ended: false,
          ...describe(detail, id),
          asked: detail.asked,
          line: answer?.line ?? null,
          failed: answer?.failed ?? false,
          thread: (thread && answer?.thread) ?? null,
          session,
          userTurn: thread?.userTurn ?? false,
          unread: thread?.unread ?? false,
          leads: seen
            ? (was?.leads ?? false)
            : (answer?.failed ?? false) || (thread?.userTurn ?? false),
        },
      ];
    });
  // The last end or reopen of each session is how it stands.
  const bySession = new Map(
    Object.entries(state?.end?.units ?? {}).map((end) => [end[1].detail.session, end]),
  );
  // One reopened keeps the row it had while the reader is there.
  const lastEnds = Object.fromEntries(
    [...bySession.values()].flatMap(([id, { detail }]) => {
      const was = seen?.find((one) => one.ended && one.about === detail.session);
      return was || !detail.reopen || !settled(id)
        ? [[id, { detail: { ...detail, asked: was?.asked ?? detail.asked } }]]
        : [];
    }),
  );
  const requests = [
    ...collect("launch", state?.launch, ({ prompt }) => ({
      title: promptTitle(prompt),
      about: null,
      words: "Starting",
    })),
    ...collect("end", { units: lastEnds }, ({ title, session, reopen }, id) => ({
      title,
      about: session,
      words: reopen ? (settled(id) ? "Reopened" : "Reopening") : "Ending",
      ended: !reopen && settled(id),
    })),
    ...collect("close", state?.close, ({ title, page_key }) => ({
      title: `Close ${title}`,
      about: page_key,
      words: "Close requested",
    })),
    ...collect("ask", state?.ask, ({ name, harness, session }) => ({
      title: `Ask ${name} for a page`,
      about: sessionKey({ harness, session }),
      words: "Page requested",
    })),
  ];
  return requests.sort((a, b) => Date.parse(b.asked) - Date.parse(a.asked));
}

/** What waits on the user from a row, per the header's mark rules: in its `pages`, and
 *  in the window of their session's agent where the row is the session's (`entry`). */
export function priorityCounters(
  pages: readonly FleetPage[],
  entry: Pick<RailEntry, "standing"> | null,
): readonly PriorityCounter[] {
  const counters: PriorityCounter[] = [];
  if (entry?.standing.mark === "awaiting_user") {
    counters.push({ kind: "awaiting_user", text: ">_", title: entry.standing.text });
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

/** A goal as the summary shows it, with how much waits on the user under it that they
 *  haven't put off. */
export type SummaryGoal = Goal & Readonly<{ count: number }>;

/** The agent's goals as it gave them, so none moves while the user reads, and one for the
 *  entries that serve none where they ask something. */
export function summaryGoals(
  entries: readonly RailEntry[],
  off: PutOff,
  goals: readonly Goal[],
  order: AgentOrder,
): readonly SummaryGoal[] {
  const asking = Map.groupBy(
    entries.flatMap((entry) =>
      asksNow(entry, off).map(() => goalOf(entry, goals, order)),
    ),
    (goal) => goal,
  );
  return [...goals, ...(asking.has(NO_GOAL) ? [NO_GOAL] : [])].map((goal) => ({
    ...goal,
    count: asking.get(goal)?.length ?? 0,
  }));
}

/** An entry's second line. `reason` says why the row needs the user, where it does
 *  (`agentReason`, or else `waitingTitle`); it gives way only to a question in the
 *  agent's window and a stall, and stands in for a running agent's status line, since the
 *  row's mark already says it runs. */
export function rowSubtitle(
  { standing, pages: [page] }: Pick<RailEntry, "standing" | "pages">,
  reason: string | null = null,
  stake: string | null = null,
): RowSubtitle {
  const { mark, text, voice, dated } = standing;
  if (isGone({ standing })) return { text, voice, tone: "default", dated };
  if (mark === "awaiting_user") return { text, voice, tone: "danger", dated };
  if (mark === "stalled") return { text, voice, tone: "warn", dated };
  if (reason !== null) {
    return { stake, text: reason, voice: "agent", tone: "default", dated: false };
  }
  if (mark === "running" || mark === "command" || voice === "agent")
    return { text, voice, tone: "default", dated };
  const label =
    repoLocation(page?.session_cwd ?? null) ?? (page?.agent || standing.text);
  const standingWords = label === standing.text;
  return {
    stake,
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

const SHOWN: Partial<Record<StatusMark, string>> = {
  running: "Working",
  command: "Command running",
  idle: "Idle",
};

/** What an entry's tooltip says of where its session works, what its mark shows, and what
 *  its agent says it is at. */
export const entryPlaceParts = ({
  standing: { mark, text, voice },
  pages: [page],
}: Pick<RailEntry, "standing" | "pages">): readonly string[] => [
  ...pageMetaParts(page!),
  ...(SHOWN[mark] ? [SHOWN[mark]] : []),
  ...(voice === "agent" ? [text] : []),
];

/** The line a page's row's tooltip adds to its title: what waits on the user there, after
 *  where its session works on the row that stands for its session (`entry`). The view
 *  ends it with the row's live age. */
export function rowTooltipDetail(page: FleetPage, entry: RailEntry | null): string {
  const meta = [
    ...(entry ? entryPlaceParts(entry) : []),
    ...priorityCounters([page], entry).map(({ title }) => title),
  ];
  if (page.threads.unread > 0) meta.push(`${page.threads.unread} unread`);
  return meta.join(" · ");
}

/** What waits on the user in an entry: the question in its agent's window, at its first
 *  page, then its pages' open questions. */
function waitsIn(entry: RailEntry): readonly Waits[] {
  const { standing, pages, waiting } = entry;
  const { unread } = waiting;
  return [
    ...(pages[0] && standing.mark === "awaiting_user"
      ? [
          {
            key: `${entry.key}:awaiting_user`,
            pageKey: pages[0].page_key,
            item: null,
            label: standing.text,
            target: null,
            thread: null,
            says: standing.ts ?? "",
            unread,
          },
        ]
      : []),
    ...pages.flatMap((page) =>
      page.questions.map(({ id, title, target, thread, offer }) => ({
        key: `${page.page_key}:${id}`,
        pageKey: page.page_key,
        item: id,
        label: title || "Untitled question",
        target,
        thread,
        says: `${title ?? ""}|${offer?.reading ?? ""}`,
        unread,
      })),
    ),
  ];
}

/** What waits, at the unread message that brought it back where one did. */
const atNews = (one: Waits, { pages }: RailEntry, off: PutOff): Waits => {
  const then = off[one.key]?.unread;
  if (!then) return one;
  for (const { page_key: pageKey, unread_threads } of pages)
    for (const { id: thread, last_unread } of unread_threads)
      if (!then.includes(`${pageKey}:${last_unread}`))
        return { ...one, pageKey, target: null, thread, news: true };
  return one;
};

/** What waits on the user in an entry that they haven't put off. */
const asksNow = (entry: RailEntry, off: PutOff) =>
  waitsIn(entry).filter((one) => !stillOff(one, off));

/** Everything that waits on the user, in the order the strip takes them: `now` by the
 *  agent's rank of the sessions, and then those put off, the longest ago first. `elsewhere`
 *  is how many more entries need the user with nothing the strip can take them to: one that
 *  has stopped, or that holds no page and waits in its agent's window. */
export function waitingLine(
  entries: readonly RailEntry[],
  off: PutOff,
  order: AgentOrder,
): Readonly<{ now: readonly Waits[]; later: readonly Waits[]; elsewhere: number }> {
  const all = entries
    .toSorted(byRank(order))
    .flatMap((entry) => waitsIn(entry).map((one) => atNews(one, entry, off)));
  return {
    now: all.filter((one) => !stillOff(one, off)),
    later: all
      .filter((one) => stillOff(one, off))
      .sort((a, b) => off[a.key]!.turn - off[b.key]!.turn),
    elsewhere: entries.filter(
      (entry) => entry.band === "needs_attention" && waitsIn(entry).length === 0,
    ).length,
  };
}

/** The first in line on the page `pageKey`, which the user comes to as they open it. */
export const waitsOn = (
  { now, later }: ReturnType<typeof waitingLine>,
  pageKey: string | null,
): Waits | null => [...now, ...later].find((one) => one.pageKey === pageKey) ?? null;

/** What comes after the page `pageKey` in line: the rest of what waits on that page, then
 *  the first of the others, and then what the user put off, each after the one they are at
 *  (`here`). */
export const nextInLine = (
  { now, later }: ReturnType<typeof waitingLine>,
  pageKey: string | null,
  here: Waits | null,
): Waits | null => {
  const after = later.findIndex(({ key }) => key === here?.key) + 1;
  const off = later[after % later.length];
  return (
    now.find((one) => one.pageKey === pageKey) ??
    now[0] ??
    (off && off.key !== here?.key ? off : null)
  );
};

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
