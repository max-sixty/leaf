/** The loop between user and agent across versions: comments and edits reaching the
 *  agent, decisions surviving the next version, and which edits each version shows. */
import type { Page } from "playwright/test";
import {
  centre,
  openPanelThread,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { runLeaf } from "../../harness/serve.ts";
import {
  closePanelMenu,
  openPage,
  panelControl,
  pressDraftControl,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import {
  anchoredEvents,
  appendLog,
  DRAFT_EDITED,
  DRAFT_TEXT,
  JOURNEY_V1,
  JOURNEY_V2,
  painted,
  SENTENCE,
  withPage,
} from "./helpers.ts";

test.use({ watchShifts: false });

const commentNoteTexts = (page: Page, holder: string) =>
  page.evaluate((sel: string) => {
    const root = document.querySelector(sel);
    const named = root ? [root, ...root.querySelectorAll("*")] : [];
    const notes = new Set(
      named.flatMap(
        (el) =>
          (el as Element & { ariaDetailsElements?: Element[] | null })
            .ariaDetailsElements ?? [],
      ),
    );
    return [...notes]
      .filter((n) => n.matches(".lf-mark-note"))
      .map((n) => n.textContent?.trim() ?? "");
  }, holder);

const postDraftEdit = (
  postEvent: (e: Readonly<Record<string, unknown>>) => Promise<unknown>,
  revision: number,
  value: string,
) =>
  postEvent({
    kind: "action",
    revision,
    widget: "draft-ops",
    verb: "edit",
    detail: { value },
    answered: true,
  });

test("page round trip keeps comment anchors, card moves, and draft edits across v2", async ({
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.baseUrl);

  await page.locator("#intro").evaluate((p) => {
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
  });
  await expect(selectionField(page)).toBeVisible();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Is 0041 idempotent?",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".lf-margin-thread")).toBeVisible();
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-thread")).toBeHidden();

  const [gx, gy] = await centre(page.locator("#card-x .lf-grip"));
  const [dx, dy] = await centre(page.locator("#col-done"));
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(dx, dy, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator("#col-done #card-x")).toBeVisible();

  const draft = page.locator("#draft-ops");
  expect(await draft.locator(".lf-draft-body").innerText()).toBe(DRAFT_TEXT);
  await draft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(draft.locator("leaf-text"), DRAFT_EDITED);
  await pressDraftControl(page, "save", "draft-ops");
  await expect(draft.locator(".lf-draft-body")).toHaveText(DRAFT_EDITED);
  await roundTrip(page);

  await served.publish(2, JOURNEY_V2, "moved");
  await told(page);
  await expect(await panelControl(page, "versions")).toContainText("v2");
  await closePanelMenu(page);
  expect(page.url()).not.toContain("/versions/");
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);

  const events = await served.readEvents();
  const commentId = String(events.find((e) => e.kind === "comment")!["id"]);
  const thread = await openPanelThread(page, commentId);
  await expect(thread.locator(".lf-thread-quote-head")).not.toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await expect(draft.locator(".lf-draft-body")).toHaveText(DRAFT_EDITED);

  expect(events.map((e) => [e.kind, e["author"], e["revision"]])).toEqual([
    ["version", "agent", 1],
    ["comment", "user", 1],
    ["action", "user", 1],
    ["action", "user", 1],
    ["version", "agent", 2],
  ]);
  expect([events[1]!["text"], events[1]!["anchor"]]).toEqual([
    "Is 0041 idempotent?",
    { element: "intro", quote: SENTENCE, prefix: "Journey", suffix: "" },
  ]);
  expect(events.slice(2, 4).map((e) => [e["widget"], e["verb"], e["detail"]])).toEqual([
    ["board", "move", { unit: "card-x", value: "col-done", rank: "i" }],
    ["draft-ops", "edit", { value: DRAFT_EDITED }],
  ]);
});

test("widget comment notes stay out of editor text and ordered draft edits log", async ({
  browser,
  serve,
}) => {
  for (const section of ["draft-ops", null] as const) {
    await test.step(`widget comment notes (section=${String(section)})`, async () => {
      const served = await serve(JOURNEY_V1, {
        events: [
          ...anchoredEvents([[section, "Run the migration before deploying."]]),
          {
            kind: "comment",
            author: "user",
            revision: 1,
            emoji: "👍",
            anchor: {
              ...(section ? { element: section } : {}),
              quote: "Run the migration before deploying.",
            },
          },
        ],
      });
      await withPage(browser, served.url, async (page) => {
        await page.waitForFunction(
          () => (CSS.highlights.get("lf-mark")?.size ?? 0) === 2,
        );
        await expect
          .poll(() => commentNoteTexts(page, "#draft-ops"))
          .toEqual(["2 comments"]);
        await expect(page.locator("[data-lf-margin-for]")).toHaveCount(1);
        await expect(
          page.locator("[data-lf-margin-for]:not([data-lf-margin-for=draft-ops])"),
        ).toHaveCount(0);
        await page.locator('#draft-ops [data-lf-draft-action="edit"]').click();
        await expect(page.locator("#draft-ops leaf-text")).toHaveJSProperty(
          "value",
          DRAFT_TEXT,
        );
      });
    });
  }

  await test.step("ordered draft edits record each edit verb and value", async () => {
    const served = await serve(JOURNEY_V1);
    await withPage(browser, served.url, async (page) => {
      const draft = page.locator("#draft-ops");
      const edits = [
        "Run the migration before deploying. It takes one minute.",
        "Run the migration after the backup. It takes two minutes.",
      ];
      for (const text of edits) {
        await draft.locator('[data-lf-draft-action="edit"]').click();
        await writeField(draft.locator("leaf-text"), text);
        await pressDraftControl(page, "save", "draft-ops");
        await roundTrip(page);
        await expect(draft.locator(".lf-draft-body")).toHaveText(text);
      }
      const actions = (await served.readEvents()).filter((e) => e.kind === "action");
      expect(actions.map((e) => (e["detail"] as { value: string }).value)).toEqual(
        edits,
      );
      expect(actions.map((e) => e["verb"])).toEqual(["edit", "edit"]);
    });
  });
});

test("pinned versions scope replay, acknowledged decisions survive v2, and CLI anchors edited draft words", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  await test.step("pinned version shows only edits logged up to it", async () => {
    const served = await serve(JOURNEY_V1);
    await postDraftEdit(served.postEvent, 1, "First recorded body.");
    await served.publish(2, JOURNEY_V2, "v2");
    await postDraftEdit(served.postEvent, 2, "Second recorded body.");
    await withPage(browser, `${served.versionUrl(1)}&pin`, (p) =>
      expect(p.locator("#draft-ops .lf-draft-body")).toHaveText("First recorded body."),
    );
    await withPage(browser, `${served.versionUrl(2)}&pin`, (p) =>
      expect(p.locator("#draft-ops .lf-draft-body")).toHaveText(
        "Second recorded body.",
      ),
    );
  });

  await test.step("acknowledged decisions still survive v2 with untouched markup", async () => {
    const served = await serve(JOURNEY_V1);
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "board",
      verb: "move",
      detail: { unit: "card-x", value: "col-done", rank: "0i" },
    });
    await postDraftEdit(served.postEvent, 1, DRAFT_EDITED);
    const before = await served.readEvents();
    appendLog(served.pageDir, {
      kind: "pickup",
      author: "page",
      attention: false,
      events: before.map((e) => String(e["id"])),
      phase: "opened",
      session: null,
      turn: null,
    });
    appendLog(served.pageDir, {
      kind: "ack",
      author: "page",
      attention: false,
      through: Math.max(...before.map((e) => e.seq)),
    });
    await served.publish(2, JOURNEY_V2, "v2");
    await withPage(browser, served.versionUrl(2), async (page) => {
      await expect(page.locator("#draft-ops .lf-draft-body")).toHaveAttribute(
        "data-lf-source-words",
        DRAFT_EDITED,
      );
      await expect(page.locator("#col-done #card-x")).toHaveCount(1);
    });
  });

  await test.step("CLI comment written on edited draft lands on the user's words", async () => {
    const served = await serve(JOURNEY_V1);
    await postDraftEdit(served.postEvent, 1, DRAFT_EDITED);
    const createThread = (title: string, quote: string, text: string) =>
      runLeaf(
        [
          "thread",
          "create",
          served.pageDir,
          "--title",
          title,
          "--quote",
          quote,
          "--text",
          text,
        ],
        isolatedSession.env,
      );
    expect(await createThread("Status", "It is online.", "x")).toContain(
      "finds 'It is online.' nowhere",
    );
    const { id } = JSON.parse(
      await createThread("Timing", "It takes about a minute.", "Measured where?"),
    ) as { id: string };
    await withPage(browser, served.url, async (page) => {
      await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
      const thread = await openPanelThread(page, id);
      await expect(thread.locator(".lf-thread-quote-head")).not.toHaveAttribute(
        "data-lf-detached",
        "",
      );
      expect(await painted(page, "lf-mark")).toBe("It takes about a minute.");
    });
  });
});
