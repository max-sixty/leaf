/* Pure data normalization, standing classification, rail ordering, park signatures,
 * Sweep's stops, and deep-link and address helpers for `<lf-fleet>`.
 *
 * Kept free of DOM globals so runtime tests can exercise every rule directly.
 *
 * The rail's unit is the session (maintainer choice, "How should Fleet's sidebar show
 * sessions?", 22 Dec 2026): each session holding pages Fleet lists is one entry, its
 * pages beneath it in Fleet's own order of urgency, and a page no session holds is an
 * entry of its own, since it has no session to sit under (`railEntries`). An entry
 * parks, ranks and ends as one.
 *
 * Each fact shows on the row of what it is true of. A session works, or stops at a
 * dialog in its own window, and no harness says which page that is for
 * (`activity.step`), so only the session's entry says it, once, however many pages it
 * holds (`sessionWorkStatus`). A page says what the agent has in hand there or what has
 * stalled there (`pageWorkStatus`), beside its questions and threads, and nothing of its
 * session: a finished page of a busy session shows no ring. Where a session holds one
 * page, their one row says both. The halo is the harness's word that the session works: an
 * agent can say it has something in hand and end its turn, to wait for a test run or
 * because it stopped, so that row keeps the agent's words beside the mark of an idle
 * session (`idleSince`), which reads "Idle" before them, or of one with a command still
 * running (`commandRuns`), which may be what it waits for.
 *
 * Rail order in Attention grouping (maintainer choice, Fleet agent-order page, 18 Dec
 * 2026): the listing settles an entry's band. Needs attention holds the entries that need
 * an answer or have gone quiet, and Unread, below it, those that only have messages to
 * read. So answering a session's last question moves it down at once, without waiting for
 * the agent. The agent holding Fleet ranks the sessions within each band
 * (`agentOrder`, from the `fleet-order` data that
 * `scripts/order.ts` writes); a page no session holds keeps Fleet's own order. Whether
 * a session's agent is at work moves no row there, since the rank weighs that beside
 * how much the user's answer matters. One move rule covers both: a change of an
 * existing entry's band, like a new order, applies whenever the reader is
 * outside the sidebar, and while their pointer or focus is in it, or it stands open
 * over the page as on a phone, the move is held (`syncRailOrder`'s `held`) until they
 * leave or look away (`lf-fleet.ts`). An entry held above its own band draws a muted
 * title (`isHeld`), and one held in a folded band draws its row under that band's
 * heading (`drawn`), since the fold would hide a session that has come to need the
 * user. A session that leaves the listing keeps its row too, reading "Gone", or, where
 * Fleet ended it, "Ended" with a press to reopen it (`withGone`), so the × of the next one
 * stays under the pointer as those already ended go. A new entry
 * is the exception: it places at once, at the end of its group until the agent ranks it,
 * since holding it would hide it. A filter shows the entries it
 * matches in that same order.
 *
 * New leads the list, whatever it is grouped by: the sessions the user started from New
 * session, latest first, from the press until they have opened a page of each (the
 * maintainer's pick, 1 Jan 2027, over Requests and over Running, where a new row stood
 * below everything that needed attention). Opening one moves it by the rule above.
 *
 * The agent also names the goals the user is working towards and files each session under
 * one (the maintainer's pick, 29 Dec 2026, on the drawings of Fleet's Summary). Once it
 * has, the rail groups by goal until the user picks another grouping. The goals stand in
 * one order here and in Summary, held with the rows: those whose sessions ask the user
 * something first (`goalsByNeed`). Each goal's sessions stand as they would in Attention,
 * and the folded bands stay as they are, below every goal.
 *
 * Finished, below those at work, is the band of quiet sessions the agent marked `finished`
 * in its order, each with its reason, which says what came of the session, and an ×
 * (`finishedAs`). The mark is the agent's, since a session with nothing in hand may still
 * have a pull request in review, and it lapses once the session takes another turn
 * (`stillFinished`). Where ending the session would leave work that exists nowhere else, or
 * unmerged, its row says so (`atStake`); so does a row in Quiet. The × ends the session, as
 * End session does, and End in the band's heading ends each whose row says nothing would be
 * left (`clearToEnd`), all without Fleet's agent, whose judgment is the mark itself
 * (`scripts/end-asked.ts`). The press carries what the row showed (`seenAtStake`), so the
 * user has judged that much. The agent never ends one unasked (the maintainer's pick, 30 Dec
 * 2026). Those ended stand in Ended, folded at the foot, until the user reopens them.
 *
 * A session at rest, in Quiet or with work in hand that its harness shows nothing of, shows
 * the agent's reason until it takes another turn (`restReason`). An entry in Needs attention
 * or Unread shows it as its second line while something waits on the user there and nothing changed since the agent read it
 * (`agentReason`): a question asked or answered, or a thread gaining unread messages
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
 * (`requestNeedsUser`), moving by the same rule as a page's row: while the reader is in
 * the sidebar, those there are the ones that stood there as they entered
 * (`requestJoins`). */
import type { ParkedMap } from "/runtime/lib/parked.js";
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
} from "../registry.js";
import type { FleetState } from "./lf-fleet.js";
import {
  atStake,
  bySession,
  commandRuns,
  endId,
  holder,
  idleSince,
  promptTitle,
  sessionStep,
  sessionWaiting,
  stillFinished,
  stillSaid,
  allAtStake,
  ASKING,
  WORKING,
  type Waiting,
  waitingChanged,
  waitingOn,
} from "./listing.js";

type ServedLivePage = NonNullable<Atom.Type<typeof LivePages.atom>>[number];

export { buildPageTargetUrl, type HostBase };

export type RailGroup = "attention" | "goal" | "repo";

type RailBand =
  | "new"
  | "needs_attention"
  | "unread"
  | "idle"
  | "working"
  | "finished"
  | "stranded"
  | "quiet";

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
 *  them, as "Claude went quiet 20m ago". `idle` says that the harness shows the session
 *  idle, since `ts`, though its agent still says it is at work, where the mark says
 *  whether a command it started still runs. */
export type WorkStatus = Readonly<{
  mark: StatusMark;
  text: string;
  voice: "agent" | "leaf";
  dated: boolean;
  ts: string | null;
  idle?: "Idle" | "Command running";
}>;

export type FleetPage = ServedLivePage &
  Readonly<{
    repo: string;
    worktree: string;
    // Null where the agent has nothing of the page in hand and nothing stalled there.
    standing: WorkStatus | null;
    rank: number;
    waiting: Waiting;
    parkSignature: string;
  }>;

/** One entry of the rail: a session with the pages Fleet lists of it, most urgent
 *  first, or a page no session holds. `key` is the session's id in its harness
 *  (`claim_session`), or the page's key where no session holds it; `session` is null
 *  there. `title` is the session's name (`railEntries`), or a one-page entry's page
 *  title, since that page's row stands for its session. `launched` is when the user asked
 *  for the session in New session, or null where they didn't. */
export type RailEntry = Readonly<{
  key: string;
  session: string | null;
  launched: string | null;
  title: string;
  pages: readonly [FleetPage, ...FleetPage[]];
  standing: WorkStatus;
  band: RailBand;
  waiting: Waiting;
  parkSignature: string;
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

/** Each harness Fleet starts, lists and messages sessions of, by its name. */
export const HARNESS_NAMES: Readonly<Record<FleetSession["harness"], string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

type CollapsibleBand =
  | "finished"
  | "quiet"
  | "stranded"
  | "parked"
  | "sessions"
  | "ended";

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
  // The sessions Fleet ended and can reopen, in the band of their own.
  ended: readonly EndedSession[];
  /** What a band that folds is remembered by, and how many it holds. */
  fold: Readonly<{ toggle: CollapsibleBand; count: number }> | null;
  open: boolean;
  showInlineUnpark: boolean;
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
  asked: string;
  line: string | null;
  failed: boolean;
  thread: string | null;
  session: string | null;
  userTurn: boolean;
  unread: boolean;
}>;

/** A session Fleet ended, by the id of the request that ended it, which reopens where the
 *  request's answer says (`folder`). `reopening` is whether the user has asked for that. */
export type EndedSession = Readonly<{
  id: string;
  session: string;
  title: string;
  page_key: string;
  asked: string;
  reopening: boolean;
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

/** A row's second line. `lead` is Leaf's word before the agent's. */
export type RowSubtitle = Readonly<{
  lead?: string | undefined;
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
  new: 0,
  needs_attention: 1,
  unread: 2,
  idle: 3,
  working: 4,
  finished: 5,
  stranded: 6,
  quiet: 7,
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

function pageParkSignature(page: ServedLivePage, waiting: Waiting): string {
  const act = page.activity;
  return `${act.ts ?? ""}|${act.state}|${act.reason ?? ""}|${act.intervention ?? ""}|${waiting.questions.join(",")}|${waiting.unread.join(",")}`;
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
 *  works, marked as work only while its harness shows it working, and else whether it
 *  awaits the user. A page no session holds says so. */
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
  const [work] = working;
  if (work) {
    const said = working.find(({ voice }) => voice === "agent") ?? work;
    const idle = idleSince(pages);
    if (idle === null) return said;
    const [mark, text] = commandRuns(pages)
      ? (["command", "Command running"] as const)
      : (["idle", "Idle"] as const);
    return said.voice === "agent"
      ? { ...said, mark, ts: idle, idle: text }
      : leafSaid(mark, text, idle);
  }
  if (pages.some((page) => page.questions.length > 0)) {
    return leafSaid("waiting_me", agent ? `${agent} awaits` : "Waiting on me", ts);
  }
  return commandRuns(pages)
    ? leafSaid("command", "Command running", idleSince(pages))
    : leafSaid("idle", present.includes("here") ? "Idle" : "Away", ts);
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

/** Whether an entry's session is at rest, so that its row says what its agent left. */
const atRest = ({ band }: Pick<RailEntry, "band">) =>
  band === "quiet" || band === "idle";

/** The agent's reason for an entry whose session is at rest, of its last turn, or null. */
export const restReason = (entry: RailEntry, order: AgentOrder): string | null =>
  atRest(entry) && stillSaid(order[entry.key], entry.pages)
    ? (order[entry.key]?.why ?? null)
    : null;

/** What the user can see that ending an entry's session would cut short or leave. */
export const seenAtStake = (
  { pages }: RailEntry,
  listed: FleetSession | undefined,
): readonly string[] => [
  ...(sessionStep(pages) ? [WORKING] : []),
  ...(pages.some(({ questions }) => questions.length > 0) ? [ASKING] : []),
  ...allAtStake(listed),
];

/** What came of an entry whose session has finished, in the agent's words, or null for any
 *  other. */
export const finishedAs = (entry: RailEntry, order: AgentOrder): string | null =>
  entry.band === "finished" && !isGone(entry) ? (order[entry.key]?.why ?? null) : null;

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
      const waiting = waitingOn(raw);
      return {
        ...raw,
        title: raw.title || "Untitled page",
        url: rewriteSameHostUrl(raw.url, base),
        repo,
        worktree,
        standing: pageWorkStatus(raw),
        rank: urgencyRank(raw),
        waiting,
        parkSignature: pageParkSignature(raw, waiting),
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
    const at = Math.min(group[0].rank, own);
    const finished =
      bandForRank(at) === "quiet" &&
      stillFinished(order[holder(group[0]) ?? ""], group);
    // What a finished session left running, such as a server, is nothing to wait for.
    const rank = !finished && commandRuns(group) ? Math.min(at, 6) : at;
    return { group, step, rank, finished };
  });
  ranked.sort((a, b) => a.rank - b.rank || compareTitleThenKey(a.group[0], b.group[0]));
  return ranked.map(({ group, step, rank, finished }): RailEntry => {
    const [first] = group;
    const session = holder(first);
    const key = session ?? first.page_key;
    const standing = sessionWorkStatus(group, step);
    const ranked = bandForRank(rank);
    const band = ranked === "working" && standing.mark === "idle" ? "idle" : ranked;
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
      band: unopened ? "new" : finished ? "finished" : band,
      waiting: sessionWaiting(group),
      parkSignature: [
        `${standing.mark}|${standing.ts ?? ""}`,
        ...group.map((page) => `${page.page_key}=${page.parkSignature}`).sort(),
      ].join(";"),
    };
  });
}

/** Whether an entry is a session that has left the listing, whose row `withGone` keeps in
 *  its band: there is nothing to open or end there. */
const isGone = ({ band, standing }: Pick<RailEntry, "band" | "standing">) =>
  standing.mark === "detached" && band !== "stranded";

/** `entries` with each session of `held`, those listed as the reader came among the rows,
 *  that has left the listing since, as Fleet's ending it makes one of `ended` do. Its pages may still be listed for a moment, held by
 *  no session. */
export function withGone(
  entries: readonly RailEntry[],
  held: readonly RailEntry[],
  ended: readonly EndedSession[] = [],
): readonly RailEntry[] {
  const listed = new Set(entries.map(({ key }) => key));
  const gone = held.filter(({ key, session }) => session !== null && !listed.has(key));
  const pages = new Set(gone.flatMap((entry) => entry.pages.map((p) => p.page_key)));
  return [
    ...entries.filter(({ key }) => !pages.has(key)),
    ...gone.map(({ pages: [first, ...rest], ...entry }) => {
      const by = ended.find(({ session }) => session === entry.key);
      const said = by ? (by.reopening ? "Reopening" : "Ended") : "Gone";
      return {
        ...entry,
        session: null,
        pages: [offeringNothing(first), ...rest.map(offeringNothing)] as const,
        standing: leafSaid("detached", said, null),
      };
    }),
  ];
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
    (page.session_name ?? "").toLowerCase().includes(needle) ||
    page.repo.toLowerCase().includes(needle) ||
    page.worktree.toLowerCase().includes(needle) ||
    page.agent.toLowerCase().includes(needle) ||
    page.standing?.text.toLowerCase().includes(needle) ||
    page.questions.some((item) => (item.title ?? "").toLowerCase().includes(needle)) ||
    page.unread_threads.some((thread) =>
      (thread.title ?? "").toLowerCase().includes(needle),
    )
  );
}

/** The entries a filter's words match, in their title, how they stand or any of their
 *  pages. */
function filterEntries(
  entries: readonly RailEntry[],
  query: string,
): readonly RailEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter(
    (entry) =>
      entry.title.toLowerCase().includes(needle) ||
      entry.standing.text.toLowerCase().includes(needle) ||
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
 *  entry whose band changed moves to the end of its new one unless `held`, when it keeps
 *  its slot until a later sync. */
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

// The groups that are no goal of the agent's: entries that serve none, which are a session
// the agent hasn't placed or a page no session holds, and what the summary's questions
// gained since the reader came among them. No goal's id starts so.
const NO_GOAL: Goal = { id: "_", title: "Everything else", says: null };
const SINCE = "_since";

/** The goal an entry serves. */
const goalOf = ({ key }: RailEntry, goals: readonly Goal[], order: AgentOrder) =>
  goals.find(({ id }) => id === order[key]?.goal) ?? NO_GOAL;

/** The agent's goals, and one for the entries that serve none, as the rail and the summary
 *  draw them: those whose sessions ask the user something, by the agent's rank of the
 *  sessions asking, and then the rest as the agent gave them. */
export const goalsByNeed = (
  entries: readonly RailEntry[],
  parked: ParkedMap,
  goals: readonly Goal[],
  order: AgentOrder,
): readonly Goal[] => {
  const asking = entries
    .filter((entry) => sweepStops([entry], parked).length > 0)
    .toSorted(byRank(order));
  return [
    ...new Set([
      ...asking.map((entry) => goalOf(entry, goals, order)),
      ...goals,
      NO_GOAL,
    ]),
  ];
};

/** `entries` under each of `goals` (`goalsByNeed`). */
const inGoals = (
  entries: readonly RailEntry[],
  goals: readonly Goal[],
  order: AgentOrder,
) => {
  const served = Map.groupBy(entries, (entry) => goalOf(entry, goals, order).id);
  return goals.map((goal) => ({ ...goal, entries: served.get(goal.id) ?? [] }));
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
    readonly finishedOpen: boolean;
    readonly quietOpen: boolean;
    readonly strandedOpen: boolean;
    readonly parkedOpen: boolean;
    // The machine's running sessions (`fleet-sessions`), of which those holding no page
    // listed stand in a band of their own at the foot.
    readonly sessions: readonly FleetSession[];
    /** The session holding the Fleet page. */
    readonly agent: string | null;
    readonly sessionsOpen: boolean;
    /** The sessions the user asked to end, which the harnesses' list may hold for a
     *  moment after they end. */
    readonly ending: readonly string[];
    readonly ended: readonly EndedSession[];
    readonly endedOpen: boolean;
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
  const starting = (request: FleetRequest) =>
    request.about === null && !inAttention(request, heldRequests);
  const slot = (entry: RailEntry): RailSlot =>
    options.railOrder[entry.key] ?? {
      band: entry.band,
      seq: 0,
    };
  const buckets: Record<RailBand, RailEntry[]> = {
    new: [],
    needs_attention: [],
    unread: [],
    idle: [],
    working: [],
    finished: [],
    stranded: [],
    quiet: [],
  };
  for (const entry of unparked) buckets[slot(entry).band].push(entry);
  const sections: RailSection[] = [];
  const add = (id: string, label: string, holds: Partial<RailSection>) => {
    if (
      !holds.requests?.length &&
      !holds.entries?.length &&
      !holds.sessions?.length &&
      !holds.ended?.length
    ) {
      return;
    }
    sections.push({
      id,
      label,
      requests: [],
      entries: [],
      drawn: (holds.open ?? true) ? (holds.entries ?? []) : [],
      sessions: [],
      ended: [],
      fold: null,
      open: true,
      showInlineUnpark: false,
      ...holds,
    });
  };

  add("new", "New", {
    requests: requests.filter(starting),
    entries: buckets.new,
  });
  add("requests", "Requests", {
    requests: requests.filter((request) => !starting(request) && !leads(request)),
  });
  if (options.group === "repo") {
    const byRepo = new Map<string, RailEntry[]>();
    for (const entry of unparked) {
      if (slot(entry).band === "new") continue;
      const repo = entry.pages[0].repo || UNATTACHED_REPO;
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
    const ranked = byRank(options.agentOrder);
    const byPlace = (a: RailEntry, b: RailEntry) =>
      ranked(a, b) || slot(a).seq - slot(b).seq || compareEntries(a, b);
    for (const [band, list] of Object.entries(buckets))
      if (band !== "new") list.sort(byPlace);
    const folding = (band: "finished" | "stranded" | "quiet", open: boolean) => {
      const held = buckets[band].filter((entry) => entry.band !== band);
      return {
        entries: buckets[band],
        drawn: open ? buckets[band] : held,
        fold: { toggle: band, count: buckets[band].length - held.length },
        open,
      };
    };

    if (options.group === "goal") {
      const active = [
        ...buckets.needs_attention,
        ...buckets.unread,
        ...buckets.idle,
        ...buckets.working,
      ];
      for (const goal of inGoals(active, options.goals, options.agentOrder))
        add(`goal:${goal.id}`, goal.title, { entries: goal.entries });
    } else {
      add("needs_attention", "Needs attention", {
        entries: buckets.needs_attention,
        requests: urgent,
      });
      add("unread", "Unread", { entries: buckets.unread });
      add("idle", "Idle", { entries: buckets.idle });
      add("working", "Running", { entries: buckets.working });
    }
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
        searching || options.quietOpen || buckets.quiet.length === unparked.length,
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
    [options.agent, ...entries.map((entry) => entry.session), ...options.ending],
    options.search,
  );
  add("sessions", "Sessions without a page", {
    sessions: unpaged,
    fold: { toggle: "sessions", count: unpaged.length },
    open: searching || options.sessionsOpen,
  });
  // One whose row still stands where it ended comes back from there.
  const ended = options.ended.filter(
    ({ session, title }) =>
      !entries.some(({ key }) => key === session) &&
      title.toLowerCase().includes(options.search.trim().toLowerCase()),
  );
  add("ended", "Ended", {
    ended,
    fold: { toggle: "ended", count: ended.length },
    open: searching || options.endedOpen,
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
  search = "",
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

/** The rows a reader can act on, in the rail's order: each request that opens a thread
 *  by its id, and each entry's rows (`entryRows`). */
export const railRows = (sections: readonly RailSection[]): readonly string[] =>
  sections
    .flatMap(sectionRows)
    .flatMap((row) =>
      "pages" in row ? entryRows(row) : row.thread === null ? [] : [row.id],
    );

export const visiblePagesInSections = (
  sections: readonly RailSection[],
): readonly FleetPage[] =>
  sections
    .flatMap(sectionRows)
    .flatMap((row) => ("pages" in row && !isGone(row) ? row.pages : []));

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

/** Each session the user asked to end, by the id of its answer. */
export const endsAsked = (state: FleetState | undefined) =>
  Object.entries(state?.end?.units ?? {}).flatMap(([request, { detail }]) =>
    detail.ends.map((end) => ({
      ...end,
      id: endId(request, end.page_key),
      asked: detail.asked,
    })),
  );

/** The finished sessions one press ends together: those in no request to end already whose
 *  row says nothing would be left (`atStake`). */
export const clearToEnd = (
  entries: readonly RailEntry[],
  running: readonly FleetSession[],
  requests: readonly FleetRequest[],
): readonly RailEntry[] =>
  entries.filter(
    ({ session, pages }) =>
      session !== null &&
      atStake(running.find((each) => each.session === session)) === null &&
      !requests.some(
        ({ verb, about }) =>
          verb === "end" && pages.some(({ page_key }) => page_key === about),
      ),
  );

/** The user's requests whose answer stands unresolved or is still to come, newest first.
 *  A launch that started a session stands until that session is among `holding`, those
 *  that hold a page Fleet lists, or its answer loses its words for the row, as it does once
 *  the session has held a page or ended. An end or a reopen that is done has no words. */
export function fleetRequests(
  state: FleetState | undefined,
  data: DataFleetAnswers | null | undefined,
  threads: ThreadStatuses,
  holding: readonly (string | null)[] = [],
): readonly FleetRequest[] {
  const collect = <Detail extends { readonly asked: string }>(
    verb: string,
    reading:
      | { readonly units: Readonly<Record<string, { readonly detail: Detail }>> }
      | undefined,
    describe: (detail: Detail) => Pick<FleetRequest, "title" | "about">,
  ) =>
    standing(
      verb,
      Object.entries(reading?.units ?? {}).map(([id, { detail }]) => ({
        id,
        asked: detail.asked,
        ...describe(detail),
      })),
    );
  const standing = (
    verb: string,
    asks: readonly Pick<FleetRequest, "id" | "asked" | "title" | "about">[],
  ): readonly FleetRequest[] =>
    asks.flatMap(({ id, asked, title, about }) => {
      const answer = data?.answers[id];
      const thread = answer?.thread === undefined ? undefined : threads[answer.thread];
      const session = answer?.session ?? null;
      const stands =
        session === null
          ? !thread?.resolved
          : answer?.line !== undefined && !holding.includes(session);
      if (!stands) return [];
      return [
        {
          id,
          verb,
          title,
          about,
          asked,
          line: answer?.line ?? null,
          failed: answer?.failed ?? false,
          thread: (thread && answer?.thread) ?? null,
          session,
          userTurn: thread?.userTurn ?? false,
          unread: thread?.unread ?? false,
        },
      ];
    });
  const requests = [
    ...collect("launch", state?.launch, ({ prompt }) => ({
      title: promptTitle(prompt),
      about: null,
    })),
    ...standing(
      "end",
      // A later press on a row answers what an earlier one found.
      [...new Map(endsAsked(state).map((end) => [end.page_key, end])).values()]
        // What the script found says nothing of a session that has gone since.
        .filter(({ id, session }) => {
          const answer = data?.answers[id];
          return !answer || answer.thread !== undefined || holding.includes(session);
        })
        .map(({ id, asked, title, page_key }) => ({
          id,
          asked,
          title: `End ${title}`,
          about: page_key,
        })),
    ),
    ...collect("reopen", state?.reopen, ({ title, ended }) => ({
      title: `Reopen ${title}`,
      about: ended,
    })),
    ...collect("close", state?.close, ({ title, page_key }) => ({
      title: `Close ${title}`,
      about: page_key,
    })),
    ...collect("ask", state?.ask, ({ name, harness, session }) => ({
      title: `Ask ${name} for a page`,
      about: sessionKey({ harness, session }),
    })),
  ];
  return requests.sort((a, b) => Date.parse(b.asked) - Date.parse(a.asked));
}

/** The sessions Fleet ended and can reopen, none of them among `holding`, the last asked
 *  for first. */
export const endedSessions = (
  state: FleetState | undefined,
  data: DataFleetAnswers | null | undefined,
  requests: readonly FleetRequest[],
  holding: readonly (string | null)[],
): readonly EndedSession[] =>
  endsAsked(state)
    .flatMap(({ id, session, title, page_key, asked }) => {
      const answer = data?.answers[id];
      if (!answer?.folder || holding.includes(session)) return [];
      const reopening = requests.some(
        ({ about, line }) => about === id && line === null,
      );
      return [{ id, session, title, page_key, asked, reopening }];
    })
    .toSorted((a, b) => Date.parse(b.asked) - Date.parse(a.asked));

/** Whether a request stands in Needs attention: it failed, or waits on the user. */
export const requestNeedsUser = ({ failed, userTurn }: FleetRequest) =>
  failed || userTurn;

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

/** A question as the summary shows it (`summary.ts`): where a Sweep would stop for it,
 *  and the choices that answer it there. */
export type SummaryQuestion = SweepStop &
  Readonly<{
    key: string;
    offer: ServedLivePage["questions"][number]["offer"];
    /** Whether it has left the list since the reader came among the questions. */
    left: boolean;
  }>;

export type SummaryGoal = Readonly<{
  id: string;
  title: string;
  says: string | null;
  questions: readonly SummaryQuestion[];
}>;

/** What waits on the user under each of `goals` (`goalsByNeed`), by the agent's rank of the
 *  sessions. */
export const summaryGoals = (
  entries: readonly RailEntry[],
  parked: ParkedMap,
  goals: readonly Goal[],
  order: AgentOrder,
): readonly SummaryGoal[] =>
  inGoals(entries.toSorted(byRank(order)), goals, order)
    .map(({ entries, ...goal }) => ({
      ...goal,
      questions: entries.flatMap((entry) =>
        sweepStops([entry], parked).map((stop) => {
          const listed = entry.pages
            .find(({ page_key }) => page_key === stop.pageKey)
            ?.questions.find(({ id }) => id === stop.item);
          return {
            ...stop,
            key: `${stop.pageKey}:${stop.item ?? "awaiting_user"}`,
            offer: listed?.offer ?? null,
            left: false,
          };
        }),
      ),
    }))
    .filter(({ id, questions }) => id !== NO_GOAL.id || questions.length > 0);

/** The goals as the reader has seen them since coming among the questions (`seen`), so
 *  nothing moves under them: a question that has left the list stands marked in its
 *  place, one reworded since keeps the words they saw, which its page then refuses an
 *  answer to, and those asked since come below every goal, in the order they came. */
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

/** What the reader answered in the summary, by question: the choice they pressed, or null
 *  where they took it back, and whether the listing has since dropped the question. */
export type Given = Readonly<
  Record<string, Readonly<{ choice: string | null; heard: boolean }>>
>;

/** What still stands of `given` once the list reads `goals`. The list catches up with a
 *  press a moment later, so until then the press stands over it. A question that is back
 *  on the list after leaving it is asked again, with nothing picked. */
export const stillGiven = (given: Given, goals: readonly SummaryGoal[]): Given =>
  Object.fromEntries(
    goals.flatMap(({ questions }) =>
      questions.flatMap(({ key, left }) => {
        const one = given[key];
        const over = !left && (one?.choice === null || one?.heard);
        return !one || over ? [] : [[key, { ...one, heard: one.heard || left }]];
      }),
    ),
  );

/** An entry's second line. `reason` says why the row needs the user, where it does
 *  (`agentReason`, or else `waitingTitle`); it gives way only to a question in the
 *  agent's window and a stall, and stands in for a running agent's status line, since the
 *  row's mark already says it runs. */
export function rowSubtitle(
  { band, standing, pages: [page] }: Pick<RailEntry, "band" | "standing" | "pages">,
  group: RailGroup,
  reason: string | null = null,
): RowSubtitle {
  const { mark, text, voice, dated } = standing;
  if (isGone({ band, standing })) return { text, voice, tone: "default", dated };
  if (mark === "awaiting_user") return { text, voice, tone: "danger", dated };
  if (mark === "stalled") return { text, voice, tone: "warn", dated };
  if (reason !== null) {
    return { text: reason, voice: "agent", tone: "default", dated: false };
  }
  if (mark === "running" || mark === "command" || standing.idle)
    return {
      lead: mark === "idle" ? standing.idle : undefined,
      text,
      voice,
      tone: "default",
      dated,
    };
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

/** What an entry's tooltip says of where its session works, what its mark shows of the
 *  session in a word, and what its agent says it is at. */
export const entryPlaceParts = ({
  standing: { mark, idle, text, voice },
  pages: [page],
}: Pick<RailEntry, "standing" | "pages">): readonly string[] => {
  const shown = idle ?? (mark === "running" && voice === "agent" ? "Working" : null);
  return [
    ...pageMetaParts(page),
    ...(shown ? [shown] : []),
    ...(idle || mark === "running" || mark === "command" ? [text] : []),
  ];
};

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

/** A Sweep's stops, in the rail's order of urgency: for each entry but those `parked`,
 *  the question in its agent's window, at its first page, then its pages' open
 *  questions. The top bar a hidden rail leaves counts them. */
export function sweepStops(
  entries: readonly RailEntry[],
  parked: ParkedMap,
): readonly SweepStop[] {
  const stops: SweepStop[] = [];
  for (const entry of entries) {
    if (isParked(entry, parked)) continue;
    if (entry.standing.mark === "awaiting_user") {
      stops.push({
        pageKey: entry.pages[0].page_key,
        pageTitle: entry.title,
        item: null,
        label: entry.standing.text,
        target: null,
        thread: null,
      });
    }
    for (const page of entry.pages)
      for (const item of page.questions) {
        stops.push({
          pageKey: page.page_key,
          pageTitle: page.title,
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
export function sweepStopLeft(stop: SweepStop, entry: RailEntry | undefined): boolean {
  const page = entry?.pages.find(({ page_key }) => page_key === stop.pageKey);
  if (!page) return false;
  if (stop.item === null) return entry?.standing.mark !== "awaiting_user";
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

/** The page shown once the user parks the entry `key`: the first page of the next entry
 *  after it in order of urgency but those `parked`, wrapping, preferring one that needs
 *  attention, then one with messages to read, then one at work. */
export function pageAfterPark(
  entries: readonly RailEntry[],
  parked: ParkedMap,
  key: string,
): FleetPage | null {
  const at = entries.findIndex((entry) => entry.key === key);
  const candidates = [...entries.slice(at + 1), ...entries.slice(0, at)].filter(
    (entry) => !isParked(entry, parked),
  );
  const next =
    candidates.find(({ band }) => band === "needs_attention") ??
    candidates.find(({ band }) => band === "unread") ??
    candidates.find(({ band }) => band === "working") ??
    candidates[0];
  return next?.pages[0] ?? null;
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
