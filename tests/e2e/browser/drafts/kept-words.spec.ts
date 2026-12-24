/** Words and acts the page's server never took, kept by the browser past the tab they
 *  were written in: back in their box as unsent words (or named as unsent acts) when
 *  the page next opens, and gone from the browser once the server answers for them. */
import type { APIResponse, Page, Request, Route } from "playwright/test";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import { postUserEvent, storedDrafts, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  draftControl,
  openPage,
  panelControl,
  panelView,
  pressDraftControl,
  refuse,
  sending,
  told,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import {
  BOX,
  composeWith,
  expectErrorWaitsInMenu,
  expectPanelSays,
  heardDraft,
  heardDraftSettled,
  NOTED_PAGE,
  pageComment,
  press,
  restarting,
  storedDraftText,
  tabDrafts,
  withContext,
} from "./helpers.ts";
import {
  actsOf,
  FIRST,
  leftBehind,
  NOT_SENT,
  nothingKept,
  type OutageSession,
  pick,
  runBackgroundDrop,
  runEndedPendingThread,
  runUnsentPickOutage,
  SECOND,
  SEND,
  type Served,
  TRIP_PAGE,
  UNHEARD,
  unanswered,
  unlinkDrafts,
  withOutage,
} from "./kept-words-support.ts";

test.use({ watchShifts: false });

const keyboard = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const commentsOf = async (served: Served) =>
  (await served.readEvents()).filter((e) => e.kind === "comment").map((e) => e["text"]);
const draftTexts = async (page: Page) =>
  Object.values(await storedDrafts(page)).map((d) => d?.text ?? "");
const unsentKeys = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.includes("lf-unsent:")),
  );

test.describe("kept unsent words and acts across outages", { tag: "@firefox" }, () => {
  test("offline typed, sent, ENDED, corrupt-entry, and never-read-state comments come back unsent", async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const run = (fn: (s: OutageSession) => Promise<void>) =>
      withOutage(browser, serve, isolatedSession.env, NOTED_PAGE, fn);

    for (const sent of [true, false]) {
      await test.step(`server gone (${sent ? "sent" : "typed"})`, () =>
        run(async ({ served, user, outage, reopen }) => {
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
          await press(p, "g", "i");
          await expect(p.locator(BOX)).toBeFocused();
          await expect(p.locator(BOX)).toHaveJSProperty("value", FIRST);
          expect(await draftTexts(p)).toEqual([FIRST]);
          expect(await commentsOf(served)).toEqual([]);
          await sending(p, "the comment", () => p.keyboard.press(SEND));
          expect(await commentsOf(served)).toEqual([FIRST]);
          await nothingKept(p);
        }));
    }

    await test.step("ENDED tab at unsent comment URL reports no missing thread across reload", () =>
      runEndedPendingThread(browser, serve, isolatedSession.env));

    await test.step("unreadable localStorage entries leave valid kept words intact", () =>
      run(async ({ served, user, outage, reopen }) => {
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
        await press(p, "g", "i");
        await expect(p.locator(BOX)).toHaveJSProperty("value", FIRST);
      }));

    await test.step("words written on a page that never read /api/state come back", () =>
      run(async ({ served, user, outage, reopen }) => {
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
      }));
  });

  test("admitted, refused, cleared, discarded, and multi-tab kept words reconcile cleanly", async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const run = (html: string, fn: (s: OutageSession) => Promise<void>) =>
      withOutage(browser, serve, isolatedSession.env, html, fn);

    for (const thenWords of [null, SECOND] as const) {
      await test.step(`comment the log already took (${thenWords ? "then another" : "alone"})`, () =>
        run(NOTED_PAGE, async ({ served, user, outage, reopen }) => {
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
          await page.route("**/api/news*", refuse);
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
        }));
    }

    await test.step("refused comment says not sent once across reload", async () => {
      const served = await serve(NOTED_PAGE);
      await withContext(browser, async (user) => {
        const page = await openPage(await user.newPage(), served.url);
        await page.route("**/api/event", (r) =>
          r.fulfill({
            status: 400,
            json: { ok: false, final: true, error: "refused" },
          }),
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
    });

    await test.step("cleared comment drafts stay away after outage", () =>
      run(NOTED_PAGE, async ({ served, user, outage, reopen }) => {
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
      }));

    await test.step("discarded lf-draft edit stays away after outage", () =>
      run(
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
      await test.step(`words finished in another tab stay finished (${finish})`, async () => {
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
          for (const pat of ["**/api/news*", "**/api/state*", "**/api/drafts"])
            await first.route(pat, refuse);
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

    await test.step("two tabs closed at once merge both drafts", () =>
      run(NOTED_PAGE, async ({ served, user, outage, reopen }) => {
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
      }));

    for (const saved of [false, true]) {
      await test.step(`two comments sent on one passage merge (${saved ? "saved" : "unsaved"})`, () =>
        run(NOTED_PAGE, async ({ served, user, outage, reopen }) => {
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
          await press(p, "g", "i");
          await expect(p.locator(BOX)).toHaveJSProperty(
            "value",
            `${FIRST}\n\n${SECOND}`,
          );
          expect(await commentsOf(served)).toEqual([]);
        }));
    }

    await test.step("reply under an unsent comment comes back with it", () =>
      run(NOTED_PAGE, async ({ served, user, outage, reopen }) => {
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
      }));
  });

  test("background tab drop, published page without drafts, and ordinary session leave no stray storage", async ({
    browser,
    serve,
  }) => {
    await test.step("saved words outlive a background drop when server loses drafts.json", () =>
      runBackgroundDrop(browser, serve));

    await test.step("words stay kept across a published page that hears of no drafts", async () => {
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

    await test.step("ordinary online session writes zero lf-unsent entries", async () => {
      const served = await serve(NOTED_PAGE);
      await withContext(browser, async (user) => {
        const page = await user.newPage();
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
    });
  });

  test("unsent picks are named until acted on, survive changes, exclude undone or admitted acts, and settle on passive sessions", async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const runTrip = (fn: (s: OutageSession) => Promise<void>) =>
      withOutage(browser, serve, isolatedSession.env, TRIP_PAGE, fn);

    await test.step("pick made while server gone is named once until re-picked", () =>
      runUnsentPickOutage(browser, serve, isolatedSession.env));

    await test.step("pick left while closing with server up is named", async () => {
      const served = await serve(TRIP_PAGE);
      const port = Number(new URL(served.baseUrl).port);
      await withContext(browser, async (user) => {
        const page = await openPage(await user.newPage(), served.url);
        await user.route("**/api/event", refuse);
        await pick(page, "north");
        await page.close();
        await leftBehind(user, port, "North");
        await user.unroute("**/api/event", refuse);
        const p = await openPage(await user.newPage(), served.url);
        await expectPanelSays(p, "Not sent: Chose “North”");
        expect(await actsOf(served)).toEqual([]);
      });
    });

    await test.step("pick left with a comment waits in Errors menu until comment sends", () =>
      runTrip(async ({ served, user, port, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], async () => {
          await pick(page, "north");
          await writeField(await pageComment(page), FIRST);
          await page.keyboard.press(SEND);
          await unanswered(page);
        });
        await leftBehind(user, port, "North");
        const p = await reopen();
        await expect(await pageComment(p)).toHaveJSProperty("value", FIRST);
        await expectErrorWaitsInMenu(p, "Not sent: Chose “North” in “Where?”");
        await pageComment(p);
        await sending(p, "the comment", () => p.keyboard.press(SEND));
        expect(await commentsOf(served)).toEqual([FIRST]);
        await expectPanelSays(p, "Not sent: Chose “North”");
        await pick(p, "north");
        await expectPanelSays(p, "Not sent", false);
      }));

    await test.step("page revision meanwhile still leaves unsent pick named", () =>
      runTrip(async ({ served, user, port, baseUrl, outage, reopen }) => {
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
        await expectPanelSays(p, "Not sent: Chose “North”");
      }));

    await test.step("multiple unsent acts exclude undone and admitted ones", () =>
      runTrip(async ({ served, user, port, baseUrl, outage, reopen }) => {
        const page = await openPage(await user.newPage(), served.url);
        await outage([page], async () => {
          await pick(page, "june");
          await keyboard.waitFor("undoOffered", page, [true]);
          await page.keyboard.press("ControlOrMeta+z");
          await expect(page.locator("#june")).not.toHaveAttribute("selected", "");
          for (const option of ["south", "july", "train"]) await pick(page, option);
        });
        const [south] = await leftBehind(user, port, "Train", 3);
        await postUserEvent(baseUrl(), {
          kind: "action",
          revision: 1,
          widget: "where",
          verb: "choose",
          detail: { value: ["south"] },
          answered: true,
          attempt: south!.attempt,
        });
        const p = await reopen();
        await expect(p.locator("#south")).toHaveAttribute("selected", "");
        await expectPanelSays(p, "Not sent: Chose “Train” in “How?”");
        await pick(p, "train");
        await expectPanelSays(p, "Not sent: Chose “July” in “When?”");
        await (await panelControl(p, "errors")).click();
        await expect(
          p.locator(panelView("errors")).locator(".lf-fp-error-words b"),
        ).toHaveText(["Not sent: Chose “July” in “When?”"]);
      }));

    for (const late of [false, true]) {
      await test.step(`passive visitor first pick (${late ? "late" : "landed"})`, async () => {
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
            await expectPanelSays(page, "Not sent: Chose “North”");
            await land();
          }
          await expect(page.locator("#north")).toHaveAttribute("selected", "");
          await told(page);
          await expectPanelSays(page, "Not sent", false);
          if (!late)
            await expect(page.locator(".lf-live")).not.toContainText("Not sent");
          expect(await actsOf(served)).toEqual(["action"]);
          takeBrowserErrors(page);
        });
      });
    }
  });
});
