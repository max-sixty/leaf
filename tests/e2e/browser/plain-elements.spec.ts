/** Widgets declared in packages draw, record, and report through Leaf's single-tree
 *  Effect UI contract (`lf-verdict`, `lf-select`, `lf-chosen`, `lf-level`, and the
 *  starter widget `leaf package init --widget` writes). */
import path from "node:path";
import type { Page, Route } from "playwright/test";
import type * as PlainElements from "../../in_page/plain_elements.ts";
import type * as QuestionCounts from "../../in_page/question_counts.ts";
import { openPanelThread, undo, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, runLeaf, type ServedPage } from "../harness/serve.ts";
import { PROBE_POLL_MS } from "../harness/session.ts";
import {
  holdRoutes,
  openPage,
  roundTrip,
  sending,
  tabOnto,
  told,
} from "../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../harness/watches.ts";
import { pageWidgets, widgetFixture } from "./widgets/helpers.ts";

const plainElements = inPage<typeof PlainElements>("tests/in_page/plain_elements.js");
const questionCounts = inPage<typeof QuestionCounts>(
  "tests/in_page/question_counts.js",
);

const VERDICT = "./tests/fixtures/packages/verdict";
const EXAMPLE_VERDICT = "./docs/verdict";
const CONTROLS = "./tests/fixtures/packages/controls";

const QUESTION =
  '<h1 id="title">Release 4.2</h1><lf-group id="release" label="Ship 4.2 today?">' +
  '<p id="premise">The fix is ready and the canary is clean.</p>' +
  '<lf-verdict id="verdict" source="verdict-notes"></lf-verdict></lf-group>';

const PLAN =
  '<h1 id="title">Seats</h1><lf-group id="plan" label="Which plan?">' +
  '<p id="premise">Seats are billed monthly on every plan.</p>' +
  '<lf-select id="plan-choice"><demo-select placeholder="Choose a plan">' +
  '<demo-option value="starter">Starter</demo-option><demo-option value="team">Team</demo-option>' +
  '<demo-option value="scale">Scale</demo-option></demo-select></lf-select></lf-group>';
const CHOSEN = '<lf-chosen id="plan-chosen" for="plan-choice"></lf-chosen>';
const QUOTED_PLAN =
  '<lf-sample id="quoted-plan" label="A quoted choice"><lf-select id="quoted-choice" value="starter">' +
  '<demo-select><demo-option value="starter">Starter</demo-option><demo-option value="team">Team</demo-option>' +
  "</demo-select></lf-select></lf-sample>";

const LEVEL =
  '<h1 id="title">Report</h1><p id="premise">Set how much detail the report carries.</p>' +
  '<lf-level id="detail" label="Detail" min="0" max="10" value="3"></lf-level>';

const WORKER_REGISTRY = {
  "lf-plain-worker": {
    description: "A worker, which says what its agent last reported.",
    attributes: {
      properties: { state: { enum: ["idle", "working"] } },
      required: ["id", "state"],
    },
    content: "empty",
    verbs: {
      state: {
        writer: "agent",
        unit: "widget",
        text: true,
        record: { kind: "value", attr: "state" },
      },
    },
  },
};

const choice = (page: Page, widget: string, value: string) =>
  page.locator(`#${widget} [data-lf-part="choice:${value}"]`);
const expectQuestionsAnswered = (page: Page, answered: string) =>
  questionCounts.waitFor("holdsAnswered", page, [answered], { polling: PROBE_POLL_MS });
const postAction = (
  served: ServedPage,
  widget: string,
  verb: string,
  value: string,
  answered?: boolean,
) =>
  served.postEvent({
    kind: "action",
    revision: 1,
    widget,
    verb,
    detail: { value },
    ...(answered === undefined ? {} : { answered }),
  });
const actionValues = async (served: ServedPage, verb: string) =>
  (await served.readEvents())
    .filter((e) => e.kind === "action" && e["verb"] === verb)
    .map(
      (e) => [String(e["widget"]), (e["detail"] as { value: unknown }).value] as const,
    );

async function pickSelect(page: Page, widget: string, value: string): Promise<void> {
  const select = page.locator(`#${widget}`);
  await select.getByRole("combobox").click();
  await select.locator(`demo-option[value="${value}"]`).click();
}

test("a plain element draws, records, and takes a comment", async ({ page, serve }) => {
  const served = await serve(leafPage("Release 4.2", QUESTION), {
    packages: [VERDICT],
  });
  await served.setData("verdict-notes", { ship: "Cheapest", hold: "Safest" });
  await postAction(served, "verdict", "decide", "hold", true);
  await openPage(page, served.baseUrl);
  const [ship, hold] = [
    choice(page, "verdict", "ship"),
    choice(page, "verdict", "hold"),
  ];

  await expect(hold).toHaveAttribute("aria-pressed", "true");
  await expect(hold).toHaveAttribute("aria-disabled", "false");
  await expect(hold).toHaveAttribute("title", "Safest");
  await expectQuestionsAnswered(page, "1/1");

  await served.setData("verdict-notes", { ship: "Cheapest", hold: "Slowest" });
  await expect(hold).toHaveAttribute("title", "Slowest");

  await undo(page);
  await expect(hold).toHaveAttribute("aria-pressed", "false");
  await expectQuestionsAnswered(page, "0/1");

  await holdRoutes(page, "**/api/event", async (held) => {
    await ship.click();
    await held;
    expect(
      await ship.getAttribute("aria-pressed"),
      "the press waited for the server before it was drawn",
    ).toBe("true");
  });
  await roundTrip(page);
  expect(await actionValues(served, "decide")).toEqual([
    ["verdict", "hold"],
    ["verdict", "ship"],
  ]);
  await expectQuestionsAnswered(page, "1/1");

  await hold.click({ modifiers: ["Alt"] });
  await expect(page.locator('[data-lf-mark~="pending"]')).toHaveAttribute(
    "data-lf-part",
    "choice:hold",
  );
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "What would holding cost us?",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "comment")
      .map((e) => e["anchor"]),
  ).toEqual([{ element: "verdict", part: "choice:hold" }]);
  expect(await ship.getAttribute("aria-pressed"), "aiming at a choice decided it").toBe(
    "true",
  );
});

test("the docs example records an answer once", async ({ page, serve }) => {
  const markup =
    '<h1 id="title">Release 4.2</h1><lf-group id="release" label="Ship 4.2 today?">' +
    '<lf-verdict id="verdict" verdict="ship"></lf-verdict></lf-group>';
  const served = await serve(leafPage("Release 4.2", markup), {
    packages: [EXAMPLE_VERDICT],
  });
  await openPage(page, served.baseUrl);
  const [ship, hold] = [
    choice(page, "verdict", "ship"),
    choice(page, "verdict", "hold"),
  ];
  await expect(ship).toHaveAttribute("aria-pressed", "true");

  await sending(page, "the first answer", () => ship.click());
  await expect(ship).toHaveAttribute("aria-pressed", "true");
  await ship.click();
  await roundTrip(page);
  await expect(ship).toHaveAttribute("aria-pressed", "true");
  await sending(page, "the changed answer", () => hold.click());
  await expect(hold).toHaveAttribute("aria-pressed", "true");
  expect(await actionValues(served, "decide")).toEqual([
    ["verdict", "ship"],
    ["verdict", "hold"],
  ]);
});

test("an event that reaches nobody is its element's failure", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Release 4.2", QUESTION), {
    packages: [VERDICT],
  });
  await openPage(page, served.baseUrl);
  const verdict = page.locator("#verdict");

  await plainElements.call(
    "dispatchHold",
    verdict,
    { bubbles: true, composed: true },
    false,
  );
  await plainElements.call("dispatchHold", verdict, {}, false);
  const [hostError] = await consumeBrowserErrors(
    page,
    '<lf-verdict id="verdict"> failed: ',
  );
  expect(String(hostError!.values["text"]).split("\n")[0]).toContain(
    "`lf-hold` did not reach Leaf",
  );

  await plainElements.call(
    "dispatchHold",
    verdict,
    { bubbles: true, composed: true },
    true,
  );
  await plainElements.call("dispatchHold", verdict, { bubbles: true }, true);
  const [partError] = await consumeBrowserErrors(page, "<lf-part> failed: ");
  expect(String(partError!.values["text"]).split("\n")[0]).toContain(
    "`lf-hold` did not reach Leaf",
  );
});

test("the starter package init writes draws and records", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const starterDir = path.join(isolatedSession.dir, "starter");
  await runLeaf(
    ["package", "init", starterDir, "--widget", "lf-thing"],
    isolatedSession.env,
  );
  const served = await serve(
    leafPage(
      "Starter",
      '<h1 id="title">Starter</h1><lf-thing id="thing"></lf-thing>' +
        '<lf-sample id="quoted" label="A quoted starter"><lf-thing id="quoted-thing"></lf-thing></lf-sample>',
    ),
    { packages: [starterDir] },
  );
  await openPage(page, served.baseUrl);

  const yes = page.locator("#thing").getByRole("button", { name: "Yes" });
  const no = page.locator("#thing").getByRole("button", { name: "No" });
  await expect(yes).toHaveAttribute("aria-pressed", "false");
  await expect(no).toHaveAttribute("aria-pressed", "false");
  const chosen = async () =>
    (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => [e["widget"], e["verb"], e["detail"]]);

  await sending(page, "the choice", () => yes.click());
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  expect(await chosen()).toEqual([["thing", "choose", { value: "yes" }]]);

  await undo(page);
  await expect(yes).toHaveAttribute("aria-pressed", "false");

  const quoted = page.locator("#quoted-thing").getByRole("button", { name: "Yes" });
  await expect(quoted).toHaveAttribute("aria-disabled", "true");
  await quoted.click({ force: true });
  await roundTrip(page);
  await expect(quoted).toHaveAttribute("aria-pressed", "false");
  expect(await chosen()).toHaveLength(1);
});

test("a plain element in an agent's reply draws and records", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Release 4.2", '<p id="premise">The fix is ready.</p>'),
    {
      packages: [VERDICT],
      events: [
        {
          kind: "comment",
          id: "c-ship",
          author: "user",
          revision: 1,
          text: "When should this ship?",
        },
        {
          kind: "reply",
          author: "agent",
          parent: "c-ship",
          revision: 1,
          text: 'Decide here.\n\n<lf-group id="reply-release" label="Ship 4.2 today?"><lf-verdict id="reply-verdict"></lf-verdict></lf-group>',
        },
      ],
    },
  );
  await postAction(served, "reply-verdict", "decide", "hold", true);
  await openPage(page, served.baseUrl);
  await openPanelThread(page, "c-ship");
  const ship = choice(page, "reply-verdict", "ship");
  await expect(choice(page, "reply-verdict", "hold")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await sending(page, "the decision", () => ship.click());
  await expect(ship).toHaveAttribute("aria-pressed", "true");
  expect(await actionValues(served, "decide")).toEqual([
    ["reply-verdict", "hold"],
    ["reply-verdict", "ship"],
  ]);
});

test(
  "a component with no code for Leaf records what its declaration names",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(leafPage("Seats", PLAN), { packages: [CONTROLS] });
    await openPage(page, served.baseUrl);
    const select = page.locator("#plan-choice");
    const shown = select.getByRole("combobox");
    await expectQuestionsAnswered(page, "0/1");

    await sending(page, "the pick", () => pickSelect(page, "plan-choice", "team"));
    expect(await actionValues(served, "choose")).toEqual([["plan-choice", "team"]]);
    await expectQuestionsAnswered(page, "1/1");

    await select.locator('demo-option[value="team"]').evaluate((node) => {
      node.textContent = "Team, billed yearly";
    });
    await expect(shown).toHaveValue("Team, billed yearly");

    await openPage(page, served.baseUrl);
    await expect(shown).toHaveValue("Team");
    await expectQuestionsAnswered(page, "1/1");

    await undo(page);
    await expect(shown).toHaveValue("");
    await expectQuestionsAnswered(page, "0/1");

    await tabOnto(shown);
    await page.keyboard.press("Enter");
    await expect(select.locator("demo-select")).toHaveJSProperty("open", true);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await sending(page, "the pick", () => page.keyboard.press("Enter"));
    await expect(shown).toHaveValue("Scale");
    expect(await actionValues(served, "choose")).toEqual([
      ["plan-choice", "team"],
      ["plan-choice", "scale"],
    ]);
    await expectQuestionsAnswered(page, "1/1");
  },
);

test("a recorded property shows what the page holds", async ({ page, serve }) => {
  const served = await serve(leafPage("Seats", PLAN + CHOSEN + QUOTED_PLAN), {
    packages: [CONTROLS],
  });
  await postAction(served, "plan-choice", "choose", "scale", true);
  await openPage(page, served.baseUrl);

  const select = page.locator("#plan-choice demo-select");
  const quoted = page.locator("#quoted-choice demo-select");
  const reader = page.locator("#plan-chosen");
  await expect(select).toHaveJSProperty("value", "scale");
  await expect(reader).toHaveText("scale");

  await postAction(served, "plan-choice", "choose", "starter", true);
  await told(page);
  await expect(select).toHaveJSProperty("value", "starter");
  await expect(reader).toHaveText("starter");

  await pickSelect(page, "quoted-choice", "team");
  const refuseAction = async (route: Route) => {
    const command = route.request().postDataJSON() as { kind: string; attempt: string };
    if (command.kind !== "action") return route.continue();
    await route.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt: command.attempt,
        error: "refused before append",
        final: true,
      },
    });
  };
  await page.route("**/api/event", refuseAction);
  await sending(page, "the pick the server refuses", () =>
    pickSelect(page, "plan-choice", "team"),
  );
  await page.unroute("**/api/event", refuseAction);
  await consumeBrowserErrors(page, httpErrorConsole(400));
  expect(
    await select.evaluate((n) => (n as HTMLElement & { value: string }).value),
  ).toBe("starter");
  expect(
    await quoted.evaluate((n) => (n as HTMLElement & { value: string }).value),
  ).toBe("starter");
  expect(await reader.textContent()).toBe("starter");

  await holdRoutes(page, "**/api/event", async (held) => {
    await pickSelect(page, "plan-choice", "team");
    await held;
    await expect(reader).toHaveText("team");
  });
  await roundTrip(page);
  expect(
    await select.evaluate((n) => (n as HTMLElement & { value: string }).value),
  ).toBe("team");
  expect(await actionValues(served, "choose")).toEqual([
    ["plan-choice", "scale"],
    ["plan-choice", "starter"],
    ["plan-choice", "team"],
  ]);
});

test("what an element says from inside Leaf's set is not the user's act", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Report", LEVEL), { packages: [CONTROLS] });
  await postAction(served, "detail", "set", "70");
  await openPage(page, served.baseUrl);
  const slider = page.locator("#detail").getByRole("slider");
  await expect(slider).toHaveJSProperty("value", "10");

  const levels = async () => (await actionValues(served, "set")).map(([, v]) => v);
  await tabOnto(slider);
  await sending(page, "the step", () => page.keyboard.press("ArrowLeft"));
  expect(await levels()).toEqual(["70", "9"]);

  await undo(page);
  await expect(slider).toHaveJSProperty("value", "10");
  await tabOnto(slider);
  await sending(page, "the step", () => page.keyboard.press("ArrowLeft"));
  expect(await levels()).toEqual(["70", "9", "9"]);
});

test("a plain element draws the report in force from its state", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Roster", '<lf-plain-worker id="wren" state="idle"></lf-plain-worker>'),
    {
      files: pageWidgets(WORKER_REGISTRY, {
        "lf-plain-worker.js": widgetFixture("plain-worker.js"),
      }),
    },
  );
  await openPage(page, served.baseUrl);
  const worker = page.locator("#wren output");
  await expect(worker).toHaveText("idle: no report yet");

  await runLeaf(
    [
      "page",
      "report",
      served.pageDir,
      "wren",
      "state",
      "value=working",
      "text=checking the mount prices",
    ],
    isolatedSession.env,
  );
  await told(page);
  await expect(worker).toHaveText("working: checking the mount prices");

  await openPage(page, served.baseUrl);
  await expect(worker).toHaveText("working: checking the mount prices");
});
