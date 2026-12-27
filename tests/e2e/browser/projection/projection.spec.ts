/** Live projection, absorbed inputs, send-and-pause thread folds, and fragment arrival
 *  ranking against saved reading positions. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as QuestionCounts from "../../../in_page/question_counts.ts";
import { openPanelThread, textField, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { execLeaf, leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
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
import { REPLAYED_PAGE } from "../aim/helpers.ts";
import { ticked } from "./helpers.ts";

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

async function serveCommandHub(serve: ServeFixture) {
  const served = await serve(COMMAND_HUB_HTML, {
    packages: COMMAND_HUB_PACKAGES,
    pageFilesDir: COMMAND_HUB_PAGE_DIR,
  });
  for (const [name, value] of Object.entries(COMMAND_HUB_DATA)) {
    await served.setData(name, value);
  }
  return served;
}

for (const provided of ["ledger_id,amount\n7,42", "\nledger_id,amount\n7,42  \n"]) {
  test(`command hub keeps an absorbed input fulfilled (${JSON.stringify(provided)})`, async ({
    page,
    serve,
  }) => {
    const served = await serveCommandHub(serve);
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
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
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
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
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
  const served = await serveCommandHub(serve);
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

const IMPORTER_CARD =
  '<lf-card id="card-importer" label="Wire the importer"><strong>Wire the importer</strong></lf-card>';
test("render allows authored state the log replays over", async ({
  browserName,
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLAYED_PAGE);
  for (const [widget, verb, detail, word] of [
    ["approach", "choose", { value: ["opt-shim"] }, { answered: true }],
    ["work", "move", { unit: "card-importer", value: "col-done", rank: "0i" }, {}],
  ] as const) {
    await served.postEvent({
      kind: "action",
      author: "user",
      revision: 1,
      widget,
      verb,
      detail,
      ...word,
    });
  }

  // v2 contradicts both baseline pick and column card order; rendering stays valid
  // while the recorded pick paints over the baseline.
  const contradicted = REPLAYED_PAGE.replace(
    'id="opt-stage"',
    'id="opt-stage" selected',
  )
    .replace(IMPORTER_CARD, "")
    .replace("</lf-card></lf-column>", `</lf-card>${IMPORTER_CARD}</lf-column>`);
  fs.writeFileSync(path.join(served.pageDir, "index.html"), contradicted, "utf8");

  if (browserName === "chromium") {
    const checked = await execLeaf(
      ["page", "check", served.pageDir, "--render"],
      isolatedSession.env,
    );
    expect(checked.exitCode, checked.stderr + checked.stdout).toBe(0);
    const report = JSON.parse(checked.stdout) as { browser: { ran: string[] } };
    expect(report.browser.ran).toEqual(["page code", "render check"]);
  }

  await served.publish(2, contradicted, "t");
  await openPage(page, served.versionUrl(2));
  await expect(page.locator("#opt-shim")).toHaveAttribute("selected", "");
  await expect(page.locator("#opt-stage")).not.toHaveAttribute("selected", "");
});

test("a moved card identifies its user origin across tabs", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLAYED_PAGE);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  await openPage(page, served.url);

  await page.getByRole("button", { name: "Move: Wire the importer — Doing" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("#card-importer")).toHaveAttribute(
    "data-lf-user-override",
    "1",
  );
  await expect(page.locator("#card-notes")).not.toHaveAttribute(
    "data-lf-user-override",
    "1",
  );
  await expect(
    page.getByRole("button", { name: "Move: Wire the importer — Done", exact: true }),
  ).toBeVisible();

  // A fresh tab reads the same fact from replay alone.
  const second = await browser.newPage();
  await openPage(second, served.url);
  await expect(second.locator("#card-importer")).toHaveAttribute(
    "data-lf-user-override",
    "1",
  );
  await expect(second.locator("#card-importer .lf-quiet")).toHaveText("my change");
  await expect(
    second.getByRole("button", { name: "Move: Wire the importer — Done", exact: true }),
  ).toBeVisible();

  // While the agent owes an answer, Page Map names the move once under Queued.
  await second.keyboard.press("g");
  await second.keyboard.press("Shift+p");
  await expect(second.getByRole("button", { name: /^Show Queued for / })).toBeVisible();
  await expect(second.getByRole("button", { name: /^Show My change/ })).toHaveCount(0);
  await second.keyboard.press("Escape");
  expect(
    await second
      .locator("#card-importer")
      .evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");

  // The write watch fails a heartbeat that rewrites the unchanged mark.
  await ticked(second);
  await second.close();

  // The honoring version authors the card where the user put it, clearing the mark.
  const honored = REPLAYED_PAGE.replace(IMPORTER_CARD, "").replace(
    'label="Done">',
    `label="Done">${IMPORTER_CARD}`,
  );
  await served.publish(2, honored, "t");
  const third = await browser.newPage();
  await openPage(third, served.versionUrl(2));
  await expect(third.locator("#col-done #card-importer")).toBeVisible();
  await third.waitForFunction(() => document.body.dataset["lfApplied"] === "1");
  await expect(third.locator("#card-importer")).not.toHaveAttribute(
    "data-lf-user-override",
    "1",
  );
  await expect(third.locator("#card-importer .lf-quiet")).toHaveCount(0);
  await expect(
    third.getByRole("button", { name: "Move: Wire the importer — Done", exact: true }),
  ).toBeVisible();
  await third.close();
});

test("a followed link arrives as a fresh load of it does", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serveCommandHub(serve);
  const shown = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    return (
      target.checkVisibility() &&
      rect.top >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.top < 150
    );
  };

  const fresh = await browser.newPage();
  await openPage(fresh, `${served.baseUrl}#tree-w-5`);
  await fresh.waitForFunction(shown, "tree-w-5");
  await fresh.close();

  await openPage(page, served.baseUrl);
  expect(await page.evaluate(shown, "tree-w-5")).toBe(false);
  const link = page.locator('a[href="#tree-w-5"]');
  await link.scrollIntoViewIfNeeded();
  const pressedAt = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await link.click();
  await page.waitForFunction(shown, "tree-w-5");

  // Shut again and followed again: pressing a link to the current hash still reveals it.
  const worker = page.locator("#w-5 summary:has(.atlas-worker-state)");
  await worker.click();
  await expect(page.locator("#tree-w-5")).toBeHidden();
  await link.click();
  await page.waitForFunction(shown, "tree-w-5");

  await page.goBack();
  await page.waitForFunction(
    (at: number) => Math.abs(document.scrollingElement!.scrollTop - at) <= 1,
    pressedAt,
  );

  await worker.click();
  await expect(page.locator("#tree-w-5")).toBeHidden();
  await page.goForward();
  await page.waitForFunction(shown, "tree-w-5");
});
