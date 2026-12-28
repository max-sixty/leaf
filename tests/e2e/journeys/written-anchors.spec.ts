/** An anchor written outside the browser lands on its passage: those in the log an
 *  example ships with it, and those `leaf thread create --quote` captures from the file. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import {
  expandResolvedThreads,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
} from "../harness/actions.ts";
import { readExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import { runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  evaluateProbe,
  openPage,
  panelSettled,
  panelView,
  told,
} from "../harness/waits.ts";

interface Anchor {
  readonly element: string;
  readonly quote?: string;
  readonly datum?: string;
}

interface PageState {
  readonly threads: readonly {
    readonly id: string;
    readonly resolved: unknown;
    readonly anchor: Anchor | null;
  }[];
  readonly elements: readonly {
    readonly thread: string | null;
    readonly id: string | null;
    readonly tag: string;
  }[];
}

// Not the corpus, which an earlier run may have assembled from these pages and their logs.
const SEEDED = ["examples", "examples/developer", "tests/fixtures/pages"].flatMap(
  (dir) =>
    fs
      .readdirSync(path.join(REPO_ROOT, dir))
      .filter((name) => name.endsWith(".jsonl") && name !== "corpus.jsonl")
      .map((name) => path.join(REPO_ROOT, dir, name)),
);

interface ShippedEvent {
  readonly id?: string;
  readonly kind: string;
  readonly author?: string;
  readonly text?: string;
}

interface LoggedEvent extends ShippedEvent {
  readonly id: string;
  readonly parent?: string;
  readonly undoes?: string;
  readonly message?: string;
  readonly events?: readonly string[];
  readonly anchor?: Anchor;
}

const shippedEvents = (log: string) =>
  fs
    .readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ShippedEvent);
/** A reply in words, since a reaction draws no message. */
const agentReply = ({ kind, author, text }: ShippedEvent) =>
  kind === "reply" && author === "agent" && Boolean(text);
const carriesWidget = ({ text = "" }: ShippedEvent) =>
  /<lf-[a-z-]+\s[^>]*\bid=/.test(text);

/** What the page marks as commented on, less its space, since a quote spans blocks that
 *  the page parts with none. */
const marked = (page: Page) =>
  page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join("").replace(/\s/g, ""),
  );
const unspaced = (words: string) => words.replace(/\s/g, "");

// Markup in a message, and an exchange with an agent, stand in no authored page, so
// without these the logs below would pass having read neither.
test("some shipped log carries an agent's reply, and some a widget in a message", () => {
  const events = SEEDED.flatMap(shippedEvents);
  expect(events.some(agentReply)).toBe(true);
  expect(events.some(carriesWidget)).toBe(true);
});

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
      const shipped = shippedEvents(log);
      expect(shipped).not.toEqual([]);
      const served = await serve.authored(log.replace(/\.jsonl$/, ".html"));
      await openPage(page, served.url);

      const logged = (await served.readEvents()) as unknown as LoggedEvent[];
      const earlier = new Set<string>();
      for (const event of logged) {
        const { parent, undoes, message, events = [] } = event;
        expect(
          [parent, undoes, message, ...events].filter((id) => id && !earlier.has(id)),
          `${event.id} names no earlier event`,
        ).toEqual([]);
        expect(earlier, "two events with one id").not.toContain(event.id);
        earlier.add(event.id);
      }
      // A log may leave an event's id to admission; each id it gives survives.
      for (const { id } of shipped) if (id) expect(earlier).toContain(id);

      const { threads, elements } = JSON.parse(
        await runLeaf(["page", "state", served.pageDir, "--all"], isolatedSession.env),
      ) as PageState;

      // A sample may show a quote whose section the page has since removed. It names that
      // thread, and every other one still finds its passage.
      const written = new Map(logged.map((event) => [event.id, event.anchor]));
      const [samples, ids] = await page.evaluate(() => [
        [...document.querySelectorAll("template[data-sample-threads]")].flatMap(
          (node) => node.getAttribute("data-sample-threads")!.split(/\s+/),
        ),
        [...document.querySelectorAll("[id]")].map(({ id }) => id),
      ]);
      const retained = threads.filter(({ id, anchor }) => {
        const from = written.get(id);
        return !anchor && from && samples!.includes(id) && !ids!.includes(from.element);
      });

      await openThreads(page);
      const list = page.locator(panelView("threads"));
      if (await list.locator(".lf-fp-settled").count())
        await expandResolvedThreads(page);
      await expect(list.locator(".lf-fp-thread")).toHaveCount(threads.length);
      await page.locator(".lf-fp-close").click();
      await panelSettled(page, false);

      const registry = (await page.evaluate(() =>
        fetch("/registry.json").then((answer) => answer.json()),
      )) as Record<string, { question?: object }>;
      const attached = threads.filter(({ anchor, resolved }) => anchor && !resolved);
      const openTargets = new Set(attached.map(({ anchor }) => anchor!.element));
      // The thread each agent reply stands in, up its parents.
      const parents = new Map(logged.map(({ id, parent }) => [id, parent]));
      const root = (id: string): string => {
        const parent = parents.get(id);
        return parent ? root(parent) : id;
      };
      const answered = new Set(logged.filter(agentReply).map(({ id }) => root(id)));
      const widgets = elements.filter((one) => one.thread && one.id);
      expect(widgets.length > 0).toBe(shipped.some(carriesWidget));

      // A page whose own widget draws its threads shows each one there, and none in the
      // panel.
      const drawsOwn = (await page.locator(".lf-primary-part").count()) > 0;
      const detached: string[] = [];
      for (const { id, anchor, resolved } of threads) {
        if (drawsOwn) {
          await expect(
            page.locator(`.lf-primary-part[data-lf-thread="${id}"]`),
          ).not.toHaveCount(0);
          continue;
        }
        const view = await openPanelThread(page, id);
        if (await view.locator(".lf-thread-quote-head[data-lf-detached]").count())
          detached.push(id);
        if (answered.has(id))
          await expect(
            page.locator(`${PANEL_THREAD} .lf-msg[data-lf-author=agent]`),
          ).not.toHaveCount(0);
        if (resolved)
          // A thread the agent resolved says so before Reopen.
          await expect(
            page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
          ).toHaveAccessibleName(/Reopen$/);
        // A message's widget draws in the panel, so nothing in the page stands for it.
        const carried = widgets.filter((one) => one.thread === id);
        for (const one of carried) {
          const shown = view.locator(`#${one.id}`);
          await expect(shown).toBeVisible();
          if ("answer" in (registry[one.tag]!.question ?? {}))
            await expect(shown.locator("[data-lf-offer]")).not.toHaveCount(0);
        }
        if (carried.length)
          expect(await evaluateProbe(page, "clippedControls")).toEqual([]);
        await page.locator(".lf-fp-close").click();
        await panelSettled(page, false);
        if (resolved && anchor && !openTargets.has(anchor.element))
          await expect(
            page
              .locator(`[data-lf-margin-for="${anchor.element}"]`)
              .locator(
                '.lf-margin-marker[data-lf-kinds~="comment"], [data-lf-margin-entry-key="reading:threads"]',
              ),
          ).toHaveCount(0);
      }
      expect(detached.sort()).toEqual(retained.map(({ id }) => id).sort());

      const paint = await marked(page);
      for (const { anchor, resolved } of threads) {
        if (anchor?.quote && !resolved) expect(paint).toContain(unspaced(anchor.quote));
      }

      // An anchor with no quote marks its element's box, which a screen reader follows to
      // the thread's note.
      for (const { id, anchor } of attached) {
        if (anchor!.quote) continue;
        const { element, datum } = anchor!;
        const holder = page.locator(
          `#${element}` + (datum ? ` [data-lf-datum=${JSON.stringify(datum)}]` : ""),
        );
        // One in a view its widget doesn't show has no box until the thread's way to it
        // opens the view.
        if (!(await holder.isVisible())) {
          await openPanelThread(page, id);
          await page
            .locator(".lf-fp-head")
            .getByRole("button", { name: "Show on page" })
            .click();
          await panelSettled(page, false);
        }
        await expect
          .poll(() =>
            holder.evaluate((node) =>
              (node.ariaDetailsElements ?? []).some((note) =>
                note.matches(".lf-mark-note"),
              ),
            ),
          )
          .toBe(true);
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
