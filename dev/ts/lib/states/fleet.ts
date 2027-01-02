/**
 * State drivers for Fleet (`examples/fleet.html`).
 */
import { DateTime } from "effect";
import type * as Playwright from "playwright-core";
import type { ServedLivePage } from "../../../../browser/types/contract.ts";
import { EventRecord } from "../../../../server/records/events.ts";
import { settle, textField, waitUntilReady } from "../browser.ts";
import { decodeJsonSync } from "../cli.ts";
import type { DriveContext } from "../visits.ts";
import { asAgent, pasteScreenshot, restPastDwell } from "./helpers.ts";

export interface FleetRow {
  readonly page_key: string;
  readonly url: string;
  readonly title: string;
  readonly claim_session: string;
  readonly session_name: string | null;
  readonly session_cwd: string;
  readonly turn: string | null;
  readonly agent: string;
  readonly opened: boolean;
  readonly activity: Record<string, unknown>;
  readonly questions: Array<{
    readonly id: string;
    readonly kind: string;
    title: string | null;
    readonly target: null;
    thread: string | null;
    offer: ServedLivePage["questions"][number]["offer"];
  }>;
  readonly threads: { readonly open: number; readonly unread: number };
  readonly unread_threads: Array<{
    readonly id: string;
    readonly title: null;
    readonly last_unread: string;
  }>;
}

export const fleetRow = (
  origin: string,
  key: string,
  title: string,
  agent: string,
  questions: number,
  unread: number,
  options?: {
    readonly session?: string;
    readonly name?: string;
    readonly activity?: Readonly<Record<string, unknown>>;
    readonly opened?: boolean;
  },
): FleetRow => {
  const anHourAgo = DateTime.formatIso(
    DateTime.subtract(DateTime.nowUnsafe(), { hours: 1 }),
  );
  const session = options?.session ?? `session-${key}`;
  return {
    page_key: key,
    url: `${origin}/fleet-listing/${key}`,
    title,
    claim_session: session,
    session_name: options?.name ?? null,
    session_cwd: `/Users/max/workspace/aviary.${options?.session ?? key}`,
    turn: null,
    agent,
    opened: options?.opened ?? true,
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      step: null,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts: anHourAgo,
      next_transition_at: null,
      ...options?.activity,
    },
    questions: Array.from({ length: questions }, (_, n) => ({
      id: `w:${n}`,
      kind: "widget",
      title: null,
      target: null,
      thread: null,
      offer: null,
    })),
    threads: { open: unread, unread },
    unread_threads: Array.from({ length: unread }, (_, n) => ({
      id: `t${n}`,
      title: null,
      last_unread: `m${n}`,
    })),
  };
};

const openFleetSidebar = async (page: Playwright.Page): Promise<void> => {
  const title = page.locator(".lf-fleet-ribbon-trigger");
  if (await title.isVisible()) {
    await title.click();
  }
};

/** Load the page again with `pages` as the machine's live pages. */
export const serveListing = async (
  page: Playwright.Page,
  pages: ReadonlyArray<FleetRow>,
): Promise<void> => {
  const listing = JSON.stringify({ reading: "fixture", pages });
  // This stands in for the whole stream, the page's own news included, so the page keeps
  // the state it read as it loaded and can't catch up with a later one.
  await page.route("**/api/stream*", async (route) => {
    if (!route.request().url().includes("pages=1")) {
      await route.continue();
      return;
    }
    await route.fulfill({
      body: `event: pages\ndata: ${listing}\n\n`,
      contentType: "text/event-stream",
    });
  });
  await page.route("**/fleet-listing/**", (route) =>
    route.fulfill({ body: "<!doctype html>", contentType: "text/html" }),
  );
  await page.reload();
  await waitUntilReady(page);
};

const serveFleetListing = async (
  page: Playwright.Page,
  ctx: DriveContext,
  pages: ReadonlyArray<FleetRow>,
): Promise<void> => {
  await serveListing(page, pages);
  const counts = new Map<string, number>();
  for (const row of pages) {
    counts.set(row.claim_session, (counts.get(row.claim_session) ?? 0) + 1);
  }
  const multiSessions = [...counts.values()].filter((c) => c > 1).length;
  const rows = page.locator(
    ".lf-fleet-band .lf-fleet-row-shell:not(.lf-fleet-request)",
  );
  await ctx.expect(rows).toHaveCount(pages.length + multiSessions);
  await openFleetSidebar(page);
};

export async function fleetRowMarks(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const origin = await page.evaluate<string>("location.origin");
  // Its unread thread holds a question, where the first row's holds only news.
  const importer = fleetRow(
    origin,
    "importer",
    "Cut the importer over",
    "Claude",
    2,
    1,
  );
  importer.questions[0]!.thread = importer.unread_threads[0]!.id;
  const pages = [
    fleetRow(origin, "baffles", "Fit the squirrel baffles", "Claude", 2, 1, {
      activity: {
        step: { kind: "awaiting_user", since: null },
      },
    }),
    importer,
    fleetRow(origin, "survey", "Feeder survey notes", "Codex", 0, 2, {
      activity: { state: "idle" },
    }),
  ];
  await serveFleetListing(page, ctx, pages);
}

// The words of the thread that answers a launch that failed, and of its row.
const FAILED = [
  "Claude Code won't start in `~/work` until you trust the folder. Open it there " +
    "once, and tell me when it's done.",
  "Couldn't start: folder untrusted",
] as const;

export async function fleetRequests(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const now = DateTime.nowUnsafe();
  const answers: Record<string, unknown> = {};
  const specs: ReadonlyArray<
    readonly [
      number,
      string,
      Readonly<Record<string, string>>,
      readonly [string, string] | string | null,
    ]
  > = [
    [9, "launch", { prompt: "Find why the bench test flakes on CI" }, FAILED],
    [6, "launch", { prompt: "Reword the docs" }, "docs"],
    [1, "end", { page_key: "survey", title: "Feeder survey notes" }, null],
    [0, "launch", { prompt: "Port the importer to the new API" }, null],
  ];

  for (const [minutes, verb, detail, answer] of specs) {
    const request = `stills-request-${minutes}`;
    const asked = DateTime.formatIso(DateTime.subtract(now, { minutes }));
    await served.client.post({
      kind: "action",
      widget: "fleet",
      verb,
      detail: { request, asked, ...detail },
      attempt: request,
    });
    if (answer === null) continue;
    if (typeof answer === "string") {
      answers[request] = { failed: false, session: answer };
      continue;
    }
    const [words, line] = answer;
    const opened = await ctx.leaf(
      [
        "thread",
        "create",
        served.directory,
        "--title",
        detail["prompt"]!,
        "--text",
        words,
        "--question",
      ],
      { session: "stills-agent" },
    );
    const thread = decodeJsonSync(EventRecord, opened, "thread create").id;
    answers[request] = { thread, line, failed: true };
  }
  await asAgent(ctx, "data", "set", [
    "fleet-answers",
    "--text",
    JSON.stringify({ answers }),
  ]);
  const origin = await page.evaluate<string>("location.origin");
  const importer = fleetRow(
    origin,
    "importer",
    "Cut the importer over",
    "Claude",
    2,
    1,
  );
  const survey = fleetRow(origin, "survey", "Feeder survey notes", "Codex", 0, 2);
  const docs = fleetRow(origin, "docs", "Reword the docs", "Claude", 0, 0, {
    session: "docs",
    opened: false,
    activity: { state: "running", detail: "Claude Code is starting on this" },
  });
  await serveFleetListing(page, ctx, [importer, survey, docs]);
}

/** Open the `···` menu of the row titled `title`. */
const openRowMenu = async (
  page: Playwright.Page,
  ctx: DriveContext,
  title: string,
): Promise<void> => {
  const name = `Details and actions for ${title}`;
  const more = page.getByRole("button", { name, includeHidden: true });
  await page.locator(".lf-fleet-row-shell", { has: more }).hover();
  await more.click();
  await ctx.expect(page.getByRole("dialog", { name })).toBeVisible();
  await settle(page);
};

export async function fleetRowPopover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetRowMarks(page, ctx);
  await openRowMenu(page, ctx, "Cut the importer over");
}

export async function fleetPageMenu(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  await openRowMenu(page, ctx, "Ship the importer release");
}

/** The sessions that the example's `fleet-order` data ranks, and one it hasn't met. */
const rankedRows = async (page: Playwright.Page): Promise<ReadonlyArray<FleetRow>> => {
  const origin = await page.evaluate<string>("location.origin");
  // The importer's session works, on the schema: each page it holds says so of it.
  const step = { kind: "working", since: DateTime.formatIso(DateTime.nowUnsafe()) };
  const working = { state: "running", step };
  const importer = {
    session: "importer",
    name: "Importer release",
    activity: { step },
  };
  const camera = fleetRow(origin, "camera", "Nest box camera", "Claude", 1, 0);
  const asks = (row: FleetRow, title: string, ...names: ReadonlyArray<string>) => {
    const question = row.questions[0]!;
    question.title = title;
    const choices = names.map((name, n) => ({
      id: `c${n}`,
      name: name.replace("*", ""),
      recommended: name.endsWith("*"),
    }));
    question.offer = { choices, reading: "listed" };
    return row;
  };
  return [
    asks(
      camera,
      "Which box should it watch first?",
      "The oak by the gate*",
      "The barn",
    ),
    asks(
      fleetRow(
        origin,
        "release",
        "Ship the importer release",
        "Claude",
        1,
        1,
        importer,
      ),
      "Ship it today, with the slow count?",
      "Ship it, and mend the count next week",
      "Hold it until the count is quick*",
      "Ship it without the count",
    ),
    fleetRow(origin, "schema", "Schema review", "Claude", 1, 0, {
      ...importer,
      activity: working,
    }),
    fleetRow(origin, "notes", "Feeder survey notes", "Claude", 0, 2, {
      activity: { state: "idle" },
    }),
    fleetRow(origin, "fitting", "Fit the squirrel baffles", "Claude", 2, 0),
    fleetRow(origin, "docs", "Docs sweep", "Codex", 0, 0, {
      activity: { detail: "Rewording", ...working },
    }),
    fleetRow(origin, "boxes", "Number the nest boxes", "Claude", 0, 0),
  ];
};

export async function fleetAgentOrder(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await serveFleetListing(page, ctx, await rankedRows(page));
}

/** The sidebar with the choices behind its ⋯ open. */
export async function fleetSidebarOptions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  await page.getByRole("button", { name: "Sidebar options" }).click();
  await settle(page);
}

/** The sidebar with Find open on the words that filter it. */
export async function fleetSidebarFind(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  await page.getByRole("button", { name: "Find a page" }).click();
  await page.keyboard.type("importer");
  await settle(page);
}

/** The Summary, its chat on the list of threads: two that wait on the user, a long one the
 *  agent is at work on, and a resolved one. Answers the id of the long one. */
const openSummary = async (
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<string> => {
  const served = ctx.requireServed();
  const ask = async (attempt: string, text: string) => {
    const asked = await served.client.post({ kind: "comment", attempt, text });
    return String(asked["id"]);
  };
  const reply = (to: string, text: string, ...more: ReadonlyArray<string>) =>
    asAgent(ctx, "thread", "reply", [to, "--text", text, ...more]);
  const seed = await ask("stills-asked-seed", "how much seed is left?");
  await reply(seed, "Two bags, enough for a fortnight.", "--done");
  await served.client.post({
    kind: "resolve",
    attempt: "stills-settled-seed",
    thread: seed,
  });
  const merged = await ask(
    "stills-asked-merge",
    "did anything get merged without a review? and why is the count so slow?",
  );
  const slow = await ask("stills-asked-slow", "why is the count so slow?");
  await reply(
    slow,
    "It counts every photo twice. The camera started saving a thumbnail beside each " +
      "photo on Friday, and the count reads both.\n\nSkipping the thumbnails would " +
      "halve what's left, to about an hour.",
    "--done",
  );
  const answered = (attempt: string, text: string) =>
    served.client.post({ kind: "reply", attempt, parent: slow, text });
  await answered("stills-asked-skip", "skip them. does anything else read them?");
  await reply(
    slow,
    "Only the gallery, which wants them. The count now reads the photos alone, and " +
      "last night's 4,100 take 48 minutes.",
  );
  await answered("stills-asked-faster", "still slow. what's the rest of it?");
  await reply(
    slow,
    "Opening each photo to find its date. The date is in the file's name too, so I can " +
      "read it there and open only the ones named by hand.",
    "--task",
    "Read each photo's date from its name",
    "--running",
    "timing it on last night's photos",
  );
  await reply(
    merged,
    "One was: the importer's new column names, last night. Its tests passed.\n\n" +
      `The count has its own thread: [Why the count is slow](#thread=${slow}).`,
    "--done",
  );
  await served.client.post({
    kind: "reply",
    attempt: "stills-asked-review",
    parent: merged,
    text: "who should look at the column names?",
  });
  await reply(
    merged,
    "The schema review knows them best. Shall I ask it?",
    "--question",
  );
  const bracket = await ask(
    "stills-asked-bracket",
    "which bracket fits the thick poles?",
  );
  await reply(bracket, "The 60 mm one. Shall I order three?", "--question");
  await fleetAgentOrder(page, ctx);
  await page.getByRole("button", { name: "Summary" }).click();
  // A phone shows the goals alone.
  await ctx.expect(page.locator(".lf-fleet-goal").first()).toBeVisible();
  await settle(page);
  return slow;
};

export async function fleetSummary(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openSummary(page, ctx);
}

/** The Summary with the choices behind its ⋯ open. */
export async function fleetSummaryOptions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openSummary(page, ctx);
  await page.getByRole("button", { name: "Summary options" }).click();
  await settle(page);
}

const showChat = async (page: Playwright.Page) => {
  await page.getByRole("button", { name: "Summary options" }).click();
  await page.getByRole("radio", { name: "Chat" }).click();
  await page.keyboard.press("Escape");
};

/** The Summary with nothing to decide, each goal a line. */
export async function fleetSummaryClear(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openSummary(page, ctx);
  const rows = await rankedRows(page);
  await serveListing(
    page,
    rows.map((row) => ({ ...row, questions: [] })),
  );
  await ctx.expect(page.locator(".lf-fleet-goal")).toHaveCount(3);
  await ctx.expect(page.locator(".lf-fleet-asks")).toHaveCount(0);
  await settle(page);
}

/** The Summary's chat over the whole width, on its list. */
export async function fleetThreads(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetSummary(page, ctx);
  await showChat(page);
  await settle(page);
}

const openCount = async (page: Playwright.Page, ctx: DriveContext, thread: string) => {
  await page.evaluate((id) => void (location.hash = `thread=${id}`), thread);
  const log = page.locator(".lf-fleet-log");
  await ctx.expect(log.getByText("Opening each photo")).toBeVisible();
  await page.locator(".lf-fleet-summary-head").click({ position: { x: 4, y: 4 } });
  // Partway, where one of the user's messages passes under the reply box.
  await log.locator(".lf-msg", { hasText: "still slow" }).evaluate((mine) => {
    const reply = mine.closest(".lf-page-thread")!.querySelector(".lf-compose-field")!;
    mine.closest(".lf-fleet-log")!.scrollTop +=
      mine.getBoundingClientRect().top - reply.getBoundingClientRect().top + 22;
  });
  await settle(page);
};

/** The Summary with one of the chat's threads open. */
export async function fleetThread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCount(page, ctx, await openSummary(page, ctx));
}

/** The Summary's chat over the whole width, with a thread open. */
export async function fleetChat(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const slow = await openSummary(page, ctx);
  await showChat(page);
  await openCount(page, ctx, slow);
}

/** The Summary once one of its questions is answered there. */
export async function fleetSummaryAnswered(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetSummary(page, ctx);
  await page.route("**/api/pages/*/answer", (route) =>
    route.fulfill({ body: '{"ok":true}', contentType: "application/json" }),
  );
  const choice = page.getByRole("button", { name: "Hold it until the count is quick" });
  await choice.click();
  await ctx.expect(choice).toHaveAttribute("aria-pressed", "true");
  await settle(page);
}

export async function fleetRowTooltip(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  await page.locator(".lf-fleet-row", { hasText: "Ship the importer release" }).hover();
  await restPastDwell(page);
}

async function writeNewSession(page: Playwright.Page, words: string) {
  await openFleetSidebar(page);
  await page.getByRole("button", { name: "New session" }).click();
  const field = textField(page.getByRole("dialog", { name: "New session" }), "Prompt", {
    exact: true,
  });
  await field.click();
  await page.keyboard.insertText(words);
  return field;
}

export async function fleetComposerPicture(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = await writeNewSession(page, "Make the empty state look like this");
  await pasteScreenshot(page, ctx, field);
}

/** A request of several lines. Under a finger on a phone its last line reaches the
 *  actions, which then stand on a row of their own. */
export async function fleetComposerLong(page: Playwright.Page): Promise<void> {
  await writeNewSession(
    page,
    "Typing a comment on a phone needs work. Two things I found in the past minute:\n" +
      "- the caret stood to the left of the letters\n" +
      "- every line stops well short of the edge",
  );
}

export async function fleetComposerOptions(page: Playwright.Page): Promise<void> {
  await writeNewSession(page, "Say when each version was made");
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.getByRole("radio", { name: "Antigravity" }).click();
}

export async function fleetSessionMenu(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  await openRowMenu(page, ctx, "Importer release");
}

export async function fleetSessions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await fleetAgentOrder(page, ctx);
  const group = page.getByRole("button", { name: /^Sessions without a page/ });
  await group.click();
  const first = page
    .locator(".lf-fleet-band", { has: group })
    .locator(".lf-fleet-row-shell")
    .first();
  await first.hover();
  await first.getByRole("button", { name: "Ask for a page" }).click();
  await openRowMenu(page, ctx, "Schema review");
  await page.getByRole("button", { name: "Close page" }).click();
  await settle(page);
}
