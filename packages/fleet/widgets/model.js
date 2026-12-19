/* Compiled from model.ts by build/typescript.mjs; edit that file. */ /* Pure data normalization, standing classification, rail ordering, park signatures,
 * and deep-link URL helpers for `<lf-fleet>`.
 *
 * Kept free of DOM globals so runtime tests can exercise every rule directly.
 *
 * Rail order in Attention grouping (maintainer choice, Fleet agent-order page,
 * 18 Dec 2026): the listing settles a row's tier, which is its band and, within Needs
 * attention, whether its session sits idle until the user answers (`railTier`), and
 * the agent holding Fleet ranks the rows within each tier (`agentOrder`, from the
 * `fleet-order` data that `scripts/order.py` writes). One move rule covers both: a new
 * row places at once, at the end of its tier until the agent ranks it, and a change of
 * an existing row's tier, like a new order, applies whenever the reader's pointer and
 * focus are outside the sidebar. While either is in it, the move is held
 * (`syncRailOrder`'s `held`) and applies when they leave (`lf-fleet.ts`).
 *
 * A row in Needs attention shows the agent's reason for its place as its second line
 * while something waits on the user there and nothing changed since the agent read it
 * (`agentReason`): a question asked or answered, or a thread gaining unread messages
 * (`waitingChanged`). Reading a thread is no change, since the order stands.
 * `scripts/order.py` wakes the agent by the same rule.
 *
 * A row ends in the same marks as the page's own Leaf icon (maintainer choice): a
 * number that counts only what waits on the user (`priorityCounter`), and a blue dot
 * before it for unread threads (`lf-fleet.ts`). Either can show without the other. A
 * number that counted unread threads whenever nothing waited on the user would keep its
 * figure, with a new meaning, after the user answered the page's last question. Unread
 * threads also put a row in the Needs attention band (`urgencyRank`). */








































/** What waits on the user in a row, by id and sorted: its On Me items and its
 *  threads with messages they haven't read. */





/** The `fleet-order` data the agent holding Fleet writes (`registry.json`). */






/** A row's place in the agent's order: its rank, its reason, and what waited on the
 *  user in the row when the agent read it. */


































const UNATTACHED_REPO = "Persistent / unattached";

const BAND_PRIORITY                                     = {
  needs_attention: 0,
  working: 1,
  stranded: 2,
  quiet: 3,
};

export function parseRepoWorktree(cwd               )


  {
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
  page                                                      ,
)                {
  if (!page.session_cwd) return null;
  return page.worktree ? `${page.repo} · ${page.worktree}` : page.repo;
}

/** Rewrites a neighbor URL onto the browser's current scheme and host while keeping its
 *  port and path, so forwarded or Tailscale hosts match the Fleet tab's origin host. */
function rewriteSameHostUrl(rawUrl        , base          )         {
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
  rawUrl        ,
  base          ,
  options



    = {},
)         {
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

export function isTerminalBlocked(page                                  )          {
  return page.activity.reason === "terminal";
}

export function waitingOn(
  page                                                          ,
)          {
  return {
    on_user: page.on_user_items.map((item) => item.id).sort(),
    unread: page.unread_threads.map((thread) => thread.id).sort(),
  };
}

const NOTHING_WAITING          = { on_user: [], unread: [] };

/** Whether what waits on the user in a row changed between two readings: a question
 *  asked or answered, or a thread gaining messages they haven't read. A row missing
 *  from a reading has nothing waiting. `scripts/order.py` keeps the same rule. */
export function waitingChanged(
  before          = NOTHING_WAITING,
  after          = NOTHING_WAITING,
)          {
  const unreadBefore = new Set(before.unread);
  return (
    before.on_user.length !== after.on_user.length ||
    before.on_user.some((id, index) => id !== after.on_user[index]) ||
    after.unread.some((id) => !unreadBefore.has(id))
  );
}

/** Whether a session sits idle until the user answers: something waits on them and
 *  nothing is the agent's move. */
function waitsOnlyOnReader(
  page                                                    ,
)          {
  return page.on_user_items.length > 0 && page.activity.next_actor !== "agent";
}

function pageParkSignature(page                )         {
  const act = page.activity;
  const { on_user, unread } = waitingOn(page);
  return `${act.ts ?? ""}|${act.state}|${act.reason ?? ""}|${on_user.join(",")}|${unread.join(",")}`;
}

export function describeStanding(page                )           {
  const act = page.activity;
  const silence =
    act.reason === "stopped"
      ? "Stopped"
      : act.ts
        ? "Gone quiet"
        : "Haven’t checked in yet";

  if (act.presence === "gone") {
    return { mark: "detached", text: "Not on this page right now" };
  }
  if (isTerminalBlocked(page)) {
    return { mark: "terminal", text: "Question waiting in the terminal" };
  }
  if (act.state === "stalled") {
    return { mark: "stalled", text: silence };
  }
  if (act.state === "running") {
    return { mark: "running", text: act.detail || "Working" };
  }
  if (page.on_user_items.length > 0) {
    return {
      mark: "waiting_me",
      text: page.agent ? `${page.agent} awaits` : "Waiting on me",
    };
  }
  if (act.presence === "here") {
    return {
      mark: "idle",
      text: act.state === "done" && act.detail ? "Done" : "Nothing waiting on me",
    };
  }
  if (act.next_actor === "user") {
    return { mark: "stalled", text: silence };
  }
  return { mark: "idle", text: "Away" };
}

function urgencyRank(page                )         {
  const act = page.activity;
  const onUser = page.on_user_items.length;
  const unread = page.threads.unread;
  const strandedAway = act.presence === "away" && act.next_actor === "user";

  if (act.presence === "gone") {
    if (onUser > 0) return 8;
    if (unread > 0) return 9;
    return 10;
  }
  if (isTerminalBlocked(page)) return 0;
  if (onUser > 0) return 2;
  if (act.state === "stalled") return 3;
  if (unread > 0) return 4;
  if (strandedAway) return 5;
  if (act.state === "running") return 6;
  if (act.presence === "here") return 7;
  return 10;
}

function bandForRank(rank        )           {
  if (rank <= 5) return "needs_attention";
  if (rank === 6) return "working";
  if (rank === 8 || rank === 9) return "stranded";
  return "quiet";
}

/** A row's place before the agent's rank: its band, and within Needs attention
 *  whether its session sits idle until the user answers (first) or its agent has work. */
export function railTier(page           )         {
  const working = page.band === "needs_attention" && !waitsOnlyOnReader(page);
  return BAND_PRIORITY[page.band] * 2 + (working ? 1 : 0);
}

/** The agent's order as ranks by page key, from the `fleet-order` data. */
export function agentOrder(value                                    )             {
  const order                             = {};
  for (const [rank, { page_key, why, waiting }] of (value?.order ?? []).entries()) {
    order[page_key] ??= { rank, why, waiting };
  }
  return order;
}

/** The agent's reason for a row's place, while something waits on the user in the
 *  row and `waiting`, what the reader saw there, is what the agent read. */
export function agentReason(
  pageKey        ,
  order            ,
  waiting         ,
)                {
  const place = order[pageKey];
  const somethingWaits = waiting.on_user.length + waiting.unread.length > 0;
  return place && somethingWaits && !waitingChanged(place.waiting, waiting)
    ? place.why
    : null;
}

function compareTitleThenKey(
  a                                       ,
  b                                       ,
)         {
  const byTitle = a.title.localeCompare(b.title);
  return byTitle !== 0 ? byTitle : a.page_key.localeCompare(b.page_key);
}

export function normalizePages(
  rawList                           ,
  base          ,
)                       {
  return rawList
    .map((raw)            => {
      const { repo, worktree } = parseRepoWorktree(raw.session_cwd);
      const rank = urgencyRank(raw);
      return {
        ...raw,
        title: raw.title || "Untitled page",
        url: rewriteSameHostUrl(raw.url, base),
        repo,
        worktree,
        standing: describeStanding(raw),
        band: bandForRank(rank),
        rank,
        parkSignature: pageParkSignature(raw),
      };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : compareTitleThenKey(a, b)));
}

export function isParked(page           , parked           )          {
  return parked[page.page_key] === page.parkSignature;
}

export function toggleParked(
  pages                      ,
  parked           ,
  target           ,
)                                                              {
  // An entry whose page is missing from `pages` (offline, restarting) carries forward:
  // only a live page whose standing changed has outlived its park.
  const next                         = { ...parked };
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

function filterPages(pages                      , query        )                       {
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

/** Each unparked row's slot: a new row joins the end of its tier, and an existing row
 *  whose tier changed moves to the end of its new one unless `held`, when it keeps its
 *  slot until a later sync. */
export function syncRailOrder(
  pages                      ,
  parked           ,
  current           ,
  seq        ,
  held = false,
)                                                      {
  const next                           = {};
  let nextSeq = seq;
  for (const page of pages) {
    if (isParked(page, parked)) continue;
    const slot = current[page.page_key];
    const tier = railTier(page);
    if (!slot || (slot.tier !== tier && !held)) {
      nextSeq += 1;
      next[page.page_key] = { band: page.band, tier, seq: nextSeq };
    } else {
      next[page.page_key] = slot;
    }
  }
  return { order: next, seq: nextSeq };
}

export function buildRailSections(
  pages                      ,
  options








   ,
)                         {
  const filtered = filterPages(pages, options.search);
  if (filtered.length === 0) return [];

  const searching = options.search.trim().length > 0;
  const parkedList = filtered.filter((page) => isParked(page, options.parked));
  const unparked = filtered.filter((page) => !isParked(page, options.parked));
  const sections                = [];

  if (options.group === "repo") {
    const byRepo = new Map                     ();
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
    const buckets                                = {
      needs_attention: [],
      working: [],
      stranded: [],
      quiet: [],
    };
    for (const page of unparked) {
      const band = searching
        ? page.band
        : (options.railOrder[page.page_key]?.band ?? page.band);
      buckets[band].push(page);
    }
    if (!searching) {
      const last = Number.MAX_SAFE_INTEGER;
      const tier = (page           ) =>
        options.railOrder[page.page_key]?.tier ?? railTier(page);
      const rank = (page           ) => options.agentOrder[page.page_key]?.rank ?? last;
      const seq = (page           ) => options.railOrder[page.page_key]?.seq ?? last;
      const byPlace = (a           , b           ) =>
        tier(a) - tier(b) ||
        rank(a) - rank(b) ||
        seq(a) - seq(b) ||
        compareTitleThenKey(a, b);
      for (const list of Object.values(buckets)) list.sort(byPlace);
    }
    const trueCount = (list                      , band          ) =>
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
  sections                        ,
)                       {
  const out              = [];
  for (const section of sections) {
    if (section.open) out.push(...section.pages);
  }
  return out;
}

export function dedupedUnreadThreads(
  page                                                          ,
)                                   {
  const onMeThreads = new Set(
    page.on_user_items
      .map((item) => item.thread)
      .filter((id)               => id !== null),
  );
  return page.unread_threads.filter((thread) => !onMeThreads.has(thread.id));
}

/** What waits on the user from a row: `>_` for a question in the agent's terminal, else
 *  the On Me count, grey once the agent has gone. Null when nothing waits on them. */
export function priorityCounter(page           )                         {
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
  page           ,
  group           ,
  reason                = null,
)              {
  const waitsTerminal = isTerminalBlocked(page);
  const running = page.activity.state === "running" && !waitsTerminal;

  if (waitsTerminal) {
    return { text: page.standing.text, voice: "leaf", tone: "danger" };
  }
  if (page.activity.state === "stalled") {
    return { text: page.standing.text, voice: "leaf", tone: "warn" };
  }
  if (reason !== null) {
    return { text: reason, voice: "agent", tone: "default", reason: true };
  }
  if (running && page.activity.detail) {
    return { text: page.activity.detail, voice: "agent", tone: "default" };
  }
  if (running) {
    return { text: "Working", voice: "leaf", tone: "default" };
  }
  if (group === "repo") {
    const label = page.worktree || page.agent || page.standing.text;
    return {
      text: label,
      voice: page.worktree || page.agent ? "interface" : "leaf",
      tone: "default",
    };
  }
  const label = pageLocation(page) ?? (page.agent || page.standing.text);
  return {
    text: label,
    voice: label === page.standing.text ? "leaf" : "interface",
    tone: "default",
  };
}

export function pageMetaParts(page           )                    {
  const parts           = [];
  const loc = pageLocation(page);
  if (loc) parts.push(loc);
  if (page.agent) parts.push(page.agent);
  return parts;
}

export function rowTooltipDetail(page           )                    {
  const meta = [...pageMetaParts(page)];
  if (isTerminalBlocked(page)) meta.push("Question waiting in the terminal");
  if (page.on_user_items.length > 0) meta.push(`${page.on_user_items.length} On Me`);
  if (page.threads.unread > 0) meta.push(`${page.threads.unread} unread`);
  return meta.length > 0 ? [meta.join(" · ")] : [];
}
