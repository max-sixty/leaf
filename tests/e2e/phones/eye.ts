/** What a page on a phone tells the script of itself, since nothing reads Safari on a
 *  simulated iPhone from outside without covering the page. Each page the script makes
 *  carries `watch`, which posts a reading as it changes, and each second besides: where
 *  the parts it is told to watch stand, the visible window, what has focus and where the
 *  last finger landed. Boxes are in the page's own points. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type Box = readonly [left: number, top: number, right: number, bottom: number];

/** The last of `n` touches, and which parts lay under it. */
interface Touch {
  readonly n: number;
  readonly x: number;
  readonly y: number;
  readonly on: readonly string[];
}

export interface Reading {
  readonly page: string;
  /** When it was read, and since when it had stood so, by the phone's clock. */
  readonly at: number;
  readonly since: number;
  readonly boxes: Readonly<Record<string, Box>>;
  readonly text: Readonly<Record<string, string>>;
  readonly focus: string | null;
  readonly scrolled: number;
  readonly zoom: number;
  readonly window: Box;
  readonly touch: Touch;
  readonly picked: string;
  readonly faults: readonly string[];
}

interface Told {
  readonly to: string;
  readonly page: string;
  readonly parts: Readonly<Record<string, string>>;
}

function watch({ to, page, parts }: Told): void {
  const faults: string[] = [];
  let touch: Touch = { n: 0, x: 0, y: 0, on: [] };
  let last = "";
  let since = 0;
  let told = 0;
  const anew = () => (last = "");
  addEventListener("pageshow", anew);
  document.addEventListener("visibilitychange", anew);
  addEventListener("error", (event) => faults.push(event.message));
  addEventListener("unhandledrejection", (event) => faults.push(String(event.reason)));
  addEventListener(
    "pointerdown",
    (event) => {
      const under = event.composedPath().filter((node) => node instanceof Element);
      const on = Object.keys(parts).filter((name) =>
        under.some((node) => node.matches(parts[name]!)),
      );
      touch = { n: touch.n + 1, x: event.clientX, y: event.clientY, on };
      // A press can leave the page before the next reading.
      tell({ keepalive: true });
    },
    true,
  );
  const shown = (selector: string) =>
    [...document.querySelectorAll(selector)].find((found) =>
      found.checkVisibility({ visibilityProperty: true }),
    );
  const read = () => {
    const seen = visualViewport!;
    const boxes: Record<string, Box> = {};
    const text: Record<string, string> = {};
    let focus: string | null = null;
    for (const [name, selector] of Object.entries(parts)) {
      const found = shown(selector);
      if (!found) continue;
      const { left, top, right, bottom } = found.getBoundingClientRect();
      boxes[name] = [left, top, right, bottom];
      const { value } = found as HTMLInputElement;
      text[name] = (value || found.textContent!).slice(0, 500);
      if (found.matches(":focus-within")) focus = name;
    }
    const top = seen.pageTop - scrollY;
    return {
      page,
      boxes,
      text,
      focus,
      scrolled: scrollY,
      zoom: seen.scale,
      window: [seen.offsetLeft, top, seen.offsetLeft + seen.width, top + seen.height],
      touch,
      picked: String(getSelection()),
      faults,
    };
  };
  const tell = (how?: RequestInit) => {
    const reading = read();
    const now = JSON.stringify(reading);
    const at = Date.now();
    if (now !== last) since = at;
    else if (at - told < 1_000) return;
    last = now;
    told = at;
    const body = JSON.stringify({ ...reading, at, since });
    fetch(to, { method: "POST", mode: "no-cors", body, ...how }).catch(() => {});
  };
  // Ten times a second, so that reading costs the page none of the frames it is judged by.
  setInterval(() => tell(), 100);
}

export interface Eye {
  readonly port: number;
  /** Start a job, and hear only the pages it makes. An earlier job's stay open in their
   *  tabs and go on telling of themselves, under the same names. */
  begin(): void;
  /** The script that a page we call `page` carries to be read. */
  script(page: string, parts: Readonly<Record<string, string>>): string;
  /** The newest reading of `page`. */
  now(page: string): Reading | undefined;
  /** The first reading of `page` later than `after` that `answers`. Fails where the phone
   *  tells of none for a minute. */
  until(
    page: string,
    answers: (reading: Reading) => boolean,
    after?: number,
  ): Promise<Reading>;
  /** The last hundred changes any page told of. */
  recent(): readonly Reading[];
  /** Drop what pages have told, so that the next reading is of a page now shown. */
  forget(): void;
  close(): void;
}

const PATIENCE_MS = 60_000;

export async function openEye(): Promise<Eye> {
  let job = 0;
  const newest = new Map<string, Reading>();
  const recent: Reading[] = [];
  const waiting = new Set<() => void>();
  const server = http.createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== `/${job}`) {
      response.end();
      return;
    }
    let said = "";
    for await (const part of request) said += String(part);
    response.end();
    const reading = JSON.parse(said) as Reading;
    if (reading.at < (newest.get(reading.page)?.at ?? 0)) return;
    newest.set(reading.page, reading);
    if (reading.at === reading.since) recent.splice(0, recent.push(reading) - 100);
    for (const check of waiting) check();
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    begin: () => {
      job += 1;
      newest.clear();
      recent.length = 0;
    },
    script: (page, parts) =>
      `<script>(${watch.toString()})(${JSON.stringify({ to: `http://127.0.0.1:${port}/${job}`, page, parts })})</script>`,
    now: (page) => newest.get(page),
    until: (page, answers, after = 0) =>
      new Promise((resolve, reject) => {
        const check = () => {
          const reading = newest.get(page);
          if (!reading || reading.at <= after || !answers(reading)) return;
          waiting.delete(check);
          clearTimeout(late);
          resolve(reading);
        };
        const late = setTimeout(() => {
          waiting.delete(check);
          reject(new Error(`“${page}” told nothing the script waited for in a minute`));
        }, PATIENCE_MS);
        waiting.add(check);
        check();
      }),
    recent: () => recent,
    forget: () => newest.clear(),
    close: () => void server.close(),
  };
}
