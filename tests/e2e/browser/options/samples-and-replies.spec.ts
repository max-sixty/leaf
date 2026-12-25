/** Questions that stand somewhere other than the page's own text: quoted in a sample,
 *  asked in a thread's reply, and on a card a margin pin also marks. */
import type { Page } from "playwright/test";
import { openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { SAMPLE_MARKUP, SAMPLE_TEXT } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  panelControl,
  rendered,
  resized,
  rootOverflow,
  roundTrip,
  sending,
  told,
} from "../../harness/waits.ts";
import { readExample } from "../anchors/helpers.ts";
import { claimPage, recordPickup } from "../margin/helpers.ts";
import { serveShipReview } from "../navigation/helpers.ts";
import {
  expectPanelOffers,
  REPLY_HOST_PAGE,
  suggestionControl,
} from "../projection/helpers.ts";
import { boxOf, expectKeyFaces } from "../widgets/helpers.ts";
import { ground, loggedActions } from "./helpers.ts";

test.use({ watchShifts: false });

const cards = (key: string) =>
  `<lf-option id="${key}-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
<lf-option id="${key}-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>`;
const rows = (key: string) =>
  `<lf-option id="${key}-row-keep">Keep the nightly job</lf-option>
<lf-option id="${key}-row-drop">Drop it and poll on demand</lf-option>`;
const settled = (key: string) =>
  `<lf-option id="${key}-lax" label="Lax cookie" selected><strong>Lax cookie</strong> Host-only.</lf-option>
<lf-option id="${key}-bearer" label="Bearer header"><strong>Bearer header</strong> Suits mobile.</lf-option>
<lf-option id="${key}-signed" label="Signed token"><strong>Signed token</strong> No store.</lf-option>`;
const board = (key: string) =>
  `<lf-column id="${key}-col" label="Doing"><lf-card id="${key}-card" label="Wire the importer"><strong>Wire the importer</strong></lf-card></lf-column>`;
const suggestion = (id: string) =>
  `<p>Refill rules: <lf-suggestion id="${id}">
<lf-old>Refill every feeder each morning.</lf-old>
<lf-new>Refill when the camera shows it half-empty.</lf-new>
</lf-suggestion></p>`;

/** The same widgets quoted, and live as their control. */
const SAMPLE_PAGE = leafPage(
  "sample",
  `<h1 id="h">What a decision looks like</h1>
<lf-sample id="spec" label="a decision">
  <lf-options id="quoted-group">${cards("q")}</lf-options>
  <lf-board id="quoted-board">${board("q")}</lf-board>
  <lf-options id="quoted-rows">${rows("q")}</lf-options>
  <lf-options id="quoted-settled" settled>${settled("q")}</lf-options>
  ${suggestion("quoted-suggestion")}
</lf-sample>
<lf-group id="live-group-decision" label="How should the schema migrate?"><h2 id="live-group-decision-h">How should the schema migrate?</h2>
<lf-options id="live-group">${cards("l")}</lf-options></lf-group>
<lf-group id="live-rows-decision" label="What should happen to the nightly job?"><h2 id="live-rows-decision-h">What should happen to the nightly job?</h2>
<lf-options id="live-rows">${rows("l")}</lf-options></lf-group>
<section id="live-settled-decision"><h2>How should sessions travel?</h2>
<lf-options id="live-settled" settled>${settled("l")}</lf-options></section>
<lf-board id="live-board">${board("l")}</lf-board>
${suggestion("live-suggestion")}`,
);

const cursorOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => getComputedStyle(el).cursor);

test("a quoted widget exhibits without taking input", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(SAMPLE_PAGE);
  await test.step("the log refuses an answer to it from any sender", async () => {
    await expect(
      served.postEvent({
        kind: "action",
        revision: 1,
        widget: "quoted-suggestion",
        verb: "decide",
        detail: { outcome: "accept" },
        answered: true,
      }),
    ).rejects.toThrow(/quoted-widget/);
  });

  await openPage(page, served.url);
  await expect(page.locator(".lf-error")).toHaveCount(0);

  await test.step("the frame is painted in both schemes", async () => {
    expect(
      await page
        .locator("#spec")
        .evaluate((el) => getComputedStyle(el, "::before").content),
    ).toBe('"quoted"');
    const dark = await browser.newPage({ colorScheme: "dark" });
    await openPage(dark, served.url);
    for (const scheme of [page, dark]) {
      expect(
        await scheme
          .locator("#spec")
          .evaluate((el) => getComputedStyle(el).borderTopColor),
      ).not.toBe("rgba(0, 0, 0, 0)");
    }
  });

  await test.step("the exhibit is whole but offers nothing its live twin does", async () => {
    const quoted = page.locator("#quoted-group");
    await expect(quoted.locator("lf-option")).toHaveCount(2);
    expect((await boxOf(page.locator("#q-shim"))).height).toBeGreaterThan(20);
    const checkbox = '.lf-pick[role="checkbox"]';
    await expect(quoted.locator(checkbox)).toHaveCount(0);
    await expect(page.locator(`#live-group ${checkbox}`)).toHaveCount(2);
    await expect(page.locator("#quoted-board .lf-grip")).toHaveCount(0);
    await expect(page.locator("#live-board .lf-grip")).toHaveCount(1);
    await expect(quoted.locator(".lf-options-write")).toHaveCount(0);
    await expect(page.locator("#live-group .lf-options-write")).toHaveCount(1);
    await page.locator("#q-shim").click();
    expect(await quoted.locator("lf-option[selected]").count()).toBe(0);
    // The document's own state still reads, with nothing to press.
    await expect(page.locator('#quoted-settled .lf-pick[role="img"]')).toHaveCount(1);

    const change = page.locator("#quoted-suggestion");
    await expect(change).not.toHaveAttribute("data-lf-state");
    await expect(change.locator("lf-old")).toBeVisible();
    await expect(change.locator("lf-new")).toBeVisible();
    const controls = (id: string) =>
      suggestionControl(page, id, "", { visible: false });
    await expect(controls("quoted-suggestion")).toHaveCount(0);
    await expect(controls("live-suggestion")).toHaveCount(2);
    await expect(await panelControl(page, "blanket:accept")).toContainText("1");
    await page.locator(".lf-fp-leaf").click();
    await expectPanelOffers(page, "blanket:accept");
  });

  await test.step("a quoted card draws no hand and keeps no room for a mark", async () => {
    expect(await cursorOf(page, "#l-shim")).toBe("pointer");
    expect(await cursorOf(page, "#q-shim")).not.toBe("pointer");
    const markRoom = (id: string) =>
      page.locator(id).evaluate((el) => {
        const pick = el.querySelector(".lf-pick");
        const style = pick && getComputedStyle(pick);
        if (!style || style.float === "none") return 0;
        return (
          pick.getBoundingClientRect().width +
          Number.parseFloat(style.marginInlineStart) +
          Number.parseFloat(style.marginInlineEnd)
        );
      });
    expect(await markRoom("#q-shim")).toBe(0);
    expect(await markRoom("#l-shim")).toBeGreaterThan(0);
  });

  // The live twin's wash comes and goes around each quiet reading, which has no event of
  // its own to wait for.
  const expectOnlyLiveWash = async (quietId: string, liveId: string) => {
    const [quiet, live] = [page.locator(quietId), page.locator(liveId)];
    await live.scrollIntoViewIfNeeded();
    // Scrolling can put this card beneath the previous hover's pointer.
    await page.mouse.move(0, 0);
    const liveBox = await boxOf(live);
    const liveRest = await ground(live);
    await live.hover();
    await expect(live).not.toHaveCSS("background-color", liveRest);
    expect(await boxOf(live)).toEqual(liveBox);
    const quietRest = await ground(quiet);
    await quiet.hover();
    await expect(live).toHaveCSS("background-color", liveRest);
    expect(await ground(quiet)).toBe(quietRest);
  };

  await test.step("only a live option answers the pointer with a wash", async () => {
    await expectOnlyLiveWash("#q-shim", "#l-shim");
    await expectOnlyLiveWash("#q-row-keep", "#l-row-keep");
  });

  await test.step("a quoted settled group still opens, and a pick keeps its ground", async () => {
    const shown = page.locator("#quoted-settled lf-option:visible");
    await expect(shown).toHaveCount(0);
    await page.locator("#quoted-settled .lf-settled").click();
    await expect(shown).toHaveCount(3);
    await page.locator("#live-settled .lf-settled").click();
    await expectOnlyLiveWash("#q-bearer", "#l-bearer");
    // A wash over a picked ground would take its muted words below AA.
    for (const id of ["#l-lax", "#q-lax"]) {
      const chosen = page.locator(id);
      await chosen.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      const [box, rest] = [await boxOf(chosen), await ground(chosen)];
      await chosen.hover();
      expect(await ground(chosen)).toBe(rest);
      expect(await boxOf(chosen)).toEqual(box);
    }
  });

  await test.step("a live pick draws no frame round its group", async () => {
    const group = page.locator("#live-rows");
    const frame = () =>
      group.evaluate((el) => {
        const { border, outlineStyle } = getComputedStyle(el);
        return { border, outlineStyle };
      });
    const before = await frame();
    expect(before.border).toMatch(/^0px/);
    await page.locator("#l-row-drop .lf-pick").click();
    await expect(group).toHaveAttribute("data-lf-user-override", "1");
    await expect(page.locator("#l-row-drop")).toHaveAttribute("selected", "");
    expect(await frame()).toEqual(before);
  });
});

test("a sample holds a wide exhibit inside the column", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "wide sample",
      '<h1>A wide exhibit</h1><lf-sample id="spec" label="wide content">' +
        '<div id="wide-exhibit" style="overflow-x: auto">' +
        '<div style="width: 600px">An exhibit wider than the page column.</div>' +
        "</div></lf-sample>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 380, 900);
  await marginsLaidOut(page);
  const column = await page.evaluate(() => document.documentElement.clientWidth);
  expect(
    await page.locator("#wide-exhibit").evaluate((el) => el.scrollWidth),
  ).toBeGreaterThan(column);
  expect(Math.round((await boxOf(page.locator("#spec"))).width)).toBeLessThanOrEqual(
    column,
  );
  expect(await rootOverflow(page)).toBe(0);
});

const replyEvents = (question: string, reply: string) => [
  {
    kind: "comment",
    id: "c-decision",
    author: "user" as const,
    revision: 1,
    text: question,
  },
  {
    kind: "reply",
    author: "agent" as const,
    parent: "c-decision",
    revision: 1,
    text: reply,
  },
];

test("a sample in a reply is quoted there too", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: replyEvents(
      "What would the alternative look like?",
      `${SAMPLE_TEXT}\n\n${SAMPLE_MARKUP}`,
    ),
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, "c-decision");
  await expect(
    view.locator('#rp-live .lf-pick[role="checkbox"]').first(),
  ).toBeAttached();

  const frame = await view.locator("#rp-spec").evaluate((el) => {
    const { borderTopWidth, borderTopColor } = getComputedStyle(el);
    const { content } = getComputedStyle(el, "::before");
    return { content, borderTopWidth, borderTopColor };
  });
  expect(frame.content).toBe('"quoted"');
  expect(frame.borderTopWidth).not.toBe("0px");
  expect(frame.borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator("#rp-quoted lf-option")).toHaveCount(2);
  await expect(page.locator('#rp-quoted .lf-pick[role="checkbox"]')).toHaveCount(0);
  expect(await cursorOf(page, "#rp-stage")).toBe("pointer");
  expect(await cursorOf(page, "#rp-memory")).not.toBe("pointer");

  // The exhibit takes the click first, so anything it sent would lead the log.
  await claimPage(served.pageDir, isolatedSession.env);
  await sending(page, "the live group's pick", async () => {
    await page.locator("#rp-memory").click();
    await page.locator("#rp-stage").click();
  });
  const actions = await loggedActions(served);
  expect(actions.map(({ widget, detail }) => ({ widget, detail }))).toEqual([
    { widget: "rp-live", detail: { value: ["rp-stage"] } },
  ]);
  await expect(page.locator("#rp-quoted lf-option[selected]")).toHaveCount(0);

  const status = page.locator(".lf-msg:has(#rp-live) > .lf-msg-head .lf-msg-sending");
  await expect(page.locator("#rp-live .lf-msg-sending")).toHaveCount(0);
  await expect(status).toHaveText(/^Queued for /);
  await recordPickup(page, served, [actions[0]!.id]);
  await told(page);
  await expect(status).toHaveText("Delivered");
});

test("a table in a reply keeps its figures whole", async ({ page, serve }) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: replyEvents(
      "What are the ceilings?",
      `The ceilings, unchanged:

| Plan | A minute | Burst | Counted against | Reference |
| --- | --- | --- | --- | --- |
| Free | 60 | 120 | the token | GW-LIMITS-FREE-2026 |
| Enterprise | 6,000 | 12,000 | the token, per environment | GW-LIMITS-ENTERPRISE-2026 |

Taken from https://example.com/gateway/limits/reference/by-plan/current/table
`,
    ),
  });
  await openPage(page, served.url);
  await resized(page, 390, 800);
  const view = await openPanelThread(page, "c-decision");
  const body = view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body");
  await expect(body.locator("table")).toBeVisible();

  // Prose breaks anywhere, for a URL no wrap can help; a cell's figure doesn't.
  const lines = (el: Element) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  };
  expect(await view.getByRole("cell", { name: "12,000" }).evaluate(lines)).toBe(1);
  expect(await body.locator("a").evaluate(lines)).toBeGreaterThan(1);
  const spare = (el: Element) => el.scrollWidth - el.clientWidth;
  expect(await body.locator("table").evaluate(spare)).toBeGreaterThan(0);
  expect(await body.evaluate(spare)).toBe(0);
});

test("a thread question's Done press keeps its keys and one workflow", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveShipReview(serve);
  await claimPage(served.pageDir, isolatedSession.env);
  await openPage(page, served.url);
  // The example's one thread whose reply asks with options.
  const question = (await openPanelThread(page, "7b3e0a41"))
    .locator("lf-options")
    .first();
  await question.locator("lf-option:not([selected]) .lf-pick").first().click();
  await roundTrip(page);
  const done = question.locator(".lf-done");
  await done.focus();
  await expect(done).toHaveAttribute("aria-keyshortcuts", /^\d$/);
  const digit = await done.getAttribute("aria-keyshortcuts");
  await expectKeyFaces(done.locator(".lf-key-badge[data-lf-key-face]"), digit!);
  const [frame, row] = [
    await boxOf(question),
    await boxOf(question.locator("lf-options-done")),
  ];
  const under = frame.y + frame.height - row.y - row.height;
  expect(Math.abs(under - 1)).toBeLessThanOrEqual(1);
  await done.click();
  await roundTrip(page);
  const statuses = question
    .locator("xpath=ancestor::*[contains(concat(' ', @class, ' '), ' lf-msg ')][1]")
    .locator("> .lf-msg-head .lf-msg-sending");
  await expect(statuses).toHaveCount(1);
  await expect(statuses).toHaveText(/^Queued for /);
});

test("an answered card's badges keep their seats beside a pin", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { html, packages } = readExample("alert-review");
  // A thread on the first card brings a pin to its corner, where the seats are: the
  // answer's own receipt is a status-only row, which never stands as a pin.
  const served = await serve(html, {
    packages,
    events: [
      {
        kind: "comment",
        author: "agent",
        revision: 1,
        text: "Three probes in a row would still have caught the March outage.",
        anchor: { element: "ar-canary-consecutive" },
      },
    ],
  });
  await claimPage(served.pageDir, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.keyboard.press("q");
  await expect(page.locator("#ar-canary-decision")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.locator("#ar-canary-suppress")).toHaveAttribute("selected", "");
  const row = page.locator('[data-lf-margin-for="ar-canary-consecutive"]');
  await expect(row).toHaveAttribute("data-lf-place", "pin");
  await expect(row).toBeVisible();
  await rendered(page);

  const chosen = page.locator("#ar-canary-consecutive");
  const pin = await boxOf(row.locator(".lf-margin-entry").first());
  for (const seat of [".lf-pick", ".lf-key-badge"]) {
    const box = await boxOf(chosen.locator(seat));
    expect(
      pin.x + pin.width <= box.x ||
        box.x + box.width <= pin.x ||
        pin.y + pin.height <= box.y ||
        box.y + box.height <= pin.y,
      `the pin stands over ${seat}`,
    ).toBe(true);
  }
  const options = page.locator("#ar-canary-choice lf-option");
  const tops = [];
  for (const option of await options.all()) {
    const badge = option.locator(".lf-key-badge");
    await expect(badge).toHaveAttribute("data-lf-key-face");
    tops.push(Math.round((await boxOf(badge)).y - (await boxOf(option)).y));
  }
  expect(tops.length).toBeGreaterThan(1);
  expect(new Set(tops).size).toBe(1);

  await page.keyboard.press("1");
  await expect(chosen).toHaveAttribute("selected", "");
  // A chosen card is filled in an ok chip's tint, so its "recommended" chip keeps a
  // ground of its own there.
  expect(
    await chosen
      .locator("strong")
      .first()
      .evaluate((el) => getComputedStyle(el, "::after").backgroundColor),
  ).not.toBe(await ground(chosen));
});
