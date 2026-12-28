/** An answer on its way: what a held, refused or queued send shows, when its mark says the
 *  agent has it, and agent work standing in an option. */
import type { Page } from "playwright/test";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import { openPanelThread, textField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  QUESTION_PAGE,
  SAMPLE_MARKUP,
  SAMPLE_TEXT,
  SETTLED_PAGE,
} from "../../harness/pages.ts";
import { leafPage, runLeaf, type ServedPage } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  readTraffic,
  resized,
  roundTrip,
  sending,
  told,
} from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { claimPage, recordPickup } from "../margin/helpers.ts";
import { pageWidgets, SHADOW_VISUAL_REGISTRY } from "../widgets/helpers.ts";
import { loggedActions, loggedValues } from "./helpers.ts";

test.use({ watchShifts: false });

const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

interface IdentityWindow extends Window {
  authoredHeld(): boolean;
  controlHeld(): boolean;
  putBack(): void;
}

test("option controls hold their presentation without replacing authored nodes", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SETTLED_PAGE)).baseUrl);
  await page.locator("#transport .lf-settled").click();
  const strict = page.locator("#opt-strict");
  const mark = strict.locator(".lf-pick");
  await expect(mark).toBeVisible();
  await page.evaluate(() => {
    const win = window as unknown as IdentityWindow;
    const nodes = () => [
      document.querySelector("#transport"),
      document.querySelector("#transport #opt-strict"),
      document.querySelector("#opt-strict strong"),
    ];
    const control = () => document.querySelector("#opt-strict .lf-pick");
    const [authored, drawn] = [nodes(), control()];
    win.authoredHeld = () => nodes().every((node, i) => node && node === authored[i]);
    win.controlHeld = () => control() === drawn;
  });
  const authoredHeld = () =>
    page.evaluate(() => (window as unknown as IdentityWindow).authoredHeld());
  const controlHeld = () =>
    page.evaluate(() => (window as unknown as IdentityWindow).controlHeld());

  await test.step("a held pick is drawn, and a refused one goes back", async () => {
    const held = await holdMatching(page, () => true);
    await strict.click();
    const send = await held.next();
    await widgetPreparation.waitFor("applicationPresented", page);
    await expect(mark).toHaveAttribute("aria-checked", "true");
    await expect(mark).toHaveAccessibleName(/^selected: /);
    expect(await widgetPreparation.call("presentationPending", page)).not.toContain(
      "widget:transport:render",
    );
    await expect(strict).toHaveAttribute("selected", "");
    expect([await authoredHeld(), await controlHeld()]).toEqual([true, true]);
    await expect(strict).toContainText("Tighter, but a session");

    const { attempt } = send.request().postDataJSON() as { attempt: string };
    await send.fulfill({
      status: 200,
      json: { ok: false, attempt, error: "refused before append", final: true },
    });
    await held.release();
    await expect(page.locator("#opt-lax")).toHaveAttribute("selected", "");
    await expect(mark).toHaveAttribute("aria-checked", "false");
    expect([await authoredHeld(), await controlHeld()]).toEqual([true, true]);
    await expect(strict).toContainText("Tighter, but a session");
  });

  await test.step("a group taken off and put back keeps its author's nodes", async () => {
    await page.locator("#transport").evaluate((group) => {
      const [parent, next] = [group.parentNode!, group.nextSibling];
      (window as unknown as IdentityWindow).putBack = () =>
        void parent.insertBefore(group, next);
      group.remove();
    });
    await page.evaluate(() => (window as unknown as IdentityWindow).putBack());
    await widgetPreparation.waitFor("applicationPresented", page);
    expect(await authoredHeld()).toBe(true);
    await expect(mark).toHaveAttribute("aria-checked", "false");
    await expect(strict).toContainText("Tighter, but a session");
  });
});

const RECEIPTS_PAGE = leafPage(
  "answers on their way",
  `<h1 id="h">Export plan</h1>
<lf-group id="fix" label="Which fix ships first?"><h2 id="fix-h">Which fix ships first?</h2>
<lf-options id="fixes">
  <lf-option id="lease" label="Lease each shard"><strong>Lease each shard</strong> Ten minutes.</lf-option>
  <lf-option id="queue" label="Queue the shards"><strong>Queue the shards</strong> One queue.</lf-option>
</lf-options></lf-group>
<lf-group id="who" label="Who gets the mail?"><h2 id="who-h">Who gets the mail?</h2>
<lf-options id="mail" multiple closed>
  <lf-option id="ops">Operations</lf-option>
  <lf-option id="desk">Trading desk</lf-option>
</lf-options></lf-group>`,
);

/** A turn of the agent's takes in what the user has sent of `kind` that none has, or its
 *  harness gives up on it all with `failure`. */
async function takeIn(
  page: Page,
  served: ServedPage,
  kind = "action",
  failure?: string,
): Promise<void> {
  const events = await served.readEvents();
  const taken = new Set(
    failure
      ? []
      : events
          .filter((event) => event.kind === "pickup")
          .flatMap((event) => event["events"] as string[]),
  );
  const sent = events
    .filter((event) => event.kind === kind && event["author"] === "user")
    .map((event) => event["id"] as string);
  await recordPickup(
    page,
    served,
    sent.filter((id) => !taken.has(id)),
    failure,
  );
  await told(page);
}

/** The shape a mark's fill is cut to, and whether the mark says the answer has arrived:
 *  in its tooltip, and in sight, where the user's digit would stand. */
const ticks = (page: Page, option: string) =>
  page.locator(`${option} > .lf-pick`).evaluate((el) => ({
    shape: getComputedStyle(el, "::before").maskImage,
    delivered:
      (el as HTMLElement).title === "Delivered" && getComputedStyle(el).opacity === "1",
  }));

const marginMarker = (page: Page, question: string) =>
  page.locator(`[data-lf-margin-for="${question}"] .lf-margin-marker`);

test("a pick's second tick says the agent has the answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(RECEIPTS_PAGE, {
    events: [
      {
        kind: "comment",
        id: "c-schema",
        author: "user",
        revision: 1,
        text: "And the schema?",
      },
      {
        kind: "reply",
        author: "agent",
        parent: "c-schema",
        revision: 1,
        text: `${SAMPLE_TEXT}\n\n${SAMPLE_MARKUP}`,
      },
    ],
  });
  await claimPage(served.pageDir, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await sending(page, "the pick", () => page.locator("#lease > .lf-pick").click());
  const one = await ticks(page, "#lease");
  expect(one.delivered).toBe(false);
  await takeIn(page, served);
  const two = await ticks(page, "#lease");
  expect(two.delivered).toBe(true);
  expect(two.shape).not.toBe(one.shape);
  await expect(marginMarker(page, "fix")).toBeHidden();

  await test.step("a new pick is one the agent has yet to see", async () => {
    await sending(page, "a new pick", () => page.locator("#queue > .lf-pick").click());
    expect(await ticks(page, "#queue")).toEqual(one);
    await takeIn(page, served);
    expect(await ticks(page, "#queue")).toEqual(two);
    // Leaf keeps no task for an answer the agent has settled.
    const newest = (await loggedActions(served)).at(-1)!;
    expect(newest.widget).toBe("fixes");
    await runLeaf(
      ["task", "status", served.pageDir, newest.id, "done"],
      isolatedSession.env,
    );
    await told(page);
    expect(await ticks(page, "#queue")).toEqual(two);
  });

  await test.step("an answer in the user's own words", async () => {
    const own = "#fixes > lf-option[data-lf-gen]";
    await sending(page, "the words", async () => {
      await writeField(
        textField(page, { name: "Something else", exact: true }).first(),
        "Drop it",
      );
      await page.keyboard.press("Enter");
    });
    expect(await ticks(page, own)).toEqual(one);
    await takeIn(page, served);
    expect(await ticks(page, own)).toEqual(two);
  });

  await test.step("a group that takes several is answered at Done", async () => {
    // Done with nothing picked leaves no mark to say it, so the margin does.
    const done = page.locator("#mail .lf-done");
    const marker = marginMarker(page, "who");
    await sending(page, "none of them", () => done.click());
    await expect(marker).toHaveAttribute("aria-label", /^Queued for Claude/);
    await sending(page, "Done taken back", () => done.click());
    await sending(page, "one of several", () =>
      page.locator("#ops > .lf-pick").click(),
    );
    await takeIn(page, served);
    expect(await ticks(page, "#ops")).toEqual(one);
    await sending(page, "Done", () => done.click());
    expect(await ticks(page, "#ops")).toEqual(one);
    await expect(marker).toBeHidden();
    await takeIn(page, served);
    expect(await ticks(page, "#ops")).toEqual(two);
  });

  await test.step("a pick in a thread, not a comment sent before it", async () => {
    await served.postEvent({
      kind: "reply",
      parent: "c-schema",
      revision: 1,
      text: "How long would each take?",
    });
    await takeIn(page, served, "reply");
    await openPanelThread(page, "c-schema");
    await sending(page, "a pick in a thread", () =>
      page.locator("#rp-stage > .lf-pick").click(),
    );
    expect(await ticks(page, "#rp-stage")).toEqual(one);
    await takeIn(page, served);
    expect(await ticks(page, "#rp-stage")).toEqual(two);
  });
});

test("a pick the agent doesn't have shows one tick", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(RECEIPTS_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = marginMarker(page, "fix");
  await sending(page, "a pick no agent is there to take", () =>
    page.locator("#lease > .lf-pick").click(),
  );
  const one = await ticks(page, "#lease");
  expect(one.delivered).toBe(false);
  await expect(marker).toHaveAttribute("aria-label", /^No agent/);

  await claimPage(served.pageDir, isolatedSession.env);
  await takeIn(page, served);
  const two = await ticks(page, "#lease");
  expect(two.delivered).toBe(true);
  expect(two.shape).not.toBe(one.shape);
  await takeIn(page, served, "action", "turn_failed");
  expect(await ticks(page, "#lease")).toEqual(one);
  await expect(marker).toHaveAttribute("aria-label", /^Not answered/);
});

test("a send waits for the send before it, whose answer cannot undo a newer pick", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  // The first send alone is stopped, so an unqueued second would reach the log ahead of
  // it, and the state the first one's answer carries never holds the second.
  const holdFirst = () => {
    let sends = 0;
    return holdMatching(page, () => (sends += 1) === 1);
  };
  for (const { group, first, second, drawn, logged } of [
    {
      group: "bracket",
      first: "br-steel",
      second: "br-cedar",
      drawn: ["br-cedar"],
      logged: [["br-steel"], ["br-cedar"]],
    },
    {
      group: "jobs",
      first: "job-mounts",
      second: "job-camera",
      drawn: ["job-mounts", "job-camera"],
      logged: [["job-mounts"], ["job-mounts", "job-camera"]],
    },
  ]) {
    await test.step(group, async () => {
      const picked = page.locator(`#${group} lf-option[selected]`);
      const expectDrawn = async () => {
        await expect(picked).toHaveCount(drawn.length);
        for (const id of drawn) {
          await expect(page.locator(`#${id}`)).toHaveAttribute("selected", "");
        }
      };
      const sent = (await readTraffic(page)).sends;
      const held = await holdFirst();
      await page.locator(`#${first}`).click();
      const send = await held.next();
      await page.locator(`#${second}`).click();
      await expectDrawn();
      expect((await readTraffic(page)).sends).toBe(sent + 1);

      const queued = page.waitForRequest("**/api/event");
      await send.continue();
      await queued;
      await expectDrawn();
      await roundTrip(page);
      await held.release();
      await expectDrawn();
      expect((await readTraffic(page)).sends).toBe(sent + 2);
      expect(
        (await loggedActions(served))
          .filter((action) => action.widget === group)
          .map((action) => action.detail.value),
      ).toEqual(logged);
    });
  }

  await page.locator("#job-heater").click();
  await roundTrip(page);
  expect(new Set((await loggedValues(served)).at(-1))).toEqual(
    new Set(["job-mounts", "job-camera", "job-heater"]),
  );
});

/** Open a task on `subject` and start it with `line`, returning the task's id. */
async function startWork(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  subject: string,
  line: string,
): Promise<string> {
  const opened = await runLeaf(
    ["task", "create", served.pageDir, subject, "--title", line],
    env,
  );
  const { id } = JSON.parse(opened.trim().split("\n").at(-1)!) as { id: string };
  await runLeaf(["task", "status", served.pageDir, id, "running", "--text", line], env);
  return id;
}

test("agent work inside an option does not turn its margin entry into a pick", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    QUESTION_PAGE.replace(
      "Replace the <code>M8</code> mounts</lf-option>",
      '<lf-work-point id="mount-work">Replace the <code>M8</code> mounts</lf-work-point></lf-option>',
    ),
    {
      files: pageWidgets(
        {
          "lf-work-point": {
            description: "A block that can hold a local agent task.",
            attributes: { properties: {}, required: ["id"] },
            content: "markup",
          },
        },
        {},
      ),
    },
  );
  await openPage(page, served.url);
  await claimPage(served.pageDir, isolatedSession.env);
  await startWork(served, isolatedSession.env, "mount-work", "checking the mount");
  await told(page);
  const work = page.locator('[data-lf-margin-for="mount-work"] > .lf-margin-marker');
  await expect(work).toHaveAttribute("data-lf-kinds", "activity");
  await work.click();

  // A pick the entry had taken would stand ahead of this one in the outbox.
  await page.locator("#job-heater").click();
  await roundTrip(page);
  expect(await loggedValues(served)).toEqual([["job-heater"]]);
  await expect(page.locator("#job-mounts")).not.toHaveAttribute("selected");
});

test("work in a declared shadow tree keeps its button and leaves with its task", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "shadow work",
      // A board wider than the column would stand its card's row as a pin, which a
      // status-only row never is.
      `<h1 id="t">Shards</h1>
<lf-board id="shadow-work" style="max-width: 20rem"><lf-column id="shadow-now" label="Now">
  <lf-card id="shadow-card" label="Check the shard"><strong>Check the shard</strong></lf-card>
</lf-column></lf-board>
<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>`,
    ),
    {
      files: pageWidgets(SHADOW_VISUAL_REGISTRY, {
        "lf-test-shadow-visual.js": widgetFixture("shadow-visual"),
      }),
    },
  );
  await openPage(page, served.url);
  await claimPage(served.pageDir, isolatedSession.env);
  const task = await startWork(
    served,
    isolatedSession.env,
    "shadow-card",
    "checking the shard",
  );
  await told(page);
  const work = page.locator('[data-lf-margin-for="shadow-card"] > .lf-margin-marker');
  await expect(work).toHaveAttribute("data-lf-kinds", "activity");
  await expect(work).toBeVisible();
  const face = await work.evaluate((el) => {
    const { display, borderRadius, height } = getComputedStyle(el);
    return { display, "border-radius": borderRadius, height };
  });

  // The visual takes the card where it stood, and grows to show it rather than clip its
  // stage to its own drawing, so the card keeps its width and its row its place.
  await page.evaluate(() => {
    const host = document.getElementById("shadow-visual")!;
    const card = document.getElementById("shadow-card")!;
    Object.assign(host.style, { width: "auto", height: "auto", overflow: "visible" });
    card.before(host);
    host.shadowRoot!.append(card);
  });
  await expect(work).toHaveCount(1);
  await expect(work).toBeVisible();
  for (const [property, value] of Object.entries(face)) {
    await expect(work).toHaveCSS(property, value);
  }

  await runLeaf(["task", "status", served.pageDir, task, "done"], isolatedSession.env);
  await told(page);
  await expect(work).toHaveCount(0);
});
