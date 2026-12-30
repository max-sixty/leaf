/** Widget actions and decisions in a real browser: sortable drag-and-drop across reload
 *  and undo, shadow animations and bare-text refusal, and suggestion settlements over
 *  live highlights and `ariaDetailsElements`. */
import type { Locator, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/in_page/threads_in_panel.ts";
import {
  marginControl,
  openPanelThread,
  painted,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  evaluateProbe,
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { serveDrift, unfoldedButton } from "./helpers.ts";
import { SUGGESTION_PAGE } from "../../harness/pages.ts";

test.use({ watchShifts: false });

const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");

async function threadHead(
  page: Page,
  readEvents: () => Promise<
    { readonly kind: string; readonly [key: string]: unknown }[]
  >,
  skipping?: string,
): Promise<Locator> {
  await roundTrip(page);
  const events = await readEvents();
  const thread = events.find((e) => e.kind === "comment" && e["id"] !== skipping);
  if (!thread || typeof thread["id"] !== "string") {
    throw new Error("no matching comment thread found");
  }
  return (await openPanelThread(page, thread["id"])).locator(".lf-thread-quote-head");
}

test("a self-contained sortable list keeps user order across reload and undo", async ({
  page,
  serve,
}) => {
  const stepsHtml = `
<h1 id="title">Release steps</h1>
<lf-test-list id="steps">
  <lf-test-entry id="tag">Tag the release</lf-test-entry>
  <lf-test-entry id="notes">Write the notes</lf-test-entry>
  <lf-test-entry id="ship">Ship it</lf-test-entry>
</lf-test-list>
`;
  const served = await serve(leafPage("Release steps", stepsHtml), {
    packages: ["./tests/fixtures/packages/sortable"],
  });
  await openPage(page, served.baseUrl);

  const expectSteps = async (ids: readonly string[]) => {
    for (let i = 0; i < ids.length; i += 1) {
      await expect(page.locator("#steps lf-test-entry").nth(i)).toHaveId(ids[i]!);
    }
  };

  await expectSteps(["tag", "notes", "ship"]);

  await sending(page, "the drag", () =>
    page
      .locator("#ship")
      .dragTo(page.locator("#tag"), { targetPosition: { x: 8, y: 2 } }),
  );
  await expectSteps(["ship", "tag", "notes"]);

  await page.locator("#notes").focus();
  await sending(page, "the key move", () => page.keyboard.press("Alt+ArrowUp"));
  await expectSteps(["ship", "notes", "tag"]);

  const actions = (await served.readEvents())
    .filter((e) => e.kind === "action")
    .map((e) => {
      const detail = e["detail"] as { unit?: string; value?: string };
      return [detail.unit, detail.value];
    });
  expect(actions).toEqual([
    ["ship", "steps"],
    ["notes", "steps"],
  ]);

  await openPage(page, served.baseUrl);
  await expectSteps(["ship", "notes", "tag"]);

  await undo(page);
  await expectSteps(["ship", "tag", "notes"]);
  await expect(page.locator(".lf-live")).toContainText("Undone: recorded “move”");
});

test("page-at-rest probe sees finite animations inside a widget shadow root", async ({
  page,
  serve,
}) => {
  const served = await serveDrift(serve, "deep");
  await openPage(page, served.url);
  await page.waitForFunction(() => document.body.dataset["lfUpgraded"] === "1");
  await panelSettled(page, false);

  const documentFiniteAnimations = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime)).length,
  );
  expect(documentFiniteAnimations).toBe(0);

  await rendered(page);
  const moving = await evaluateProbe<string[]>(page, "moving");
  expect(moving).toEqual(["<div> in <lf-drift id=drift-note>"]);
});

test("a widget module staging bare text on its shadow root is refused once in its own name", async ({
  browser,
  serve,
}) => {
  const served = await serveDrift(serve, "deep bare");
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    colorScheme: "light",
  });

  const errorMessage = page.waitForEvent("console", (msg) => msg.type() === "error");
  await page.goto(served.url, { waitUntil: "commit" });
  const refusal = (await errorMessage).text();

  expect(refusal).toContain('<lf-drift id="drift-note">');
  expect(refusal).toContain("They came over the fence");
  expect(refusal).not.toContain("closest");

  const notice = page.getByRole("status").filter({ hasText: "Leaf couldn’t start" });
  await expect(notice).toHaveText(
    "Leaf couldn’t start: this page has a problem its author needs to fix.",
  );
  expect(
    await page.evaluate(() =>
      document.documentElement.hasAttribute("data-lf-interactive"),
    ),
  ).toBe(false);

  await page.mouse.wheel(0, 300);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.keyboard.press("j");
  await page.mouse.click(200, 200);
  await page.keyboard.press("k");

  const start = await page.locator("#drift-title").boundingBox();
  const end = await page.locator("#drift-week").boundingBox();
  await page.mouse.move(start!.x + 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(end!.x + 40, end!.y + end!.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.locator("#drift-four").dblclick();
  await rendered(page);

  expect(
    await page.evaluate(() => document.body.dataset["lfPresented"]),
  ).toBeUndefined();
  const errors = await consumeBrowserErrors(page, '<lf-drift id="drift-note">');
  expect(errors).toHaveLength(1);
  expect(errors[0]?.code).toBe("console-error");

  const expectedFirstLine = String(errors[0]?.values["text"])
    .split("\n")[0]!
    .replace(/^leaf: /, "");
  await expect
    .poll(async () =>
      (await served.readEvents())
        .filter((e) => e.kind === "error")
        .map((e) => String(e["text"]).split("\n")[0]),
    )
    .toEqual([expectedFirstLine]);
});

test("a decision detaches element threads and marks passage threads changed when it removes their content", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  const onElement = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Is thistle worth a feeder?",
    anchor: { element: "sug-thistle" },
  });
  await openPage(page, served.url);
  await resized(page, 1920, 900);

  await expect(await threadHead(page, () => served.readEvents())).not.toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);

  const noteCount = () =>
    page.evaluate(() => {
      const root = document.querySelector("#sug-thistle");
      const named = root ? [root, ...root.querySelectorAll("*")] : [];
      return [
        ...new Set(
          named.flatMap(
            (el) =>
              (el as Element & { ariaDetailsElements?: Element[] | null })
                .ariaDetailsElements ?? [],
          ),
        ),
      ].filter((note) => note.matches(".lf-mark-note")).length;
    });
  await expect.poll(noteCount).toBe(1);

  const box = await page.locator("#sug-thistle").boundingBox();
  expect(box && box.width > 0 && box.height > 0).toBe(true);

  await (
    await unfoldedButton(
      marginControl(page, "suggestion:sug-thistle", "reject", { visible: false }),
    )
  ).click();
  await expect(await threadHead(page, () => served.readEvents())).toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await expect.poll(noteCount).toBe(0);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await threadsInPanel.call("choose", page, false);

  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#sug-refill lf-new")!);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.press("c");
  await page.locator(".lf-response-control").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  const quoted = (
    (await page.locator("#lf-anchored-comment-box-quote").textContent()) ?? ""
  ).replace(/^[“”]+|[“”]+$/g, "");
  expect(quoted).toBe("Refill a feeder when its camera shows it half-empty.");

  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Half-empty by whose reading?",
  );
  await page.keyboard.press("ControlOrMeta+Enter");

  await expect(page.locator(".lf-margin-thread .lf-msg-body")).toHaveText(
    "Half-empty by whose reading?",
  );
  const secondHead = await threadHead(page, () => served.readEvents(), onElement.id);
  await expect(secondHead).toBeVisible();
  await expect(secondHead).not.toHaveAttribute("data-lf-detached", "");
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  expect(await painted(page, "lf-mark")).toBe(
    "Refill a feeder when its camera shows it half-empty.",
  );

  await (
    await unfoldedButton(
      marginControl(page, "suggestion:sug-refill", "reject", { visible: false }),
    )
  ).click();
  const afterHead = await threadHead(page, () => served.readEvents(), onElement.id);
  await expect(afterHead).not.toHaveAttribute("data-lf-detached", "");
  await expect(afterHead.locator(".lf-anchor-status")).toHaveText("Changed");
  expect(await painted(page, "lf-mark")).toBe("");
});
