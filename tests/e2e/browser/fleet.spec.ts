/** `<lf-fleet>`'s sidebar over the machine's pages, which the test answers each news
 *  stream with as one `pages` event (`serving/news.py`). */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

interface Marks {
  readonly questions?: number;
  readonly unread?: number;
  readonly terminal?: boolean;
}

/** Pages one session holds, as the machine's listing gives them. */
function sessionPages(
  origin: string,
  marks: Readonly<Record<string, Marks>>,
): unknown[] {
  return Object.entries(marks).map(
    ([title, { questions = 0, unread = 0, terminal = false }], n) => {
      const key = String(n).repeat(32);
      return {
        page_key: key,
        url: `${origin}/api/samples/${key}/`,
        title,
        claim_session: "prose",
        session_name: "Campaign: prose",
        session_cwd: "/Users/max/workspace/aviary",
        agent: "Claude",
        activity: {
          presence: "here",
          state: terminal ? "running" : "waiting",
          reason: null,
          intervention: terminal ? "terminal" : null,
          detail: "",
          observed: "",
          observed_kind: null,
          counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
          ts: new Date().toISOString(),
          next_transition_at: null,
        },
        questions: Array.from({ length: questions }, (_, q) => ({
          id: `widget:q${q}`,
          kind: "widget",
          title: `q${q}`,
          target: `q${q}`,
          thread: null,
        })),
        threads: { open: unread, unread },
        unread_threads: Array.from({ length: unread }, (_, t) => ({
          id: `t${t}`,
          title: null,
          last_unread: `m${t}`,
        })),
      };
    },
  );
}

async function listPages(page: Page, pages: readonly unknown[]): Promise<void> {
  const listing = JSON.stringify({ reading: "fixture", pages });
  await page.route("**/api/news*", (route) =>
    route.request().url().includes("pages=1")
      ? route.fulfill({
          body: `event: pages\ndata: ${listing}\n\n`,
          contentType: "text/event-stream",
        })
      : route.continue(),
  );
  await page.route("**/api/samples/**", (route) =>
    route.fulfill({
      body: '<!doctype html><meta charset="utf-8">',
      contentType: "text/html",
    }),
  );
}

const boxes = (parts: Locator) =>
  parts.evaluateAll((all) =>
    all.map((part) => part.getBoundingClientRect().toJSON() as DOMRectReadOnly),
  );

test("a page's row holds its marks still as its menu button shows", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
    { packages: ["ui", "fleet"], reading: false },
  );
  const ends: Record<string, Marks> = {
    "Cut the film": { unread: 1 },
    "Fit the baffles": { unread: 1, questions: 1 },
    "Draft the minutes": { unread: 1, questions: 12, terminal: true },
    "Mount the poles, and say which of the ladders reaches them": {},
  };
  await listPages(page, sessionPages(new URL(served.url).origin, ends));
  await openPage(page, served.url);

  for (const title of Object.keys(ends)) {
    const row = page.locator('lf-fleet [data-lf-row="beneath"]', { hasText: title });
    const parts = row.locator(".lf-fleet-row-main > *");
    const more = row.getByRole("button", { name: `Details and actions for ${title}` });
    const stood = await boxes(parts);

    await row.hover();
    await expect(row.locator(".lf-fleet-more-slot")).toHaveCSS("opacity", "1");
    expect(await boxes(parts), title).toEqual(stood);
    const [button] = await boxes(more);
    for (const dot of await boxes(row.getByRole("img")))
      expect(dot.right, title).toBeLessThan(button?.left ?? 0);

    await more.click();
    const menu = page.getByRole("dialog", { name: `Details and actions for ${title}` });
    await expect(menu).toBeVisible();
    expect(await boxes(parts), title).toEqual(stood);
    await page.keyboard.press("Escape");
  }
});
