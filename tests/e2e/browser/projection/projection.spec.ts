/** Live projection, absorbed inputs, send-and-pause thread folds, and fragment arrival
 *  ranking against saved reading positions. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as QuestionCounts from "../../../in_page/question_counts.ts";
import { openPanelThread, textField, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  draftControl,
  openPage,
  pressDraftControl,
  roundTrip,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const questionCounts = inPage<typeof QuestionCounts>(
  "tests/in_page/question_counts.js",
);

const PAGES_DIR = path.join(REPO_ROOT, "tests", "fixtures", "pages");
const COMMAND_HUB_HTML = fs.readFileSync(
  path.join(PAGES_DIR, "command-hub.html"),
  "utf8",
);
const COMMAND_HUB_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(PAGES_DIR, "command-hub.layer.json"), "utf8"),
) as string[];
const COMMAND_HUB_DATA: Readonly<Record<string, unknown>> = JSON.parse(
  fs.readFileSync(path.join(PAGES_DIR, "command-hub.data.json"), "utf8"),
) as Record<string, unknown>;
const COMMAND_HUB_PAGE_DIR = path.join(PAGES_DIR, "command-hub.page");

const REF_PAGE = leafPage(
  "refs",
  `
<h1 id="h">Feeder placement</h1>
${Array.from(
  { length: 10 },
  (_, i) => `<p>Fill paragraph ${i}, long enough to take a line of its own.</p>`,
).join("")}
<lf-tabs id="projects">
  <lf-tab id="tab-feeders" label="Winter feeders">
    <p id="p-feeders">Two of the four feeders are mounted.</p>
  </lf-tab>
  <lf-tab id="tab-bath" label="Heated bird bath">
    <p id="p-bath">The thermostat arrived cracked and a replacement is on order.</p>
  </lf-tab>
</lf-tabs>
<section id="tail">
${Array.from(
  { length: 16 },
  (_, i) =>
    `<p>Tail fill, paragraph ${i}, long enough to stand as a landmark of its own.</p>`,
).join("")}
<p id="tail-end">The last words on the page, where a user who read to the end is.</p>
</section>
`,
);

async function expectQuestionsAnswered(page: Page, answered: string): Promise<void> {
  await expect
    .poll(() => questionCounts.call("questionsAnswered", page))
    .toBe(answered);
}

async function serveCommandHub(serve: ServeFixture, env: NodeJS.ProcessEnv) {
  const served = await serve(COMMAND_HUB_HTML, {
    packages: COMMAND_HUB_PACKAGES,
    pageFilesDir: COMMAND_HUB_PAGE_DIR,
  });
  for (const [name, value] of Object.entries(COMMAND_HUB_DATA)) {
    await runLeaf(
      ["data", "set", served.pageDir, name, "--text", JSON.stringify(value)],
      env,
    );
  }
  return served;
}

for (const provided of ["ledger_id,amount\n7,42", "\nledger_id,amount\n7,42  \n"]) {
  test(`command hub keeps an absorbed input fulfilled (${JSON.stringify(provided)})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serveCommandHub(serve, isolatedSession.env);
    await openPage(page, served.baseUrl);

    const draft = page.locator("#ledger-cargo");
    await draftControl(page, "edit", "ledger-cargo").click();
    const editor = draft.locator("leaf-text");
    if (provided.startsWith("\n")) {
      // CodeMirror's bulk insertText drops a leading LF; enter that line via Shift+Enter.
      await writeField(editor, "");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.insertText(provided.slice(1));
    } else {
      await writeField(editor, provided);
    }
    await expect(textField(draft)).toHaveJSProperty("value", provided);
    await pressDraftControl(page, "save", "ledger-cargo");
    await roundTrip(page);
    await expectQuestionsAnswered(page, "1/5");
    await expect(page.locator(".lf-fp-leaf")).toHaveAttribute(
      "aria-label",
      /^Threads · [1-9]\d* questions?/,
    );

    const honoring = COMMAND_HUB_HTML.replace(
      /<lf-draft id="ledger-cargo" required>[\s\S]*?<\/lf-draft>/,
      `<lf-draft id="ledger-cargo"><pre>\n${provided}</pre></lf-draft>`,
    )
      .replace(
        /<section\s+id="decision-ledger-fixture-region"[^>]*>/,
        '<div id="decision-ledger-fixture-region">',
      )
      .replace(
        "</lf-draft>\n              </section>",
        "</lf-draft>\n              </div>",
      );
    expect(honoring).not.toContain('<section id="decision-ledger-fixture-region"');

    await served.publish(2, honoring, "input absorbed");
    await waitForRevision(page, 2);

    await expectQuestionsAnswered(page, "1/5");
    await expect(page.locator(".lf-fp-leaf")).toHaveAttribute(
      "aria-label",
      /^Threads · [1-9]\d* questions?/,
    );
    await expect(page.locator("#ledger-cargo")).not.toHaveAttribute("required");
    await expect(page.locator("#ledger-cargo")).not.toHaveAttribute(
      "data-lf-user-override",
    );
    await expect(page.locator("#ledger-fixture")).toBeVisible();
    await draftControl(page, "edit", "ledger-cargo").click();
    await expect(textField(page.locator("#ledger-cargo"))).toHaveJSProperty(
      "value",
      provided,
    );
  });
}

test("atlas send-and-pause is one thread fold across reply, resolution, and undo", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveCommandHub(serve, isolatedSession.env);
  await openPage(page, served.url);

  const goal = page.locator("#goal-parser");
  const seat = goal.locator(".atlas-task-threads");
  await goal.locator(".atlas-task-comment").click();
  await writeField(
    seat.locator(".lf-response-control"),
    "Finish the current hunk, then park here.",
  );
  await sending(page, "the held send", () =>
    seat.getByRole("button", { name: "Send & pause", exact: true }).click(),
  );
  await expect(page.locator(".lf-live")).toHaveText("Held until resolved");
  await page.locator("#atlas-record .lf-activity-news").click();
  const paused = page.locator("#atlas-record .lf-activity-row").first();
  await expect(paused).toContainText("Me paused");
  await expect(paused.locator(".lf-activity-target")).toHaveText(
    "Replace the XML parser",
  );
  await expect(paused).toContainText("Finish the current hunk, then park here.");

  const root = (await served.readEvents()).find(
    (event) => event["holds"] === "goal-parser",
  );
  expect(root).toBeDefined();
  const rootId = String(root!["id"]);

  await textField(seat, { name: "Reply", exact: true }).scrollIntoViewIfNeeded();
  const reply = JSON.parse(
    await runLeaf(
      [
        "thread",
        "reply",
        served.pageDir,
        rootId,
        "--text",
        "The hunk is **complete**; see [the run](https://example.com/run) and park.",
      ],
      isolatedSession.env,
    ),
  ) as { agent: string };
  await told(page);

  await seat.getByRole("button", { name: "1 new", exact: true }).click();
  const inlineLink = seat.locator('a[href="https://example.com/run"]');
  await expect(inlineLink).toHaveAttribute("target", "_blank");
  await expect(inlineLink).toHaveAttribute("data-lf-external", "");

  await page.locator("#atlas-record .lf-activity-news").click();
  const replied = page.locator("#atlas-record .lf-activity-row").first();
  await expect(replied.locator(".lf-activity-line")).toContainText(
    `${reply.agent} replied`,
  );
  await expect(replied.locator(".lf-activity-excerpt")).toHaveText(
    "The hunk is complete; see the run and park.",
  );

  await openPanelThread(page, rootId);
  await sending(page, "the resolution", () =>
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click(),
  );
  await page.locator("#atlas-record .lf-activity-news").click();
  const released = page.locator("#atlas-record .lf-activity-row").first();
  await expect(released).toContainText(
    "Me resolved “Finish the current hunk, then park here.”",
  );

  await undo(page);
  await page.locator("#atlas-record .lf-activity-news").click();
  await expect(released).toHaveAttribute("data-lf-withdrawn", "");
  await expect(released).toContainText("withdrawn");
  expect(
    (await served.readEvents())
      .map((event) => event.kind)
      .filter((kind) => kind === "comment" || kind === "resolve" || kind === "undo"),
  ).toEqual(["comment", "resolve", "undo"]);
});

test("a fragment arrival opens its tab and yields to saved reading position on reload", async ({
  page,
  serve,
}) => {
  const served = await serve(REF_PAGE);
  const waitOnscreen = async (id: string) => {
    const handle = await page.waitForFunction((targetId: string) => {
      const rect = document.getElementById(targetId)?.getBoundingClientRect();
      return Boolean(
        rect && rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight,
      );
    }, id);
    await handle.dispose();
  };

  await openPage(page, `${served.url}#p-bath`);
  await expect(page.locator("#tab-bath")).not.toHaveAttribute("hidden", /.*/);
  await waitOnscreen("p-bath");

  await page.evaluate(() =>
    document.scrollingElement?.scrollTo({ top: 1e6, behavior: "instant" }),
  );
  await page.goto("about:blank");
  await page.goto(`${served.url}#p-bath`);
  await waitUntilReady(page);
  await waitOnscreen("p-bath");

  await page.evaluate(() =>
    document.scrollingElement?.scrollTo({ top: 1e6, behavior: "instant" }),
  );
  await page.reload();
  await waitUntilReady(page);
  await waitOnscreen("tail-end");
});
