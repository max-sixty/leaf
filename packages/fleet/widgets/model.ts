/* Pure data normalization, standing classification, rail ordering, park signatures,
 * Sweep's stops, and deep-link and address helpers for `<lf-fleet>`.
 *
 * Kept free of DOM globals so runtime tests can exercise every rule directly.
 *
 * Rail order in Attention grouping (maintainer choice, Fleet agent-order page,
 * 18 Dec 2026): the listing settles a row's band and, within Needs attention, whether
 * its session sits idle until the user answers (`idle`), which puts it before the rows
 * whose agent has work. The agent holding Fleet ranks the rows within each of those
 * groups (`agentOrder`, from the `fleet-order` data that `scripts/order.py` writes).
 * One move rule covers both: a change of an existing row's band or `idle`, like a new
 * order, applies whenever the reader's pointer and focus are outside the sidebar, and
 * while either is in it the move is held (`syncRailOrder`'s `held`) until they leave
 * or look away (`lf-fleet.ts`). A row held above its own band draws a muted title
 * (`isHeld`). A new row is the exception: it places at once, at the end of its group
 * until the agent ranks it, since holding it would hide it. A filter shows the rows it
 * matches in that same order.
 *
 * A row in Needs attention shows the agent's reason for its place as its second line
 * while something waits on the user there and nothing changed since the agent read it
 * (`agentReason`): a question asked or answered, or a thread gaining unread messages
 * (`waitingChanged`, which reads a thread's newest unread message, so any reply counts,
 * read thread or not). Reading a thread is no change, since the order stands.
 * `scripts/order.py` wakes the agent by the same rule. A question in the terminal or a
 * stall takes the second line over a reason (`rowSubtitle`), since it says what the
 * session needs now.
 *
 * The standing words are Fleet Hub's, which match the floating panel's status
 * (`runtime/state/activity-words.ts`) for a silence ("Last checked in", "Stopped"),
 * where the age that follows them is a live `<lf-age>` the view draws (`dated`). The
 * band of unheld pages keeps the glossary's "not on this page" and stays folded until
 * opened (the maintainer's pick on the package's decision page, over opening it when
 * nothing needs attention).
 *
 * A row ends in the same marks as the page's own Leaf icon (maintainer choice): a
 * number that counts only what waits on the user (`priorityCounter`), and a blue dot
 * before it for unread threads (`lf-fleet.ts`). Either can show without the other. A
 * number that counted unread threads whenever nothing waited on the user would keep its
 * figure, with a new meaning, after the user answered the page's last question. Unread
 * threads also put a row in the Needs attention band (`urgencyRank`).
 *
 * What the user asks of Fleet's agent, a new session or the end of one, stands in the
 * rail as a row of its own from the press until the thread that answers it is resolved
 * (`fleetRequests`; the maintainer's pick, 20 Dec 2026, over a notice, which is gone
 * before an answer that takes the agent a minute). Requests lead the rail in a band of
 * their own, and one that failed or waits on the user leads Needs attention instead
 * (`withRequests`), moving by the same rule as a page's row. */
import type {
  DataFleetAnswers,
  DataFleetOrder,
  ServedLivePage,
} from "../../../browser/types/contract.js";
import type { WidgetState } from "../../../browser/types/domain.js";

export type HostBase = Readonly<{
  protocol: string;
  hostname: string;
}>;

export type RailGroup = "attention" | "repo";

export type RailBand = "needs_attention" | "working" | "stranded" | "quiet";

export type StandingMark =
  | "detached"
  | "terminal"
  | "stalled"
  | "running"
  | "waiting_me"
  | "idle";

/** Where a page stands, in words. `dated` words read with the page's age after them,
 *  as "Last checked in 5m ago". */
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
    // Whether the row's session sits idle in Needs attention until the user answers:
    // something waits on them and nothing is the agent's move.
    idle: boolean;
    waiting: Waiting;
    parkSignature: string;
  }>;

export type RailSlot = Readonly<{
  band: RailBand;
  idle: boolean;
  seq: number;
}>;

/** What waits on the user in a row, sorted: the ids of its On Me items, and of the
 *  newest unread message of each thread holding messages they haven't read. */
export type Waiting = Readonly<{
  on_user: readonly string[];
  unread: readonly string[];
}>;

/** A row's place in the agent's order: its rank, its reason, and what waited on the
 *  user in the row when the agent read it. */
export type AgentPlace = Readonly<{ rank: number; why: string; waiting: Waiting }>;

export type AgentOrder = Readonly<Record<string, AgentPlace>>;

export type RailOrder = Readonly<Record<string, RailSlot>>;

export type ParkedMap = Readonly<Record<string, string>>;

export type CollapsibleBand = "quiet" | "stranded" | "parked";

export type RailSection = Readonly<{
  id: string;
  label: string;
  pages: readonly FleetPage[];
  count: number;
  toggleId: CollapsibleBand | null;
  open: boolean;
  showInlineUnpark: boolean;
}>;

/** What the user asked of Fleet's agent, as its row says it: the agent's `line` once it
 *  has answered (null until then), and the `thread` holding the answer. */
export type FleetRequest = Readonly<{
  id: string;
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

/** A section of the rail with the requests that lead it. */
export type RequestSection = RailSection &
  Readonly<{ requests: readonly FleetRequest[] }>;

export type PriorityCounter = Readonly<{
  kind: "terminal" | "onme" | "stranded";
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
 *  agent's terminal, which opens its page at its target. */
export type SweepStop = Readonly<{
  pageKey: string;
  pageTitle: string;
  item: string | null;
  label: string;
  target: string | null;
  thread: string | null;
}>;

export type OnMeTotal = Readonly<{ count: number; stranded: boolean }>;

const UNATTACHED_REPO = "Persistent / unattached";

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

function pageLocation(
  page: Pick<FleetPage, "session_cwd" | "repo" | "worktree">,
): string | null {
  if (!page.session_cwd) return null;
  return page.worktree ? `${page.repo} · ${page.worktree}` : page.repo;
}

/** Rewrites a neighbor URL onto the browser's current scheme and host while keeping its
 *  port and path, so forwarded or Tailscale hosts match the Fleet tab's origin host. */
function rewriteSameHostUrl(rawUrl: string, base: HostBase): string {
  const parsed = URL.parse(rawUrl);
  if (!parsed) return rawUrl;
  parsed.protocol = base.protocol;
  parsed.hostname = base.hostname;
  return parsed.href;
}

/** Deep-link URL for a framed Leaf page. After the iframe's first load (once bootstrap
 *  has stripped `?t=` into the shared host cookie), pass `stripQuery: true` so switching
 *  to `#thread=<id>` or `#<target>` navigates in place without reloading the frame. */
export function buildPageTargetUrl(
  rawUrl: string,
  base: HostBase,
  options: {
    readonly target?: string | null;
    readonly thread?: string | null;
    readonly stripQuery?: boolean;
  } = {},
): string {
  const parsed = URL.parse(rewriteSameHostUrl(rawUrl, base));
  if (!parsed) return rawUrl;
  if (options.stripQuery) parsed.searchParams.delete("t");
  parsed.searchParams.delete("thread");
  if (options.thread) {
    parsed.hash = `#thread=${encodeURIComponent(options.thread)}`;
  } else if (options.target) {
    parsed.hash = `#${encodeURIComponent(options.target)}`;
  } else {
    parsed.hash = "";
  }
  return parsed.href;
}

export function isTerminalBlocked(page: Pick<ServedLivePage, "activity">): boolean {
  return page.activity.intervention === "terminal";
}

function waitingOn(page: ServedLivePage): Waiting {
  return {
    on_user: page.on_user_items.map((item) => item.id).sort(),
    unread: page.unread_threads.map((thread) => thread.last_unread).sort(),
  };
}

const NOTHING_WAITING: Waiting = { on_user: [], unread: [] };

/** Whether what waits on the user in a row changed between two readings: a question
 *  asked or answered, or a message the user hasn't read arriving in a thread, whether
 *  they had read the thread or not. Reading, all of a thread or its earlier messages,
 *  is no change. A row missing from a reading has nothing waiting. `scripts/order.py`
 *  keeps the same rule. */
export function waitingChanged(
  before: Waiting = NOTHING_WAITING,
  after: Waiting = NOTHING_WAITING,
): boolean {
  const unreadBefore = new Set(before.unread);
  return (
    before.on_user.length !== after.on_user.length ||
    before.on_user.some((id, index) => id !== after.on_user[index]) ||
    after.unread.some((id) => !unreadBefore.has(id))
  );
}

/** Whether a session sits idle until the user answers: a question waits in its
 *  terminal, or something waits on them while the agent is idle or awaits a nudge. */
function waitsOnlyOnReader(page: ServedLivePage): boolean {
  return (
    isTerminalBlocked(page) ||
    (page.on_user_items.length > 0 &&
      (page.activity.state === "idle" || page.activity.intervention === "nudge"))
  );
}

function pageParkSignature(page: ServedLivePage, waiting: Waiting): string {
  const act = page.activity;
  return `${act.ts ?? ""}|${act.state}|${act.reason ?? ""}|${act.intervention ?? ""}|${waiting.on_user.join(",")}|${waiting.unread.join(",")}`;
}

export function describeStanding(page: ServedLivePage): Standing {
  const act = page.activity;
  const said = (mark: StandingMark, text: string): Standing => ({
    mark,
    text,
    dated: false,
  });

  if (act.presence === "gone") return said("detached", "Not on this page right now");
  if (isTerminalBlocked(page)) {
    return said("terminal", "Question waiting in the terminal");
  }
  if (act.state === "stalled") {
    return act.reason === "stopped"
      ? { mark: "stalled", text: "Stopped", dated: Boolean(act.ts) }
      : act.ts
        ? { mark: "stalled", text: "Last checked in", dated: true }
        : said("stalled", "Haven’t checked in yet");
  }
  if (act.state === "running") return said("running", act.detail || "Working");
  if (page.on_user_items.length > 0) {
    return said("waiting_me", page.agent ? `${page.agent} awaits` : "Waiting on me");
  }
  if (act.presence === "here") return said("idle", "Idle · 0 On Me");
  return said("idle", "Away");
}

/** Whether a row draws its title heavier: something on the page waits on the user,
 *  its agent has gone quiet, or it holds unread threads. */
export function needsAttention(page: FleetPage): boolean {
  return (
    isTerminalBlocked(page) ||
    page.activity.state === "stalled" ||
    page.on_user_items.length > 0 ||
    page.threads.unread > 0
  );
}

/** Whether a row stands in a higher band than its page's own, held there while the
 *  reader is in the sidebar (`syncRailOrder`). */
export function isHeld(page: FleetPage, railOrder: RailOrder): boolean {
  const slot = railOrder[page.page_key];
  return slot !== undefined && BAND_PRIORITY[slot.band] < BAND_PRIORITY[page.band];
}

function urgencyRank(page: ServedLivePage): number {
  const act = page.activity;
  const onUser = page.on_user_items.length;
  const unread = page.threads.unread;

  if (act.presence === "gone") {
    if (onUser > 0) return 8;
    if (unread > 0) return 9;
    return 10;
  }
  if (isTerminalBlocked(page)) return 0;
  if (onUser > 0) return 2;
  if (act.state === "stalled") return 3;
  if (unread > 0) return 4;
  if (act.state === "running") return 6;
  if (act.presence === "here") return 7;
  return 10;
}

function bandForRank(rank: number): RailBand {
  if (rank <= 5) return "needs_attention";
  if (rank === 6) return "working";
  if (rank === 8 || rank === 9) return "stranded";
  return "quiet";
}

/** The agent's order as ranks by page key, from the `fleet-order` data. */
export function agentOrder(value: DataFleetOrder | null | undefined): AgentOrder {
  const order: Record<string, AgentPlace> = {};
  for (const [rank, { page_key, why, waiting }] of (value?.order ?? []).entries()) {
    order[page_key] ??= { rank, why, waiting };
  }
  return order;
}

/** The agent's reason for a row's place, while something waits on the user in the
 *  row and `waiting`, what the reader saw there, is what the agent read. */
export function agentReason(
  pageKey: string,
  order: AgentOrder,
  waiting: Waiting,
): string | null {
  const place = order[pageKey];
  const somethingWaits = waiting.on_user.length + waiting.unread.length > 0;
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

export function normalizePages(
  rawList: readonly ServedLivePage[],
  base: HostBase,
): readonly FleetPage[] {
  return rawList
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
        idle: band === "needs_attention" && waitsOnlyOnReader(raw),
        waiting,
        parkSignature: pageParkSignature(raw, waiting),
      };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : compareTitleThenKey(a, b)));
}

export function isParked(page: FleetPage, parked: ParkedMap): boolean {
  return parked[page.page_key] === page.parkSignature;
}

export function toggleParked(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  target: FleetPage,
): { readonly parked: ParkedMap; readonly nowParked: boolean } {
  // An entry whose page is missing from `pages` (offline, restarting) carries forward:
  // only a live page whose standing changed has outlived its park.
  const next: Record<string, string> = { ...parked };
  for (const page of pages) {
    if (Object.hasOwn(next, page.page_key) && !isParked(page, parked)) {
      delete next[page.page_key];
    }
  }
  const nowParked = !Object.hasOwn(next, target.page_key);
  if (nowParked) next[target.page_key] = target.parkSignature;
  else delete next[target.page_key];
  return { parked: next, nowParked };
}

function filterPages(pages: readonly FleetPage[], query: string): readonly FleetPage[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return pages;
  return pages.filter(
    (page) =>
      page.title.toLowerCase().includes(needle) ||
      page.repo.toLowerCase().includes(needle) ||
      page.worktree.toLowerCase().includes(needle) ||
      page.agent.toLowerCase().includes(needle) ||
      page.standing.text.toLowerCase().includes(needle) ||
      page.on_user_items.some((item) =>
        (item.title ?? "").toLowerCase().includes(needle),
      ) ||
      page.unread_threads.some((thread) =>
        (thread.title ?? "").toLowerCase().includes(needle),
      ),
  );
}

/** Each unparked row's slot: a new row joins the end of its group, and an existing row
 *  whose band or `idle` changed moves to the end of its new group unless `held`, when it
 *  keeps its slot until a later sync. */
export function syncRailOrder(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  current: RailOrder,
  seq: number,
  held = false,
): { readonly order: RailOrder; readonly seq: number } {
  const next: Record<string, RailSlot> = {};
  let nextSeq = seq;
  for (const page of pages) {
    if (isParked(page, parked)) continue;
    const slot = current[page.page_key];
    const moved = slot && (slot.band !== page.band || slot.idle !== page.idle);
    if (!slot || (moved && !held)) {
      nextSeq += 1;
      next[page.page_key] = { band: page.band, idle: page.idle, seq: nextSeq };
    } else {
      next[page.page_key] = slot;
    }
  }
  return { order: next, seq: nextSeq };
}

export function buildRailSections(
  pages: readonly FleetPage[],
  options: {
    readonly group: RailGroup;
    readonly search: string;
    readonly parked: ParkedMap;
    readonly railOrder: RailOrder;
    readonly agentOrder: AgentOrder;
    readonly quietOpen: boolean;
    readonly strandedOpen: boolean;
    readonly parkedOpen: boolean;
  },
): readonly RailSection[] {
  const filtered = filterPages(pages, options.search);
  if (filtered.length === 0) return [];

  const searching = options.search.trim().length > 0;
  const parkedList = filtered.filter((page) => isParked(page, options.parked));
  const unparked = filtered.filter((page) => !isParked(page, options.parked));
  const sections: RailSection[] = [];

  if (options.group === "repo") {
    const byRepo = new Map<string, FleetPage[]>();
    for (const page of unparked) {
      const repo = page.repo || UNATTACHED_REPO;
      const list = byRepo.get(repo);
      if (list) list.push(page);
      else byRepo.set(repo, [page]);
    }
    const repoNames = [...byRepo.keys()].sort((a, b) => {
      if (a === UNATTACHED_REPO) return 1;
      if (b === UNATTACHED_REPO) return -1;
      return a.localeCompare(b);
    });
    for (const repo of repoNames) {
      const list = (byRepo.get(repo) ?? []).sort(compareTitleThenKey);
      sections.push({
        id: `repo:${repo}`,
        label: repo,
        pages: list,
        count: list.length,
        toggleId: null,
        open: true,
        showInlineUnpark: false,
      });
    }
  } else {
    const buckets: Record<RailBand, FleetPage[]> = {
      needs_attention: [],
      working: [],
      stranded: [],
      quiet: [],
    };
    const slot = (page: FleetPage): RailSlot =>
      options.railOrder[page.page_key] ?? { band: page.band, idle: page.idle, seq: 0 };
    for (const page of unparked) buckets[slot(page).band].push(page);
    const rank = (page: FleetPage) =>
      options.agentOrder[page.page_key]?.rank ?? Number.MAX_SAFE_INTEGER;
    const byPlace = (a: FleetPage, b: FleetPage) =>
      Number(slot(b).idle) - Number(slot(a).idle) ||
      rank(a) - rank(b) ||
      slot(a).seq - slot(b).seq ||
      compareTitleThenKey(a, b);
    for (const list of Object.values(buckets)) list.sort(byPlace);
    const trueCount = (list: readonly FleetPage[], band: RailBand) =>
      list.filter((page) => page.band === band).length;

    if (buckets.needs_attention.length > 0) {
      sections.push({
        id: "needs_attention",
        label: "Needs attention",
        pages: buckets.needs_attention,
        count: trueCount(buckets.needs_attention, "needs_attention"),
        toggleId: null,
        open: true,
        showInlineUnpark: false,
      });
    }
    if (buckets.working.length > 0) {
      sections.push({
        id: "working",
        label: "Running",
        pages: buckets.working,
        count: trueCount(buckets.working, "working"),
        toggleId: null,
        open: true,
        showInlineUnpark: false,
      });
    }
    if (buckets.stranded.length > 0) {
      sections.push({
        id: "stranded",
        label: "Open · not on this page",
        pages: buckets.stranded,
        count: trueCount(buckets.stranded, "stranded"),
        toggleId: "stranded",
        open: searching || options.strandedOpen,
        showInlineUnpark: false,
      });
    }
    if (buckets.quiet.length > 0) {
      sections.push({
        id: "quiet",
        label: "Quiet",
        pages: buckets.quiet,
        count: trueCount(buckets.quiet, "quiet"),
        toggleId: "quiet",
        open:
          searching ||
          options.quietOpen ||
          (buckets.needs_attention.length === 0 &&
            buckets.working.length === 0 &&
            buckets.stranded.length === 0),
        showInlineUnpark: false,
      });
    }
  }

  if (parkedList.length > 0) {
    sections.push({
      id: "parked",
      label: "Parked",
      pages: parkedList.sort(compareTitleThenKey),
      count: parkedList.length,
      toggleId: "parked",
      open: searching || options.parkedOpen,
      showInlineUnpark: true,
    });
  }

  return sections;
}

export function visiblePagesInSections(
  sections: readonly RailSection[],
): readonly FleetPage[] {
  const out: FleetPage[] = [];
  for (const section of sections) {
    if (section.open) out.push(...section.pages);
  }
  return out;
}

export function dedupedUnreadThreads(
  page: Pick<ServedLivePage, "on_user_items" | "unread_threads">,
): ServedLivePage["unread_threads"] {
  const onMeThreads = new Set(
    page.on_user_items
      .map((item) => item.thread)
      .filter((id): id is string => id !== null),
  );
  return page.unread_threads.filter((thread) => !onMeThreads.has(thread.id));
}

const IMAGE_LINE = /^!\[[^\]]*\]\([^)]*\)$/;

/** A launch's name: its prompt's first line of words. */
const promptTitle = (prompt: string) =>
  prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !IMAGE_LINE.test(line)) ?? "New session";

/** The user's requests whose answer stands unresolved or is still to come, newest
 *  first. */
export function fleetRequests(
  state: WidgetState | undefined,
  data: DataFleetAnswers | null | undefined,
  threads: ThreadStandings,
): readonly FleetRequest[] {
  const requests = ["launch", "end"].flatMap((verb): readonly FleetRequest[] => {
    const reading = state?.[verb];
    if (!reading || !("units" in reading)) return [];
    return Object.entries(reading.units).flatMap(([id, { detail }]) => {
      const answer = data?.answers[id];
      const thread = answer && threads[answer.thread];
      if (thread?.resolved) return [];
      return [
        {
          id,
          title:
            verb === "launch"
              ? promptTitle(String(detail.prompt))
              : `End ${detail.title}`,
          asked: String(detail.asked),
          line: answer?.line ?? null,
          failed: answer?.failed ?? false,
          thread: thread ? answer.thread : null,
          onUser: thread?.onUser ?? false,
          unread: thread?.unread ?? false,
        },
      ];
    });
  });
  return requests.sort((a, b) => Date.parse(b.asked) - Date.parse(a.asked));
}

/** Whether a request stands in Needs attention: it failed, or waits on the user. */
export const requestNeedsUser = ({ failed, onUser }: FleetRequest) => failed || onUser;

/** The rail's sections with the user's requests at their head: those that need the user
 *  in Needs attention, and the rest in a band of their own, which holds them all where
 *  the rail groups by repository. `held` says which side a request stood on as the
 *  reader entered the sidebar, where it stays until they leave. */
export function withRequests(
  sections: readonly RailSection[],
  requests: readonly FleetRequest[],
  options: {
    readonly group: RailGroup;
    readonly search: string;
    readonly held: Readonly<Record<string, boolean>>;
  },
): readonly RequestSection[] {
  const needle = options.search.trim().toLowerCase();
  const shown = requests.filter(
    ({ title, line }) =>
      title.toLowerCase().includes(needle) ||
      (line ?? "").toLowerCase().includes(needle),
  );
  const inAttention = (request: FleetRequest) =>
    options.group === "attention" &&
    (options.held[request.id] ?? requestNeedsUser(request));
  const attention = shown.filter(inAttention);
  const asked = shown.filter((request) => !inAttention(request));
  const led = (id: string, label: string, list: readonly FleetRequest[]) => ({
    id,
    label,
    pages: [],
    requests: list,
    count: list.length,
    toggleId: null,
    open: true,
    showInlineUnpark: false,
  });
  return [
    ...(asked.length > 0 ? [led("requests", "Requests", asked)] : []),
    ...(attention.length > 0 && !sections.some(({ id }) => id === "needs_attention")
      ? [led("needs_attention", "Needs attention", attention)]
      : []),
    ...sections.map((section) =>
      section.id === "needs_attention"
        ? {
            ...section,
            requests: attention,
            count: section.count + attention.length,
          }
        : { ...section, requests: [] },
    ),
  ];
}

/** What waits on the user from a row: `>_` for a question in the agent's terminal, else
 *  the On Me count, grey once the agent has gone. Null when nothing waits on them. */
export function priorityCounter(page: FleetPage): PriorityCounter | null {
  if (isTerminalBlocked(page)) {
    return {
      kind: "terminal",
      text: ">_",
      title: "Question waiting in the terminal",
    };
  }
  const onUser = page.on_user_items.length;
  if (onUser > 0) {
    const stranded = page.activity.presence === "gone";
    return {
      kind: stranded ? "stranded" : "onme",
      text: String(onUser),
      title: stranded ? `${onUser} On Me (not on this page)` : `${onUser} On Me`,
    };
  }
  return null;
}

/** A row's second line. `reason` is the agent's reason for the row's place, where the
 *  row shows one (`agentReason`); it gives way only to a question in the terminal and a
 *  stall, and stands in for a running agent's status line, since the row's mark already
 *  says it runs. */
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
      : (pageLocation(page) ?? (page.agent || standing.text));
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
  const loc = pageLocation(page);
  if (loc) parts.push(loc);
  if (page.agent) parts.push(page.agent);
  return parts;
}

/** The lines a row's tooltip adds to its title: where the page is and what waits on
 *  the user there. The view ends the first line with the page's live age. */
export function rowTooltipDetail(page: FleetPage): readonly string[] {
  const meta = [...pageMetaParts(page)];
  if (isTerminalBlocked(page)) meta.push("Question waiting in the terminal");
  if (page.on_user_items.length > 0) meta.push(`${page.on_user_items.length} On Me`);
  if (page.threads.unread > 0) meta.push(`${page.threads.unread} unread`);
  return [meta.join(" · ")];
}

/** What waits on the user across the rail's unparked pages, for the top bar a hidden
 *  rail leaves: questions on live pages and questions in their agents' terminals, or,
 *  where none waits on a live page, the questions left on pages no session holds. */
export function onMeTotal(pages: readonly FleetPage[], parked: ParkedMap): OnMeTotal {
  let live = 0;
  let stranded = 0;
  for (const page of pages) {
    if (isParked(page, parked)) continue;
    if (page.activity.presence === "gone") stranded += page.on_user_items.length;
    else live += page.on_user_items.length + (isTerminalBlocked(page) ? 1 : 0);
  }
  return live > 0
    ? { count: live, stranded: false }
    : { count: stranded, stranded: true };
}

/** A Sweep's stops, in the rail's order of urgency: each unparked page's question in
 *  its agent's terminal, then its open questions. Pages no session holds join only
 *  when nothing waits on a live page. */
export function sweepStops(
  pages: readonly FleetPage[],
  parked: ParkedMap,
): readonly SweepStop[] {
  const live = !onMeTotal(pages, parked).stranded;
  const stops: SweepStop[] = [];
  for (const page of pages) {
    if (isParked(page, parked)) continue;
    if (live && page.activity.presence === "gone") continue;
    const stop = { pageKey: page.page_key, pageTitle: page.title };
    if (isTerminalBlocked(page)) {
      stops.push({
        ...stop,
        item: null,
        label: "Question waiting in the terminal",
        target: null,
        thread: null,
      });
    }
    for (const item of page.on_user_items) {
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

/** Whether the user has answered a Sweep's stop since the Sweep began: its question
 *  left the page's On Me, its terminal stopped waiting, or its page left the list. */
export function sweepStopAnswered(
  stop: SweepStop,
  pages: readonly FleetPage[],
): boolean {
  const page = pages.find((entry) => entry.page_key === stop.pageKey);
  if (!page) return true;
  if (stop.item === null) return !isTerminalBlocked(page);
  return !page.on_user_items.some((item) => item.id === stop.item);
}

/** The Sweep's next stop from `from` in `direction`, wrapping, passing over the stops
 *  of pages parked since it began, or null where every stop's page is parked. */
export function nextSweepStop(
  stops: readonly SweepStop[],
  from: number,
  direction: 1 | -1,
  pages: readonly FleetPage[],
  parked: ParkedMap,
): number | null {
  const count = stops.length;
  for (let step = 1; step <= count; step += 1) {
    const at = (((from + direction * step) % count) + count) % count;
    const page = pages.find((entry) => entry.page_key === stops[at]?.pageKey);
    if (!page || !isParked(page, parked)) return at;
  }
  return null;
}

/** The page shown once the user parks the shown page `key`: the next unparked page
 *  after it in order of urgency, wrapping, preferring one that needs attention, then
 *  one at work. */
export function pageAfterPark(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  key: string,
): FleetPage | null {
  const at = pages.findIndex((page) => page.page_key === key);
  const after = at < 0 ? pages : [...pages.slice(at + 1), ...pages.slice(0, at)];
  const candidates = after.filter(
    (page) => page.page_key !== key && !isParked(page, parked),
  );
  return (
    candidates.find(
      (page) => page.band === "needs_attention" || page.band === "stranded",
    ) ??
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
