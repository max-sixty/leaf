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
  letter?: {
    readonly id: string;
    readonly words: string;
    /** The user's own last edit of it, in the log. */
    readonly edit?: string;
  };
  /** The file on disk that they are editing. */
  file?: string;
  /** The unsent draft they are writing, as the page's server names it, where that is
   *  known before they type. */
  draft?: string;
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
  /** Words an arrival put beside theirs, which must stay too. */
  readonly brought: string[];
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
  readonly seed?: (served: ServedPage, env: NodeJS.ProcessEnv) => Promise<Subject>;
  readonly subject?: Subject;
  /** Puts the person there, in an empty box. */
  enter(rig: Rig): Promise<void>;
  /** What a place without typing does once the arrival has landed, saying what went wrong. */
  then?(rig: Rig): Promise<string[]>;
  /** Whether an input method is composing letters as the arrival lands, which only
   *  Chromium's driver can hold open. */
  readonly composes?: boolean;
  /** Words this place keeps outside the page, such as a file's. */
  stored?(rig: Rig): Promise<string[]>;
  /** Leaves the box as they would, and returns the words that were then saved. */
  leave?(rig: Rig): Promise<string>;
  /** User events that being here makes by itself, such as a draft that saves. */
  readonly own?: (event: LoggedEvent) => boolean;
}

export interface Arrival {
  readonly name: string;
  readonly from: "nobody" | "agent" | "device" | "leaf";
  /** Whether it can happen here. */
  readonly fits?: (place: Place, subject: Subject) => boolean;
  /** Makes it arrive, and returns the ids of the user events it logged itself, or null
   *  where it turns out that it can't arrive. */
  land(rig: Rig): Promise<readonly string[] | null | void>;
  /** Whether it puts other words in the draft they are writing. Leaf keeps both texts
   *  then, one after the other, so words that both hold stand twice by design. */
  readonly joins?: boolean;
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
  /** Pixels that what they were looking at moved (`watchedIn`). */
  readonly moved: number | null;
  /** The revision the page showed after the arrival, of the newest the server had. */
  readonly shows: string;
  readonly fields: readonly Field[];
  readonly drafts: readonly string[];
  readonly logged: readonly string[];
  readonly notes: readonly string[];
  /** Words in the widget that they had written before, or that arrived, and that are now
   *  in no box, draft or event. */
  readonly dropped?: readonly string[];
  /** Words that one box, draft or event now holds more often than their box did. */
  readonly doubled?: readonly string[];
  /** Whether that is Leaf keeping two devices' texts for one draft (`Arrival.joins`). */
  readonly joined?: boolean;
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
  ...Array.from({ length: 24 }, (_, n) => filler(`below-${n}`, `After it, ${n}.`)),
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

/** What the person looks at: the block they type in, or else the line above it. */
const watchedIn = (page: Page, block: string): Promise<string> =>
  page.evaluate(
    ([own, line]) =>
      document.getElementById(own!)?.contains(document.activeElement) ? own! : line!,
    [block, READING],
  );

const topOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((at) => {
    const node = document.getElementById(at);
    return node && Math.round(node.getBoundingClientRect().top);
  }, id);

export interface Draft {
  readonly attempt: string;
  readonly text?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

/** The unsent words the page's server holds, by draft. */
export async function draftsOf(page: Page): Promise<Record<string, Draft>> {
  const answer = await page.request.get(`${new URL(page.url()).origin}/api/drafts`);
  if (!answer.ok()) return {};
  return ((await answer.json()) as { drafts: Record<string, Draft> }).drafts;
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

/** What the input method shows as the arrival lands, and what it then commits. */
const COMPOSING = "にほ";
const COMPOSED = "日本";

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
  if (place.composes && browser.browserType().name() !== "chromium") return null;
  const notes: string[] = [];
  page.on("pageerror", (error) => notes.push(`error: ${String(error).slice(0, 200)}`));
  let blocks = blocksOf(place);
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
    brought: [],
    async revise(change) {
      blocks = change([...blocks]);
      await reviseSource(served, pageOf(blocks));
    },
  };
  await place.enter(rig);
  const typing = place.types !== false;
  if (typing && words === "begun") await page.keyboard.type(BEFORE, { delay: 25 });
  const ime = place.composes ? await page.context().newCDPSession(page) : null;
  const compose = (text: string) =>
    ime?.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await compose(COMPOSING);
  await page.waitForTimeout(REST);
  const watched = await watchedIn(page, place.block.id);
  const stood = await topOf(page, watched);
  const since = Math.max(0, ...(await served.readEvents()).map(({ seq }) => seq));
  const held = (await page.evaluate(FIELDS)) as Field[];
  const landed = await arrival.land(rig);
  if (landed === null) return null;
  const theirs = new Set(landed ?? []);
  if (!arrival.silent) {
    await told(page).catch((error: unknown) =>
      notes.push(`never settled: ${String(error).slice(0, 160)}`),
    );
  }
  await page.waitForTimeout(REST);
  const stands = await topOf(page, watched);
  const shows = await shownOf(page, served);

  const rest = words === "begun" ? AFTER : BEFORE + AFTER;
  const typed =
    (words === "begun" ? BEFORE : "") + (place.composes ? COMPOSED : "") + rest;
  let ran = "";
  let astray = "";
  let wrong: string[] = [];
  if (typing) {
    await page.evaluate(
      () =>
        void ((window as unknown as { lfPairKeys: unknown[] }).lfPairKeys.length = 0),
    );
    if (ime) {
      await compose(COMPOSED);
      await ime.send("Input.insertText", { text: COMPOSED });
    }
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
  const drafts = Object.values(await draftsOf(page).catch(() => ({}))).flatMap(
    ({ text }) => (text ? [text] : []),
  );
  const log = (await served.readEvents()) as LoggedEvent[];
  const landedSays = log.filter(({ id }) => theirs.has(String(id))).map(said);
  const made = log.filter(
    (event: LoggedEvent) =>
      event.seq > since &&
      event.author === "user" &&
      !["read", "seen"].includes(event.kind) &&
      !theirs.has(String(event.id)),
  );
  // Words the arrival put in the same box may stand among theirs, and words it sent for
  // them are in the log.
  const apart = (text: string) =>
    rig.brought
      .reduce((left, words) => left.replace(words, ""), text)
      .replace(COMPOSING + COMPOSED, COMPOSED);
  const sent = landedSays.some((text) => text.includes(BEFORE));
  const wanted = sent ? typed.slice(BEFORE.length) : typed;
  const holds = (text: string) =>
    typing && apart(text).replace(/\s+/g, " ").includes(wanted);
  const everywhere = [
    ...fields.map(({ value }) => value),
    ...drafts,
    ...made.map(said),
    ...((await place.stored?.(rig)) ?? []),
  ];
  const invented = made.filter(
    (event) =>
      !place.own?.(event) &&
      !said(event).includes(typing ? rest.trim().slice(0, 12) : "\0"),
  );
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
  const saved = verdict === "kept" ? await place.leave?.(rig) : undefined;
  // A change ahead of a composition ends it (`text-field.ts`), which leaves the letters
  // it showed ahead of the ones it commits.
  if (fields.some(({ value }) => value.includes(COMPOSING + COMPOSED)))
    notes.push("the arrival ended the composition, and its unfinished letters stayed");
  // An outage or a refused save logs failed requests, which the harness would hold
  // against the test.
  takeBrowserErrors(page);
  if (saved !== undefined)
    notes.push(
      ...[wanted, ...rig.brought]
        .filter((text) => !(text === wanted ? holds(saved) : saved.includes(text)))
        .map((text) => `error: saved without ${JSON.stringify(text)}`),
    );
  const now = everywhere.flatMap((text) => [text, text.replace(wanted, "")]);
  const lines = (text: string) =>
    text
      .replace(BEFORE, "\n")
      .replace(COMPOSING, "\n")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const dropped = [
    ...held.flatMap(({ value, focused }) =>
      focused && !["kept", "left"].includes(verdict) ? [] : lines(value),
    ),
    ...rig.brought,
  ].filter((line) => ![...now, ...landedSays].some((text) => text.includes(line)));
  const times = (text: string, line: string) => text.split(line).length - 1;
  const doubled = [
    ...new Set([BEFORE, ...held.flatMap(({ value }) => lines(value))]),
  ].filter((line) => {
    const had = Math.max(1, ...held.map(({ value }) => times(value, line)));
    return [...everywhere, saved ?? ""].some((text) => times(text, line) > had);
  });
  return {
    place: place.name,
    arrival: arrival.name,
    words,
    engine: browser.browserType().name(),
    verdict,
    ran,
    astray,
    invented: invented.map(says),
    moved: stood === null || stands === null ? null : stands - stood,
    shows,
    fields,
    drafts,
    logged: made.map(says),
    notes: [...notes, ...wrong],
    dropped,
    doubled,
    joined: doubled.length > 0 && arrival.joins === true,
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
    ...(outcome.dropped?.length ? [`dropped ${JSON.stringify(outcome.dropped)}`] : []),
    ...(outcome.doubled?.length && !outcome.joined
      ? [`doubled ${JSON.stringify(outcome.doubled)}`]
      : []),
    ...(outcome.ran ? [`ran ${JSON.stringify(outcome.ran)}`] : []),
    ...(outcome.invented.length ? [`logged ${outcome.invented.join("; ")}`] : []),
    ...(Math.abs(outcome.moved ?? 0) > 24 ? [`moved ${outcome.moved}px`] : []),
    ...outcome.notes.filter((note) => note.startsWith("error")),
  ];
}
