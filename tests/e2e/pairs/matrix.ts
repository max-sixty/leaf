/** Every arrival on a page against everything a person can be in the middle of, pair by
 *  pair. A `Place` puts them somewhere, usually in a text box; an `Arrival` is what comes
 *  while they are there. `play` types `BEFORE`, lets the arrival land, types `AFTER`, and
 *  says where every letter went, which letters ran as keys, what the log holds that they
 *  didn't do, and how far the line they were reading moved. */
import fs from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright/test";
import { reviseSource } from "../harness/actions.ts";
import { openPage, rendered, told } from "../harness/waits.ts";
import { takeBrowserErrors } from "../harness/watches.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";

/** Words that hold most of Leaf's own keys, so that a letter that isn't typed does
 *  something: options' digits, `c`, `d`, `j`, `k`, `m`, `n`, `q`, `t`, `x`, `?`. */
export const BEFORE = "Give me";
export const AFTER = " 2 more days, quick next check at 1 for Jim?";

/** The authored block that the place is in. `html` has the id on its outermost element. */
export interface Block {
  readonly id: string;
  readonly html: string;
  /** The same block as a version rewrites it: its ids stand and its words differ. */
  readonly reworded: string;
}

/** What an arrival may act on. One a place leaves out has no such arrival. */
export interface Subject {
  /** The root of the thread they are writing in, or whose message they edit. */
  thread?: string;
  /** The user's message they are editing, or one of theirs that another device may delete. */
  message?: string;
  /** The agent's message in the thread. */
  said?: string;
  /** The question they are at. */
  question?: {
    readonly group: string;
    readonly widget: string;
    readonly option: string;
  };
  /** The `lf-draft` they are editing, and its words. */
  letter?: { readonly id: string; readonly words: string };
  /** The data source that the block shows, and the value it changes to. */
  source?: string;
  next?: unknown;
}

export interface Rig {
  readonly page: Page;
  readonly served: ServedPage;
  readonly browser: Browser;
  readonly env: NodeJS.ProcessEnv;
  readonly place: Place;
  readonly subject: Subject;
  /** Publishes the page with `change` made to its blocks, and waits for the server. */
  revise(change: (blocks: Block[]) => Block[]): Promise<void>;
}

export interface Place {
  readonly name: string;
  readonly block: Block;
  readonly packages?: readonly string[];
  /** Whether the person types here. A drag or an open menu says false and brings `then`. */
  readonly types?: boolean;
  /** Puts events or data on the page before it opens, and names what arrivals act on. */
  readonly seed?: (served: ServedPage) => Promise<Subject>;
  readonly subject?: Subject;
  /** Puts the person there, in an empty box. */
  enter(rig: Rig): Promise<void>;
  /** Whether the box writes what they type in lower case itself, as Trees' search does. */
  readonly lowercases?: boolean;
  /** Whether a mouse button is down here, so that nothing else can be done by hand. */
  readonly pressed?: boolean;
  /** What a place without typing does once the arrival has landed, saying what went wrong. */
  then?(rig: Rig): Promise<string[]>;
  /** User events that being here makes by itself, such as a draft that saves. */
  readonly own?: (event: LoggedEvent) => boolean;
}

export interface Arrival {
  readonly name: string;
  readonly from: "nobody" | "agent" | "device" | "leaf";
  /** Whether it can happen here. */
  readonly fits?: (place: Place, subject: Subject) => boolean;
  /** Makes it arrive, and returns the ids of the user events it logged itself. */
  land(rig: Rig): Promise<readonly string[] | void>;
  /** Whether the page can't be asked what it has taken in once this has landed. */
  readonly silent?: boolean;
  /** What comes once they have typed, or finished the gesture. */
  after?(rig: Rig): Promise<void>;
  /** Whether this restarts the server, which keeps its key only where it is persistent. */
  readonly restarts?: boolean;
}

interface LoggedEvent {
  readonly id?: string;
  readonly kind: string;
  readonly author?: string;
  readonly seq: number;
  readonly [key: string]: unknown;
}

interface Field {
  readonly at: string;
  readonly value: string;
  readonly focused: boolean;
}

export interface Outcome {
  readonly place: string;
  readonly arrival: string;
  readonly words: "empty" | "begun";
  readonly engine: string;
  /** `kept`: every letter is in one box they still hold. `left`: every letter is in one
   *  box, a draft or the log, but they no longer hold it. `split`: every letter is
   *  somewhere, in pieces. `lost`: some letters are nowhere. */
  readonly verdict: "kept" | "left" | "split" | "lost" | "acts" | "broken";
  /** Letters typed whose key did something else, or went to no box. */
  readonly ran: string;
  readonly astray: string;
  /** User events in the log that neither they nor the arrival made. */
  readonly invented: readonly string[];
  /** Pixels that the line above the block moved, or, where they hold a field or control
   *  of the page's and it moved less, that this moved: Leaf keeps still what they hold and
   *  moves the words above it (`browser/AGENTS.md`, "The page holds still"). */
  readonly moved: number | null;
  /** The revision the page showed after the arrival, of the newest the server had. */
  readonly shows: string;
  readonly fields: readonly Field[];
  readonly drafts: readonly string[];
  readonly logged: readonly string[];
  readonly notes: readonly string[];
}

const filler = (id: string, words: string): Block => {
  const html = `<p id="${id}">${words} ${"The rest of it runs on for a line or two. ".repeat(4)}</p>`;
  return { id, html, reworded: html };
};

/** The line above the block, which is what the person was reading. */
const READING = "above-9";

export const blocksOf = (place: Place): Block[] => [
  { id: "title", html: '<h1 id="title">The week</h1>', reworded: "" },
  ...Array.from({ length: 10 }, (_, n) => filler(`above-${n}`, `Before it, ${n}.`)),
  place.block,
  ...Array.from({ length: 34 }, (_, n) => filler(`below-${n}`, `After it, ${n}.`)),
];

export const pageOf = (blocks: readonly Block[]): string =>
  leafPage("The week", blocks.map(({ html }) => html).join("\n"));

/** Every keydown the page saw, whether it was typed into a box, and whether the page
 *  stopped it, as a key that ran a command does. */
const KEYS = `(() => {
  const seen = (window.lfPairKeys ??= []);
  const deep = () => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; };
  const box = (at) => at?.matches?.("leaf-text, textarea, input:not([type=radio], [type=checkbox], [type=range], [type=button]), [contenteditable]") ?? false;
  addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const record = { key: event.key, box: box(deep()), stopped: false };
    seen.push(record);
    setTimeout(() => { record.stopped = event.defaultPrevented; });
  }, true);
})();`;

const FIELDS = `(() => {
  const deep = () => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; };
  const held = deep();
  const found = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) walk(node.shadowRoot);
      if (!node.matches("leaf-text, textarea, input:not([type=radio], [type=checkbox], [type=range], [type=button]), [contenteditable]")) continue;
      const value = node.value ?? node.innerText ?? "";
      if (!value.trim() && node !== held) continue;
      const near = node.closest("[id]") ?? node.getRootNode().host?.closest("[id]");
      const shown = node.checkVisibility({ visibilityProperty: true }) && node.getClientRects().length > 0;
      found.push({ at: [node.localName, node.getAttribute("name") ?? "", near?.id ?? ""].join(" ") + (shown ? "" : " (hidden)"), value, focused: node === held });
    }
  };
  walk(document);
  return found;
})()`;

/** The top of the field or control of the page's that they hold, or of the block that the
 *  comment box or card they are in is about, or null. */
const heldTop = (page: Page, block: string): Promise<number | null> =>
  page.evaluate((about) => {
    let at = document.activeElement;
    if (at?.closest(".lf-anchored-comment-box, .lf-margin-preview"))
      at = document.getElementById(about);
    if (!at?.closest("main") || at.closest(".lf-chrome")) return null;
    while (at.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return Math.round(at.getBoundingClientRect().top);
  }, block);
const least = (...moves: (number | null)[]): number | null =>
  moves.filter((move) => move !== null).sort((a, b) => Math.abs(a) - Math.abs(b))[0] ??
  null;

const topOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((at) => {
    const node = document.getElementById(at);
    return node && Math.round(node.getBoundingClientRect().top);
  }, id);

async function draftsOf(page: Page): Promise<string[]> {
  const answer = await page.request.get(`${new URL(page.url()).origin}/api/drafts`);
  if (!answer.ok()) return [];
  const { drafts } = (await answer.json()) as {
    drafts: Record<string, { text?: string } | undefined>;
  };
  return Object.values(drafts).flatMap((draft) => (draft?.text ? [draft.text] : []));
}

async function shownOf(page: Page, served: ServedPage): Promise<string> {
  const shown = await page.evaluate(
    () =>
      document.querySelector<HTMLMetaElement>("meta[name=lf-revision][data-lf-runtime]")
        ?.content,
  );
  const revisions = (await served.readEvents()).map((event) =>
    Number((event["activation"] && event["revision"]) || 1),
  );
  return `${shown} of ${Math.max(1, ...revisions)}`;
}

const said = (event: LoggedEvent): string =>
  JSON.stringify(event["detail"] ?? event["text"] ?? "");
/** Pictures the page in the folder `PAIRS_SHOTS` names, where it names one. */
async function picture({ page, place }: Rig, arrival: Arrival, when: string) {
  const dir = process.env["PAIRS_SHOTS"];
  if (!dir) return;
  const name = [place.name, arrival.name, when].join(" - ").replaceAll("/", "");
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}
const says = (event: LoggedEvent): string =>
  `${event.kind} ${String(event["verb"] ?? "")} ${String(event["widget"] ?? event["thread"] ?? "")} ${said(event)}`.replace(
    / +/g,
    " ",
  );

const REST = 500;
/** How long a page may take to take in what has landed before the play goes on. */
const SETTLES = 20_000;

export async function play(
  place: Place,
  arrival: Arrival,
  words: "empty" | "begun",
  {
    page,
    browser,
    serve,
    env,
  }: { page: Page; browser: Browser; serve: ServeFixture; env: NodeJS.ProcessEnv },
): Promise<Outcome | null> {
  const notes: string[] = [];
  page.on("pageerror", (error) => notes.push(`error: ${String(error).slice(0, 200)}`));
  let blocks = blocksOf(place);
  const served = await serve(pageOf(blocks), {
    packages: ["ui", ...(place.packages ?? [])],
    ...(arrival.restarts ? { lifetime: "persistent" as const } : {}),
  });
  const subject = { ...place.subject, ...(await place.seed?.(served)) };
  if (arrival.fits && !arrival.fits(place, subject)) return null;
  await page.addInitScript(KEYS);
  await openPage(page, served.baseUrl);
  await page
    .locator(`#${place.block.id}`)
    .evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await rendered(page);
  const rig: Rig = {
    page,
    served,
    browser,
    env,
    place,
    subject,
    async revise(change) {
      blocks = change([...blocks]);
      await reviseSource(served, pageOf(blocks));
    },
  };
  await place.enter(rig);
  const typing = place.types !== false;
  if (typing && words === "begun") await page.keyboard.type(BEFORE, { delay: 25 });
  await page.waitForTimeout(REST);
  const stood = await topOf(page, READING);
  const heldAt = await heldTop(page, place.block.id);
  const since = Math.max(0, ...(await served.readEvents()).map(({ seq }) => seq));
  const theirs = new Set((await arrival.land(rig)) ?? []);
  if (!arrival.silent) {
    await Promise.race([
      told(page),
      page.waitForTimeout(SETTLES).then(() => {
        throw new Error(`the page hasn't taken it in within ${SETTLES} ms`);
      }),
    ]).catch((error: unknown) =>
      notes.push(`never settled: ${String(error).slice(0, 160)}`),
    );
  }
  await page.waitForTimeout(REST);
  const stands = await topOf(page, READING);
  const heldNow = await heldTop(page, place.block.id);
  await picture(rig, arrival, "landed");
  const shows = await shownOf(page, served);

  const written = (text: string) => (place.lowercases ? text.toLowerCase() : text);
  const typed = written(BEFORE + AFTER);
  const rest = words === "begun" ? written(AFTER) : typed;
  let ran = "";
  let astray = "";
  let wrong: string[] = [];
  if (typing) {
    await page.evaluate(
      () =>
        void ((window as unknown as { lfPairKeys: unknown[] }).lfPairKeys.length = 0),
    );
    await page.keyboard.type(rest, { delay: 25 });
    await page.waitForTimeout(REST);
    const keys = (await page.evaluate(
      () => (window as unknown as { lfPairKeys: unknown[] }).lfPairKeys,
    )) as { key: string; box: boolean; stopped: boolean }[];
    ran = keys
      .filter(({ box, stopped, key }) => !box && stopped && key.length === 1)
      .map(({ key }) => key)
      .join("");
    astray = keys
      .filter(({ box, key }) => !box && key.length === 1)
      .map(({ key }) => key)
      .join("");
  } else {
    wrong = (await place.then?.(rig)) ?? [];
  }
  await page.waitForTimeout(REST);
  if (arrival.after) {
    await arrival.after(rig);
    await page.waitForTimeout(REST);
  }

  await picture(rig, arrival, "ended");

  const fields = (await page.evaluate(FIELDS)) as Field[];
  const drafts = await draftsOf(page).catch(() => []);
  const made = (await served.readEvents()).filter(
    (event: LoggedEvent) =>
      event.seq > since &&
      event.author === "user" &&
      !["read", "seen"].includes(event.kind) &&
      !theirs.has(String(event.id)),
  ) as LoggedEvent[];
  const holds = (text: string) => typing && text.includes(typed);
  const everywhere = [
    ...fields.map(({ value }) => value),
    ...drafts,
    ...made.map(said),
  ];
  const invented = made.filter(
    (event) =>
      !place.own?.(event) &&
      !said(event).includes(typing ? rest.trim().slice(0, 12) : "\0"),
  );
  // An outage logs failed requests, which the harness would hold against the test.
  await page.close();
  takeBrowserErrors(page);
  const verdict = !typing
    ? wrong.length
      ? "broken"
      : "acts"
    : fields.some(({ value, focused }) => focused && holds(value))
      ? "kept"
      : everywhere.some(holds)
        ? "left"
        : (words === "empty" ||
              everywhere.some((text) => text.includes(written(BEFORE)))) &&
            everywhere.some((text) => text.includes(rest.trim()))
          ? "split"
          : "lost";
  return {
    place: place.name,
    arrival: arrival.name,
    words,
    engine: browser.browserType().name(),
    verdict,
    ran,
    astray,
    invented: invented.map(says),
    moved: least(
      stood === null || stands === null ? null : stands - stood,
      heldAt === null || heldNow === null ? null : heldNow - heldAt,
    ),
    shows,
    fields,
    drafts,
    logged: made.map(says),
    notes: [...notes, ...wrong],
  };
}

/** Adds an outcome to the run's record, which `table.ts` reads. */
export function record(outcome: Outcome): void {
  const dir = process.env["PAIRS_OUT"] ?? path.join(REPO_ROOT, ".tmp", "pairs");
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(
    path.join(dir, `${outcome.engine}.jsonl`),
    `${JSON.stringify(outcome)}\n`,
  );
}

/** What an outcome breaks, in the table's words. */
export function faults(outcome: Outcome): string[] {
  return [
    ...(["split", "lost", "broken"].includes(outcome.verdict) ? [outcome.verdict] : []),
    ...(outcome.ran ? [`ran ${JSON.stringify(outcome.ran)}`] : []),
    ...(outcome.invented.length ? [`logged ${outcome.invented.join("; ")}`] : []),
    ...(Math.abs(outcome.moved ?? 0) > 24 ? [`moved ${outcome.moved}px`] : []),
    ...outcome.notes.filter((note) => note.startsWith("error")),
  ];
}
