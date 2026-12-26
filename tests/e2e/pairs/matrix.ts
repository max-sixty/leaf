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
  /** The one engine that can play this, where the others can't. */
  readonly only?: "chromium" | "firefox" | "webkit";
  /** Whether the person types here. A drag or an open menu says false and brings `then`. */
  readonly types?: boolean;
  /** Puts events or data on the page before it opens, and names what arrivals act on. */
  readonly seed?: (served: ServedPage) => Promise<Subject>;
  readonly subject?: Subject;
  /** Puts the person there, in an empty box. */
  enter(rig: Rig): Promise<void>;
  /** Types `words` some other way than key by key. `standing` leaves them unfinished, as
   *  they are when the arrival lands. */
  type?(rig: Rig, words: string, standing: boolean): Promise<void>;
  /** Ends what had to wait for the arrival, before they type on. */
  landed?(rig: Rig): Promise<void>;
  /** What someone who wasn't typing does once the arrival has landed, or what else stands
   *  after the typing, saying what went wrong. */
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
  /** Whether it is meant to set this, so that finding it changed is no fault. */
  readonly sets?: (value: Value, subject: Subject) => boolean;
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

/** What one control holds: a box's words, or whether an option, a box or a slider is set.
 *  `at` names it by its tag, name and nearest id, and its place among those alike. */
export interface Value {
  readonly at: string;
  readonly value: string;
  /** Whether it is a box of words, anywhere on the page. The rest are the block's. */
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
  /** What the arrival changed in the boxes and controls that it wasn't about. */
  readonly changed: readonly string[];
  /** Pixels that the box they are in moved on the screen. */
  readonly moved: number | null;
  /** Pixels that the line above the block moved, which Leaf may scroll to keep a box in
   *  the page where it is, and has no such reason to for one in its panel. */
  readonly line: number | null;
  readonly panel: boolean;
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

const VALUES = `((block) => {
  const deep = () => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; };
  const held = deep();
  const found = [];
  const alike = new Map();
  const WORDS = "leaf-text, textarea, input:not([type=radio], [type=checkbox], [type=range], [type=button]), [contenteditable]";
  const SET = "input, select, [aria-checked], [aria-pressed], [aria-valuenow], [aria-selected]";
  const walk = (root, inside) => {
    for (const node of root.querySelectorAll("*")) {
      const within = inside || node.closest("#" + block) !== null;
      if (node.shadowRoot) walk(node.shadowRoot, within);
      const words = node.matches(WORDS);
      if (!words && !(within && node.matches(SET))) continue;
      const near = node.closest("[id]") ?? node.getRootNode().host?.closest("[id]");
      const kind = [node.localName, node.getAttribute("role") ?? "", node.getAttribute("name") ?? "", near?.id ?? ""].join(" ").replace(/ +/g, " ").trim();
      const nth = (alike.get(kind) ?? 0) + 1;
      alike.set(kind, nth);
      const value = words
        ? (node.value ?? node.innerText ?? "")
        : String(node.matches("[type=radio], [type=checkbox]") ? node.checked : (node.value || ["aria-checked", "aria-pressed", "aria-valuenow", "aria-selected"].map((name) => node.getAttribute(name)).find((set) => set !== null)));
      found.push({ at: kind + (nth > 1 ? " " + nth : ""), value, words, held: node === held });
    }
  };
  walk(document, false);
  return found;
})`;

const valuesOf = (page: Page, block: string): Promise<Value[]> =>
  page.evaluate(`${VALUES}(${JSON.stringify(block)})`);

/** What `after` no longer holds as `before` had it. Words also stand where another box or
 *  a draft has them, and a control that has gone took nothing they wrote with it. */
function changes(
  before: readonly Value[],
  after: readonly Value[],
  drafts: readonly string[],
): Value[] {
  const now = new Map(after.map((value) => [value.at, value.value]));
  const words = [...after.flatMap((v) => (v.words ? [v.value] : [])), ...drafts];
  return before
    .filter(({ at, value, words: written }) => {
      const stands = now.get(at);
      if (!written) return stands !== undefined && stands !== value;
      if (!value.trim()) return false;
      return stands ? !stands.includes(value) : !words.some((w) => w.includes(value));
    })
    .map((value) => ({
      ...value,
      value: `${JSON.stringify(value.value)} became ${JSON.stringify(now.get(value.at) ?? null)}`,
    }));
}

const topOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((at) => {
    const node = document.getElementById(at);
    return node && Math.round(node.getBoundingClientRect().top);
  }, id);

/** Where the box they are in stands, and whether it is in Leaf's panel. Null where they
 *  hold none, or no longer the one that was marked. */
const boxOf = (
  page: Page,
  mark: boolean,
): Promise<{ readonly top: number; readonly panel: boolean } | null> =>
  page.evaluate((mark) => {
    const win = window as { lfPairBox?: Element };
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (mark && at && at !== document.body) win.lfPairBox = at;
    const node = win.lfPairBox?.isConnected ? win.lfPairBox : at;
    if (!node || node === document.body || !node.getClientRects().length) return null;
    let panel = false;
    for (let up: Element | null = node; up; up = (up.getRootNode() as ShadowRoot).host)
      panel ||= up.closest(".lf-floating-panel") !== null;
    return { top: Math.round(node.getBoundingClientRect().top), panel };
  }, mark);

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
/** Longer than a version waits for a hand that has just left the pointer
 *  (`handsBusy` in browser/runtime/dom/user-inputs.ts), after which it lands. */
const HANDS = 2700;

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
  if (place.only && place.only !== browser.browserType().name()) return null;
  let blocks = blocksOf(place);
  const served = await serve(pageOf(blocks), {
    packages: ["ui", ...(place.packages ?? [])],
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
  const type = (text: string, standing: boolean) =>
    place.type?.(rig, text, standing) ?? page.keyboard.type(text, { delay: 25 });
  if (typing && words === "begun") await type(BEFORE, true);
  await page.waitForTimeout(typing && words === "empty" ? HANDS : REST);
  const stood = await topOf(page, READING);
  const boxStood = typing ? await boxOf(page, true) : null;
  const had = await valuesOf(page, place.block.id);
  const since = Math.max(0, ...(await served.readEvents()).map(({ seq }) => seq));
  const theirs = new Set((await arrival.land(rig)) ?? []);
  if (!arrival.silent) {
    await told(page).catch((error: unknown) =>
      notes.push(`never settled: ${String(error).slice(0, 160)}`),
    );
  }
  await page.waitForTimeout(REST);
  const stands = await topOf(page, READING);
  const boxStands = boxStood && (await boxOf(page, false));
  const shows = await shownOf(page, served);
  const landed = changes(
    had,
    await valuesOf(page, place.block.id),
    await draftsOf(page).catch(() => []),
  );

  await place.landed?.(rig);

  const typed = BEFORE + AFTER;
  const rest = words === "begun" ? AFTER : typed;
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
  }
  const wrong = (await place.then?.(rig)) ?? [];
  await page.waitForTimeout(REST);

  const fields = (await page.evaluate(FIELDS)) as Field[];
  const drafts = await draftsOf(page).catch(() => []);
  const made = (await served.readEvents()).filter(
    (event: LoggedEvent) =>
      event.seq > since &&
      event.author === "user" &&
      !["read", "seen"].includes(event.kind) &&
      !theirs.has(String(event.id)),
  ) as LoggedEvent[];
  const later = changes(had, await valuesOf(page, place.block.id), drafts);
  const changed = [...landed, ...later]
    .filter((value) => !arrival.sets?.(value, subject))
    .map(({ at, value }) => `changed ${at}: ${value}`);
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
    invented: invented.map(says),
    changed: [...new Set(typing ? [...changed, ...wrong] : changed)],
    moved: boxStood && boxStands ? boxStands.top - boxStood.top : null,
    line: stood === null || stands === null ? null : stands - stood,
    panel: boxStood?.panel ?? false,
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

/** The height of a line, the most that an arrival may move what they are reading. */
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
    ...(outcome.ran ? [`ran ${JSON.stringify(outcome.ran)}`] : []),
    ...(outcome.invented.length ? [`logged ${outcome.invented.join("; ")}`] : []),
    ...outcome.changed,
    ...(Math.abs(outcome.moved ?? 0) > LINE ? [`moved ${outcome.moved}px`] : []),
    ...(Math.abs(outcome.line ?? 0) > LINE && (outcome.panel || outcome.moved === null)
      ? [`moved the page ${outcome.line}px`]
      : []),
    ...outcome.notes.filter((note) => note.startsWith("error")),
  ];
}
