/** Meaningful news from successfully presented server readings, heard in the live
 *  region and shown by the Leaf icon. */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import {
  claimHookedSession,
  PANEL_PAGE,
  panelField,
  postUserComment,
  runLeaf,
  runLeafJson,
  runLeafPython,
  startWorking,
  stopHookedTurn,
} from "../harness/page-doors.ts";
import { openPage, told } from "../harness/waits.ts";

interface LiveRegionWindow extends Window {
  __lfLiveRegionChanges?: string[];
}

async function observeLiveRegion(page: Page): Promise<void> {
  await page.evaluate(() => {
    const live = document.querySelector(".lf-live");
    if (!live) throw new Error("missing .lf-live");
    const changes: string[] = [];
    (window as LiveRegionWindow).__lfLiveRegionChanges = changes;
    new MutationObserver(() => {
      changes.push(live.textContent ?? "");
    }).observe(live, { childList: true, characterData: true, subtree: true });
  });
}

async function postAgentReply(
  pageDir: string,
  responds: string,
  text: string,
  question: boolean,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  await runLeafPython(
    "import sys; from pathlib import Path; from leaf.agents import thread; " +
      "thread.post_reply(Path(sys.argv[1]), {'responds': sys.argv[2]}, sys.argv[3], " +
      "question=(sys.argv[4] == 'true'))",
    [pageDir, responds, text, String(question)],
    env,
  );
}

async function failAgentAnswer(
  pageDir: string,
  responds: string,
  failure: string,
  text: string,
  attempt: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  await runLeafPython(
    "import sys; from pathlib import Path; from leaf.agents import thread; " +
      "thread.fail_answer(Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], " +
      "attempt=sys.argv[5])",
    [pageDir, responds, failure, text, attempt],
    env,
  );
}

test("a reply asking the user is heard whole and counted on the leaf", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await postUserComment(page, served.baseUrl, "What should change?");
  await openPage(page, served.url);
  const toggle = page.locator(".lf-fp-leaf");
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await postAgentReply(
    served.pageDir,
    root,
    "I changed the route. Does this answer your question?",
    true,
    isolatedSession.env,
  );
  await told(page);
  // One fact: the question is the reply, not a second clause beside it.
  await expect(page.locator(".lf-live")).toHaveText(
    /^I changed the route\. Does this answer your question\?(?! ·)/,
  );
  await expect(toggle.locator(".lf-fp-badge")).toHaveText("1");
  await expect(toggle.locator(".lf-fp-news-dot")).toHaveAttribute("data-lf-shown", "");
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");
  await expect(toggle).toBeFocused();
});

test("a new agent comment is announced without moving focus", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  const toggle = page.locator(".lf-fp-leaf");
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Agent note",
      "--text",
      "A new page-wide agent note.",
    ],
    isolatedSession.env,
  );
  await told(page);
  await expect(page.locator(".lf-live")).toHaveText(/^A new page-wide agent note\./);
  await expect(panelField(page)).not.toHaveAttribute(
    "placeholder",
    /page-wide agent note/,
  );
  await expect(toggle).toBeFocused();
});

test("a failed answer is heard and counted on the leaf", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await postUserComment(page, served.baseUrl, "Please run this request.");
  await openPage(page, served.url);
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await failAgentAnswer(
    served.pageDir,
    root,
    "turn_failed",
    "The agent turn ended before completion.",
    "response-failed-attempt",
    isolatedSession.env,
  );
  await told(page);
  await expect(page.locator(".lf-live")).toHaveText("Not answered");
  await expect(page.locator(".lf-fp-leaf .lf-fp-badge")).toHaveText("1");
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");
});

test("an edited agent message is heard as an edit", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("g");

  const original = await runLeafJson<{ id: string }>(
    [
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Note",
      "--text",
      "Initial note.",
    ],
    isolatedSession.env,
  );
  await told(page);
  await runLeaf(
    ["thread", "edit", served.pageDir, original.id, "--text", "Current note."],
    isolatedSession.env,
  );
  await told(page);

  await expect(page.locator(".lf-live")).toHaveText(/^Edited: Current note\./);
  await page.keyboard.press("Escape");
  await expect(panelField(page)).not.toHaveAttribute("placeholder", /Current note/);
});

test("initial history and repeated stage readings are quiet", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await postUserComment(page, served.baseUrl, "What changed?");
  await postAgentReply(
    served.pageDir,
    root,
    "The initial historical answer.",
    false,
    isolatedSession.env,
  );
  await openPage(page, served.url);
  const history = /The initial historical answer/;
  await expect(panelField(page)).not.toHaveAttribute("placeholder", history);

  // A fresh accepted status reading must not rediscover historical content. The
  // history was news on the first reading, so the live region already holds it; what
  // the region says after that is the status's own announcement alone.
  await observeLiveRegion(page);
  await claimHookedSession(served.pageDir, isolatedSession.env);
  await startWorking(served.pageDir, "Checking", isolatedSession.env);
  await told(page);
  await expect(panelField(page)).not.toHaveAttribute("placeholder", history);
  await expect(page.locator(".lf-live")).toHaveText(/^Checking/);
  const changes = await page.evaluate(
    () => (window as LiveRegionWindow).__lfLiveRegionChanges ?? [],
  );
  expect(changes.filter((words) => history.test(words))).toEqual([]);
});

test("the agent starting work is said by the status not a notice", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await claimHookedSession(served.pageDir, isolatedSession.env);
  await stopHookedTurn(isolatedSession.env);
  await openPage(page, served.url);

  let taskId: string | undefined;
  for (const line of ["Checking the page", "Using a tool"]) {
    taskId = await startWorking(served.pageDir, line, isolatedSession.env, taskId);
    await told(page);
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");
    await expect(panelField(page)).toHaveAttribute(
      "placeholder",
      new RegExp(`^${line}`),
    );
  }
});
