/** Preview, print, and offline export (static and `--runtime`) browser contracts. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Locator, Page, Route } from "playwright/test";
import { boxOf, exportBundle, openPanelThread } from "../harness/actions.ts";
import { recorded } from "./playwright-trace.ts";
import { expect, test } from "../harness/fixtures.ts";
import { mediaPath } from "../harness/pages.ts";
import { leafPage, patchManifest, runLeaf } from "../harness/serve.ts";
import {
  exampleMediaDir,
  HANDOVER_DEADLINE_MS,
  type IsolatedSession,
  REPO_ROOT,
} from "../harness/session.ts";
import {
  expectNear,
  openPage,
  PREVIEW,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../harness/waits.ts";
import { widgetFixture } from "../harness/widget-fixture.ts";
import { solidPng } from "./drafts/helpers.ts";
import { claimPage } from "./margin/helpers.ts";

test.use({ watchShifts: false });

const DRAWING_ORIGIN = "http://leaf.localhost";
const RENDER_VIEWPORT = { width: 1280, height: 720 } as const;
const NOT_LIVE = "This page isn’t live.";
// A widget of someone's own, which follows the authoring guide and asks a question.
const SEAT_REGISTRY = {
  "lf-seat": {
    description: "Asks for a seat.",
    attributes: { properties: { seat: { type: "string" } }, required: ["id"] },
    content: "empty",
    verbs: { take: { unit: "widget", record: { kind: "value", attr: "seat" } } },
    question: "take",
    example: '<lf-seat id="seat-example"></lf-seat>',
  },
};
const SEAT_WIDGET = widgetFixture("seat-ask");
const OFFLINE_WIDGET = widgetFixture("offline-choice");
const OFFLINE_REGISTRY = {
  "lf-offline-test": {
    description: "A page-owned offline export test widget.",
    attributes: { properties: { choice: { type: "string" } }, required: ["id"] },
    content: "empty",
    verbs: { choose: { unit: "widget", record: { kind: "value", attr: "choice" } } },
    example: '<lf-offline-test id="offline-example" choice="idle"></lf-offline-test>',
  },
};
const PIXEL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const fileUrl = (filePath: string) => pathToFileURL(filePath).href;
const mediaBytes = (name: string) =>
  fs.readFileSync(path.join(exampleMediaDir(), name));

async function exportPage(
  session: IsolatedSession,
  pageDir: string,
  name: string,
  opts?: { runtime?: boolean; version?: number; missingBrowser?: boolean },
) {
  const out = path.join(session.dir, name);
  const args = ["page", "export", pageDir, "--out", out];
  if (opts?.runtime) args.push("--runtime");
  if (opts?.version) args.push("--version", String(opts.version));
  const env = opts?.missingBrowser
    ? { ...session.env, LEAF_BROWSER_EXECUTABLE: path.join(session.dir, "missing") }
    : session.env;
  const result = JSON.parse(await runLeaf(args, env)) as Record<string, unknown>;
  return { out, docUrl: fileUrl(out), result };
}

async function openExport(
  page: Page,
  session: IsolatedSession,
  pageDir: string,
  name: string,
  opts?: { version?: number; missingBrowser?: boolean },
) {
  const exported = await exportPage(session, pageDir, name, { runtime: true, ...opts });
  await page.goto(exported.docUrl, { waitUntil: "load" });
  await waitUntilReady(page);
  return exported;
}

async function openStatic(
  browser: Browser,
  session: IsolatedSession,
  pageDir: string,
  name: string,
  viewport?: { width: number; height: number },
) {
  const exported = await exportPage(session, pageDir, name);
  const page = await browser.newPage({
    javaScriptEnabled: false,
    ...(viewport ? { viewport } : {}),
  });
  await page.goto(exported.docUrl, { waitUntil: "load" });
  return { page, ...exported };
}

function fileRequests(page: Page, browserName: string): () => string[] {
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  return () => {
    test.skip(
      browserName === "firefox",
      "Playwright's Firefox reports no file:// requests",
    );
    return requests;
  };
}

async function saysWhy(page: Page, control: Locator): Promise<boolean> {
  const by = await boxOf(control);
  for (const tip of await page.locator(".lf-copy-tip:visible").all()) {
    const at = await tip.boundingBox();
    if (
      at &&
      at.y >= 0 &&
      (Math.abs(at.y + at.height - by.y) < 15 || Math.abs(at.y - by.y - by.height) < 15)
    )
      return true;
  }
  return false;
}

test("interactive export with a question reaches application presentation", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve.authored("course-page");
  const page = await browser.newPage();
  await openExport(page, session, served.pageDir, "ask.html", { missingBrowser: true });
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    "width=device-width, initial-scale=1, viewport-fit=cover",
  );
  await expect(page).toHaveTitle("Course page design");
  await expect(page.locator(".lf-floating-panel")).toBeHidden();
});

test(
  "an export offers nothing it can't take, and says once under each open question",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, isolatedSession: session, serve }) => {
    const asks = (id: string, name: string, body: string) =>
      `<lf-group id="${id}-ask"><h2>${name}?</h2>${body}</lf-group>`;
    const options = (id: string) =>
      `<lf-options id="${id}"><lf-option id="${id}-barn" label="The barn">Holds eighty.</lf-option>` +
      `<lf-option id="${id}-hall" label="The hall">Holds two hundred.</lf-option></lf-options>`;
    const served = await serve(
      leafPage(
        "A supper",
        `<h1>A supper</h1>` +
          asks("venue", "Which venue", options("venue")) +
          asks("day", "Which day", options("day")) +
          asks(
            "jobs",
            "Who does each job",
            `<lf-table id="jobs" answers="Ada, Ben"><table><thead><tr><th>Job</th></tr></thead>` +
              `<tbody><tr id="soup" data-recommended="Ada"><th>Soup</th></tr>` +
              `<tr id="bread"><th>Bread</th></tr></tbody></table></lf-table>`,
          ) +
          asks(
            "light",
            "How bright",
            `<lf-playground id="light"><form>` +
              `<label>Lamps <input id="lamps" type="range" name="lamps" max="20" value="15"></label>` +
              `<footer><button>Use this light</button><button type="reset">Reset</button></footer>` +
              `</form></lf-playground>`,
          ) +
          asks("place", "Which seat", `<lf-seat id="seat"></lf-seat>`) +
          `<p>Doors open at <lf-suggestion id="doors"><lf-old>six</lf-old><lf-new>seven</lf-new></lf-suggestion>.</p>` +
          `<lf-draft id="note"><pre>Bring a coat.</pre></lf-draft>` +
          `<lf-board id="plan"><lf-column id="todo" label="To do"><lf-card id="chairs"><strong>Chairs</strong></lf-card></lf-column>` +
          `<lf-column id="done" label="Done"></lf-column></lf-board>`,
      ),
      {
        files: {
          "page/registry.json": JSON.stringify(SEAT_REGISTRY),
          "page/widgets/lf-seat.js": SEAT_WIDGET,
        },
      },
    );
    for (const [widget, verb, detail] of [
      ["day", "choose", { value: ["day-hall"] }],
      ["jobs", "mark", { row: "bread", answer: "Ben" }],
    ] as const)
      await served.postEvent({ kind: "action", revision: 1, widget, verb, detail });

    const live = await browser.newPage();
    await openExport(live, session, served.pageDir, "live.html");
    const { page: still } = await openStatic(
      browser,
      session,
      served.pageDir,
      "still.html",
    );
    for (const [kind, page] of [
      ["live", live],
      ["still", still],
    ] as const) {
      // Each says it where its box or its send would stand, and the answered one doesn't.
      expect(
        await page
          .getByText(NOT_LIVE)
          .filter({ visible: true })
          .evaluateAll((notes) =>
            notes.map((note) => note.closest("lf-group")!.id.replace("-ask", "")),
          ),
        kind,
      ).toEqual(["venue", "jobs", "light", "place"]);
      // What it still shows to press works without Leaf, or is shut.
      const offered = page
        .locator("main")
        .locator("button, input, textarea, leaf-text, [role=radio], [role=checkbox]")
        .filter({ visible: true });
      expect(
        await offered.evaluateAll((all) =>
          all.map((each) => each.id || each.textContent.trim()),
        ),
        kind,
      ).toEqual(["lamps", "Reset"]);
      await expect(page.locator("#day-hall .lf-picked")).toBeVisible();
      await expect(page.locator("#day-barn .lf-picked")).toHaveCount(0);
      await expect(page.locator("#bread .lf-picked")).toHaveCount(1);
      await expect(page.locator("#doors")).toContainText("seven");
      await expect(page.locator("#note")).toContainText("Bring a coat.");
    }
    const lamps = live.locator("#lamps");
    await lamps.press("End");
    await expect(lamps).toHaveValue("20");
    await live.getByRole("button", { name: "Reset" }).click();
    await expect(lamps).toHaveValue("15");
  },
);

test("exported workspace tabs open new evidence below the pinned strip", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 24 },
    (_, i) => `<p>Evidence paragraph ${i}.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Evidence review",
      `<header><h1>Evidence review</h1></header><lf-tabs id="views">` +
        `<lf-tab id="intro" label="Introduction"><p>Open the review.</p></lf-tab>` +
        `<lf-tab id="review" label="Review"><lf-tabs id="evidence">` +
        `<lf-tab id="first" label="First"><h2>First evidence</h2>${paragraphs}</lf-tab>` +
        `<lf-tab id="second" label="Second"><h2>Second evidence</h2>${paragraphs}</lf-tab>` +
        `</lf-tabs></lf-tab></lf-tabs>`,
      {
        head: "<style>#views lf-tab {padding-block-start:0}</style>",
        layout: "workspace",
      },
    ),
  );
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  await openExport(page, session, served.pageDir, "evidence.html");
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await page.locator("#first p").nth(3).hover();
  await page.mouse.wheel(0, 150);
  await page.waitForFunction(
    () => (document.querySelector("#views")?.scrollTop ?? 0) > 100,
  );
  await scrollSettled(page, "#views");
  const button = await boxOf(page.getByRole("tab", { name: "Second", exact: true }));
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await rendered(page);
  const heading = await boxOf(page.locator("#second h2"));
  const strip = await boxOf(page.locator("#evidence > .lf-tabstrip"));
  expect(heading.y).toBeGreaterThanOrEqual(strip.y + strip.height - 1);
  expect(heading.y + heading.height).toBeLessThan(600);
  await page.getByRole("tab", { name: "Introduction", exact: true }).click();
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Second", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#second h2")).toBeInViewport();
});

test("interactive export runs captured local behavior without a host", async ({
  browser,
  browserName,
  isolatedSession: session,
  page: live,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "offline interactive",
      `<h1>Offline interactive</h1>` +
        `<lf-offline-test id="offline-widget" choice="idle"></lf-offline-test>` +
        `<lf-test-plan id="hub"><lf-test-task id="seated" status="active" talk>Discuss this.</lf-test-task></lf-test-plan>` +
        `<a id="jump" href="#destination">Jump locally</a><h2 id="destination">Destination</h2>`,
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(OFFLINE_REGISTRY),
        "page/widgets/lf-offline-test.js": OFFLINE_WIDGET,
      },
    },
  );
  await openPage(live, served.url);
  await sending(live, "the accepted page-owned choice", () =>
    live
      .locator("#offline-widget")
      .getByRole("button", { name: "Choose on host" })
      .click(),
  );
  await roundTrip(live);
  await expect(live.locator("#offline-widget #choice")).toHaveText("chosen");
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "A remark the export leaves behind",
    anchor: { element: "seated" },
  });
  await expect(live.locator("#seated .lf-msg")).toContainText(
    "A remark the export leaves behind",
  );
  await expect(live.locator("#seated .lf-test-comment")).toBeVisible();

  // Export from a snapshot copy whose mutable widget source is broken so the live tab
  // stays undisturbed while proving export resolves only the stamped artifact.
  const copyDir = path.join(session.dir, "export-source");
  fs.cpSync(served.pageDir, copyDir, {
    recursive: true,
    // The page's server stages a file under such a name and renames it away.
    filter: (source) => !path.basename(source).startsWith(".leaf-"),
  });
  fs.writeFileSync(
    path.join(copyDir, "page", "widgets", "lf-offline-test.js"),
    'throw new Error("mutable widget source escaped its revision");',
  );
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  const readRequests = fileRequests(page, browserName);
  const { out, docUrl, result } = await openExport(
    page,
    session,
    copyDir,
    "interactive.html",
    { version: 1, missingBrowser: true },
  );
  expect(result["file"]).toBe(out);
  const [widget, seated] = [page.locator("#offline-widget"), page.locator("#seated")];
  await expect(widget.locator("#choice")).toHaveText("chosen");
  await expect(page.locator(".lf-floating-panel")).toBeHidden();
  await expect(seated).toContainText("Discuss this.");
  await expect(seated.locator(".lf-msg")).toHaveCount(0);
  await expect(seated.locator(".lf-test-comment")).toBeHidden();
  await expect(seated.locator(".lf-response-control")).toHaveCount(0);
  await expect(widget.locator("#local")).toHaveCSS("color", "rgb(12, 34, 56)");

  await widget.getByRole("button", { name: "Increment locally" }).click();
  await expect(widget.locator("#local-value")).toHaveText("1");
  await page.locator("#jump").click();
  expect(page.url().endsWith("#destination")).toBe(true);
  await expect(widget.locator("#choose")).toBeDisabled();
  const force = widget.locator("#force-attempt");
  await force.click();
  expect(await saysWhy(page, force)).toBe(true);
  await expect(widget.locator("#attempt-results")).toHaveText("unrecorded,unrecorded");
  await expect(widget.locator("#choice")).toHaveText("chosen");
  expect(
    readRequests().filter((u) => !u.startsWith("data:") && !u.startsWith("blob:")),
  ).toEqual([docUrl]);
});

test("an export draws the page as it stands with scripts off", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const shotPng = solidPng(64, 40, [40, 90, 160]);
  const shotUrl = mediaPath(shotPng, "png");
  const served = await serve(
    leafPage(
      "Static export",
      `<h1>Static export</h1>` +
        `<img id="shot" src="${shotUrl}" width="64" height="40" alt="A captured screen">` +
        `<lf-offline-test id="offline-widget" choice="idle"></lf-offline-test>` +
        `<p id="rule"><lf-suggestion id="sug"><lf-old>Refill every feeder each morning</lf-old>` +
        `<lf-new>Refill each feeder when it runs empty</lf-new></lf-suggestion>.</p>` +
        `<pre id="sample-code"><code class="language-python">def ready():\n    return "ok"\n</code></pre>` +
        `<details id="fold"><summary>More</summary><p>Not drawn</p></details>` +
        `<section id="panel" hidden="until-found"><p>Not drawn</p></section>` +
        `<canvas id="plot" width="30" height="20">A red bar</canvas>` +
        `<p>Last ran <lf-age id="ran" datetime="2026-11-20T02:10:00Z">20 Nov, 02:10 UTC</lf-age></p>` +
        `<p>Last passed <lf-age id="passed" datetime="2026-11-20T02:10:00Z"></lf-age></p>`,
      {
        head:
          "<style>lf-offline-test:not([data-lf-rendered])::before {content: 'Loading'}</style>" +
          '<script type="module" src="/page/draw.js"></script>',
      },
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(OFFLINE_REGISTRY),
        "page/widgets/lf-offline-test.js": OFFLINE_WIDGET,
        "page/draw.js": `
const fold = document.querySelector("#fold");
fold.addEventListener("toggle", () => { fold.querySelector("p").textContent = "Drawn on opening"; });
const panel = document.querySelector("#panel");
new ResizeObserver(() => { if (panel.offsetWidth) panel.querySelector("p").textContent = "Drawn on showing"; }).observe(panel);
const plot = document.querySelector("#plot").getContext("2d");
plot.fillStyle = "rgb(200, 40, 40)";
plot.fillRect(0, 0, 30, 20);`,
        [shotUrl.slice(1)]: shotPng,
      },
    },
  );
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "offline-widget",
    verb: "choose",
    detail: { value: "chosen" },
  });
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "PRIVATEWORD",
  });

  const { page, out } = await openStatic(
    browser,
    session,
    served.pageDir,
    "static.html",
  );
  const exported = fs.readFileSync(out, "utf8");
  for (const word of ["<script", "PRIVATEWORD", DRAWING_ORIGIN, session.dir]) {
    expect(exported.includes(word), word).toBe(false);
  }

  const widget = page.locator("#offline-widget");
  const css = (
    loc: Locator,
    prop: "backgroundColor" | "color" | "content",
    pseudo?: string,
  ) =>
    loc.evaluate((el, [p, ps]) => getComputedStyle(el, ps)[p], [prop, pseudo] as const);
  await expect(widget.locator("#choice")).toHaveText("chosen");
  expect(await css(widget, "content", "::before")).toBe("none");
  // Scripts-off Firefox never settles Playwright's retrying JS-property matcher, so read once.
  expect(
    await page.locator("#shot").evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(64);
  expect(
    await page
      .locator("img#plot")
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(30);
  await expect(page.locator("#ran")).toHaveText("20 Nov, 02:10 UTC");
  for (const age of [page.locator("#passed"), widget.locator("#chosen-at")]) {
    await expect(age).toHaveText(/2026.*\d:\d\d.* \S+$/);
  }
  await expect(page.locator("#fold")).not.toHaveAttribute("open", "");
  expect(await page.locator("#fold p").textContent()).toBe("Drawn on opening");
  await expect(page.locator("#panel p")).toHaveText("Drawn on showing");
  await expect(page.locator("#panel p")).toBeVisible();

  const changed = page.locator('#sug lf-old [data-lf-highlight~="lf-sug-del"]').first();
  await expect(changed).toBeVisible();
  expect(await css(changed, "backgroundColor")).not.toBe(
    await css(page.locator("#sug lf-old"), "backgroundColor"),
  );
  const keyword = page
    .locator('#sample-code [data-lf-highlight~="lf-syntax-syn-keyword"]')
    .first();
  await expect(keyword).toHaveText("def");
  expect(await css(keyword, "color")).not.toBe(
    await css(page.locator("#sample-code code"), "color"),
  );
});

test("a copy's forms keep their words and say how to answer", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Forms in a copy",
      `<h1>Forms in a copy</h1>` +
        `<lf-group id="ask"><h2>Which venue?</h2><lf-playground id="venue">` +
        `<form><label id="note">Note <input type="text" name="note"></label><button>Send my answer</button></form>` +
        `</lf-playground></lf-group>` +
        `<form id="food"><input type="hidden" name="year" value="2027">` +
        `<label>Diet <input name="method"></label><label><input type="checkbox" name="lunch"> Lunch</label> <button>Send</button></form>` +
        `<form id="find"><label>Find <input name="find"></label></form>` +
        `<form id="elsewhere" action="https://example.com/search"><label>Search <input name="q"></label> <button>Search</button></form>`,
    ),
  );
  for (const [kind, runtime] of [
    ["static", false],
    ["interactive", true],
  ] as const) {
    const { docUrl } = await exportPage(session, served.pageDir, `${kind}.html`, {
      runtime,
    });
    const page = await browser.newPage({ javaScriptEnabled: runtime });
    await page.route("https://example.com/**", (route) =>
      route.fulfill({ body: "<!doctype html>Found", contentType: "text/html" }),
    );
    await page.goto(docUrl, { waitUntil: "load" });
    if (runtime) {
      await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1", {
        timeout: HANDOVER_DEADLINE_MS,
      });
    }
    const loads: string[] = [];
    page.on("framenavigated", (frame) => loads.push(frame.url()));
    const [note, diet, lunch, find] = [
      page.locator("#venue input"),
      page.locator("#food input[name=method]"),
      page.locator("#food input[name=lunch]"),
      page.locator("#find input"),
    ];
    if (runtime) {
      for (const field of [note, diet, find]) await field.fill("Nut allergy");
      await lunch.check();
    }
    for (const field of [note, find, diet]) await field.press("Enter");
    const button = page.locator("#food button");
    await button.click({ force: true });
    await expect(button).toBeDisabled();
    expect(await saysWhy(page, button), kind).toBe(true);
    await page.locator("#elsewhere input").fill("barn");
    for (const field of [note, diet, find])
      await expect(field).toHaveValue(runtime ? "Nut allergy" : "");
    await expect(lunch).toBeChecked({ checked: runtime });
    await page.locator("#elsewhere button").click();
    await page.waitForURL("https://example.com/**");
    expect(loads, kind).toEqual(["https://example.com/search?q=barn"]);
  }
});

test(
  "a copy's ages follow its reader's clock, and a static one says no date twice",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, isolatedSession: session, serve }) => {
    const DAY = 86_400_000;
    const day = new Date().toISOString().slice(0, 10);
    // Noon, so that no day ends while the test runs.
    const now = Date.parse(`${day}T12:00:00Z`);
    const served = await serve(
      leafPage(
        "Checklist",
        `<h1>Checklist</h1><h2 id="beside">${day} <lf-age datetime="${day}"></lf-age></h2>` +
          `<p id="inside"><lf-age datetime="${day}">${day}</lf-age></p>` +
          `<p id="ran"><lf-age datetime="${new Date(now).toISOString()}"></lf-age></p>`,
      ),
    );
    const copy = await exportPage(session, served.pageDir, "copy.html", {
      runtime: true,
    });
    const context = await browser.newContext({ timezoneId: "UTC" });
    const page = await context.newPage();
    // Opened two days after it was saved, and left open for a day.
    await page.clock.install({ time: now + 2 * DAY });
    await page.goto(copy.docUrl, { waitUntil: "load" });
    await waitUntilReady(page);
    await expect(page.locator("#beside lf-age time")).toHaveText("2 days ago");
    await expect(page.locator("#ran lf-age time")).toHaveText("2d ago");
    await page.clock.fastForward(DAY);
    await expect(page.locator("#beside lf-age time")).toHaveText("3 days ago");
    await expect(page.locator("#ran lf-age time")).toHaveText("3d ago");

    const { page: still } = await openStatic(
      browser,
      session,
      served.pageDir,
      "static.html",
    );
    await expect(still.locator("#beside")).toHaveText(day);
    await expect(still.locator("#inside")).toHaveText(day);
  },
);

test("a control that only a script answers is shut and says why in a copy", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Controls in a copy",
      `<h1>Controls in a copy</h1>` +
        `<p><button id="toss" type="button">Toss a coin</button></p>` +
        `<p><label>Heads <input id="heads" type="range" max="20" value="15"></label></p>` +
        `<p><label>Lunch <input id="lunch" type="checkbox"></label></p>` +
        `<p><label><input id="one" type="radio" name="tail"> One tail</label>` +
        `<label><input id="two" type="radio" name="tail" checked> Two tails</label></p>` +
        `<p><label>Coin <select id="coin"><option>Penny<option selected>Dime</select></label></p>` +
        `<p><label>Name <input id="name" value="Ada"></label></p>` +
        `<p><button id="more" type="button" popovertarget="extra">More</button></p>` +
        `<div id="extra" popover>Extra words</div>` +
        `<p><button id="edit" type="button" command="show-modal" commandfor="editor">Edit</button></p>` +
        `<dialog id="editor"><form><label>Title <input id="title"></label>` +
        `<button id="save">Save</button><button id="cancel" formmethod="dialog">Cancel</button></form>` +
        `<form method="dialog"><button id="close">Close</button></form></dialog>` +
        `<p><a id="top" role="button" href="#toss">Back to the coin</a></p>` +
        `<form action="https://example.com/search"><label>Search <input id="q" name="q"></label>` +
        `<button id="search">Search</button></form>`,
    ),
  );
  const { page } = await openStatic(browser, session, served.pageDir, "copy.html");

  const shut = "toss heads lunch one two coin name"
    .split(" ")
    .map((id) => page.locator(`#${id}`));
  const scrollH = () => page.evaluate(() => document.documentElement.scrollHeight);
  const height = await scrollH();
  for (const control of shut) {
    await control.hover({ force: true });
    expect(await saysWhy(page, control)).toBe(true);
    await page.mouse.move(0, 0);
    expect(await saysWhy(page, control)).toBe(false);
  }
  expect(await scrollH()).toBe(height);

  await page.locator("h1").click();
  let said = 0;
  const nativeIds = new Set(["more", "edit", "top", "q", "search"]);
  for (let i = 0; i < 16; i += 1) {
    await page.keyboard.press("Tab");
    const focus = page.locator(":focus").last();
    // Firefox runs no Promise callbacks with scripts off, so poll animation count from Node.
    await expect
      .poll(() => page.evaluate(() => document.getAnimations().length))
      .toBe(0);
    if (await saysWhy(page, focus)) said += 1;
    const id = await focus.getAttribute("id");
    if (!id || !nativeIds.has(id)) {
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowDown");
    }
  }
  expect(said).toBeGreaterThanOrEqual(shut.length);
  await expect(page.locator("#heads")).toHaveValue("15");
  await expect(page.locator("#lunch")).not.toBeChecked();
  await expect(page.locator("#two")).toBeChecked();
  await expect(page.locator("#coin")).toHaveValue("Dime");
  await expect(page.locator("#name")).toHaveValue("Ada");

  const opacity = (loc: Locator) =>
    loc.evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(await opacity(page.locator("#toss"))).toBeLessThan(1);

  await page.locator("#more").click();
  await expect(page.locator("#extra")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#q").fill("barn");
  for (const sel of ["#more", "#edit", "#top", "#q", "#search"]) {
    const loc = page.locator(sel);
    await loc.hover();
    expect(await saysWhy(page, loc), sel).toBe(false);
  }

  const editor = page.locator("#editor");
  await page.locator("#edit").click();
  await page.locator("#title").press("Enter");
  await page.locator("#save").click({ force: true });
  await expect(editor).toBeVisible();
  expect(await saysWhy(page, page.locator("#save"))).toBe(true);
  for (const closes of ["#close", "#cancel"]) {
    await page.locator(closes).click();
    await expect(editor).toBeHidden();
    await page.locator("#edit").click();
  }
});

test(
  "a link to a file on the page's server is shut and says why in a copy",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, isolatedSession: session, page, serve }) => {
    const served = await serve(
      leafPage(
        "Your letter",
        `<h1>Your letter</h1><p><a href="/files/letter">Word file</a></p>
        <lf-draft id="note"><pre>\nSend the [letter](/files/letter).</pre></lf-draft>
        <div><template shadowrootmode="open"><a href="/files/letter">Signed file</a></template></div>`,
      ),
    );
    const letter = path.join(session.dir, "letter.docx");
    fs.writeFileSync(letter, Buffer.from([0x50, 0x4b, 0, 0xff]));
    await served.run(["file", "bind", served.pageDir, "letter", letter]);
    const still = await openStatic(browser, session, served.pageDir, "still.html");
    await openExport(page, session, served.pageDir, "live.html");
    for (const [copy, names] of [
      [still.page, ["Word file", "letter", "Signed file"]],
      // A copy opened from disk writes no Markdown link to a path, so it holds the words.
      [page, ["Word file", "Signed file"]],
    ] as const) {
      for (const name of names) {
        const link = copy.getByRole("link", { name, exact: true });
        await expect(link).toHaveAttribute("aria-disabled", "true");
        await expect(link).toHaveAttribute("tabindex", "0");
        await link.hover({ force: true });
        await expect.poll(() => saysWhy(copy, link)).toBe(true);
        await copy.mouse.down();
        await copy.mouse.up();
        await expect(copy.getByRole("heading", { name: "Your letter" })).toBeVisible();
      }
    }
  },
);

test("a recorded pick cannot be changed in a copy", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A pick in a copy",
      `<h1>A pick in a copy</h1><lf-group id="ask"><h2>Which surface?</h2><lf-playground id="design"><form>` +
        `<label><input id="card" type="radio" name="surface" value="card" checked> Card</label>` +
        `<label><input id="plain" type="radio" name="surface" value="plain"> Plain</label>` +
        `<button>Use this design</button></form></lf-playground></lf-group>`,
    ),
  );
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "design",
    verb: "tune",
    detail: { values: { surface: "plain" } },
  });
  const { page } = await openStatic(browser, session, served.pageDir, "pick-copy.html");
  await expect(page.locator("#plain")).toBeChecked();
  await page.locator("#card").click({ force: true });
  await expect(page.locator("#plain")).toBeChecked();
});

test("a copy on a phone fits its drawings", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const beforePng = solidPng(1600, 800, [40, 90, 160]);
  const afterPng = solidPng(1600, 800, [160, 90, 40]);
  const [beforeUrl, afterUrl] = [
    mediaPath(beforePng, "png"),
    mediaPath(afterPng, "png"),
  ];
  const served = await serve(
    leafPage(
      "On a phone",
      '<h1>On a phone</h1><lf-chart id="load"><pre>{ariaLabel: "Load by plan", marks: [Plot.barY([1, 3, 2])]}</pre></lf-chart>' +
        `<lf-shot id="runs" alt="the runs" before="${beforeUrl}" after="${afterUrl}"></lf-shot>` +
        `<lf-shot id="pair" alt="the pair" before="${beforeUrl}" after="${afterUrl}"></lf-shot>`,
    ),
    { files: { [beforeUrl.slice(1)]: beforePng, [afterUrl.slice(1)]: afterPng } },
  );
  const { page } = await openStatic(browser, session, served.pageDir, "phone.html", {
    width: 390,
    height: 844,
  });

  const drawing = await boxOf(page.locator("#load .lf-chart-drawing"));
  const chart = page.locator("#load svg[role=img]");
  expectNear(drawing.height, (await boxOf(chart)).height, 1);
  const [width, height, viewW, viewH] = await chart.evaluate(
    (svg: SVGSVGElement) =>
      [
        svg.clientWidth,
        svg.clientHeight,
        svg.viewBox.baseVal.width,
        svg.viewBox.baseVal.height,
      ] as const,
  );
  expectNear(width / height, viewW / viewH, (viewW / viewH) * 0.02);

  for (const shot of ["#runs", "#pair"]) {
    const stage = await boxOf(page.locator(`${shot} .lf-shotstage`));
    const pictures = page.locator(`${shot} .lf-shotviewport`);
    await expect(pictures).toHaveCount(2);
    for (const picture of await pictures.all()) {
      const box = await boxOf(picture);
      expect(box.x).toBeGreaterThanOrEqual(stage.x);
      expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
      expectNear(box.width / box.height, 2, 0.04);
    }
  }
});

test("an export without scripts shows every tab and card", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const card = (id: string, title: string) =>
    `<lf-group id="${id}" label="${title}"><h3>${title}</h3><lf-options id="${id}-pick">` +
    `<lf-option id="${id}-yes">Yes, ${id}</lf-option><lf-option id="${id}-no">No, ${id}</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "Every view",
      '<h1>Every view</h1><section><lf-tabs id="plans">' +
        '<lf-tab id="redis" label="Keep Redis"><p>No new service.</p></lf-tab>' +
        '<lf-tab id="postgres" label="Move to Postgres"><lf-chart id="load"><pre>{ariaLabel: "Load by plan", marks: [Plot.barY([1, 3, 2])]}</pre></lf-chart></lf-tab>' +
        '<lf-tab id="later" label="Decide later"><p id="late">Not drawn</p></lf-tab></lf-tabs></section>' +
        '<lf-tabs id="queue" list="side">' +
        '<lf-tab id="canary" label="Canary" group="Noise"><p>Mute it.</p></lf-tab>' +
        '<lf-tab id="lag" label="Export lag" group="Real"><p>Keep it.</p></lf-tab></lf-tabs>' +
        `<lf-deck id="deck">${card("store", "Which store?")}${card("notes", "Post the notes?")}</lf-deck>`,
      { head: '<script type="module" src="/page/draw.js"></script>' },
    ),
    {
      files: {
        "page/draw.js": `
const late = document.querySelector("#late");
new ResizeObserver(() => {
  if (!late.offsetWidth) return;
  late.textContent = "Drawn on showing";
  late.closest("lf-tab").hidden = true;
}).observe(late);`,
      },
    },
  );
  const { page } = await openStatic(browser, session, served.pageDir, "views.html");
  for (const words of [
    "No new service.",
    "Drawn on showing",
    "Mute it.",
    "Keep it.",
    "Yes, store",
    "Yes, notes",
  ]) {
    await expect(page.getByText(words, { exact: true })).toBeVisible();
  }
  const chart = page.locator("#load svg[role=img]");
  await expect(chart).toBeVisible();
  expect((await boxOf(chart)).width).toBe(
    (await boxOf(page.locator("#postgres"))).width,
  );
  expect(
    await page
      .locator("lf-tab")
      .evaluateAll((tabs) =>
        tabs.map((tab) =>
          getComputedStyle(tab, "::before").content.replaceAll('" "', ""),
        ),
      ),
  ).toEqual([
    '"Keep Redis"',
    '"Move to Postgres"',
    '"Decide later"',
    '"Noise · Canary"',
    '"Real · Export lag"',
  ]);
  await expect(page.locator("[role=tab], .lf-tabbar, .lf-deck-bar")).toHaveCount(0);
});

test("an export without scripts holds every file its navigator opened", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Files",
      '<h1>Files</h1><lf-file-tree id="files" for="patch"></lf-file-tree>' +
        '<lf-diff id="patch" source="change" view="file"></lf-diff>',
    ),
    { packages: ["diff", "file-tree"] },
  );
  const names = Array.from({ length: 60 }, (_, n) => `src/file${n + 10}.py`);
  await served.setData(
    "change",
    names
      .map(
        (name) =>
          `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old = 1\n+new = "${name}"\n`,
      )
      .join(""),
  );
  const { page } = await openStatic(browser, session, served.pageDir, "files.html");
  await expect(page.getByRole("treeitem", { name: "file69.py" })).toHaveCount(1);
  for (const name of [names[0]!, names[1]!, names[59]!])
    await expect(page.getByText(`new = "${name}"`)).toBeVisible();
});

test("an export without scripts colors a diff far down the page", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Patch",
      '<h1>Patch</h1><div style="height: 6000px"></div>' +
        '<lf-diff id="patch" source="change"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  await served.setData(
    "change",
    'diff --git a/ship.py b/ship.py\n--- a/ship.py\n+++ b/ship.py\n@@ -1 +1 @@\n-old = 1\n+new = "ship"\n',
  );
  const { page } = await openStatic(browser, session, served.pageDir, "patch.html");
  const word = page.locator('#patch [data-lf-highlight~="lf-syntax-syn-string"]');
  await expect(word).toHaveText('"ship"');
  const [painted, plain] = await word.evaluate((el) =>
    [el, el.parentElement!].map((node) => getComputedStyle(node).color),
  );
  expect(painted).not.toBe(plain);
});

test("an export without scripts rings nothing the page put the user on", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck",
      '<h1>Deck</h1><lf-deck id="deck" autofocus><lf-group id="a" label="First?"><h2>First?</h2></lf-group>' +
        '<lf-group id="b" label="Second?"><h2>Second?</h2></lf-group></lf-deck>',
    ),
  );
  const { page } = await openStatic(browser, session, served.pageDir, "deck.html");
  await expect(page.locator("#deck")).toHaveCSS("outline-style", "none");
});

test("an export without scripts opens views and shuts folds inside each other", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Nesting",
      '<h1>Nesting</h1><details><summary>Regions</summary><lf-tabs id="regions">' +
        '<lf-tab id="eu" label="Europe"><p>Europe words.</p></lf-tab>' +
        '<lf-tab id="us" label="America"><p>America words.</p></lf-tab></lf-tabs></details>' +
        '<section><lf-tabs id="outer"><lf-tab id="plan" label="Plan"><p>Plan words.</p></lf-tab>' +
        '<lf-tab id="rest" label="Rest"><details><summary>Aside</summary><p>Aside words.</p></details>' +
        '<lf-tabs id="inner"><lf-tab id="before" label="Before"><p>Before words.</p></lf-tab>' +
        '<lf-tab id="after" label="After"><p>After words.</p></lf-tab></lf-tabs>' +
        '<lf-deck id="deck"><lf-group id="one" label="One?"><p>First card.</p></lf-group>' +
        '<lf-group id="two" label="Two?"><p>Second card.</p></lf-group></lf-deck></lf-tab></lf-tabs></section>',
    ),
  );
  const { page } = await openStatic(browser, session, served.pageDir, "nesting.html");
  const seen = async (...words: string[]) => {
    for (const word of words)
      await expect(page.getByText(word, { exact: true })).toBeVisible();
  };
  await seen(
    "Plan words.",
    "Before words.",
    "After words.",
    "First card.",
    "Second card.",
  );
  for (const [summary, inside] of [
    ["Regions", ["Europe words.", "America words."]],
    ["Aside", ["Aside words."]],
  ] as const) {
    for (const word of inside)
      await expect(page.getByText(word, { exact: true })).toBeHidden();
    await page.getByText(summary, { exact: true }).click();
    await seen(...inside);
  }
});

test("an export without scripts keeps a page whose own script failed", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Broken script",
      '<h1>Broken script</h1><section><lf-tabs id="plans">' +
        '<lf-tab id="a" label="First"><p>First words.</p></lf-tab>' +
        '<lf-tab id="b" label="Second"><p>Second words.</p></lf-tab></lf-tabs></section>',
      { head: '<script type="module" src="/page/broken.js"></script>' },
    ),
    { files: { "page/broken.js": 'throw new Error("the page\'s own");' } },
  );
  const { page } = await openStatic(browser, session, served.pageDir, "broken.html");
  await expect(page.getByText("Second words.", { exact: true })).toBeVisible();
});

test("an export without scripts is written after its last redraw", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Measured",
      '<h1>Measured</h1><section><lf-tabs id="plans">' +
        '<lf-tab id="a" label="First"><p>First words.</p></lf-tab>' +
        '<lf-tab id="b" label="Second"><p id="room"></p></lf-tab></lf-tabs></section>',
      { head: '<script type="module" src="/page/measure.js"></script>' },
    ),
    {
      files: {
        "page/measure.js": `
const room = document.querySelector("#room");
let writing = false;
new ResizeObserver(() => { if (!writing) room.textContent = String(room.offsetWidth); }).observe(room);
const exporter = globalThis.__leafStaticExport;
const write = exporter?.document;
if (exporter) exporter.document = () => { writing = true; return write(); };`,
      },
    },
  );
  const { page } = await openStatic(
    browser,
    session,
    served.pageDir,
    "measured.html",
    RENDER_VIEWPORT,
  );
  const room = page.locator("#room");
  await expect(room).toHaveText(
    String(await room.evaluate((el: HTMLElement) => el.offsetWidth)),
  );
});

test("an export without scripts seeks a study's recording as the page does", async ({
  browser,
  isolatedSession: session,
  page: live,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Study",
      '<h1>Study</h1><lf-motion id="study" duration="8000" label="Test pattern"><figure>' +
        '<video width="320" height="180" aria-label="Test pattern" src="/media/2930ad3df7819c50.mp4"></video>' +
        '</figure></lf-motion><p id="standing">Not sought</p>',
      { head: '<script type="module" src="/page/start.js"></script>' },
    ),
    {
      packages: ["motion"],
      files: {
        "media/2930ad3df7819c50.mp4": mediaBytes("2930ad3df7819c50.mp4"),
        "page/start.js": `
const sought = new Promise((resolve) => {
  document.addEventListener("seeked", ({ target }) => {
    document.querySelector("#standing").textContent = \`At \${target.currentTime} s\`;
    resolve();
  }, true);
});
const start = () => {
  const time = document.querySelector("#study input[type=range]");
  if (!time || document.querySelector("#study video").readyState < 2) return requestAnimationFrame(start);
  time.value = 5000;
  time.dispatchEvent(new Event("input", { bubbles: true }));
};
start();
const exporter = globalThis.__leafStaticExport;
const write = exporter?.document;
if (exporter) exporter.document = () => sought.then(write);`,
      },
    },
  );
  await openPage(live, served.url);
  await expect(live.locator("#standing")).toHaveText("At 5 s");
  const { page } = await openStatic(browser, session, served.pageDir, "study.html");
  expect(await page.locator("#standing").textContent()).toBe("At 5 s");
});

test("an export without scripts stands a tab's contents in its tab", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const tab = (name: string, heights: readonly number[]) => {
    const titled = name[0]!.toUpperCase() + name.slice(1);
    return (
      `<lf-tab id="${name}" label="${titled}"><lf-toc id="${name}-list"></lf-toc>` +
      heights
        .map(
          (h, i) =>
            `<h2 id="${name}-${i}">${titled} ${i}</h2><div style="height: ${h}px"></div>`,
        )
        .join("") +
      "</lf-tab>"
    );
  };
  const served = await serve(
    leafPage(
      "Lists",
      `<h1 id="top">Lists</h1><lf-toc id="page-list"></lf-toc>` +
        `<lf-tabs id="tabs" flow="page">${tab("plan", [500, 900])}${tab("cost", [700, 600])}</lf-tabs>`,
    ),
  );
  const { page } = await openStatic(
    browser,
    session,
    served.pageDir,
    "lists.html",
    RENDER_VIEWPORT,
  );
  await expect(page.locator("#page-list")).toHaveCSS("position", "fixed");
  for (const name of ["plan", "cost"]) {
    const listed = page.locator(`#${name}-list`);
    await expect(listed).toHaveCSS("position", "static");
    const listY = (await boxOf(listed)).y;
    expect(listY).toBeGreaterThan((await boxOf(page.locator(`#${name}`))).y);
    expect(listY).toBeLessThan((await boxOf(page.locator(`#${name}-0`))).y);
  }
  const off = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    const top = (el: Element) => el.getBoundingClientRect().top;
    const start = top(document.querySelector("#top")!);
    const end =
      main.getBoundingClientRect().bottom -
      Number.parseFloat(getComputedStyle(main).paddingBottom);
    const track = document.querySelector<HTMLElement>(
      "#page-list .lf-toc-rows",
    )!.offsetHeight;
    const markers = document.querySelectorAll<HTMLElement>("#page-list li");
    return [...document.querySelectorAll("h1, h2")].map((h, i) =>
      Math.abs(
        Number.parseFloat(markers[i]!.style.getPropertyValue("--lf-toc-at")) -
          ((top(h) - start) / (end - start)) * track,
      ),
    );
  });
  expect(off).toHaveLength(5);
  expect(Math.max(...off), String(off)).toBeLessThan(2);
  expect((await boxOf(page.locator("#page-list .lf-toc-window"))).height).toBe(0);
});

test("an export without scripts links its contents to every heading", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const filler = '<div style="height: 1500px"></div>';
  const shapes: Readonly<Record<string, string>> = {
    Named: '<h2 id="heading-1">Named</h2>',
    Unnamed: "<h2>Unnamed</h2>",
    Grouped: "<hgroup><p>An eyebrow</p><h2>Grouped</h2></hgroup>",
    "Named in a group": '<hgroup><h2 id="own">Named in a group</h2></hgroup>',
    "In a named section": '<section id="part"><h2>In a named section</h2></section>',
    "In a section": "<section><h2>In a section</h2></section>",
    "Grouped in a section":
      "<section><hgroup><h2>Grouped in a section</h2></hgroup></section>",
    "In a header": "<header><h2>In a header</h2></header>",
  };
  const served = await serve(
    leafPage(
      "Contents",
      '<hgroup><p>Reference</p><h1>Contents</h1></hgroup><lf-toc id="toc"></lf-toc>' +
        Object.values(shapes)
          .map((s) => s + filler)
          .join("") +
        `<lf-tabs id="tabs" flow="page"><lf-tab id="a" label="First"><h2>In a tab</h2>${filler}</lf-tab>` +
        `<lf-tab id="b" label="Second"><hgroup><h2>Grouped in a tab</h2></hgroup>${filler}</lf-tab></lf-tabs>` +
        `<lf-deck id="deck"><section><p>First card.</p>${filler}</section>` +
        `<section><hgroup><p>An eyebrow</p><h2>Grouped in a card</h2></hgroup>${filler}</section></lf-deck>`,
    ),
  );
  const { page, docUrl } = await openStatic(
    browser,
    session,
    served.pageDir,
    "contents.html",
    {
      width: 390,
      height: 800,
    },
  );
  for (const name of [
    ...Object.keys(shapes),
    "In a tab",
    "Grouped in a tab",
    "Grouped in a card",
  ]) {
    await page.goto("about:blank");
    await page.goto(docUrl, { waitUntil: "load" });
    await expect(page.locator('lf-toc a[href="#"]')).toHaveCount(0);
    await page.locator("lf-toc summary").click();
    await page.getByRole("link", { name, exact: true }).click();
    const heading = page.getByRole("heading", { name, exact: true });
    await expect(heading).toBeInViewport();
    expect((await boxOf(heading)).y, name).toBeLessThan(200);
  }
});

test("an interactive export reads each source offline", async ({
  browserName,
  isolatedSession: session,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "offline data",
      `<h1>Review</h1><lf-tabs id="notes" list="side">` +
        `<lf-tab id="first" label="First"><lf-text-document id="one" source="notes-one" label="one.md"></lf-text-document></lf-tab>` +
        `<lf-tab id="second" label="Second"><lf-text-document id="two" source="notes-two" label="two.md"></lf-text-document></lf-tab>` +
        `</lf-tabs><lf-diff id="patch" source="review-patch" collapsed></lf-diff>` +
        `<pre id="sample-code"><code class="language-python">def ready():\n    return "ok"\n</code></pre>`,
    ),
  );
  const texts: Readonly<Record<string, string>> = {
    "notes-one": 'First </script> "quoted" \\ back\nnext line é\n',
    "notes-two": "Second, in the unopened tab ✓\n",
  };
  for (const [source, text] of Object.entries(texts))
    await served.setData(source, text);
  const patch = ["app.py", "lib.py"]
    .map(
      (n) =>
        `diff --git a/${n} b/${n}\n--- a/${n}\n+++ b/${n}\n@@ -1 +1 @@\n-return "old"\n+return "${n} new"\n`,
    )
    .join("");
  await served.setData("review-patch", await patchManifest(patch, session.env));

  const readRequests = fileRequests(page, browserName);
  const { docUrl } = await openExport(
    page,
    session,
    served.pageDir,
    "data-interactive.html",
    { missingBrowser: true },
  );
  await expect(page.locator("#second")).toHaveAttribute("hidden", "");
  for (const [widget, source] of [
    ["#one", "notes-one"],
    ["#two", "notes-two"],
  ] as const) {
    await expect(page.locator(`${widget} code`)).toHaveText(texts[source]!);
    expect(await page.locator(`${widget} code`).evaluate((el) => el.textContent)).toBe(
      texts[source],
    );
  }
  for (const name of ["app.py", "lib.py"]) {
    await page.locator("lf-diff summary", { hasText: name }).click();
    await expect(
      page.locator(`lf-diff [data-lf-item-label='${name} · new line 1']`),
    ).toContainText(`${name} new`);
  }
  await expect(page.locator("#sample-code code")).toHaveAttribute(
    "data-lf-syntax",
    "python",
  );
  const keyword = await page.locator("#sample-code code").evaluate((code) => {
    const range = [...(CSS.highlights.get("lf-syntax-syn-keyword") ?? [])].find((r) =>
      code.contains(r.startContainer),
    );
    return range?.startContainer.parentElement
      ? {
          token: getComputedStyle(
            range.startContainer.parentElement,
            "::highlight(lf-syntax-syn-keyword)",
          ).color,
          plain: getComputedStyle(code).color,
        }
      : null;
  });
  expect(keyword).not.toBeNull();
  expect(keyword!.token).not.toBe(keyword!.plain);
  expect(
    readRequests().filter((u) => !u.startsWith("data:") && !u.startsWith("blob:")),
  ).toEqual([docUrl]);
});

test("an export keeps a trace's images offline", async ({
  browser,
  browserName,
  isolatedSession: session,
  serve,
}) => {
  const urls = [...new Set(recorded().images.map((i) => i.url))].sort();
  const served = await serve.authored("playwright-trace-gallery");

  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1200, height: 900 },
  });
  const readRequests = fileRequests(page, browserName);
  const { docUrl } = await openExport(page, session, served.pageDir, "trace.html");

  const trace = page.locator("#release-trace");
  const shown = trace.locator(".lf-trace-image img").first();
  const position = trace.locator(".lf-trace-position");
  const timeline = trace.getByRole("group", {
    name: "Recording timeline",
    exact: true,
  });
  await timeline.focus();
  await timeline.press("Home");
  const drawn = new Set<string | null>();
  for (let at: string | null = null; ;) {
    const now = await position.innerText();
    if (now === at) break;
    await rendered(page);
    await expect(shown).toHaveJSProperty("complete", true);
    expect(
      await shown.evaluate((img: HTMLImageElement) => img.naturalWidth),
      now,
    ).toBeGreaterThan(0);
    drawn.add(await shown.getAttribute("src"));
    at = now;
    await timeline.press("ArrowRight");
    await rendered(page);
  }
  expect(drawn.size).toBe(urls.length);
  expect(drawn.size).toBeGreaterThan(1);
  expect(
    readRequests().filter((u) => !u.startsWith("blob:") && !u.startsWith("data:")),
  ).toEqual([docUrl]);
});

test("an export keeps UTF-8 and opens without Uint8Array.fromBase64", async ({
  browser,
  isolatedSession: session,
  page,
  serve,
}) => {
  const literal = `urn:leaf-resource:${"a".repeat(64)}`;
  const served = await serve(
    leafPage(
      "Café handoff",
      `<h1>Café handoff</h1><p id="literal">${literal}</p>` +
        `<section id="native-shadow"><template shadowrootmode="open"><p id="shadow-text">Captured shadow text</p></template></section>` +
        `<script id="body-probe" type="module">window.order.push("body");</script>`,
      {
        head:
          '<style>#literal::after {content:"</noscript>";}</style><meta name="parser-probe" content="head">' +
          '<script id="head-probe" type="module">window.order = [document.querySelector("#head-probe").parentElement.tagName.toLowerCase()];</script>',
      },
    ),
  );
  const { out, docUrl } = await openExport(page, session, served.pageDir, "cafe.html");
  expect(
    fs
      .readFileSync(out)
      .subarray(0, 3)
      .equals(Buffer.from([0xef, 0xbb, 0xbf])),
  ).toBe(true);
  const meta = await page.evaluate(() => {
    const map = JSON.parse(
      document.querySelector('script[type="importmap"]')?.textContent ?? "{}",
    ) as {
      imports?: Record<string, string>;
    };
    return {
      importUrls: Object.values(map.imports ?? {}),
      charset: document.characterSet,
      order: (window as Window & { order?: string[] }).order,
      doctype: document.doctype?.name,
      charsetMeta: document.querySelectorAll("head > meta[charset]").length,
    };
  });
  expect(meta.importUrls.length).toBeGreaterThan(0);
  expect(meta.importUrls.every((u) => u.startsWith("blob:"))).toBe(true);
  expect(meta).toMatchObject({
    charset: "UTF-8",
    order: ["head", "body"],
    doctype: "html",
    charsetMeta: 1,
  });
  await expect(page.locator("#native-shadow #shadow-text")).toHaveText(
    "Captured shadow text",
  );
  await expect(page.locator("#literal")).toHaveText(literal);
  const title = page.getByRole("heading", { name: "Café handoff" });
  await expect(title).toHaveCount(1);
  await expect(title).toBeVisible();

  // Chrome before 140 has no `Uint8Array.fromBase64`; the exported page still opens.
  const withoutBase64 = await browser.newPage();
  await withoutBase64.addInitScript("delete Uint8Array.fromBase64;");
  await withoutBase64.goto(docUrl, { waitUntil: "load" });
  await waitUntilReady(withoutBase64);
  await expect(
    withoutBase64.getByRole("heading", { name: "Café handoff" }),
  ).toBeVisible();

  const disabled = await browser.newPage({ javaScriptEnabled: false });
  await disabled.goto(docUrl, { waitUntil: "load" });
  await expect(disabled.getByRole("heading", { name: "Café handoff" })).toHaveCount(1);
  const lit = disabled.locator("#literal");
  await expect(lit).toHaveText(literal);
  expect(await lit.evaluate((el) => getComputedStyle(el, "::after").content)).toBe(
    '"</noscript>"',
  );
});

test("an export without scripts keeps text, layout, and alt text", async ({
  browser,
  browserName,
  isolatedSession: session,
  serve,
}) => {
  const source = leafPage(
    "Readable record",
    '<h1>Readable record</h1><p id="words">The recording compares two routes.</p>' +
      '<img id="poster" src="/media/d7cf2b4e22c063dd.png?ignored=1#frame" alt="First frame: two routes">' +
      '<video controls src="/media/2930ad3df7819c50.mp4#t=2"></video>' +
      '<div id="layout" style="display:grid;grid-template-columns:1fr 1fr;background:url(/media/d7cf2b4e22c063dd.png)"><p>Before</p><p>After</p></div>',
    {
      head: "<style>@media screen { #words { color: rgb(12, 34, 56); background:url(/media/d7cf2b4e22c063dd.png); } }</style>",
    },
  )
    .replace("<html ", '<html data-author="record" ')
    .replace("<body>", '<body class="authored">');
  const served = await serve(source, {
    files: {
      "media/d7cf2b4e22c063dd.png": mediaBytes("d7cf2b4e22c063dd.png"),
      "media/2930ad3df7819c50.mp4": mediaBytes("2930ad3df7819c50.mp4"),
    },
  });
  const { docUrl } = await exportPage(session, served.pageDir, "readable.html", {
    runtime: true,
  });
  const page = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const readRequests = fileRequests(page, browserName);
  await page.goto(docUrl, { waitUntil: "load" });
  await expect(page.getByRole("heading", { name: "Readable record" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("JavaScript");
  await expect(page.locator("#words")).toHaveCSS("color", "rgb(12, 34, 56)");
  await expect(page.locator("#layout")).toHaveCSS("display", "grid");
  expect(await page.locator("#poster").getAttribute("alt")).toBe(
    "First frame: two routes",
  );
  expect(await page.locator("#poster").getAttribute("src")).toBeNull();
  expect(await page.locator("video").getAttribute("src")).toBeNull();
  expect(await page.locator("html").getAttribute("data-author")).toBe("record");
  expect(await page.locator("body").getAttribute("class")).toBe("authored");
  expect(await page.locator("script[src]").count()).toBe(0);
  expect((await boxOf(page.locator("body"))).width).toBeLessThanOrEqual(390);
  expect(readRequests()).toEqual([docUrl]);
});

test("an export draws the widgets its markup names and brings no others", async ({
  isolatedSession: session,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reachable modules",
      '<h1>Reachable</h1><lf-chart id="c"><pre>{ariaLabel: "one bar of 3", marks: [Plot.barY([3])]}</pre></lf-chart>' +
        '<lf-code id="m" highlight="1"><pre><code class="language-python">ship()</code></pre></lf-code>',
    ),
  );
  const root = await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Sketch it?",
  });
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: root.id,
    revision: 1,
    text: 'Here:\n\n<lf-diagram id="sketch">\n<pre>flowchart LR\n  A --> B\n</pre></lf-diagram>',
  });
  const { out } = await openExport(page, session, served.pageDir, "reachable.html");
  const composed = exportBundle(fs.readFileSync(out, "utf8")).document;
  const mapMatch = /<script type="importmap"[^>]*>([\s\S]*?)<\/script>/.exec(composed);
  expect(mapMatch?.[1]).toBeTruthy();
  const imports = Object.keys(
    (JSON.parse(mapMatch![1]!) as { imports: Record<string, string> }).imports,
  );
  expect(imports).toContain("leaf:/widgets/lf-code.js");
  for (const excluded of [
    "leaf:/widgets/lf-diagram.js",
    "leaf:/widgets/lf-diff.js",
    "leaf:/vendor/pierre-diffs.esm.js",
  ]) {
    expect(imports).not.toContain(excluded);
  }

  await expect(page.locator("#c svg[role=img]")).toHaveAttribute(
    "aria-label",
    "one bar of 3",
  );
  await expect(page.locator("#c .lf-error")).toHaveCount(0);
  await expect(page.locator("#m")).toContainText("ship");
  const quiet = page.locator("#m .lf-quiet");
  await expect(quiet).toHaveCount(1);
  const box = await quiet.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.width, r.height, getComputedStyle(el).clipPath] as const;
  });
  expect(box[0], String(box)).toBeLessThanOrEqual(1);
  expect(box[1], String(box)).toBeLessThanOrEqual(1);
  expect(box[2], String(box)).not.toBe("none");
});

test("a historical export embeds its captured CSS graph", async ({
  browserName,
  isolatedSession: session,
  page,
  serve,
}) => {
  const icon =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="navy"/></svg>';
  const served = await serve(
    leafPage(
      "Captured appearance",
      `<h1 id="title">Captured appearance</h1>` +
        `<figure id="badge"><img src="/page/icon.svg" alt="Captured badge" width="24" height="24"></figure>` +
        `<svg id="vector" width="24" height="24"><image href="/page/icon.svg" width="24" height="24"></image></svg>` +
        `<img id="responsive" srcset="/page/icon.svg 1x, /page/icon-2.svg 2x" alt="Responsive badge">` +
        `<p id="inline" style="background-image: url('/page/icon.svg')">Inline asset</p>` +
        `<pre id="quoted"><code>url('/page/icon.svg')</code></pre>`,
      { head: '<link rel="stylesheet" href="/page/styles/main.css">' },
    ),
    {
      files: {
        "page/icon.svg": icon,
        "page/icon-2.svg": icon.replace("navy", "green"),
        "page/styles/main.css":
          '@import "./nested/palette.css" layer(captured) supports(display: grid) screen;\n' +
          "#title { color: var(--export-tone) !important; }",
        "page/styles/nested/palette.css":
          '@import "../main.css";\nbody { --export-tone: rgb(12, 34, 56); }\n' +
          "#badge { background-image: url('../../icon.svg'); }",
      },
    },
  );
  const pageAssets = path.join(served.pageDir, "page");
  fs.writeFileSync(
    path.join(pageAssets, "styles", "nested", "palette.css"),
    "body { --export-tone: red; }",
  );
  fs.writeFileSync(path.join(pageAssets, "icon.svg"), icon.replaceAll('"24"', '"48"'));

  const readRequests = fileRequests(page, browserName);
  const { docUrl } = await openExport(page, session, served.pageDir, "captured.html", {
    version: 1,
  });
  await expect(page.locator("#title")).toHaveCSS("color", "rgb(12, 34, 56)");
  await expect(page.getByRole("img", { name: "Captured badge" })).toHaveJSProperty(
    "naturalWidth",
    24,
  );
  expect(await page.locator("#vector image").getAttribute("href")).toMatch(/^blob:/);
  expect(
    (await page.locator("#responsive").getAttribute("srcset"))?.match(/blob:/g)?.length,
  ).toBe(2);
  await expect(page.locator("#quoted")).toHaveText("url('/page/icon.svg')");
  for (const selector of ["#badge", "#inline"]) {
    expect(
      await page
        .locator(selector)
        .evaluate((el) => getComputedStyle(el).backgroundImage),
    ).toMatch(/^url\("blob:/);
  }
  expect(
    readRequests().filter((u) => !u.startsWith("data:") && !u.startsWith("blob:")),
  ).toEqual([docUrl]);
});

test("a link and a frame open the files beside the page", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Files",
      `<h1>Files</h1><p><a id="notes" href="page/notes.txt">The notes</a>, ` +
        `<a id="style" href="page/report.css">the report's stylesheet</a>, ` +
        `<a id="script" href="page/tool.js">its script</a>, ` +
        `<a id="importer" href="page/importer.js">one that imports it</a></p>` +
        `<iframe id="report" title="Report" src="page/report.html"></iframe>`,
    ),
    {
      files: {
        "page/notes.txt": "Kept beside the page ✓",
        "page/report.html": "<!doctype html><title>Report</title><p>All passed ✓</p>",
        "page/report.css": "p { color: green }",
        "page/tool.js": "export const passed = true;",
        "page/importer.js": 'import { passed } from "./tool.js";',
      },
    },
  );
  const interactive = await exportPage(
    session,
    served.pageDir,
    "files-interactive.html",
    { runtime: true },
  );
  for (const address of [served.url, interactive.docUrl]) {
    const page = await openPage(await browser.newPage(), address);
    await expect(page.frameLocator("#report").locator("p")).toHaveText("All passed ✓");
    await page.locator("#notes").click();
    await expect(page.locator("body")).toHaveText("Kept beside the page ✓");
  }

  const { page } = await openStatic(
    browser,
    session,
    served.pageDir,
    "files-static.html",
  );
  await expect(page.frameLocator("#report").locator("p")).toHaveText("All passed ✓");
  const download = async (selector: string) => {
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator(selector).click(),
    ]);
    const saved = await dl.path();
    expect(saved).not.toBeNull();
    return { filename: dl.suggestedFilename(), text: fs.readFileSync(saved!, "utf8") };
  };
  expect(await download("#notes")).toEqual({
    filename: "notes.txt",
    text: "Kept beside the page ✓",
  });
  expect((await download("#style")).text).toBe("p { color: green }");
  expect((await download("#script")).text).toBe("export const passed = true;");
  expect((await download("#importer")).text).not.toContain(DRAWING_ORIGIN);
});

for (const [ground, style, property, printed] of [
  ["color", "background: #111; color: #eee", "background-color", "rgb(17, 17, 17)"],
  [
    "gradient",
    "background-image: linear-gradient(#111, #222); color: rgb(255 255 255 / 0.87)",
    "background-image",
    /gradient/,
  ],
] as const)
  test(`the copy of a page on a dark ${ground} prints its words dark, its marks in color and its boxes whole`, async ({
    browser,
    isolatedSession: session,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Dark",
        `<style>body { ${style}; }</style>
        <p id="words">Words <i id="chip" style="background:#b33">Late</i></p>
        <div id="down" style="overflow-y:auto;height:30px"><p>First</p><p>Last</p></div>`,
      ),
    );
    const { page } = await openStatic(browser, session, served.pageDir, "dark.html");
    await page.emulateMedia({ media: "print" });
    // The browser darkens no words where the user prints backgrounds, so they need it.
    await expect(page.locator("body")).toHaveCSS(property, printed);
    await expect(page.locator("#words")).toHaveCSS("print-color-adjust", "economy");
    await expect(page.locator("#chip")).toHaveCSS("print-color-adjust", "exact");
    await expect(page.locator("#down")).toHaveCSS("overflow", "visible");
    await page.close();
  });

test("a gloss keeps its explanation in print", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "gloss export",
      "<h1>Rollout</h1><p>Start with a <lf-gloss>walking skeleton<span popover>A thin path through the real system.</span></lf-gloss> before parallelizing.</p>",
    ),
  );
  await page.goto(served.url, { waitUntil: "load" });
  await page.waitForFunction(() => document.body.dataset["lfUpgraded"] === "1");
  const tip = page.locator(".lf-gloss-popover");
  await expect(tip).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(tip).toBeVisible();
  await expect(tip).toHaveCSS("position", "static");
});

for (const resolved of [false, true]) {
  test(`inline threads keep their words without live controls in print (${resolved ? "resolved" : "open"})`, async ({
    isolatedSession: session,
    page,
    serve,
  }) => {
    const evidencePng = solidPng(24, 24, [0, 0, 128]);
    const evidenceUrl = mediaPath(evidencePng, "png");
    const served = await serve(
      leafPage(
        "thread export",
        '<h1>Review</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
      ),
      { files: { [evidenceUrl.slice(1)]: evidencePng } },
    );
    await served.setData(
      "review-patch",
      'diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-return "old"\n+return "new"\n',
    );
    const root = await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: `Keep this check beside the changed line.\n\n![Review evidence](${evidenceUrl})`,
      anchor: {
        element: "patch",
        item: JSON.stringify(["app.py", "new", 'return "new"']),
        source: "review-patch",
      },
    });
    if (!resolved) {
      await claimPage(served, session.env);
      await served.run(
        [
          "task",
          "status",
          served.pageDir,
          root.id,
          "running",
          "--text",
          "checking the shard",
        ],
        { env: session.env },
      );
    } else {
      await served.appendEvent({ kind: "resolve", author: "user", thread: root.id });
    }
    await openPage(page, served.url);
    const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root.id}"]`);
    await expect(thread).toHaveCount(1);
    await expect(thread.locator("button")).not.toHaveCount(0);
    if (!resolved) {
      const inline = thread.locator(".lf-msg-sending");
      await expect(inline).toHaveText("On it");
      const panel = (await openPanelThread(page, root.id)).locator(".lf-msg-sending");
      await expect(panel).toHaveText("On it");
      const face = (n: Element) => {
        const [s, sep] = [getComputedStyle(n), getComputedStyle(n, "::before")];
        return [s.color, s.fontWeight, s.whiteSpace, sep.content, sep.color];
      };
      expect(await inline.evaluate(face)).toEqual(await panel.evaluate(face));
    }
    await page.emulateMedia({ media: "print" });
    await expect(thread.locator(".lf-msg-body")).toBeVisible();
    const visible = thread.locator(
      "button:visible, leaf-text:visible, .lf-msg-sending:visible",
    );
    expect(await visible.count()).toBe(0);
  });
}

test("an export runs what its served page runs", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const attempts = `
const image = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r("ran"); i.onerror = () => r("refused"); i.src = src; });
const attempts = {
  eval: () => eval("'ran'"),
  "blob worker": () => new Promise((r) => {
    const w = new Worker(URL.createObjectURL(new Blob(["postMessage('ran')"], {type: "text/javascript"})));
    w.onmessage = (e) => r(e.data); w.onerror = () => r("refused");
  }),
  "classic script": () => window.classicRan,
  "remote image": () => image("https://outside.invalid/pixel.png"),
  "remote fetch": async () => (await fetch("https://outside.invalid/data.json")).text(),
};
window.policyOutcomes = (async () => {
  const out = {};
  for (const [k, fn] of Object.entries(attempts)) { try { out[k] = await fn(); } catch (e) { out[k] = e.name; } }
  return out;
})();`;
  const served = await serve(
    leafPage("One page", "<h1>One page</h1>", {
      head: '<script defer src="/page/classic.js"></script>\n<script type="module" src="/page/attempts.js"></script>',
    }),
    {
      files: {
        "page/classic.js": "window.classicRan = 'ran';\n",
        "page/attempts.js": attempts,
      },
    },
  );
  const { docUrl } = await exportPage(session, served.pageDir, "policy-offline.html", {
    runtime: true,
  });
  const expected = {
    eval: "ran",
    "blob worker": "ran",
    "classic script": "ran",
    "remote image": "ran",
    "remote fetch": "data",
  };
  const outside = (route: Route) => {
    const isImage = route.request().url().endsWith(".png");
    return route.fulfill({
      body: isImage ? PIXEL_SVG : "data",
      contentType: isImage ? "image/svg+xml" : "text/plain",
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  };
  for (const url of [served.baseUrl, docUrl]) {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 900 },
    });
    await context.route("https://outside.invalid/**", outside);
    const page = await openPage(await context.newPage(), url);
    expect(
      await page.evaluate(
        () =>
          (window as Window & { policyOutcomes?: Promise<Record<string, unknown>> })
            .policyOutcomes,
      ),
      url,
    ).toEqual(expected);
  }
});

test("a page script fetches the page's files served and exported", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(
    leafPage("Readings", '<h1>Readings</h1><p id="reading">None yet</p>', {
      head: '<script src="/page/app.js"></script>',
    }),
    {
      files: {
        "page/app.js":
          'fetch("/page/my%20data.json?v=2").then((a) => a.json())' +
          '.then((r) => { document.querySelector("#reading").textContent = r; });',
        "page/my data.json": '"first"',
      },
    },
  );
  const { docUrl } = await exportPage(
    session,
    served.pageDir,
    "readings-offline.html",
    { runtime: true },
  );
  fs.writeFileSync(path.join(served.pageDir, "page", "my data.json"), '"second"');
  for (const [url, reading] of [
    [served.baseUrl, "second"],
    [served.url, "first"],
    [docUrl, "first"],
  ] as const) {
    const page = await openPage(await browser.newPage(), url);
    await expect(page.locator("#reading")).toHaveText(reading);
  }
});

test("an export's tooltip takes Escape before the dialog around it", async ({
  isolatedSession: session,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Dialog",
      "<h1>Dialog</h1><p>Words beside it.</p>" +
        '<dialog id="dialog" style="width: 40rem; padding: 4rem"><lf-code id="code"><pre><code>x = 1</code></pre>' +
        '<lf-note at="1">Sets it.</lf-note></lf-code></dialog>',
    ),
  );
  await openExport(page, session, served.pageDir, "dialog.html", {
    missingBrowser: true,
  });
  const dialog = page.locator("#dialog");
  await dialog.evaluate((el: HTMLDialogElement) => el.showModal());
  const tip = page.locator(PREVIEW);
  await dialog.locator(".lf-code-notes-toggle").hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(dialog).toHaveAttribute("open", "");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toHaveAttribute("open", "");
});

test("an interactive export gates thread actions and comment affordances", async ({
  isolatedSession: session,
  page,
  serve,
}) => {
  const patch =
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old = 1\n+new = 2\n";
  const served = await serve(
    leafPage(
      "Offline threads",
      `<h1>Offline threads</h1><lf-diff id="patch"><pre>${patch}</pre></lf-diff>` +
        `<lf-conversation-workspace id="workspace"></lf-conversation-workspace>`,
      { head: '<style>@import url("/page/theme.css");</style>' },
    ),
    {
      pageFilesDir: path.join(
        REPO_ROOT,
        "examples",
        "developer",
        "feature-gallery.page",
      ),
    },
  );
  await openExport(page, session, served.pageDir, "offline-threads.html", {
    missingBrowser: true,
  });
  await expect(
    page.locator("lf-diff [data-lf-item-label='app.py · new line 1']"),
  ).toBeVisible();
  await expect(page.locator("lf-diff button[aria-label^='Comment on']")).toHaveCount(0);

  const workspace = page.locator("#workspace");
  await expect(workspace.locator(".thread-row")).toHaveCount(0);
  await expect(workspace.getByRole("textbox")).toHaveCount(0);
  await expect(page.locator(".lf-visual-action")).toHaveCount(0);
});
