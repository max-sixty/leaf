/** Every arrival on a page against everything a person can be in the middle of, pair by
 *  pair. A `Place` puts them somewhere, usually in a text box; an `Arrival` is what comes
 *  while they are there. `play` types `BEFORE`, lets the arrival land, types `AFTER`, and
 *  says where every letter went, and in which box, which letters ran as keys, what the log
 *  holds that they didn't do or lacks that they did, what else they had written or set that
 *  went, and how far what they were looking at moved. */
import fs from "node:fs";
import path from "node:path";
import { type Browser, expect, type Page } from "playwright/test";
import { reviseSource } from "../harness/actions.ts";
import { openPage, rendered, roundTrip, told } from "../harness/waits.ts";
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
  /** The ids and names of the controls it sets, or of what holds them. */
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
  /** Words an arrival put beside theirs, which must stay too. */
  readonly brought: string[];
  /** Publishes the page with `change` made to its blocks, and waits for the server. */
  revise(change: (blocks: Block[]) => Block[]): Promise<void>;
}

export interface Place {
  readonly name: string;
  readonly block: Block;
  readonly packages?: readonly string[];
  /** The one engine that can play this, where the others can't. */
  readonly only?: "chromium" | "firefox" | "webkit";
  /** Whether the person types here. A drag or an open menu says false and brings `then`. */
  readonly types?: boolean;
  /** Whether leaving the box acts on what is in it, as a letter's saves and a number's
   *  drops what is no number, or ends it, as it does a search. */
  readonly settles?: boolean;
  /** Puts events or data on the page before it opens, and names what arrivals act on. */
  readonly seed?: (served: ServedPage, env: NodeJS.ProcessEnv) => Promise<Subject>;
  readonly subject?: Subject;
  /** What the person set or wrote here before they went into the box. */
  first?(rig: Rig): Promise<void>;
  /** Puts the person there, in an empty box. */
  enter(rig: Rig): Promise<void>;
  /** Whether an opening gives the box its caret, with no press or key in the box itself
   *  (`places/opened.ts`), so that only the empty box is played. */
  readonly opened?: boolean;
  /** Whether the box writes what they type in lower case itself, as Trees' search does. */
  readonly lowercases?: boolean;
  /** Whether a mouse button is down here, so that nothing else can be done by hand. */
  readonly pressed?: boolean;
  /** Types `words` some other way than key by key. `standing` leaves them unfinished, as
   *  they are when the arrival lands. */
  type?(rig: Rig, words: string, standing: boolean): Promise<void>;
  /** Ends what had to wait for the arrival, before they type on. */
  landed?(rig: Rig): Promise<void>;
  /** What someone who wasn't typing does once the arrival has landed, or what else stands
   *  after the typing, saying what went wrong. */
  then?(rig: Rig): Promise<string[]>;
  /** Words this place keeps outside the page, such as a file's. */
  stored?(rig: Rig): Promise<string[]>;
  /** Leaves the box as they would, and returns the words that were then saved, and
   *  those that the save told the agent it left out. */
  leave?(rig: Rig): Promise<{ text: string; left?: readonly string[] }>;
  /** User events that being here makes by itself, such as a draft that saves. Where they
   *  don't type, it is what they do in `then`, which has to reach the log. */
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
  /** Makes it arrive, and returns the ids of the user events it logged itself, or null
   *  where it turns out that it can't arrive. */
  land(rig: Rig): Promise<readonly string[] | null | void>;
  /** Whether it puts other words in the draft they are writing. Leaf keeps both texts
   *  then, one after the other, so words that both hold stand twice by design. */
  readonly joins?: boolean;
  /** The ids and names of the controls in the place's block that it sets, or of what
   *  holds them. */
  readonly sets?: (subject: Subject) => readonly string[];
  /** What the person does here once it has landed, before they type on. It returns the ids
   *  of the user events they meant to make. */
  next?(rig: Rig): Promise<readonly string[] | void>;
  /** Whether the page can't be asked what it has taken in once this has landed. */
  readonly silent?: boolean;
  /** What comes once they have typed, or finished the gesture. */
  after?(rig: Rig): Promise<void>;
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
  /** What the box answers, by which it is the same box wherever Leaf puts it: the draft
   *  Leaf keeps of it, such as a thread's reply, or else the field's name. */
  readonly box: string;
  readonly value: string;
  readonly focused: boolean;
}

/** A control in the place's block other than a box of words, such as an option. */
interface Setting {
  readonly at: string;
  /** Its name and the ids of what holds it. */
  readonly within: readonly string[];
  readonly value: string;
}

export interface Outcome {
  readonly place: string;
  readonly arrival: string;
  readonly words: "empty" | "begun";
  readonly engine: string;
  /** The box they began in, and any other that they end in or that holds their words. */
  readonly box: string | null;
  readonly elsewhere: readonly string[];
  /** `kept`: every letter is in one box they still hold. `left`: every letter is in one
   *  box, a draft or the log, but they no longer hold it. `split`: every letter is
   *  somewhere, in pieces. `lost`: some letters are nowhere. */
  readonly verdict: "kept" | "left" | "split" | "lost" | "acts" | "broken";
  /** Letters typed whose key did something else, or went to no box. */
  readonly ran: string;
  readonly astray: string;
  /** User events in the log that neither they nor the arrival made. */
  readonly invented: readonly string[];
  /** What else in the block was set, and now isn't as they or the arrival set it. */
  readonly changed: readonly string[];
  /** Words they had written before, or that arrived, and that are now in no box, draft or
   *  event. */
  readonly dropped: readonly string[];
  /** Words that one box, draft or event now holds more often than their box did. */
  readonly doubled: readonly string[];
  /** Pixels that their box moved on the screen. */
  readonly moved: number | null;
  /** Pixels that the page moved round the block, where they hold no box in the page.
   *  Leaf may scroll that line to keep a box where it is. */
  readonly line: number | null;
  /** The revision the page showed after the arrival, of the newest the server had. */
  readonly shows: string;
  readonly fields: readonly Field[];
  readonly drafts: readonly string[];
  readonly logged: readonly string[];
  readonly notes: readonly string[];
  /** Whether words stand twice since Leaf kept two texts of one draft (`Arrival.joins`). */
  readonly joined: boolean;
}

const filler = (id: string, words: string): Block => {
  const html = `<p id="${id}">${words} ${"The rest of it runs on for a line or two. ".repeat(4)}</p>`;
  return { id, html, reworded: html };
};

/** The lines beside the block. */
const BESIDE = ["above-9", "below-0"];

export const blocksOf = (place: Place, brought: readonly Block[] = []): Block[] => [
  { id: "title", html: '<h1 id="title">The week</h1>', reworded: "" },
  ...brought,
  // What an arrival brings stands out of view, and the browser anchors no scroll at the top.
  ...Array.from({ length: 10 }, (_, n) => filler(`early-${n}`, `At the start, ${n}.`)),
  ...Array.from({ length: 10 }, (_, n) => filler(`above-${n}`, `Before it, ${n}.`)),
  place.block,
  ...Array.from({ length: 34 }, (_, n) => filler(`below-${n}`, `After it, ${n}.`)),
];

export const pageOf = (blocks: readonly Block[]): string =>
  leafPage("The week", blocks.map(({ html }) => html).join("\n"));

const DEEP = `() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; }`;
/** The boxes that take words. A diff's lines are editable only for the caret to walk. */
const WORDS =
  "leaf-text, textarea, input:not([type=radio], [type=checkbox], [type=range], [type=button], [type=submit], [type=hidden]), [contenteditable][role=textbox]";

/** Every keydown the page saw, whether it was typed into a box, and whether the page
 *  stopped it, as a key that ran a command does. */
const KEYS = `(() => {
  const seen = (window.lfPairKeys ??= []);
  const deep = ${DEEP};
  const box = (at) => at?.matches?.("${WORDS}") ?? false;
  addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const record = { key: event.key, box: box(deep()), stopped: false };
    seen.push(record);
    setTimeout(() => { record.stopped = event.defaultPrevented; });
  }, true);
  addEventListener("pointerdown", (event) => {
    if (event.isTrusted && event.composedPath().some(box)) window.lfPairPressed = true;
  }, true);
})();`;

/** Forgets the keys and presses so far. */
export const untouched = (page: Page): Promise<void> =>
  page.evaluate("void (window.lfPairKeys.length = 0, window.lfPairPressed = false)");
/** Whether the caret is in a box, and what keys and presses a box has had since. */
const CARET = `({
  in: (${DEEP})()?.matches("${WORDS}") ?? false,
  keys: window.lfPairKeys.filter(({ box }) => box).map(({ key }) => key).join(" "),
  pressed: window.lfPairPressed,
})`;

/** Waits until an opening has put the caret in a box, with no press or key in it. */
export const caretGiven = (page: Page): Promise<void> =>
  expect
    .poll(() => page.evaluate(CARET))
    .toEqual({ in: true, keys: "", pressed: false });

const FIELDS = `(() => {
  const deep = ${DEEP};
  const held = deep();
  const found = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) walk(node.shadowRoot);
      if (!node.matches("${WORDS}")) continue;
      const value = node.value ?? node.innerText ?? "";
      if (!value.trim() && node !== held) continue;
      const near = node.closest("[id]") ?? node.getRootNode().host?.closest("[id]");
      const at = [node.localName, node.getAttribute("name") ?? "", near?.id ?? ""].join(" ");
      let draft;
      for (let up = node; up && !draft; up = up.parentElement ?? up.getRootNode().host)
        draft = up.getAttribute("data-lf-draft") ?? (up.localName === "lf-draft" && "widget:edit:" + up.id);
      const shown = node.checkVisibility({ visibilityProperty: true }) && node.getClientRects().length > 0;
      found.push({ at: at + (shown ? "" : " (hidden)"), box: draft || at, value, focused: node === held });
    }
  };
  walk(document);
  return found;
})()`;

const SETTINGS = `((block) => {
  const found = [];
  const alike = new Map();
  const walk = (root, holders) => {
    for (const node of root.querySelectorAll("*")) {
      const ids = [...holders];
      for (let at = node; at; at = at.parentElement) if (at.id) ids.push(at.id);
      if (node.shadowRoot) walk(node.shadowRoot, ids);
      if (!ids.includes(block) || node.matches("${WORDS}")) continue;
      if (!node.matches("input, select, [aria-checked], [aria-pressed], [aria-valuenow], [aria-selected]")) continue;
      const picks = node.matches("[type=radio], [type=checkbox]");
      const name = node.getAttribute("name") ?? "";
      const near = node.closest("[id]") ?? node.getRootNode().host?.closest("[id]");
      const kind = [node.localName, node.getAttribute("role"), name, picks && node.value, near?.id].filter(Boolean).join(" ");
      const nth = (alike.get(kind) ?? 0) + 1;
      alike.set(kind, nth);
      const value = picks ? node.checked : node.value || ["aria-checked", "aria-pressed", "aria-valuenow", "aria-selected"].map((set) => node.getAttribute(set)).find((set) => set !== null);
      found.push({ at: kind + (nth > 1 ? " " + nth : ""), within: [...ids, name], value: String(value) });
    }
  };
  walk(document, []);
  return found;
})`;

const settingsOf = (page: Page, block: string): Promise<Setting[]> =>
  page.evaluate(`${SETTINGS}(${JSON.stringify(block)})`);

/** The tops of the block and the lines beside it, which are what the person was
 *  reading, of those the window shows. */
const readingOf = (page: Page, block: string): Promise<Record<string, number>> =>
  page.evaluate(
    (ids) =>
      Object.fromEntries(
        ids.flatMap((id) => {
          const box = document.getElementById(id)?.getBoundingClientRect();
          return box && box.bottom > 0 && box.top < innerHeight
            ? [[id, Math.round(box.top)]]
            : [];
        }),
      ),
    [...BESIDE, block],
  );

/** How far the page moved. A block that changes moves what is above it or below it, so
 *  whichever of what the window showed moved least is where Leaf kept the reader. */
const movedOf = (
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
): number | null =>
  Object.entries(before)
    .flatMap(([id, top]) => (id in after ? [after[id]! - top] : []))
    .sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? null;

/** Where the box or control they are in stands, and whether it is in Leaf's panel. Null
 *  where they hold none, or no longer the one that was marked. Someone who isn't typing,
 *  but stands in a comment box or a card, is `about` the block that it is on. With the
 *  keyboard nowhere, they hold what they point at in that block. */
const boxOf = (
  page: Page,
  mark: boolean,
  about: string | null,
): Promise<{ readonly top: number; readonly panel: boolean } | null> =>
  page.evaluate(
    ([mark, about]) => {
      const win = window as { lfPairBox?: Element };
      let at = document.activeElement;
      if (about && at?.closest(".lf-anchored-comment-box, .lf-margin-preview"))
        at = document.getElementById(about);
      if (about && at === document.body)
        at =
          [...document.querySelectorAll(":hover")]
            .filter((node) => node.id && node.closest(`#${about} *`))
            .at(-1) ?? at;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      if (mark && at && at !== document.body) win.lfPairBox = at;
      const node = win.lfPairBox?.isConnected
        ? win.lfPairBox
        : about && !mark
          ? null
          : at;
      if (!node || node === document.body || !node.getClientRects().length) return null;
      let panel = false;
      for (
        let up: Element | null = node;
        up;
        up = (up.getRootNode() as ShadowRoot).host
      )
        panel ||= up.closest(".lf-floating-panel") !== null;
      return { top: Math.round(node.getBoundingClientRect().top), panel };
    },
    [mark, about] as const,
  );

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

/** Whether the page's server answers it, which it doesn't while it is down or refuses the
 *  page's key. What the page sent is in the log once this is true. */
export async function reaches(page: Page): Promise<boolean> {
  const answer = await page.request
    .get(`${new URL(page.url()).origin}/api/state`)
    .catch(() => null);
  if (!answer?.ok()) return false;
  await roundTrip(page);
  await told(page);
  return true;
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
/** Longer than a version waits for a hand that has just left the pointer
 *  (`handsBusy` in browser/runtime/dom/user-inputs.ts), after which it lands. */
const HANDS = 2700;

/** Brings the place's block to the middle of the window. */
export async function goThere(page: Page, { block }: Place): Promise<void> {
  await page
    .locator(`#${block.id}`)
    .evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await rendered(page);
}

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
  if (place.only && place.only !== browser.browserType().name()) return null;
  if (!place.seed && arrival.fits && !arrival.fits(place, place.subject ?? {}))
    return null;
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
  await goThere(page, place);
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
  if (arrival.first) {
    await arrival.first(rig);
    await goThere(page, place);
  }
  await place.first?.(rig);
  await place.enter(rig);
  const typing = place.types !== false;
  const type = (text: string, standing: boolean) =>
    place.type?.(rig, text, standing) ?? page.keyboard.type(text, { delay: 25 });
  if (typing && words === "begun") await type(BEFORE, true);
  const busy = place.pressed || (typing && words === "begun");
  await page.waitForTimeout(busy ? REST : HANDS);
  const stood = await readingOf(page, place.block.id);
  const about = typing ? null : place.block.id;
  const box = await boxOf(page, true, about);
  const had = (await page.evaluate(FIELDS)) as Field[];
  const set = await settingsOf(page, place.block.id);
  const since = Math.max(0, ...(await served.readEvents()).map(({ seq }) => seq));
  const landed = await arrival.land(rig);
  if (landed === null) {
    takeBrowserErrors(page);
    return null;
  }
  const theirs = new Set(landed ?? []);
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
  const stands = await readingOf(page, place.block.id);
  const boxStands = box && (await boxOf(page, false, about));
  await picture(rig, arrival, "landed");
  const shows = await shownOf(page, served);
  let left = await settingsOf(page, place.block.id);
  for (const id of (await arrival.next?.(rig)) ?? []) theirs.add(id);
  await place.landed?.(rig);

  const written = (text: string) => (place.lowercases ? text.toLowerCase() : text);
  const typed = written(BEFORE + AFTER);
  const rest = words === "begun" ? written(AFTER) : typed;
  let ran = "";
  let astray = "";
  if (typing) {
    await page.evaluate(
      () =>
        void ((window as unknown as { lfPairKeys: unknown[] }).lfPairKeys.length = 0),
    );
    await type(rest, false);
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
    if (!arrival.next) left = await settingsOf(page, place.block.id);
  }
  const wrong = (await place.then?.(rig)) ?? [];
  await page.waitForTimeout(REST);
  if (arrival.after) {
    await arrival.after(rig);
    await page.waitForTimeout(REST);
  }

  // What someone who wasn't typing did has to reach the log, unless the version took away
  // what they did it to, or the server refuses the page.
  const mine = async () =>
    (await served.readEvents()).some(
      (event) => event.seq > since && event.author === "user" && place.own!(event),
    );
  if (
    !typing &&
    place.own &&
    (await page.locator(`#${place.block.id}`).count()) &&
    (await reaches(page))
  )
    await expect
      .poll(mine, { timeout: SETTLES })
      .toBe(true)
      .catch(() => wrong.push("nothing they did is in the log"));

  await picture(rig, arrival, "ended");

  const fields = (await page.evaluate(FIELDS)) as Field[];
  const kept = Object.entries(await draftsOf(page).catch(() => ({}))).flatMap(
    ([box, { text }]) => (text ? [{ box, value: text, focused: false }] : []),
  );
  const drafts = kept.map(({ value }) => value);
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
  // Words the arrival put in the same box may stand among theirs, and words it sent for
  // them or took back are in the log.
  const arrived = log.filter(({ id }) => theirs.has(String(id)));
  const sent = arrived.map(said);
  const undone = new Set(arrived.map((event) => event["undoes"]));
  const logs = [...sent, ...log.filter(({ id }) => id && undone.has(id)).map(said)];
  const wanted = sent.some((text) => text.includes(BEFORE)) ? written(AFTER) : typed;
  const holds = (text: string) =>
    typing &&
    rig.brought
      .reduce((left, each) => left.replace(each, ""), text)
      .replace(/\s+/g, " ")
      .includes(wanted);
  const everywhere = [
    ...fields.map(({ value }) => value),
    ...drafts,
    ...made.map(said),
    ...((await place.stored?.(rig)) ?? []),
  ];
  // A thread's id is new in each play.
  const named = (box: string) =>
    (["thread", "message"] as const).reduce(
      (name, key) => (subject[key] ? name.replace(subject[key], key) : name),
      box,
    );
  const began = typing ? had.find(({ focused }) => focused)?.box : undefined;
  const elsewhere = !typing
    ? []
    : [...fields, ...kept].flatMap(({ box, value, focused }) =>
        box !== began &&
        (focused || [BEFORE, rest].some((text) => value.includes(written(text).trim())))
          ? [named(box)]
          : [],
      );
  const invented = made.filter(
    (event) =>
      !place.own?.(event) &&
      !said(event).includes(typing ? rest.trim().slice(0, 12) : "\0"),
  );
  const sets = arrival.sets?.(subject) ?? [];
  const changed = set.flatMap(({ at, within, value }) => {
    const now = left.find((each) => each.at === at)?.value;
    return now === undefined || now === value || within.some((id) => sets.includes(id))
      ? []
      : [`${at}: ${value} became ${now}`];
  });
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
  const saved = verdict === "kept" ? await place.leave?.(rig) : undefined;
  if (saved) {
    const told = [saved.text, ...(saved.left ?? [])];
    const lost = rig.brought.filter(
      (text) => !told.some((each) => each.includes(text)),
    );
    if (!holds(saved.text)) lost.unshift(wanted);
    notes.push(...lost.map((text) => `error: saved without ${JSON.stringify(text)}`));
  }
  // An outage or a refused save logs failed requests, which the harness would hold
  // against the test.
  await page.close();
  takeBrowserErrors(page);
  const lines = (text: string) =>
    text
      .replace(BEFORE, "\n")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const now = [
    ...everywhere.flatMap((text) => [text, text.replace(wanted, "")]),
    ...logs,
  ];
  const dropped = [
    ...had.flatMap(({ value, focused }) =>
      focused && !["kept", "left"].includes(verdict) ? [] : lines(value),
    ),
    ...rig.brought,
  ].filter((line) => !now.some((text) => text.includes(line)));
  const times = (text: string, line: string) => text.split(line).length - 1;
  const doubled = [
    ...new Set([BEFORE, ...had.flatMap(({ value }) => lines(value))]),
  ].filter((line) => {
    const most = Math.max(1, ...had.map(({ value }) => times(value, line)));
    return [...everywhere, saved?.text ?? ""].some((text) => times(text, line) > most);
  });
  return {
    place: place.name,
    arrival: arrival.name,
    words,
    engine: browser.browserType().name(),
    box: began === undefined ? null : named(began),
    elsewhere: [...new Set(elsewhere)],
    verdict,
    ran,
    astray,
    invented: invented.map(reads),
    changed: typing ? [...changed, ...wrong] : changed,
    dropped,
    doubled,
    moved: box && boxStands ? boxStands.top - box.top : null,
    line: boxStands && !box?.panel ? null : movedOf(stood, stands),
    shows,
    fields,
    drafts,
    logged: made.map(reads),
    notes: [...notes, ...wrong],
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

/** The height of a line, the most that an arrival may move what they are looking at. */
const LINE = 24;

/** Whether the page still showed an older version, which waits while they write. */
export function waited({ shows }: Outcome): boolean {
  const [shown, newest] = shows.split(" of ").map(Number);
  return shown! < newest!;
}

/** What an outcome breaks, in the table's words. */
export function faults(outcome: Outcome): string[] {
  return [
    ...(["split", "lost", "broken"].includes(outcome.verdict) ? [outcome.verdict] : []),
    ...outcome.elsewhere.map((box) => `in another box, ${box}`),
    ...(outcome.ran ? [`ran ${JSON.stringify(outcome.ran)}`] : []),
    ...(outcome.invented.length ? [`logged ${outcome.invented.join("; ")}`] : []),
    ...outcome.changed.map((each) => `changed ${each}`),
    ...(outcome.dropped.length ? [`dropped ${JSON.stringify(outcome.dropped)}`] : []),
    ...(outcome.doubled.length && !outcome.joined
      ? [`doubled ${JSON.stringify(outcome.doubled)}`]
      : []),
    ...(Math.abs(outcome.moved ?? 0) > LINE ? [`moved ${outcome.moved}px`] : []),
    ...(Math.abs(outcome.line ?? 0) > LINE ? [`moved the page ${outcome.line}px`] : []),
    ...outcome.notes.filter((note) => note.startsWith("error")),
  ];
}
