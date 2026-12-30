/** Words and acts the page's server never took, kept by the browser past the tab they
 *  were written in: back in their box as unsent words (or named as unsent acts) when
 *  the page next opens, and gone from the browser once the server answers for them. */
import type {
  APIResponse,
  Browser,
  BrowserContext,
  Page,
  Request,
  Route,
} from "playwright/test";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import {
  appendAgentReply,
  appendComment,
  expectOpenThreads,
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  pressKeys,
  storedDrafts,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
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
  draftControl,
  expectPanelSays,
  holdMatching,
  loseSignal,
  openPage,
  panelControl,
  panelView,
  pressDraftControl,
  refuse,
  resized,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import {
  BOX,
  composeWith,
  draftTexts,
  expectErrorWaitsInMenu,
  heardDraft,
  heardDraftSettled,
  lostError as lost,
  restarting,
  tabDrafts,
  unlinkDrafts,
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

const keyboard = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const FIRST = "About the first passage.";
const SECOND = "Then a second thought.";
const NOT_SENT = "Not sent. Kept as a draft";
const SEND = "ControlOrMeta+Enter";
const UNHEARD =
  'addEventListener("pagehide", (e) => e.stopImmediatePropagation(), true);';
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

const BOARD_PAGE = leafPage(
  "Jobs",
  `<h1>Jobs</h1><lf-board id="jobs"><lf-column id="todo" label="To do"><lf-card id="heater" label="Heater"><p>Heater</p></lf-card><lf-card id="perch" label="Perch"><p>Perch</p></lf-card></lf-column><lf-column id="done" label="Done"></lf-column></lf-board>`,
);

const BADGES_PAGE = leafPage(
  "Badges",
  `<h1>Badges</h1><lf-group id="badges-q" label="Which badges?"><lf-playground id="badges"><form>
<label><input type="checkbox" name="tests"> Tests</label>
<button>Send my picks</button></form><p>Preview</p></lf-playground></lf-group>`,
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

async function toDone(page: Page, card: string) {
  await page.locator(`#${card} .lf-grip`).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator(`#done > #${card}`)).toBeVisible();
}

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
const unsentKeys = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.includes("lf-unsent:")),
  );

test.describe("kept unsent words and acts across outages", () => {
  for (const sent of [true, false]) {
    test(`server gone (${sent ? "sent" : "typed"}) returns words as draft`, ({
      browser,
      isolatedSession,
      serve,
    }) =>
      withOutage(
        browser,
        serve,
        isolatedSession.env,
        NOTED_PAGE,
        async ({ served, user, outage, reopen }) => {
          const page = await openPage(await user.newPage(), served.url);
          const url = await outage([page], async () => {
            await composeWith(page, "#p1", FIRST);
            if (sent) {
              await page.keyboard.press(SEND);
              await expect(page.locator(".lf-msg-sending")).toHaveCount(1);
              await page.waitForURL("**thread=pending*");
            }
            await unanswered(page);
            return sent ? page.url() : served.url;
          });
          const p = await reopen(url);
          if (sent) await expectPanelSays(p, NOT_SENT);
          await nothingKept(p);
          if (!sent) await expect(p.locator(".lf-live")).not.toContainText(NOT_SENT);
          await pressKeys(p, "g", "i");
          await expect(p.locator(BOX)).toBeFocused();
          await expect(p.locator(BOX)).toHaveJSProperty("value", FIRST);
          expect(await draftTexts(p)).toEqual([FIRST]);
          expect(await commentsOf(served)).toEqual([]);
          await sending(p, "the comment", () => p.keyboard.press(SEND));
          expect(await commentsOf(served)).toEqual([FIRST]);
          await nothingKept(p);
        },
      ));
  }

  test(
    "ENDED tab at unsent comment URL reports no missing thread across reload",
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
            await page.waitForURL("**thread=pending*");
            await unanswered(page);
            return page.url();
          });
          const reopened = await reopen(pendingUrl);
          await expectPanelSays(reopened, NOT_SENT);
          await nothingKept(reopened);
          await restarting(reopened, () => reopened.reload());
          await pressKeys(reopened, "g", "i");
          await expect(reopened.locator(BOX)).toHaveJSProperty("value", FIRST);
          await expect(reopened.locator(".lf-live")).not.toContainText(
            "no such thread",
          );
          await expect(reopened.locator(".lf-live")).not.toContainText(NOT_SENT);
        },
      ),
  );

  test(
    "comment saved before the server goes, sent after, says not sent when its tab ends unheard",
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
            await page.waitForURL("**thread=pending*");
            await unanswered(page);
            return page.url();
          });
          const reopened = await reopen(pendingUrl);
          await expectPanelSays(reopened, NOT_SENT);
          await pressKeys(reopened, "g", "i");
          await expect(reopened.locator(BOX)).toHaveJSProperty("value", FIRST);
          expect(await commentsOf(served)).toEqual([]);
        },
      ),
  );

  test("unreadable localStorage entries leave valid kept words intact", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE,
      async ({ served, user, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], async () => {
          await composeWith(page, "#p1", FIRST);
          await unanswered(page);
          await page.evaluate(() => {
            const [k] = Object.keys(localStorage).filter((n) =>
              n.includes("lf-unsent:"),
            );
            localStorage.setItem(k!.replace(/lf-unsent:.*/, "lf-unsent:empty"), "{}");
            localStorage.setItem(
              k!.replace(/lf-unsent:.*/, "lf-unsent:bad"),
              "not JSON",
            );
          });
        });
        const p = await reopen();
        await pressKeys(p, "g", "i");
        await expect(p.locator(BOX)).toHaveJSProperty("value", FIRST);
      },
    ));

  test("words written on a page that never read /api/state come back", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE,
      async ({ served, user, outage, reopen }) => {
        const page = await user.newPage();
        await page.route("**/api/**", refuse);
        await page.goto(served.url);
        await page.waitForFunction(() => document.body.dataset["lfPresented"] === "1");
        await composeWith(page, "#p1", FIRST);
        await page.keyboard.press(SEND);
        await writeField(await pageComment(page), SECOND);
        await unanswered(page, 2);
        await outage([page], async () => {});
        const p = await reopen();
        await nothingKept(p);
        expect((await draftTexts(p)).sort()).toEqual([FIRST, SECOND]);
        expect(await commentsOf(served)).toEqual([]);
      },
    ));

  for (const thenWords of [null, SECOND] as const) {
    test(`comment the log already took does not come back (${thenWords ? "then another" : "alone"})`, ({
      browser,
      isolatedSession,
      serve,
    }) =>
      withOutage(
        browser,
        serve,
        isolatedSession.env,
        NOTED_PAGE,
        async ({ served, user, outage, reopen }) => {
          const page = await openPage(await user.newPage(), served.url);
          await page.route("**/api/draft", refuse);
          await composeWith(page, "#p1", FIRST);
          await unanswered(page);
          const taken = Promise.withResolvers<APIResponse>();
          let saw = false;
          await page.route("**/api/event", async (route) => {
            const body = route.request().postDataJSON() as { kind?: string } | null;
            if (!saw && body?.kind === "comment") {
              saw = true;
              taken.resolve(await route.fetch());
            }
            await refuse(route);
          });
          await page.route("**/api/stream*", refuse);
          await page.route("**/api/state*", refuse);
          await page.keyboard.press(SEND);
          if (thenWords) {
            await composeWith(page, "#p1", thenWords);
            await unanswered(page, 2);
          }
          await taken.promise;
          await outage([page], async () => {
            expect(await commentsOf(served)).toEqual([FIRST]);
          });
          const p = await reopen();
          await nothingKept(p);
          expect(await draftTexts(p)).toEqual(thenWords ? [thenWords] : []);
          await expect(p.locator(".lf-live")).not.toContainText(NOT_SENT);
          expect(await commentsOf(served)).toEqual([FIRST]);
        },
      ));
  }

  for (const answered of [false, true])
    test(`sent words the log never took come back beside those saved after them (saves ${answered ? "answered" : "unanswered"})`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(NOTED_PAGE);
      await withContext(browser, async (user) => {
        const page = await user.newPage();
        await page.addInitScript(ENDED);
        await openPage(page, served.url);
        await writeField(await pageComment(page), FIRST);
        await storedDrafts(page);
        await page.route("**/api/event", refuse);
        await page.route("**/api/drafts*", refuse);
        let saved = "";
        await page.route("**/api/draft", async (route) => {
          const words = route.request().postData()!;
          if (answered) await route.continue();
          else {
            await route.fetch();
            await refuse(route);
          }
          saved = words;
        });
        await page.keyboard.press(SEND);
        const box = await pageComment(page);
        await writeField(box, "Then");
        await expect.poll(() => saved).toContain("Then");
        await writeField(box, SECOND);
        await expect.poll(() => saved).toContain(SECOND);
        if (answered) await storedDrafts(page);
        takeBrowserErrors(page);
        await page.close();

        const p = await openPage(await user.newPage(), served.url);
        await nothingKept(p);
        const [kept] = await draftTexts(p);
        // The closing page's retry can reach the server once its route is gone.
        expect([kept, ...(await commentsOf(served))].join("\n")).toContain(FIRST);
        expect(kept).toContain(SECOND);
      });
    });

  test("sent words leave a second window's draft once the log takes them", async ({
    browser,
    serve,
  }) => {
    const served = await serve(NOTED_PAGE);
    await withContext(browser, async (user) => {
      const page = await openPage(await user.newPage(), served.url);
      await writeField(await pageComment(page), FIRST);
      await storedDrafts(page);
      const held = await holdMatching(page, () => true);
      await page.keyboard.press(SEND);
      const send = await held.next();
      await writeField(await pageComment(page), SECOND);
      expect(await storedDraftText(page, "general")).toBe(SECOND);

      const other = await openPage(await user.newPage(), served.url);
      const box = await pageComment(other);
      await expect(box).toHaveJSProperty("value", `${SECOND}\n\n${FIRST}`);
      await box.press("ControlOrMeta+End");
      await other.keyboard.type(" Typed since.");
      await storedDrafts(other);

      await send.continue();
      await held.release();
      const left = `${SECOND}\n\nTyped since.`;
      for (const each of [page, other]) {
        await heardDraft(each, "general", left);
        await expect(await pageComment(each)).toHaveJSProperty("value", left);
      }
      expect(await storedDraftText(other, "general")).toBe(left);
      expect(await commentsOf(served)).toEqual([FIRST]);
    });
  });

  test("refused comment says not sent once across reload", async ({ page, serve }) => {
    const served = await serve(NOTED_PAGE);
    await openPage(page, served.url);
    await page.route("**/api/event", (r) =>
      r.fulfill({ status: 400, json: { ok: false, final: true, error: "refused" } }),
    );
    await composeWith(page, "#p1", FIRST);
    await page.keyboard.press(SEND);
    await expect(page.locator(".lf-msg-sending")).toHaveCount(0);
    await expect(page.locator(BOX)).toHaveJSProperty("value", FIRST);
    await storedDrafts(page);
    takeBrowserErrors(page);
    await restarting(page, () => page.reload());
    await expectPanelSays(page, NOT_SENT);
    await restarting(page, () => page.reload());
    await nothingKept(page);
    await expect(page.locator(".lf-live")).not.toContainText(NOT_SENT);
  });

  test("cleared comment drafts stay away after outage", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE,
      async ({ served, user, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await writeField(await pageComment(page), FIRST);
        expect(await storedDraftText(page, "general")).toBe(FIRST);
        await outage([page], async () => {
          await writeField(await pageComment(page), "");
          await composeWith(page, "#p1", SECOND);
          await unanswered(page, 2);
          await writeField(page.locator(BOX), "");
          await page.waitForFunction(
            (w: string) =>
              !Object.keys(localStorage).some(
                (k) => k.includes("lf-unsent:") && localStorage[k]!.includes(w),
              ),
            SECOND,
          );
        });
        const p = await reopen();
        await nothingKept(p);
        expect((await draftTexts(p)).some(Boolean)).toBe(false);
      },
    ));

  test("discarded lf-draft edit stays away after outage", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE.replace(
        "</main>",
        '<lf-draft id="note"><pre>As it was.</pre></lf-draft></main>',
      ),
      async ({ served, user, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await draftControl(page, "edit", "note").click();
        await writeField(page.locator("#note leaf-text"), FIRST);
        expect(await draftTexts(page)).toEqual([FIRST]);
        await outage([page], async () => {
          await pressDraftControl(page, "cancel", "note");
          await unanswered(page);
        });
        const p = await reopen();
        await nothingKept(p);
        expect(await storedDrafts(p)).toEqual({});
      },
    ));

  for (const finish of ["sends", "clears"] as const) {
    test(`words finished in another tab stay finished (${finish})`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(NOTED_PAGE);
      await withContext(browser, async (user) => {
        const [first, second] = [
          await openPage(await user.newPage(), served.url),
          await openPage(await user.newPage(), served.url),
        ];
        await first.bringToFront();
        await first.route("**/api/draft", async (r) => {
          await r.fetch();
          await refuse(r);
        });
        for (const pat of ["**/api/stream*", "**/api/state*", "**/api/drafts"]) {
          await first.route(pat, refuse);
        }
        await writeField(await pageComment(first), FIRST);
        await unanswered(first);
        await second.bringToFront();
        await heardDraft(second, "general", FIRST);
        await first.close();
        takeBrowserErrors(first);
        const box = await pageComment(second);
        await writeField(box, finish === "sends" ? SECOND : "");
        await storedDrafts(second);
        if (finish === "sends")
          await sending(second, "the page comment", () => box.press(SEND));
        await second.close();
        const p = await openPage(await user.newPage(), served.url);
        await nothingKept(p);
        expect((await draftTexts(p)).some(Boolean)).toBe(false);
      });
    });
  }

  test("two tabs closed at once merge both drafts", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE,
      async ({ served, user, outage, reopen }) => {
        const [tab1, tab2] = [
          await openPage(await user.newPage(), served.url),
          await openPage(await user.newPage(), served.url),
        ];
        await outage([tab1, tab2], async () => {
          await tab1.bringToFront();
          await writeField(await pageComment(tab1), FIRST);
          await unanswered(tab1, 1);
          await tab2.bringToFront();
          await writeField(await pageComment(tab2), SECOND);
          await unanswered(tab2, 2);
        });
        const p = await reopen();
        await heardDraft(p, "general", `${FIRST}\n\n${SECOND}`);
        await nothingKept(p);
        expect(await storedDraftText(p, "general")).toBe(`${FIRST}\n\n${SECOND}`);
      },
    ));

  for (const saved of [false, true]) {
    test(`two comments sent on one passage merge (${saved ? "saved" : "unsaved"})`, ({
      browser,
      isolatedSession,
      serve,
    }) =>
      withOutage(
        browser,
        serve,
        isolatedSession.env,
        NOTED_PAGE,
        async ({ served, user, outage, reopen }) => {
          const page = await openPage(await user.newPage(), served.url);
          if (saved) {
            await composeWith(page, "#p1", FIRST);
            await storedDrafts(page);
          }
          await outage([page], async () => {
            if (!saved) await composeWith(page, "#p1", FIRST);
            await page.keyboard.press(SEND);
            await expect(page.locator(".lf-msg-sending")).toHaveCount(1);
            await composeWith(page, "#p1", SECOND);
            await page.keyboard.press(SEND);
            await unanswered(page, 2);
          });
          const p = await reopen();
          await nothingKept(p);
          expect(await draftTexts(p)).toEqual([`${FIRST}\n\n${SECOND}`]);
          await expectPanelSays(p, NOT_SENT);
          await pressKeys(p, "g", "i");
          await expect(p.locator(BOX)).toHaveJSProperty(
            "value",
            `${FIRST}\n\n${SECOND}`,
          );
          expect(await commentsOf(served)).toEqual([]);
        },
      ));
  }

  test("reply under an unsent comment comes back with it", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      NOTED_PAGE,
      async ({ served, user, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], async () => {
          await composeWith(page, "#p1", FIRST);
          await page.keyboard.press(SEND);
          await expect(page.locator(".lf-msg-sending")).toHaveCount(1);
          await page.keyboard.press("c");
          await page.keyboard.insertText(SECOND);
          await unanswered(page, 2);
        });
        const p = await reopen();
        await nothingKept(p);
        expect((await draftTexts(p)).sort()).toEqual([FIRST, SECOND]);
        await composeWith(p, "#p1");
        await sending(p, "the comment", () => p.keyboard.press(SEND));
        await expect(p.locator('leaf-text[name="reply"]:visible')).toHaveJSProperty(
          "value",
          SECOND,
        );
      },
    ));

  test("saved words outlive a background drop when server loses drafts.json", async ({
    browser,
    serve,
  }) => {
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
  });

  test("words stay kept across a published page that hears of no drafts", async ({
    browser,
    serve,
  }) => {
    const served = await serve(NOTED_PAGE);
    await withContext(browser, async (user) => {
      const page = await openPage(await user.newPage(), served.url);
      await writeField(await pageComment(page), FIRST);
      expect(await storedDraftText(page, "general")).toBe(FIRST);
      await page.close();
      unlinkDrafts(served.pageDir);

      const published = await user.newPage();
      await published.addInitScript(UNHEARD);
      await published.route("**/api/**", refuse);
      await published.route("**/*", async (route) => {
        if (route.request().resourceType() !== "document") return route.fallback();
        const res = await route.fetch();
        const text = await res.text();
        const body = text.replace(/<script[^>]*id="lf-drafts"[\s\S]*?<\/script>/, "");
        expect(body).not.toBe(text);
        await route.fulfill({ response: res, body });
      });
      await published.goto(served.url);
      await published.waitForFunction(
        () => document.body.dataset["lfPresented"] === "1",
      );
      await heardDraft(published, "general", FIRST);
      expect((await unsentKeys(published)).length).toBe(1);
      await published.close();
      takeBrowserErrors(published);

      const p = await openPage(await user.newPage(), served.url);
      expect(await storedDraftText(p, "general")).toBe(FIRST);
      await nothingKept(p);
    });
  });

  test("ordinary online session writes zero lf-unsent entries", async ({
    page,
    serve,
  }) => {
    const served = await serve(NOTED_PAGE);
    await page.addInitScript(
      'window.keptWrites=0;const s=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(String(k).includes("lf-unsent:"))window.keptWrites+=1;return s.call(this,k,v)};',
    );
    await openPage(page, served.url);
    await composeWith(page, "#p1");
    await page.keyboard.type("Fifty characters typed one after another, no less.");
    await sending(page, "the comment", () => page.keyboard.press(SEND));
    await writeField(await pageComment(page), SECOND);
    await storedDrafts(page);
    expect(await unsentKeys(page)).toEqual([]);
    expect(
      await page.evaluate(
        () => (window as Window & { keptWrites?: number }).keptWrites,
      ),
    ).toBe(0);
    await restarting(page, () => page.reload());
    expect(await tabDrafts.call("holdsWords", page, "general", SECOND)).toBe(true);
    expect(await unsentKeys(page)).toEqual([]);
    const box = await pageComment(page);
    await sending(page, "the page comment", () => box.press(SEND));
    await heardDraftSettled(page, "general");
    expect(await unsentKeys(page)).toEqual([]);
    expect((await commentsOf(served)).sort()).toEqual([
      "Fifty characters typed one after another, no less.",
      SECOND,
    ]);
  });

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
          await unanswered(page);
        });
        await leftBehind(user, port, "North");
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

  test("pick that arrives after its page reloads leaves no line", async ({
    browser,
    serve,
  }) => {
    const served = await serve(TRIP_PAGE);
    await withContext(browser, async (user) => {
      const page = await openPage(await user.newPage(), served.url);
      await user.route("**/api/event", refuse);
      const sent = page.waitForRequest("**/api/event");
      await pick(page, "north");
      const event = (await sent).postDataJSON() as Parameters<typeof postUserEvent>[1];
      await page.reload();
      await expect(lost(page)).toContainText("Not sent: North");
      await served.postEvent(event);
      await expect(page.locator("#north")).toHaveAttribute("selected", "");
      await expect(lost(page)).toHaveCount(0);
      await expect.poll(() => keptActs(page)).toBe(0);
    });
  });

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

  test("picks left unsent in two tabs are both named", ({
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
        const one = await openPage(await user.newPage(), served.url);
        const two = await openPage(await user.newPage(), served.url);
        await outage([one, two], async () => {
          await one.bringToFront();
          await pick(one, "north");
          await two.bringToFront();
          await pick(two, "june");
        });
        await leftBehind(user, port, "June", 2);
        const p = await reopen();
        await (await panelControl(p, "errors")).click();
        await expect(
          p.locator(panelView("errors")).locator(".lf-fp-error-words b"),
        ).toHaveText([/Not sent: June/, /Not sent: North/]);
      },
    ));

  test("playground sent while server gone is named by its button", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      BADGES_PAGE,
      async ({ served, user, port, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], () =>
          page.getByRole("button", { name: "Send my picks" }).click(),
        );
        await leftBehind(user, port, "Tests");
        const reopened = await reopen();
        await expect(lost(reopened)).toContainText(
          "Not sent: Tests: false in “Which badges?”",
        );
        expect(await actsOf(served)).toEqual([]);
      },
    ));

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

  test("move left offline is made as the page opens again", ({
    browser,
    isolatedSession,
    serve,
  }) =>
    withOutage(
      browser,
      serve,
      isolatedSession.env,
      BOARD_PAGE,
      async ({ served, user, port, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], () => toDone(page, "heater"));
        await leftBehind(user, port, "Moved to Done");
        const p = await reopen();
        await expect(p.locator("#done > #heater")).toBeVisible();
        await expect.poll(() => actsOf(served)).toEqual(["action"]);
        await expect(lost(p)).toHaveCount(0);
      },
    ));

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

  test("pick left with a page comment is named over its words", ({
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
        await outage([page], async () => {
          await pick(page, "north");
          await writeField(await pageComment(page), FIRST);
          await page.keyboard.press(SEND);
          await unanswered(page);
        });
        await leftBehind(user, port, "North");
        const p = await reopen();
        await expect(lost(p)).toContainText("Not sent: North in “Where?”");
        await expect(await pageComment(p)).toHaveJSProperty("value", FIRST);
        await lost(p).getByRole("button", { name: "Show" }).click();
        await expect(lost(p)).toHaveCount(0);
        await expect(p.locator("#where")).toBeInViewport();
        await pageComment(p);
        await sending(p, "the comment", () => p.keyboard.press(SEND));
        expect(await commentsOf(served)).toEqual([FIRST]);
        await expectErrorWaitsInMenu(p, "Not sent: North in “Where?”", "Show");
        await pick(p, "north");
        await expect(p.locator(".lf-fp-icon .lf-fp-error-dot")).toBeHidden();
      },
    ));

  test("page revision meanwhile still leaves unsent pick named", ({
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
        await served.postEvent({ kind: "seen", revision: 1 });
        const page = await openPage(await user.newPage(), served.baseUrl);
        await outage([page], () => pick(page, "north"));
        await leftBehind(user, port, "North");
        await served.publish(
          2,
          TRIP_PAGE.replace("<h1>Trip</h1>", "<h1>Trips</h1>"),
          "renamed",
        );
        const p = await reopen(baseUrl());
        await expect(p.locator(".lf-live")).toHaveText(/^1 change since/);
        await expect(lost(p)).toContainText("Not sent: North");
      },
    ));

  test("multiple unsent acts exclude undone and admitted ones", ({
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
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], async () => {
          await pick(page, "june");
          await keyboard.waitFor("undoOffered", page, [true]);
          await page.keyboard.press("ControlOrMeta+z");
          await expect(page.locator("#june")).not.toHaveAttribute("selected", "");
          for (const option of ["south", "july", "train"]) await pick(page, option);
        });
        const acts = await leftBehind(user, port, "Train", 4);
        const south = acts.find(({ words }) => words.includes("South"));
        await postUserEvent(baseUrl(), {
          kind: "action",
          revision: 1,
          widget: "where",
          verb: "choose",
          detail: { value: ["south"] },
          attempt: south!.attempt,
        });
        const p = await reopen();
        await expect(p.locator("#south")).toHaveAttribute("selected", "");
        await expect(lost(p)).toContainText("Not sent: Train in “How?”");
        await pick(p, "train");
        await expect(lost(p)).toContainText("Not sent: July in “When?”");
        await (await panelControl(p, "errors")).click();
        await expect(
          p.locator(panelView("errors")).locator(".lf-fp-error-words b"),
        ).toHaveText(["Not sent: July in “When?”"]);
      },
    ));

  for (const late of [false, true]) {
    test(`passive visitor first pick (${late ? "late" : "landed"})`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(TRIP_PAGE);
      await withContext(browser, async (user) => {
        let published: APIResponse | null = null;
        const own: string[] = [];
        const firstReq = Promise.withResolvers<Request>();
        const withSession = (
          route: Route,
          response: APIResponse,
          session: "active" | "passive",
        ) =>
          route.fulfill({
            response,
            headers: { ...response.headers(), "Leaf-Session": session },
          });
        const answerActive = async (route: Route) => {
          own.push(route.request().url());
          await withSession(route, await route.fetch(), "active");
        };
        await user.route(/\/versions\/v1\.html/, async (route) => {
          const res = await route.fetch();
          const body = (await res.text()).replace(
            " data-lf-server",
            " data-lf-release='r' data-lf-server",
          );
          await route.fulfill({ response: res, body });
        });
        await user.route("**/api/drafts*", answerActive);
        await user.route("**/api/state*", async (route) => {
          if (own.length) return answerActive(route);
          published ??= await route.fetch();
          await withSession(route, published, "passive");
        });
        await user.route("**/api/event", async (route) => {
          firstReq.resolve(route.request());
          await refuse(route);
        });

        const page = await openPage(await user.newPage(), served.url);
        await pick(page, "north");
        const req = await firstReq.promise;
        expect(own).toEqual([]);
        const land = async () => {
          const res = await user.request.post(req.url(), {
            data: req.postData() ?? undefined,
            headers: req.headers(),
          });
          await res.dispose();
        };
        if (!late) await land();
        await restarting(page, () => page.reload());
        if (late) {
          await expect(lost(page)).toContainText("Not sent: North");
          await land();
        }
        await expect(page.locator("#north")).toHaveAttribute("selected", "");
        await told(page);
        await expect(lost(page)).toHaveCount(0);
        if (!late) await expect(page.locator(".lf-live")).not.toContainText("Not sent");
        expect(await actsOf(served)).toEqual(["action"]);
        takeBrowserErrors(page);
      });
    });
  }
});

const SHORT = "2 short, ribbon ran out";
const NAMED = `Not sent: “${SHORT}”`;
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
/** Let the server take the page's next event and lose its answer. */
async function loseAnswer(page: Page) {
  const taken = Promise.withResolvers<void>();
  await page.route("**/api/**", async (route) => {
    if (route.request().url().includes("/api/event")) {
      await (await route.fetch()).dispose();
      taken.resolve();
    }
    await refuse(route);
  });
  return taken.promise;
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

  test("a tab that reloads by itself sends each change once", async ({
    browser,
    serve,
  }) => {
    const served = await serve(PACKING_PAGE);
    await withContext(browser, async (user) => {
      const page = await openOrders(user, served);
      const signalBack = await fillOffline(page);
      await state(page, 15).selectOption("Ready");
      await keeps(page, '"o15":"Ready"');
      await signalBack();
      await restarting(page, () => page.reload());
      await expect(line(page, 14)).toHaveValue(SHORT);
      await expect(state(page, 15)).toHaveValue("Ready");
      const both = { s14: SHORT, o15: "Ready" };
      await settledOn(page);
      // The tab may send the first change by itself just before it reloads.
      const sent = await valuesIn(served);
      expect(sent).toEqual(sent.length > 1 ? [{ s14: SHORT }, both] : [both]);
      await restarting(page, () => page.reload());
      await roundTrip(page);
      expect(await valuesIn(served)).toEqual(sent);
    });
  });

  for (const undone of [false, true])
    test(`a change the server took, its answer lost, ${undone ? "stays undone from another device" : "goes in once"}`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, async (user) => {
        const page = await openOrders(user, served);
        const taken = loseAnswer(page);
        await line(page, 14).fill(SHORT);
        await keeps(page, SHORT);
        await taken;
        await page.close();
        if (undone)
          await withContext(browser, async (other) => {
            const device = await openOrders(other, served);
            await expect(line(device, 14)).toHaveValue(SHORT);
            await device.keyboard.press("ControlOrMeta+z");
            await expect(line(device, 14)).toHaveValue("");
            await roundTrip(device);
          });
        const p = await openOrders(user, served);
        await settledOn(p);
        await expect(line(p, 14)).toHaveValue(undone ? "" : SHORT);
        expect(await valuesIn(served)).toEqual([
          { s14: SHORT },
          ...(undone ? ["undo"] : []),
        ]);
      });
    });

  for (const from of ["another device", "another tab"])
    test(`a later change from ${from} stands, and the words lost are named`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, (user) =>
        withContext(browser, async (device) => {
          const page = await openOrders(user, served);
          const other = await openOrders(
            from === "another tab" ? user : device,
            served,
          );
          await page.bringToFront();
          await fillOffline(page);
          await page.close();
          await other.bringToFront();
          await sending(other, "the later line", () => line(other, 15).fill("Tape"));
          const p = await openOrders(user, served);
          for (const again of [false, true]) {
            if (again) await restarting(p, () => p.reload());
            await expect(lost(p)).toContainText(NAMED);
            await expect(line(p, 15)).toHaveValue("Tape");
            await expect(line(p, 14)).toHaveValue("");
          }
          expect(await valuesIn(served)).toEqual([{ s15: "Tape" }]);
          await line(p, 14).fill("2 short");
          await expect.poll(async () => (await valuesIn(served)).length).toBe(2);
          await roundTrip(p);
          await expect(lost(p)).toContainText(NAMED);
          await line(p, 14).fill(SHORT);
          await settledOn(p);
        }),
      );
    });

  test("a change that arrives as the page puts one back stands", async ({
    browser,
    serve,
  }) => {
    const served = await serve(PACKING_PAGE);
    await withContext(browser, async (user) => {
      const page = await openOrders(user, served);
      await fillOffline(page);
      await page.close();
      const p = await user.newPage();
      await p.addInitScript(ENDED);
      await p.route(
        "**/api/event",
        async (route) => {
          await served.postEvent({
            kind: "action",
            revision: 1,
            widget: "packing",
            verb: "tune",
            detail: { values: { s15: "Tape" } },
            attempt: "d".repeat(64),
          });
          await route.continue();
        },
        { times: 1 },
      );
      await openPage(p, served.url);
      await expect(lost(p)).toContainText(NAMED);
      expect(await valuesIn(served)).toEqual([{ s15: "Tape" }]);
      await keeps(p, SHORT);
      takeBrowserErrors(p);
    });
  });

  for (const dropped of ["one", "both"])
    test(`of two tabs without a signal, ${dropped} closed, the later change stands`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, async (user) => {
        const one = await openOrders(user, served);
        const two = await openOrders(user, served);
        await one.bringToFront();
        await fillOffline(one);
        await two.bringToFront();
        const signalBack = await fillOffline(two, 15, "Tape");
        await one.close();
        if (dropped === "both") await two.close();
        else await signalBack();
        if (dropped === "one")
          await expect.poll(() => valuesIn(served)).toEqual([{ s15: "Tape" }]);
        const p = await openOrders(user, served);
        await expect(lost(p)).toContainText(NAMED);
        await expect(line(p, 15)).toHaveValue("Tape");
        await roundTrip(p);
        expect(await valuesIn(served)).toEqual([{ s15: "Tape" }]);
      });
    });

  for (const [how, next, stands] of [
    ["elsewhere on the page", packing(ORDERS, "<p>Van at four.</p>"), true],
    ["without the field", packing(order(14, "") + order(15)), false],
    ["with another form", packing(ORDERS + order(16)), false],
  ] as const)
    test(`a version changed ${how} ${stands ? "takes the change" : "names it"}`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, async (user) => {
        const page = await openOrders(user, served);
        await fillOffline(page);
        await page.close();
        await served.publish(2, next, "changed");
        const p = await openPage(await user.newPage(), served.baseUrl);
        if (stands) {
          await expect(line(p, 14)).toHaveValue(SHORT);
          await settledOn(p);
        } else await expect(lost(p)).toContainText(NAMED);
        expect(await valuesIn(served)).toEqual(stands ? [{ s14: SHORT }] : []);
      });
    });

  test("an undo of a setting is named, and the setting stands", async ({
    browser,
    serve,
  }) => {
    const served = await serve(PACKING_PAGE);
    await withContext(browser, async (user) => {
      const page = await openOrders(user, served);
      await sending(page, "the line", () => line(page, 14).fill(SHORT));
      await roundTrip(page);
      await loseSignal(page);
      await page.getByRole("heading", { name: "Orders" }).click();
      await page.keyboard.press("ControlOrMeta+z");
      await expect(line(page, 14)).toHaveValue("");
      await keeps(page, '"undoes":"');
      await page.close();
      const p = await openOrders(user, served);
      await expect(lost(p)).toContainText("Undo failed: Changed “Packing”");
      await expect(line(p, 14)).toHaveValue(SHORT);
      expect(await valuesIn(served)).toEqual([{ s14: SHORT }]);
    });
  });

  test("a form sent goes back in unsent, and its sending is named", async ({
    browser,
    serve,
  }) => {
    const served = await serve(packing(`${ORDERS}<button>Send orders</button>`));
    await withContext(browser, async (user) => {
      const page = await openOrders(user, served);
      await fillOffline(page);
      await page.getByRole("button", { name: "Send orders" }).click();
      await keeps(page, "Packing");
      await page.close();
      const p = await openOrders(user, served);
      await expect(line(p, 14)).toHaveValue(SHORT);
      await expect(lost(p)).toContainText(
        "Not sent: O14: Packing, s14: 2 short, ribbon ran out",
      );
      await roundTrip(p);
      expect((await changesIn(served)).map((e) => e["verb"])).toEqual(["tune"]);
    });
  });

  for (const [reaches, blocked] of [
    ["nothing", "/api/"],
    ["all but its sends", "/api/event"],
  ] as const)
    test(`a page opened again while ${reaches} gets through puts the change back later`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(PACKING_PAGE);
      await withContext(browser, async (user) => {
        const page = await openOrders(user, served);
        await fillOffline(page);
        await page.close();
        const between = await user.newPage();
        await between.addInitScript(ENDED);
        await loseSignal(between, blocked);
        await between.goto(served.url);
        await between.waitForFunction(
          () => document.body.dataset["lfPresented"] === "1",
        );
        if (blocked === "/api/event")
          await expect(line(between, 14)).toHaveValue(SHORT);
        await keeps(between, SHORT);
        await between.close();
        expect(await valuesIn(served)).toEqual([]);
        const p = await openOrders(user, served);
        await expect(line(p, 14)).toHaveValue(SHORT);
        await settledOn(p);
        expect(await valuesIn(served)).toEqual([{ s14: SHORT }]);
      });
    });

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
    const instead = first.getByLabel("Instead");
    // The words save a second after the last letter, and stand unsaved until then.
    await context.clock.pauseAt(Date.now() + 1_000);
    await instead.pressSequentially("Two trays");
    for (const _ of "trays") await first.keyboard.press("ArrowLeft");
    await other.getByLabel("Quantity").fill("3");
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
        return first.getByLabel("Quantity").inputValue();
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
