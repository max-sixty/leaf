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

/** One act of the user's in the place's own widget, as another device sends it. */
export interface Act {
  readonly event: Readonly<Record<string, unknown>>;
  /** The ids and field names whose values it changes. */
  readonly sets: readonly string[];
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
  /** What another device may do in the widget they are in: answer it, where `question`
   *  doesn't say how, give the answer they have given or are about to (`same`), press
   *  Done, answer in words, or set another part of it, having read what they set here
   *  (`part`) or not (`late`). */
  acts?: Partial<Record<"answer" | "same" | "done" | "words" | "part" | "late", Act>>;
  /** The suggestion whose words they are at. */
  suggestion?: string;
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
  /** Whether leaving the box takes what isn't an answer out of it, as a number's does. */
  readonly settles?: boolean;
  /** Puts events or data on the page before it opens, and names what arrivals act on. */
  readonly seed?: (served: ServedPage, env: NodeJS.ProcessEnv) => Promise<Subject>;
  readonly subject?: Subject;
  /** What the person set or wrote here before they went into the box. */
  first?(rig: Rig): Promise<void>;
  /** Puts the person there, in an empty box. */
  enter(rig: Rig): Promise<void>;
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
  /** Blocks it needs on the page, which stand above it, out of view. */
  readonly brings?: readonly Block[];
  /** What the person did elsewhere on the page before they went to the place. */
  first?(rig: Rig): Promise<void>;
  /** Makes it arrive, and returns the ids of the user events it logged itself. */
  land(rig: Rig): Promise<readonly string[] | void>;
  /** The ids and field names in the place's block whose values it changes. */
  readonly sets?: (subject: Subject) => readonly string[];
  /** What the person does here once it has landed, before they type on. It returns the ids
   *  of the user events they meant to make. */
  next?(rig: Rig): Promise<readonly string[] | void>;
  /** Whether the page can't be asked what it has taken in once this has landed. */
  readonly silent?: boolean;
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

/** One control in the place's block: a field and its words, or a mark and whether it is on. */
interface Value {
  readonly at: string;
  readonly within: readonly string[];
  readonly value: string;
  readonly words: boolean;
  readonly held: boolean;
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
  /** What they had set or written beside the box that changed though the arrival didn't
   *  set it. */
  readonly replaced: readonly string[];
  /** Pixels that the line above the block moved. */
  readonly moved: number | null;
  /** Pixels that their box moved, where it stands in the block. */
  readonly boxMoved: number | null;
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

export const blocksOf = (place: Place, brought: readonly Block[] = []): Block[] => [
  { id: "title", html: '<h1 id="title">The week</h1>', reworded: "" },
  ...brought,
  ...Array.from({ length: 10 }, (_, n) => filler(`above-${n}`, `Before it, ${n}.`)),
  place.block,
  ...Array.from({ length: 14 }, (_, n) => filler(`below-${n}`, `After it, ${n}.`)),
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

const VALUES = `((id) => {
  const deep = () => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; };
  const held = deep();
  const found = [];
  const seen = new Map();
  const walk = (root, within) => {
    for (const node of root.querySelectorAll("*")) {
      const ids = [];
      for (let at = node; at; at = at.parentElement) if (at.id) ids.push(at.id);
      const inside = [...ids, ...within];
      if (node.shadowRoot) walk(node.shadowRoot, inside);
      const input = node.matches("input:not([type=button], [type=submit], [type=hidden]), select, textarea, leaf-text, [contenteditable][role=textbox]");
      if (!input && !node.matches("[aria-checked]")) continue;
      const mark = !input || ["checkbox", "radio"].includes(node.type);
      const name = [...inside].reverse().join("/") + " " + node.localName + " " + (node.getAttribute("name") ?? "") + (mark && input ? "=" + node.value : "");
      const at = name + "#" + (seen.get(name) ?? 0);
      seen.set(name, (seen.get(name) ?? 0) + 1);
      found.push({ at, within: [...inside, node.getAttribute("name") ?? ""], value: mark ? String(input ? node.checked : node.getAttribute("aria-checked")) : String(node.value ?? node.innerText ?? ""), words: !mark && node.type !== "range" && node.localName !== "select", held: node === held });
    }
  };
  const block = document.getElementById(id);
  if (block) walk(block, [id]);
  return found;
})`;

const valuesOf = (page: Page, id: string): Promise<Value[]> =>
  page.evaluate(`${VALUES}(${JSON.stringify(id)})`);

const topOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((at) => {
    const node = document.getElementById(at);
    return node && Math.round(node.getBoundingClientRect().top);
  }, id);

/** Where their box stands, if it is in the block with this id. */
const boxOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((within) => {
    let at = document.activeElement;
    const block = document.getElementById(within);
    if (!at || !block?.contains(at)) return null;
    while (at.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return Math.round(at.getBoundingClientRect().top);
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
const says = (event: LoggedEvent): string =>
  `${event.kind} ${String(event["verb"] ?? "")} ${String(event["widget"] ?? event["thread"] ?? "")} ${said(event)}`.replace(
    / +/g,
    " ",
  );

const REST = 500;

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
  let blocks = blocksOf(place, arrival.brings);
  const served = await serve(pageOf(blocks), {
    packages: ["ui", ...(place.packages ?? [])],
  });
  const subject = { ...place.subject, ...(await place.seed?.(served, env)) };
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
  await arrival.first?.(rig);
  await place.first?.(rig);
  await place.enter(rig);
  const typing = place.types !== false;
  if (typing && words === "begun") await page.keyboard.type(BEFORE, { delay: 25 });
  await page.waitForTimeout(REST);
  const stood = await topOf(page, READING);
  const boxStood = await boxOf(page, place.block.id);
  const set = await valuesOf(page, place.block.id);
  const since = Math.max(0, ...(await served.readEvents()).map(({ seq }) => seq));
  const theirs = new Set((await arrival.land(rig)) ?? []);
  if (!arrival.silent) {
    await told(page).catch((error: unknown) =>
      notes.push(`never settled: ${String(error).slice(0, 160)}`),
    );
  }
  await page.waitForTimeout(REST);
  const stands = await topOf(page, READING);
  const boxStands = await boxOf(page, place.block.id);
  let left = await valuesOf(page, place.block.id);
  for (const id of (await arrival.next?.(rig)) ?? []) theirs.add(id);
  const shows = await shownOf(page, served);

  const typed = BEFORE + AFTER;
  const rest = words === "begun" ? AFTER : typed;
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

  const fields = (await page.evaluate(FIELDS)) as Field[];
  const drafts = await draftsOf(page).catch(() => []);
  const log = (await served.readEvents()) as LoggedEvent[];
  const made = log.filter(
    (event: LoggedEvent) =>
      event.seq > since &&
      event.author === "user" &&
      !["read", "seen"].includes(event.kind) &&
      !theirs.has(String(event.id)),
  );
  const reads = (event: LoggedEvent): string => {
    const undone = log.find(({ id }) => id !== undefined && id === event["undoes"]);
    return undone ? `undo of: ${says(undone)}` : says(event);
  };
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
  if (!arrival.next) left = await valuesOf(page, place.block.id);
  const sets = arrival.sets?.(subject) ?? [];
  const replaced = set.flatMap(({ at, within, value, words: written, held }) => {
    if (!typing || held || !value || within.some((id) => id && sets.includes(id)))
      return [];
    const now = left.find((each) => each.at === at);
    if (now?.value === value) return [];
    if (written ? everywhere.some((text) => text.includes(value)) : !now) return [];
    return [`${at}: ${JSON.stringify(value)} → ${JSON.stringify(now?.value ?? null)}`];
  });
  // An outage logs failed requests, which the harness would hold against the test.
  takeBrowserErrors(page);
  const verdict = !typing
    ? wrong.length
      ? "broken"
      : "acts"
    : fields.some(({ value, focused }) => focused && holds(value))
      ? "kept"
      : everywhere.some(holds)
        ? "left"
        : (words === "empty" || everywhere.some((text) => text.includes(BEFORE))) &&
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
    invented: invented.map(reads),
    replaced,
    moved: stood === null || stands === null ? null : stands - stood,
    boxMoved: boxStood === null || boxStands === null ? null : boxStands - boxStood,
    shows,
    fields,
    drafts,
    logged: made.map(reads),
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
    ...(outcome.replaced?.length ? [`replaced ${outcome.replaced.join("; ")}`] : []),
    // What grows between the line and the box can leave only one of them where it was.
    ...(Math.min(Math.abs(outcome.moved ?? 0), Math.abs(outcome.boxMoved ?? Infinity)) >
    24
      ? [`moved ${outcome.moved}px`]
      : []),
    ...outcome.notes.filter((note) => note.startsWith("error")),
  ];
}
