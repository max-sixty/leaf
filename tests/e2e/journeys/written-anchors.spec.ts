/** An anchor written outside the browser lands on its passage: those in the log an
 *  example ships with it, and those `leaf thread create --quote` captures from the file. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { openPanelThread } from "../harness/actions.ts";
import { readExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import { runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { evaluateProbe, openPage, panelSettled, told } from "../harness/waits.ts";

interface PageState {
  readonly threads: readonly {
    readonly id: string;
    readonly resolved: unknown;
    readonly anchor: { readonly element: string; readonly quote?: string } | null;
  }[];
  readonly elements: readonly {
    readonly thread: string | null;
    readonly id: string | null;
    readonly tag: string;
  }[];
}

const SEEDED = ["examples", "examples/developer", "tests/fixtures/pages"].flatMap(
  (dir) =>
    fs
      .readdirSync(path.join(REPO_ROOT, dir))
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => path.join(REPO_ROOT, dir, name)),
);

/** What the page marks as commented on, less its space, since a quote spans blocks that
 *  the page parts with none. */
const marked = (page: Page) =>
  page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join("").replace(/\s/g, ""),
  );
const unspaced = (words: string) => words.replace(/\s/g, "");

test.describe("shipped logs", () => {
  // Some of these pages draw their own pictures after the first paint, which moves what
  // follows them. The moves are the page's, and this reads where anchors land.
  test.use({ watchShifts: false });

  for (const log of SEEDED) {
    const stem = path.basename(log, ".jsonl");
    test(`the log ${stem} ships lands on its page`, async ({
      isolatedSession,
      page,
      serve,
    }) => {
      const served = await serve.authored(log.replace(/\.jsonl$/, ".html"));
      await openPage(page, served.url);
      const { threads, elements } = JSON.parse(
        await runLeaf(["page", "state", served.pageDir, "--all"], isolatedSession.env),
      ) as PageState;

      // A sample may show a quote whose section the page has since removed. It names that
      // thread, and every other one still finds its passage.
      const written = new Map(
        (await served.readEvents()).map((event) => [event.id, event["anchor"]]),
      );
      const [samples, ids] = await page.evaluate(() => [
        [...document.querySelectorAll("template[data-sample-threads]")].flatMap(
          (node) => node.getAttribute("data-sample-threads")!.split(/\s+/),
        ),
        [...document.querySelectorAll("[id]")].map(({ id }) => id),
      ]);
      const retained = threads.filter(({ id, anchor }) => {
        const from = written.get(id) as { element: string } | undefined;
        return !anchor && from && samples!.includes(id) && !ids!.includes(from.element);
      });

      const detached: string[] = [];
      for (const { id } of threads) {
        const view = await openPanelThread(page, id);
        if (await view.locator(".lf-thread-quote-head[data-lf-detached]").count())
          detached.push(id);
        // A message's widget draws in the panel, so nothing in the page stands for it.
        const carried = elements.filter((one) => one.thread === id && one.id);
        for (const one of carried)
          await expect(view.locator(`#${one.id}`)).toBeVisible();
        if (carried.length)
          expect(await evaluateProbe(page, "clippedControls")).toEqual([]);
        await page.locator(".lf-fp-close").click();
        await panelSettled(page, false);
      }
      expect(detached.sort()).toEqual(retained.map(({ id }) => id).sort());

      const paint = await marked(page);
      for (const { anchor, resolved } of threads) {
        if (anchor?.quote && !resolved) expect(paint).toContain(unspaced(anchor.quote));
      }
    });
  }
});

// Native blocks, the bundled widgets and projected text, which the file and the browser
// could read differently.
for (const name of ["developer/feature-gallery", "pr-walkthrough", "ship-review"]) {
  test(`quotes captured from the file land on their words: ${name}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const { env } = isolatedSession;
    // The shipped log would paint its own marks among these. A captured diff stays out
    // too, since the file holds none of its words to quote.
    const { html, options, data } = readExample(name, { log: false });
    const served = await serve(html, options);
    for (const [source, value] of Object.entries(data))
      await served.setData(source, value);
    await openPage(page, served.baseUrl);
    const words = (await page.locator("main").innerText()).split(/\s+/).filter(Boolean);
    const quotes: { id: string; quote: string }[] = [];
    const stride = Math.max(3, Math.floor(words.length / 30));
    for (let from = 0; from < words.length; from += stride) {
      const quote = words.slice(from, from + 8).join(" ");
      const { id, findings } = JSON.parse(
        await runLeaf(
          [
            ...["thread", "create", served.pageDir, "--title", "A note"],
            ...["--quote", quote, "--text", `Note ${from}`],
          ],
          env,
        ),
      ) as { id: string; findings?: unknown[] };
      // The file doesn't hold these words, or holds them twice, and says so.
      if (findings?.length)
        await runLeaf(["thread", "resolve", served.pageDir, id], env);
      else quotes.push({ id, quote });
    }
    expect(quotes.length).toBeGreaterThanOrEqual(9);
    await told(page);
    await expect
      .poll(() => marked(page))
      .toBe(quotes.map(({ quote }) => unspaced(quote)).join(""));
  });
}
