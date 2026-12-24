/** Shared server-outage, localStorage, and cross-engine scenario runners for kept-words. */
import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright/test";
import { writeField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture, startServer } from "../../harness/serve.ts";
import { openPage, roundTrip } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import {
  BOX,
  composeWith,
  expectPanelSays,
  heardDraft,
  NOTED_PAGE,
  pageComment,
  press,
  restarting,
  storedDraftText,
  withContext,
} from "./helpers.ts";

interface SilentWindow extends Window {
  fallsSilent?: () => Promise<unknown>;
}

export const FIRST = "About the first passage.";
export const SECOND = "Then a second thought.";
export const NOT_SENT = "Not sent. Kept as a draft";
export const SEND = "ControlOrMeta+Enter";
export const UNHEARD =
  'addEventListener("pagehide", (e) => e.stopImmediatePropagation(), true);';
const ENDED =
  'for (const [t, k] of [[window, "pagehide"], [document, "visibilitychange"]]) t.addEventListener(k, (e) => e.stopImmediatePropagation(), true);';

const choice = (name: string, ...opts: string[]) =>
  `<lf-group id="${name}-q" label="${name[0]!.toUpperCase()}${name.slice(1)}?"><lf-options id="${name}">` +
  opts.map((o) => `<lf-option id="${o.toLowerCase()}">${o}</lf-option>`).join("") +
  "</lf-options></lf-group>";

export const TRIP_PAGE = leafPage(
  "Trip",
  `<h1>Trip</h1>${choice("when", "June", "July")}${choice("where", "North", "South")}${choice("how", "Train", "Car")}`,
);

export type Served = Awaited<ReturnType<ServeFixture>>;
export interface OutageSession {
  readonly served: Served;
  readonly user: BrowserContext;
  readonly port: number;
  baseUrl(): string;
  outage<T>(pages: readonly Page[], body: () => Promise<T>): Promise<T>;
  reopen(targetUrl?: string): Promise<Page>;
}

export async function withOutage<T>(
  browser: Browser,
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
  html: string,
  fn: (session: OutageSession) => Promise<T>,
): Promise<T> {
  const served = await serve(html);
  const port = Number(new URL(served.baseUrl).port);
  const extras: { stop(): Promise<void> }[] = [];
  let base = served.baseUrl;
  let stopNow = () => served.stop();

  try {
    return await withContext(browser, async (user) => {
      const outage = async <R>(pages: readonly Page[], body: () => Promise<R>) => {
        for (const page of pages) {
          await page.evaluate(() => {
            const orig = window.fetch.bind(window);
            const asked = new Set<Promise<Response>>();
            window.fetch = (...req: Parameters<typeof fetch>) => {
              const res = orig(...req);
              asked.add(res);
              const done = () => asked.delete(res);
              res.then(done, done);
              return res;
            };
            (window as SilentWindow).fallsSilent = () => {
              window.fetch = () => Promise.reject(new TypeError("gone"));
              return Promise.allSettled(asked);
            };
          });
        }
        await stopNow();
        try {
          return await body();
        } finally {
          for (const page of pages) {
            if (!page.isClosed()) {
              await page
                .evaluate(() => (window as SilentWindow).fallsSilent?.())
                .catch(() => {});
              await page.close();
            }
            takeBrowserErrors(page);
          }
          const next = await startServer(served.pageDir, env, "temporary", port);
          extras.push(next);
          base = next.baseUrl;
          stopNow = next.stop;
        }
      };
      const reopen = async (target = served.url) => {
        const next = new URL(target);
        const token = new URL(base).searchParams.get("t");
        if (token !== null) next.searchParams.set("t", token);
        return openPage(await user.newPage(), next.href);
      };
      return await fn({ served, user, port, baseUrl: () => base, outage, reopen });
    });
  } finally {
    for (const s of extras.reverse()) await s.stop();
  }
}

export const unanswered = (page: Page, count = 1) =>
  page.waitForFunction(
    (n: number) =>
      Object.keys(localStorage).filter((k) => k.includes("lf-unsent:")).length === n,
    count,
  );
export const nothingKept = (page: Page) => unanswered(page, 0);

export function unlinkDrafts(pageDir: string) {
  for (const name of fs.readdirSync(pageDir)) {
    if (/^drafts(?:@\d+)?\.json$/.test(name)) fs.unlinkSync(path.join(pageDir, name));
  }
}

export async function pick(page: Page, option: string) {
  await page.locator(`#${option}`).click();
  await expect(page.locator(`#${option}`)).toHaveAttribute("selected", "");
}

export async function leftBehind(
  context: BrowserContext,
  port: number,
  words: string,
  count = 1,
) {
  const watcher = await context.newPage();
  await watcher.route("**/*", (route) => route.fulfill({ body: "" }));
  await watcher.goto(`http://127.0.0.1:${port}/`);
  const handle = await watcher.waitForFunction(
    ([needle, n]: readonly [string, number]) =>
      Object.entries(localStorage)
        .filter(([k, v]) => k.includes("lf-unsent-acts") && v.includes(needle))
        .map(([, v]) => JSON.parse(v) as unknown[])
        .find((acts) => acts.length === n),
    [words, count] as const,
  );
  const kept = (await handle.jsonValue()) as { readonly attempt: string }[];
  await handle.dispose();
  await watcher.close();
  return kept;
}

export const actsOf = async (served: Served) =>
  (await served.readEvents())
    .filter((e) => e.kind === "action" || e.kind === "undo")
    .map((e) => e.kind);

export const runEndedPendingThread = (
  browser: Browser,
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
) =>
  withOutage(
    browser,
    serve,
    env,
    NOTED_PAGE,
    async ({ served, user, outage, reopen }) => {
      const page = await user.newPage();
      await page.addInitScript(ENDED);
      await openPage(page, served.url);
      const pendingUrl = await outage([page], async () => {
        await composeWith(page, "#p1", FIRST);
        await page.keyboard.press(SEND);
        await page.waitForURL("**thread=pending*");
        await unanswered(page);
        return page.url();
      });
      const reopened = await reopen(pendingUrl);
      await expectPanelSays(reopened, NOT_SENT);
      await nothingKept(reopened);
      await restarting(reopened, () => reopened.reload());
      await press(reopened, "g", "i");
      await expect(reopened.locator(BOX)).toHaveJSProperty("value", FIRST);
      await expect(reopened.locator(".lf-live")).not.toContainText("no such thread");
      await expect(reopened.locator(".lf-live")).not.toContainText(NOT_SENT);
    },
  );

export async function runBackgroundDrop(browser: Browser, serve: ServeFixture) {
  const served = await serve(NOTED_PAGE);
  await withContext(browser, async (user) => {
    const page = await user.newPage();
    await page.addInitScript(UNHEARD);
    await openPage(page, served.url);
    await writeField(await pageComment(page), FIRST);
    expect(await storedDraftText(page, "general")).toBe(FIRST);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await page.close();
    unlinkDrafts(served.pageDir);
    const reopened = await openPage(await user.newPage(), served.url);
    await heardDraft(reopened, "general", FIRST);
    expect(await storedDraftText(reopened, "general")).toBe(FIRST);
    await nothingKept(reopened);
  });
}

export const runUnsentPickOutage = (
  browser: Browser,
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
) =>
  withOutage(
    browser,
    serve,
    env,
    TRIP_PAGE,
    async ({ served, user, port, outage, reopen }) => {
      const page = await openPage(await user.newPage(), served.url);
      await outage([page], () => pick(page, "north"));
      await leftBehind(user, port, "North");
      const reopened = await reopen();
      await expectPanelSays(reopened, "Not sent: Chose “North”");
      await expect(reopened.locator("#north")).not.toHaveAttribute("selected", "");
      expect(await actsOf(served)).toEqual([]);
      await pick(reopened, "north");
      await expectPanelSays(reopened, "Not sent", false);
      await roundTrip(reopened);
      expect(await actsOf(served)).toEqual(["action"]);
      await restarting(reopened, () => reopened.reload());
      await roundTrip(reopened);
      await expect(reopened.locator(".lf-live")).not.toContainText("Not sent");
    },
  );
