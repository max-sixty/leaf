/** A revision that replaces the document keeps a panel reply and the reader's place. */
import type { Locator } from "playwright/test";
import type * as VersionPicker from "../../in_page/version_picker.ts";
import { openPanelThread } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import {
  openPage,
  panelView,
  scrollSettled,
  told,
  waitForRevision,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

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
  const root = "long-thread";
  const served = await serve(editingRevisionSource("before"), {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: root,
        text: `Opening. ${LANDING_WORDS}`,
      },
      ...Array.from({ length: 23 }, (_, i) => ({
        kind: "reply" as const,
        ...(i % 2 === 0
          ? { author: "agent" as const, agent: "Codex" }
          : { author: "user" as const }),
        parent: root,
        text: `Turn ${i + 1}. ${LANDING_WORDS}`,
      })),
    ],
  });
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
