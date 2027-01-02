/** Browser-boundary smokes for kept unsent words and acts across outages, closing tabs
 *  on Firefox/WebKit, visual phone keyboard peek, viewport scrolling on Show, dblclick
 *  selection, and form caret preservation. Pure state/storage/replay cases live in
 *  `tests/runtime/kept-words.test.mjs`. */
import type { Browser, BrowserContext, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  expectOpenThreads,
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { NOTED_PAGE } from "../../harness/pages.ts";
import {
  authenticatedUrl,
  leafPage,
  postUserEvent,
  type ServedPage,
  type ServeFixture,
  startServer,
} from "../../harness/serve.ts";
import {
  loseSignal,
  openPage,
  panelControl,
  panelView,
  refuse,
  resized,
  roundTrip,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import {
  composeWith,
  draftTexts,
  lostError as lost,
  restarting,
  withContext,
} from "./helpers.ts";

test.use({ watchShifts: false });

interface SilentWindow extends Window {
  fallsSilent?: () => Promise<unknown>;
}

interface OutageSession {
  readonly served: ServedPage;
  readonly user: BrowserContext;
  readonly port: number;
  baseUrl(): string;
  outage<T>(pages: readonly Page[], body: () => Promise<T>): Promise<T>;
  reopen(targetUrl?: string): Promise<Page>;
}

const FIRST = "About the first passage.";
const SEND = "ControlOrMeta+Enter";
const ENDED =
  'for (const [t, k] of [[window, "pagehide"], [document, "visibilitychange"]]) t.addEventListener(k, (e) => e.stopImmediatePropagation(), true);';

const choice = (name: string, ...opts: string[]) =>
  `<lf-group id="${name}-q" label="${name[0]!.toUpperCase()}${name.slice(1)}?"><lf-options id="${name}">` +
  opts.map((o) => `<lf-option id="${o.toLowerCase()}">${o}</lf-option>`).join("") +
  "</lf-options></lf-group>";

const TRIP_PAGE = leafPage(
  "Trip",
  `<h1>Trip</h1>${choice("when", "June", "July")}${choice("where", "North", "South")}${choice("how", "Train", "Car")}`,
);

async function withOutage(
  browser: Browser,
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
  html: string,
  fn: (session: OutageSession) => Promise<void>,
): Promise<void> {
  const served = await serve(html);
  const port = Number(new URL(served.baseUrl).port);
  const extras: { stop(): Promise<void> }[] = [];
  let base = served.baseUrl;
  let stopNow = () => served.stop();

  try {
    await withContext(browser, async (user) => {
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
      const reopen = async (target = served.url) =>
        openPage(await user.newPage(), authenticatedUrl(base, target));
      await fn({ served, user, port, baseUrl: () => base, outage, reopen });
    });
  } finally {
    for (const s of extras.reverse()) await s.stop();
  }
}

const unanswered = (page: Page, count = 1) =>
  page.waitForFunction(
    (n: number) =>
      Object.keys(localStorage).filter((k) => k.includes("lf-unsent:")).length === n,
    count,
  );
const keptActs = (page: Page) =>
  page.evaluate(
    () => Object.keys(localStorage).filter((k) => k.includes("lf-unsent-act:")).length,
  );
const nothingKept = (page: Page) => unanswered(page, 0);

async function pick(page: Page, option: string) {
  await page.locator(`#${option}`).click();
  await expect(page.locator(`#${option}`)).toHaveAttribute("selected", "");
}

async function leftBehind(
  context: BrowserContext,
  port: number,
  words: string,
  count = 1,
) {
  const watcher = await context.newPage();
  await watcher.route("**/*", (route) => route.fulfill({ body: "" }));
  await watcher.goto(`http://127.0.0.1:${port}/`);
  const handle = await watcher.waitForFunction(
    ([needle, n]: readonly [string, number]) => {
      const kept = Object.entries(localStorage)
        .filter(([k]) => k.includes("lf-unsent-act:"))
        .map(([, v]) => JSON.parse(v) as { attempt: string; words: string });
      return kept.length === n && kept.some((act) => act.words.includes(needle))
        ? kept
        : null;
    },
    [words, count] as const,
  );
  const kept = (await handle.jsonValue())!;
  await handle.dispose();
  await watcher.close();
  return kept;
}

const actsOf = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((e) => e.kind === "action" || e.kind === "undo")
    .map((e) => e.kind);
const commentsOf = async (served: ServedPage) =>
  (await served.readEvents()).filter((e) => e.kind === "comment").map((e) => e["text"]);
// What a closing tab leaves in the browser's store, which Firefox and WebKit have each lost.
const CLOSING_TAB = { tag: ["@firefox", "@webkit"] };

test.describe("kept unsent words and acts across outages", () => {
  test(
    "a comment its tab ended on goes as the page opens at its address, and once",
    CLOSING_TAB,
    ({ browser, isolatedSession, serve }) =>
      withOutage(
        browser,
        serve,
        isolatedSession.env,
        NOTED_PAGE,
        async ({ served, user, outage, reopen }) => {
          const page = await user.newPage();
          await page.addInitScript(ENDED);
          await openPage(page, served.url);
          const pendingUrl = await outage([page], async () => {
            await composeWith(page, "#p1", FIRST);
            await page.keyboard.press(SEND);
            await page.waitForURL("**thread=*");
            await unanswered(page);
            return page.url();
          });
          const reopened = await reopen(pendingUrl);
          await expect.poll(() => commentsOf(served)).toEqual([FIRST]);
          await expectOpenThreads(reopened, 1);
          await nothingKept(reopened);
          await expect(reopened.locator(".lf-live")).not.toContainText(
            "no such thread",
          );
          await restarting(reopened, () => reopened.reload());
          await expectOpenThreads(reopened, 1);
          expect(await commentsOf(served)).toEqual([FIRST]);
        },
      ),
  );

  test(
    "comments a closing tab left unsent all go, beside the one still being typed",
    CLOSING_TAB,
    ({ browser, serve }) =>
      withContext(browser, async (user) => {
        const served = await serve(NOTED_PAGE);
        const page = await openPage(await user.newPage(), served.baseUrl);
        await loseSignal(page);
        for (const [i, words] of ["First.", "Second."].entries()) {
          await writeField(await pageComment(page), words);
          await page.keyboard.press(SEND);
          await expect.poll(() => keptActs(page)).toBe(i + 1);
        }
        await writeField(await pageComment(page), "Third.");
        await unanswered(page);
        await page.close();
        takeBrowserErrors(page);
        const reopened = await openPage(await user.newPage(), served.baseUrl);
        await expect.poll(() => commentsOf(served)).toEqual(["First.", "Second."]);
        await nothingKept(reopened);
        expect(await draftTexts(reopened)).toEqual(["Third."]);
      }),
  );

  const TWO_QUESTIONS = `<h1>Trip</h1>${"<p>A day out.</p>".repeat(60)}${choice("how", "Train", "Car")}${choice("when", "Today", "Later")}`;
  const ownAnswer = async (page: Page, question: string, words: string) => {
    await page.locator(`#${question} leaf-text`).click();
    await page.keyboard.type(words);
  };
  // Leaf's panel is folded to its icon in a workspace, where the line stands over it.
  for (const [layout, line] of [
    ["column", ".lf-fp-field"],
    ["workspace", ".lf-fp-peek"],
  ] as const)
    test(
      `an answer in words its tab ended on is named as the ${layout} page opens, and the press leads to it, not to words written since`,
      CLOSING_TAB,
      ({ browser, serve }) =>
        withContext(browser, async (user) => {
          const served = await serve(leafPage("Trip", TWO_QUESTIONS, { layout }));
          const page = await openPage(await user.newPage(), served.baseUrl);
          await loseSignal(page);
          await ownAnswer(page, "how", "By boat");
          await page.keyboard.press("Enter");
          await expect.poll(() => keptActs(page)).toBe(1);
          await page.close();
          takeBrowserErrors(page);
          const reopened = await openPage(await user.newPage(), served.baseUrl);
          const said = reopened.locator(line);
          await expect(said).toContainText("Not sent. Kept as a draft");
          await ownAnswer(reopened, "when", "At noon");
          await reopened.keyboard.press("Escape");
          await said.getByRole("button", { name: "Show" }).click();
          await expect(reopened.locator("#how leaf-text")).toBeFocused();
          await sending(reopened, "the answer", () => reopened.keyboard.press("Enter"));
          await expect(said.getByText("Not sent")).toHaveCount(0);
        }),
    );

  for (const [later, together] of [
    ["Instead try bike", "By boat\n\nInstead try bike"],
    ["By boat", "By boat"],
  ] as const)
    test(`an answer the log takes late leaves “${later}”, written after it, as the draft`, ({
      browser,
      serve,
    }) =>
      withContext(browser, async (user) => {
        const served = await serve(leafPage("Trip", TWO_QUESTIONS));
        const page = await openPage(await user.newPage(), served.baseUrl);
        await loseSignal(page);
        await ownAnswer(page, "how", "By boat");
        await page.keyboard.press("Enter");
        await expect.poll(() => keptActs(page)).toBe(1);
        const sent = await page.evaluate(() => {
          const [, act] = Object.entries(localStorage).find(([k]) =>
            k.includes("lf-unsent-act:"),
          )!;
          return (JSON.parse(act) as { event: Record<string, unknown> }).event;
        });
        await ownAnswer(page, "how", later);
        await unanswered(page);
        await page.close();
        takeBrowserErrors(page);
        const reopened = await openPage(await user.newPage(), served.baseUrl);
        await expect.poll(() => draftTexts(reopened)).toEqual([together]);
        await nothingKept(reopened);
        await postUserEvent(served.baseUrl, sent);
        await expect.poll(() => draftTexts(reopened)).toEqual([later]);
      }));

  test(
    "comment saved before the server goes, sent after, goes when its tab ended unheard",
    CLOSING_TAB,
    ({ browser, isolatedSession, serve }) =>
      withOutage(
        browser,
        serve,
        isolatedSession.env,
        NOTED_PAGE,
        async ({ served, user, outage, reopen }) => {
          const page = await user.newPage();
          await page.addInitScript(ENDED);
          await openPage(page, served.url);
          await composeWith(page, "#p1", FIRST);
          await storedDrafts(page);
          const pendingUrl = await outage([page], async () => {
            await page.keyboard.press(SEND);
            await page.waitForURL("**thread=*");
            await expect.poll(() => keptActs(page)).toBe(1);
            return page.url();
          });
          const reopened = await reopen(pendingUrl);
          await expect.poll(() => commentsOf(served)).toEqual([FIRST]);
          await expectOpenThreads(reopened, 1);
          expect(await draftTexts(reopened)).toEqual([]);
        },
      ),
  );

  test("pick made while server gone is named once until re-picked", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      TRIP_PAGE,
      async ({ served, user, port, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], () => pick(page, "north"));
        await leftBehind(user, port, "North");
        const reopened = await reopen();
        await expect(lost(reopened)).toContainText("Not sent: North");
        await expect(
          reopened.locator('.lf-fp-field leaf-text[data-lf-says="error"]'),
        ).toHaveCount(1);
        // Typing in the page field moves the staying error to .lf-fp-peek without passing it.
        const box = await pageComment(reopened);
        await reopened.keyboard.type("checking");
        const peek = reopened.locator(
          '.lf-fp-peek[data-lf-shown][data-lf-kind="error"]',
        );
        await expect(peek).toContainText("Not sent: North");
        // It waits while a phone's keyboard is up, and stands again once that has gone.
        await reopened.evaluate(OVERLAID_KEYBOARD);
        for (const height of [340, 0]) {
          await reopened.evaluate(
            (by) =>
              (window as Window & { __cover?: (by: number) => void }).__cover!(by),
            height,
          );
          await expect(peek).toBeVisible({ visible: height === 0 });
        }
        await writeField(box, "");
        await reopened.keyboard.press("Escape");
        await expect(reopened.locator("#north")).not.toHaveAttribute("selected", "");
        expect(await actsOf(served)).toEqual([]);
        await pick(reopened, "north");
        await expect(lost(reopened)).toHaveCount(0);
        await roundTrip(reopened);
        expect(await actsOf(served)).toEqual(["action"]);
        await restarting(reopened, () => reopened.reload());
        await roundTrip(reopened);
        await expect(reopened.locator(".lf-live")).not.toContainText("Not sent");
      },
    ));

  test("lost pick says which answer stands and goes to its question", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      TRIP_PAGE,
      async ({ served, user, port, baseUrl, outage, reopen }) => {
        const page = await user.newPage();
        await page.addInitScript(ENDED);
        await openPage(page, served.baseUrl);
        await sending(page, "the first pick", () => pick(page, "south"));
        await outage([page], async () => {
          await pick(page, "north");
          await composeWith(page, "h1", FIRST);
          await page.keyboard.press(SEND);
        });
        await leftBehind(user, port, "North", 2);
        await served.publish(
          2,
          TRIP_PAGE.replace('label="Where?"', 'label="Which way?"'),
          "renamed",
        );
        const p = await reopen(baseUrl());
        await expect(lost(p)).toContainText("Not sent: North");
        await expect(p.locator("#south")).toHaveAttribute("selected", "");
        await resized(p, 390, 400);
        await lost(p).getByRole("button", { name: "Show" }).click();
        await expect(lost(p)).toHaveCount(0);
        await expect(p.locator("#where")).toBeInViewport();
        await (await panelControl(p, "errors")).click();
        await expect(
          p.locator(panelView("errors")).locator(".lf-fp-error-words b"),
        ).toHaveText(["Not sent: North in “Where?”. Claude still has “South”"]);
        await p.locator(".lf-fp-close").click();
        await pick(p, "north");
        await expect(p.locator(".lf-fp-icon .lf-fp-error-dot")).toBeHidden();
      },
    ));

  test("an answer in words still on its way outlives a word selected in an option and a reload", async ({
    browser,
    serve,
  }) => {
    const served = await serve(TRIP_PAGE);
    await withContext(browser, async (user) => {
      const page = await openPage(await user.newPage(), served.url);
      // The log never answers, and the draft's write is still out as the user goes on.
      await user.route("**/api/event", refuse);
      const taken = Promise.withResolvers<void>();
      const heard = Promise.withResolvers<void>();
      await user.route(
        "**/api/draft",
        async (route) => {
          const response = await route.fetch();
          taken.resolve();
          await heard.promise;
          await route.fulfill({ response });
        },
        { times: 1 },
      );
      await page.locator("#where leaf-text").click();
      await page.keyboard.insertText("By boat");
      await taken.promise;
      await page.keyboard.press("Enter");
      // Selecting a word of an option presses it first, and takes that pick back.
      await page.getByText("North", { exact: true }).dblclick();
      await expect(page.locator("#north")).not.toHaveAttribute("selected", "");
      const putAway = page.waitForResponse((response) =>
        Boolean(response.request().postData()?.includes('"settled":true')),
      );
      heard.resolve();
      await (await putAway).finished();
      await page.reload();
      await expect(page.locator("#where leaf-text")).toHaveJSProperty(
        "value",
        "By boat",
      );
    });
  });

  test(
    "pick left while closing with server up is named",
    CLOSING_TAB,
    async ({ browser, serve }) => {
      const served = await serve(TRIP_PAGE);
      const port = Number(new URL(served.baseUrl).port);
      await withContext(browser, async (user) => {
        const page = await openPage(await user.newPage(), served.url);
        await loseSignal(page, "/api/event");
        await user.route("**/api/event", refuse);
        await pick(page, "north");
        await page.close();
        await leftBehind(user, port, "North");
        await user.unroute("**/api/event", refuse);
        const p = await openPage(await user.newPage(), served.url);
        await expect(lost(p)).toContainText("Not sent: North");
        expect(await actsOf(served)).toEqual([]);
      });
    },
  );

  test("acts lost in closed threads are named over a page comment and open them", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      TRIP_PAGE,
      async ({ served, user, port, baseUrl, outage, reopen }) => {
        const settled = await appendComment(served, "Is the harbour open?");
        const asked = await appendComment(served, "Can we sail?");
        await appendAgentReply(served, asked, "Shall I book?", {
          markup: choice("book", "Yes", "No"),
          question: true,
        });
        const page = await openPage(await user.newPage(), served.baseUrl);
        // Loads the reader `openPanelThread` calls while the server can still send it.
        await expectOpenThreads(page, 2);
        await outage([page], async () => {
          await openPanelThread(page, settled);
          await page
            .locator(".lf-fp-head")
            .getByRole("button", { name: /resolve/i })
            .first()
            .click();
          await openPanelThread(page, asked);
          await pick(page, "yes");
          await writeField(await pageComment(page), FIRST);
          await unanswered(page);
        });
        await leftBehind(user, port, "Yes", 2);
        const p = await reopen(baseUrl());
        await expect(lost(p)).toContainText("Not sent: Yes");
        await lost(p).getByRole("button", { name: "Show" }).click();
        await expect(p.locator("#yes")).toBeInViewport();
        await expect(lost(p)).toContainText(/Not sent: Resolved/);
        await lost(p).getByRole("button", { name: "Show" }).click();
        await expect(lost(p)).toHaveCount(0);
        await expect(p.locator(PANEL_THREAD)).toContainText("Is the harbour open?");
      },
    ));
});

const SHORT = "2 short, ribbon ran out";
const order = (n: number, line = `<label>Short on ${n} <input name="s${n}"></label>`) =>
  `<label>Order ${n} <select name="o${n}"><option>Packing</option><option>Ready</option></select></label>${line}`;
const packing = (fields: string, before = "") =>
  leafPage(
    "Orders",
    `<h1>Orders</h1>${before}<lf-playground id="packing" label="Packing" settled><form>${fields}</form></lf-playground>`,
  );
const ORDERS = order(14) + order(15);
const PACKING_PAGE = packing(ORDERS);
const line = (page: Page, n: number) => page.getByLabel(`Short on ${n}`);
const state = (page: Page, n: number) => page.getByLabel(`Order ${n}`);
const changesIn = async (served: ServedPage) =>
  (await served.readEvents()).filter((e) => e.kind === "action" || e.kind === "undo");
const valuesIn = async (served: ServedPage) =>
  (await changesIn(served)).map((e) =>
    e.kind === "undo" ? "undo" : (e["detail"] as { values: unknown }).values,
  );
// A page whose tab ends without its closing events.
async function openOrders(context: BrowserContext, served: ServedPage) {
  const page = await context.newPage();
  await page.addInitScript(ENDED);
  return openPage(page, served.url);
}
const keeps = (page: Page, words: string) =>
  page.waitForFunction(
    (needle) =>
      Object.entries(localStorage).some(
        ([k, v]) => k.includes("lf-unsent-act:") && v.includes(needle),
      ),
    words,
  );
async function fillOffline(page: Page, n = 14, words = SHORT) {
  const signalBack = await loseSignal(page);
  await line(page, n).fill(words);
  await keeps(page, words);
  return signalBack;
}
const settledOn = async (page: Page) => {
  await roundTrip(page);
  await expect.poll(() => keptActs(page)).toBe(0);
  await expect(lost(page)).toHaveCount(0);
};

test.describe("a form's changes left without a signal", () => {
  test(
    "two changes in a row go back in the form, once",
    CLOSING_TAB,
    async ({ browser, serve }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, async (user) => {
        const page = await openOrders(user, served);
        await fillOffline(page);
        await state(page, 15).selectOption("Ready");
        await keeps(page, '"o15":"Ready"');
        const attempt = await page.evaluate(
          () =>
            Object.keys(localStorage)
              .find((k) => k.includes("lf-unsent-act:"))!
              .split("lf-unsent-act:")[1],
        );
        await page.close();
        const p = await openOrders(user, served);
        await expect(line(p, 14)).toHaveValue(SHORT);
        await expect(state(p, 15)).toHaveValue("Ready");
        await settledOn(p);
        expect((await changesIn(served)).map((e) => e["attempt"])).toEqual([attempt]);
        await restarting(p, () => p.reload());
        await expect(line(p, 14)).toHaveValue(SHORT);
        expect(await valuesIn(served)).toEqual([{ s14: SHORT, o15: "Ready" }]);
      });
    },
  );

  test("words typed in a form survive an answer sent from another tab", async ({
    context,
    serve,
  }) => {
    const form = `<lf-group id="order-q" label="How many trays?"><lf-playground id="order"><form>
<label>Quantity <input type="number" name="qty" value="1"></label>
<label>Instead <input name="instead"></label>
<button>Order them</button></form></lf-playground></lf-group>`;
    const served = await serve(leafPage("Order", `<h1>Order</h1>${form}`));
    await context.clock.install();
    const first = await openPage(await context.newPage(), served.baseUrl);
    const other = await openPage(await context.newPage(), served.baseUrl);
    const instead = first.getByLabel("Instead", { exact: true });
    // The words save a second after the last letter, and stand unsaved until then.
    await context.clock.pauseAt(Date.now() + 1_000);
    await instead.pressSequentially("Two trays");
    for (const _ of "trays") await first.keyboard.press("ArrowLeft");
    await other.getByLabel("Quantity", { exact: true }).fill("3");
    await other.getByRole("button", { name: "Order them" }).click();
    await expect
      .poll(async () => {
        await other.clock.runFor(1);
        return (await changesIn(served)).map((e) => e["verb"]);
      })
      .toContain("choose");
    await expect
      .poll(async () => {
        await first.clock.runFor(1);
        return first.getByLabel("Quantity", { exact: true }).inputValue();
      })
      .toBe("3");
    await context.clock.resume();
    await other.close();
    await first.bringToFront();
    await first.keyboard.type("big ");
    await expect(instead).toHaveValue("Two big trays");

    // The agent has the other tab's answer, not these words, so a version with no form
    // keeps the words for the user.
    await first.getByRole("heading", { name: "Order" }).click();
    await served.publish(2, leafPage("Order", "<h1>Ordered</h1>"), "ordered");
    await waitForRevision(first, 2);
    expect((await draftTexts(first)).join("\n")).toContain("Instead: Two big trays");
    await consumeBrowserErrors(
      first,
      { code: "words-left-screen", words: "3" },
      { code: "words-left-screen", words: "Two big trays" },
    );
  });
});
