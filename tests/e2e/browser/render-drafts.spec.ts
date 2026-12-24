/** A revision that replaces the document keeps a panel reply and the reader's place. */
import type { Locator, Page } from "playwright/test";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import type * as VersionPicker from "../../in_page/version_picker.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { PROBE_POLL_MS } from "../harness/session.ts";
import {
  openPage,
  panelView,
  rendered,
  scrollSettled,
  told,
  waitForRevision,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

const PANEL = ".lf-floating-panel";
const PANEL_THREAD = panelView("thread");

const LANDING_WORDS =
  "This message has enough words in it to wrap over several lines in the panel, " +
  "so that a thread of a dozen of them is taller than the list's scrollport. ";

function editingRevisionSource(mode: string): string {
  const body =
    '<h1 id="subject">Editor continuity</h1>' +
    '<p id="passage">A stable passage stays exact across the revision.</p>' +
    '<textarea id="authored-draft" aria-label="Authored draft" style="height:80px"></textarea>' +
    '<lf-draft id="draft-root"><pre>Current editable text.</pre></lf-draft>' +
    '<lf-group id="choice-root" label="Which choice?"><h2 id="choice-root-h">Which choice?</h2>' +
    '<lf-options id="options-root"><lf-option id="initial">Initial choice</lf-option></lf-options></lf-group>' +
    '<lf-test-plan id="command-root" label="Tasks"><lf-test-task id="seat-root" status="active" talk>What should we do?</lf-test-task></lf-test-plan>';
  const module = `<script type="module">
window.__rendererLifetime={birth:performance.timeOrigin,hits:0,version:'${mode}'};
addEventListener('renderer-lifetime-probe',()=>window.__rendererLifetime.hits++);
</script>`;
  return leafPage("Editor continuity", body).replace("</head>", `${module}</head>`);
}

async function openPanelThread(page: Page, threadId: string): Promise<Locator> {
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  if ((await view.count()) > 0) return view;

  await threadReading.waitFor("threadRow", page, [threadId]);
  const row = await threadReading.call("threadRow", page, threadId);
  if (!row) throw new Error(`the page holds no thread ${threadId}`);

  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) !== "threads") {
    await rendered(page);
    await page.locator(".lf-fp-leaf").click();
    await page.locator(panelView("threads")).waitFor();
    await panelMotion.waitFor("settled", page, [true, "threads"], {
      polling: PROBE_POLL_MS,
    });
  }

  await page.locator(`.lf-fp-thread[data-lf-key="${row.key}"]`).click();
  await expect(view).toBeVisible();
  await panelMotion.waitFor("settled", page, [true, "thread"], {
    polling: PROBE_POLL_MS,
  });
  await scrollSettled(page);
  return view;
}

async function writeIntoField(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el) => {
    (el as HTMLElement & { select?: () => void }).select?.();
  });
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  if (
    (!text || isFirefox) &&
    (await box.evaluate((el) => Boolean((el as HTMLInputElement).value)))
  ) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

test("executable revision keeps a reader who scrolled away from their reply", async ({
  page,
  serve,
}) => {
  const served = await serve(editingRevisionSource("before"));
  const [root] = served.appendEvents([
    {
      kind: "comment",
      author: "user",
      revision: 1,
      text: `Thread 0 opening. ${LANDING_WORDS}`,
    },
  ]);
  if (!root) throw new Error("failed to seed opening thread");
  served.appendEvents(
    Array.from({ length: 23 }, (_, i) => {
      const turn = i + 1;
      const isAgent = turn % 2 === 1;
      return {
        kind: "reply",
        author: isAgent ? "agent" : "user",
        ...(isAgent ? { agent: "Codex" } : {}),
        parent: root,
        text: `Turn ${turn} of thread 0. ${LANDING_WORDS}`,
      };
    }),
  );

  await openPage(page, served.baseUrl);
  const view = await openPanelThread(page, root);
  const scroller = `${PANEL_THREAD}[data-lf-thread="${root}"]`;
  const reply = page.locator(".lf-fp-field leaf-text");
  const words = "Words the reader left to read on.";
  await writeIntoField(reply, words);

  await view.evaluate((list) => {
    list.scrollTop = 0;
  });
  await scrollSettled(page, scroller);
  await expect(reply).toBeFocused();
  const held = await view.evaluate((list) => list.scrollTop);
  expect(
    await view.evaluate((list) => list.scrollHeight > list.clientHeight + 100),
  ).toBe(true);

  const birth = await page.evaluate(() => performance.timeOrigin);
  await served.publish(
    2,
    editingRevisionSource("after"),
    "Change real inline module body",
  );
  await told(page);
  if ((await page.evaluate(() => performance.timeOrigin)) === birth) {
    await versionPicker.call("openLatest", page);
  }
  await waitForRevision(page, 2);
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(birth);

  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", words);
  await scrollSettled(page, scroller);
  const after = await view.evaluate((list) => list.scrollTop);
  expect(Math.abs(after - held)).toBeLessThanOrEqual(2);
});
