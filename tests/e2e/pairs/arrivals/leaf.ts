/** What Leaf itself does, and its server, its connection and the browser round it. */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Page, Route } from "playwright/test";
import { startServer } from "../../harness/serve.ts";
import { openPage, resized, told, waitUntilReady } from "../../harness/waits.ts";
import type { Arrival, Place, Rig } from "../matrix.ts";

/** Servers an arrival started, for the spec to stop. */
export const RESTARTED: (() => Promise<void>)[] = [];

/** Something the page has to read, which has nothing to do with where they are. */
const news = ({ served }: Rig) =>
  void served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Codex",
    session: "playwright-summary",
    revision: 1,
    text: "The weather looks fine.",
    anchor: { element: "below-13" },
  });

async function back({ served, env, page }: Rig) {
  const next = await startServer(
    served.pageDir,
    env,
    "temporary",
    Number(new URL(served.baseUrl).port),
  );
  RESTARTED.push(next.stop);
  // A machine keeps its access key over a restart, while the harness gives each server its
  // own, so the page's browser takes the new one.
  await page.request.get(next.baseUrl);
}

const handsFree = (place: Place) => !place.pressed;

/** Has the server answer as a newer Leaf would until the page has asked for that Leaf's
 *  document. The page then reloads, at once or when they are done. */
async function updated(rig: Rig): Promise<void> {
  const { page } = rig;
  let answers = true;
  const probed = Promise.withResolvers<void>();
  const handler = async (route: Route) => {
    const url = route.request().url();
    if (!answers || url.includes("/api/news")) return route.fallback();
    try {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
      });
      if (url.endsWith("/registry.json")) {
        answers = false;
        probed.resolve();
      }
    } catch {
      await route.abort("failed").catch(() => {});
    }
  };
  await page.route("**/api/**", handler);
  await page.route("**/registry.json", handler);
  // It waits 2.5 s after their last input (`handsBusy`), and longer where they type.
  const reloads = page.waitForNavigation({ timeout: 6000 }).catch(() => null);
  news(rig);
  await probed.promise;
  await reloads;
  // A page with an upload under way isn't ready until that ends, which waits for this.
  await Promise.race([waitUntilReady(page), delay(15_000)]);
}

const visibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => value,
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => value === "hidden",
    });
    if (value === "hidden") dispatchEvent(new Event("blur"));
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    if (value === "visible") dispatchEvent(new Event("focus"));
  }, state);

async function refused(rig: Rig) {
  await rig.page.context().clearCookies();
  news(rig);
  await rig.page.waitForTimeout(1500);
}

export const LEAF: readonly Arrival[] = [
  { name: "nothing", from: "nobody", land: async () => {} },
  {
    name: "signal lost and back",
    from: "leaf",
    async land({ page }) {
      await page.context().setOffline(true);
      await page.waitForTimeout(1500);
      await page.context().setOffline(false);
    },
  },
  {
    name: "server restarts",
    from: "leaf",
    async land(rig) {
      await rig.served.stop();
      await rig.page.waitForTimeout(1500);
      await back(rig);
    },
  },
  {
    name: "server gone, back later",
    from: "leaf",
    silent: true,
    async land({ served, page }) {
      await served.stop();
      await page.waitForTimeout(1500);
    },
    async after(rig) {
      await back(rig);
      await told(rig.page);
    },
  },
  {
    name: "server slow",
    from: "leaf",
    silent: true,
    async land(rig) {
      const slow = async (route: Route) => {
        await delay(1500);
        await route.fallback().catch(() => {});
      };
      await rig.page.route("**/api/state*", slow);
      await rig.page.route("**/api/event*", slow);
      news(rig);
    },
    after: ({ page }) => told(page),
  },
  {
    name: "Leaf updates",
    from: "leaf",
    // A page that owes a reload takes in no state until it has reloaded.
    silent: true,
    land: updated,
    async after({ page }) {
      await page.waitForTimeout(1000);
      await waitUntilReady(page);
    },
  },
  {
    name: "tab hidden and shown",
    from: "nobody",
    fits: handsFree,
    async land({ page }) {
      await visibility(page, "hidden");
      await page.waitForTimeout(1000);
      await visibility(page, "visible");
    },
  },
  {
    name: "window narrowed and back",
    from: "nobody",
    fits: handsFree,
    async land({ page }) {
      const { width, height } = page.viewportSize()!;
      await resized(page, 390, height);
      await page.waitForTimeout(500);
      await resized(page, width, height);
    },
  },
  {
    name: "colours change",
    from: "nobody",
    land: ({ page }) => page.emulateMedia({ colorScheme: "dark" }),
  },
  {
    name: "they reload",
    from: "nobody",
    fits: handsFree,
    async land({ page }) {
      await page.reload();
      await waitUntilReady(page);
    },
  },
  {
    name: "saves a broken file",
    from: "agent",
    async land({ served }) {
      const file = path.join(served.pageDir, "index.html");
      const html = fs.readFileSync(file, "utf8");
      fs.writeFileSync(
        file,
        html.replace("</main>", '<p id="title">Twice.</p></main>'),
      );
    },
  },
  { name: "key refused", from: "leaf", silent: true, land: refused },
  {
    name: "key refused, opened again",
    from: "leaf",
    silent: true,
    // A page opened afresh starts with no search and no gesture.
    fits: (place) => place.types !== false && !place.name.startsWith("search"),
    land: refused,
    async after({ page, served }) {
      await openPage(page, served.baseUrl);
    },
  },
];
