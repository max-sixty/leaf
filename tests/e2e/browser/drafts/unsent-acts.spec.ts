/** Acts on threads that the server never took: the page next opened in the browser names
 *  each by what it acted on, however alike two of them read. */
import type { BrowserContext, Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  openPanelThread,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  loseSignal,
  openPage,
  panelControl,
  panelView,
  roundTrip,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import { reactionOn } from "../reactions/helpers.ts";
import { lostError, restarting, withContext } from "./helpers.ts";

test.use({ watchShifts: false });

const EVERY_ENGINE = { tag: ["@firefox", "@webkit"] };
const PAGE = leafPage(
  "Trip",
  '<h1>Trip</h1><p id="boat">The boat leaves at nine.</p>' +
    '<p id="train">The train leaves at ten.</p>',
);

const keptActs = (page: Page) =>
  page.evaluate(
    () => Object.keys(localStorage).filter((k) => k.includes("lf-unsent-act:")).length,
  );
const control = (page: Page, name: "resolve" | "reopen") =>
  page.locator(`.lf-fp-thread-controls .lf-${name}`);
const errors = async (page: Page): Promise<Locator> => {
  await (await panelControl(page, "errors")).click();
  return page.locator(panelView("errors")).locator(".lf-fp-error-words b");
};
async function react(page: Page, root: string, message: string, emoji: string) {
  const view = await openPanelThread(page, root);
  const at = view.locator(`.lf-msg[data-lf-message="${message}"]`);
  await at.hover();
  await at.locator(".lf-react-trigger").click();
  const palette = at.locator(".lf-react-palette");
  await reactionOn(palette, emoji).click();
  await expect(palette).toHaveCount(0);
  await expect(reactionOn(at, emoji)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
}
// The page opened again, with a signal, once `act` was done without one.
async function closedOn(
  user: BrowserContext,
  url: string,
  act: (page: Page) => Promise<void>,
) {
  const page = await openPage(await user.newPage(), url);
  await loseSignal(page, "/api/event");
  await act(page);
  await expect.poll(() => keptActs(page)).toBeGreaterThan(0);
  await page.close();
  takeBrowserErrors(page);
  return openPage(await user.newPage(), url);
}

test(
  "two messages given the same reaction are each named",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const served = await serve(PAGE);
    const boat = await appendComment(served, "Is nine right?", {
      anchor: { element: "boat" },
    });
    const nine = (await appendAgentReply(served, boat, "Nine, from the pier.")).id;
    const train = await appendComment(served, "Is ten right?", {
      anchor: { element: "train" },
    });
    const ten = (await appendAgentReply(served, train, "Ten, from platform two.")).id;
    await withContext(browser, async (user) => {
      const page = await closedOn(user, served.baseUrl, async (page) => {
        await react(page, boat, nine, "👍");
        await react(page, train, ten, "👍");
      });
      await expect(await errors(page)).toHaveCount(2);
    });
  },
);

test(
  "a reaction that wasn't sent stays named when another message is given the same one",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const served = await serve(PAGE);
    const boat = await appendComment(served, "Is nine right?", {
      anchor: { element: "boat" },
    });
    const nine = (await appendAgentReply(served, boat, "Nine, from the pier.")).id;
    const train = await appendComment(served, "Is ten right?", {
      anchor: { element: "train" },
    });
    const ten = (await appendAgentReply(served, train, "Ten, from platform two.")).id;
    await withContext(browser, async (user) => {
      const page = await closedOn(user, served.baseUrl, (page) =>
        react(page, boat, nine, "👍"),
      );
      await expect(lostError(page)).toContainText("Not sent: 👍 reaction");
      await react(page, train, ten, "👍");
      await roundTrip(page);
      await restarting(page, () => page.reload());
      await expect(lostError(page)).toContainText("Not sent: 👍 reaction");
      await react(page, boat, nine, "👍");
      await roundTrip(page);
      await expect(lostError(page)).toHaveCount(0);
    });
  },
);

test(
  "two threads that open with the same words are each named when their resolves are lost",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const served = await serve(PAGE);
    const roots: string[] = [];
    for (const element of ["boat", "train"]) {
      roots.push(
        await appendComment(served, "Is this still right?", { anchor: { element } }),
      );
    }
    await withContext(browser, async (user) => {
      const page = await closedOn(user, served.baseUrl, async (page) => {
        for (const root of roots) {
          const view = await openPanelThread(page, root);
          await control(page, "resolve").click();
          await expect(view).toBeHidden();
        }
      });
      await expect(await errors(page)).toHaveCount(2);
    });
  },
);

test(
  "a thread resolved then reopened without a signal is named by the reopen alone",
  EVERY_ENGINE,
  async ({ browser, serve }) => {
    const served = await serve(PAGE);
    const root = await appendComment(served, "Is nine right?", {
      anchor: { element: "boat" },
    });
    await withContext(browser, async (user) => {
      const page = await closedOn(user, served.baseUrl, async (page) => {
        const view = await openPanelThread(page, root);
        await control(page, "resolve").click();
        await expect(view).toBeHidden();
        await openPanelThread(page, root);
        await control(page, "reopen").click();
        await expect(control(page, "resolve")).toBeVisible();
      });
      await expect(await errors(page)).toHaveText([/Not sent: Reopened/]);
    });
  },
);
