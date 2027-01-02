/** What a live revision's patch changes: the markup and words it rewrote, the nodes,
 *  widgets, previews, and editors it keeps, and the markup it releases. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Clock from "../../../../dev/in_page/clock.ts";
import type * as ProjectionRevisionPatches from "../../../in_page/projection_revision_patches.ts";
import type * as WidgetVerbs from "../../../in_page/widget_verbs.ts";
import {
  openDevtools,
  openQuestions,
  panelField,
  saveSource,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  panelVersions,
  panelSettled,
  panelView,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import {
  expectQuestionsAnswered,
  latestPress,
  LIVE_V2,
  openLatestByKeys,
} from "./helpers.ts";

test.use({ watchShifts: false });

const clockInPage = inPage<typeof Clock>("dev/in_page/clock.js");
const revisionPatchesInPage = inPage<typeof ProjectionRevisionPatches>(
  "tests/in_page/projection_revision_patches.js",
);
const widgetVerbsInPage = inPage<typeof WidgetVerbs>("tests/in_page/widget_verbs.js");

const MEDIA_PATH = "media/0123456789abcdef.svg";
const MEDIA = {
  [MEDIA_PATH]: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>',
};

interface PatchProbeWindow extends Window {
  __lfRootWrites?: string[];
  __lfWordInsertions?: number;
  __mdLoads?: number;
  __held?: WeakRef<Element>[];
  __control?: WeakRef<Element>;
}

/** Pin a live DOM node handle so a later assertion can confirm it survived a patch. */
async function holding(locator: Locator) {
  const handle = await locator.elementHandle();
  if (!handle) throw new Error(`missing node for ${locator}`);
  return {
    same: (other: Locator = locator) =>
      other.evaluate((node, kept) => node === kept, handle),
    connected: () => handle.evaluate((node) => node.isConnected),
    firstChild: () => handle.evaluateHandle((node) => node.firstChild),
    handle,
  };
}

async function pausedAfterTick(page: Page): Promise<void> {
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  await clockInPage.call("awaitTick", page);
  for (let i = 0; i < 60; i += 1) {
    if (await clockInPage.call("hasTicked", page)) return;
    await page.clock.runFor(50);
  }
  throw new Error("the page's clock never ticked");
}

/** Waits for `done` with the page's clock short of its next tick, 2 s after the last. */
async function beforeNextTick(
  page: Page,
  done: () => Promise<boolean>,
  message: string,
): Promise<void> {
  let left = 1_500;
  try {
    await expect
      .poll(
        async () => {
          if (await done()) return true;
          if (left > 0) await page.clock.runFor(50);
          left -= 50;
          return false;
        },
        { message, intervals: [50] },
      )
      .toBe(true);
  } finally {
    await page.clock.resume();
  }
}

test("revision leaves untouched root attributes alone and applies authored style rewrites cleanly", async ({
  page,
  serve,
}) => {
  const empty =
    '<body class="live-second" data-live-body="second" style="--live-body: 2';
  const served = await serve(LIVE_V2.replace(empty, `${empty}; --live-empty: `));
  await openPage(page, served.baseUrl);

  await page.evaluate(() => {
    document.body.style.borderTop = "2px solid var(--lf-ink)";
    const win = window as PatchProbeWindow;
    win.__lfRootWrites = [];
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.attributeName && !r.attributeName.startsWith("data-lf-")) {
          win.__lfRootWrites!.push(
            `${(r.target as Element).localName} ${r.attributeName} ${r.oldValue}`,
          );
        }
      }
    }).observe(document.documentElement, { attributes: true, attributeOldValue: true });
    new MutationObserver((records) => {
      for (const r of records) {
        if (
          r.attributeName &&
          ["class", "style", "data-live-body"].includes(r.attributeName)
        ) {
          win.__lfRootWrites!.push(`body ${r.attributeName} ${r.oldValue}`);
        }
      }
    }).observe(document.body, { attributes: true, attributeOldValue: true });
  });

  const indexFile = path.join(served.pageDir, "index.html");
  fs.writeFileSync(
    indexFile,
    LIVE_V2.replace("<title>Live second</title>", "<title>Live again</title>").replace(
      empty,
      `${empty}; --live-empty: `,
    ),
    "utf8",
  );
  await told(page);
  await expect(page).toHaveTitle("Live again");
  expect(
    await page.evaluate(() => (window as PatchProbeWindow).__lfRootWrites),
  ).toEqual([]);
  expect(
    await page.evaluate(() => [...document.body.style].includes("--live-empty")),
  ).toBe(true);
  expect(
    await page.evaluate(() => getComputedStyle(document.body).borderTopWidth),
  ).toBe("2px");

  fs.writeFileSync(
    indexFile,
    LIVE_V2.replace("<title>Live second</title>", "<title>Live more</title>").replace(
      empty,
      `${empty}; --live-empty: ; --live-added: ; outline: 5px dashed var(--lf-ink); min-width: calc(1px + 1px`,
    ),
    "utf8",
  );
  await told(page);
  await expect(page).toHaveTitle("Live more");
  expect(
    await page.evaluate(() => [...document.body.style].includes("--live-added")),
  ).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.body).outlineWidth)).toBe(
    "5px",
  );
  expect(await page.evaluate(() => getComputedStyle(document.body).minWidth)).toBe(
    "2px",
  );
});

test("lang, dir, and scripted root attributes track authored changes without clobbering script state", async ({
  page,
  serve,
}) => {
  await test.step("lang and dir changes and removals persist across revisions", async () => {
    const pageWith = (title: string, attributes: string) =>
      leafPage(title, `<h1 id="title">${title}</h1>`).replace(
        '<html lang="en">',
        `<html ${attributes}>`,
      );
    const served = await serve(pageWith("First", 'lang="ar" dir="rtl"'));
    await openPage(page, served.baseUrl);
    const root = page.locator("html");
    const indexFile = path.join(served.pageDir, "index.html");

    for (const [title, attributes, lang, dir] of [
      ["Second", 'lang="en" dir="ltr"', "en", "ltr"],
      ["Third", 'lang="en" dir="ltr" class="later"', "en", "ltr"],
      ["Fourth", 'lang="en"', "en", null],
      ["Fifth", "", null, null],
      ["Sixth", 'lang="fr" dir="auto"', "fr", "auto"],
      ["Seventh", 'dir="auto"', null, "auto"],
    ] as const) {
      fs.writeFileSync(indexFile, pageWith(title, attributes), "utf8");
      await told(page);
      await expect(page).toHaveTitle(title);
      for (const [name, value] of [
        ["lang", lang],
        ["dir", dir],
      ] as const) {
        if (value === null) {
          await expect(root).not.toHaveAttribute(name, /.*/);
        } else {
          await expect(root).toHaveAttribute(name, value);
        }
      }
    }
  });

  await test.step("script-modified classes and attributes survive untouched revisions and yield when authored changes", async () => {
    const revision = (title: string, words: string, attributes: string) =>
      leafPage(title, `<h1 id="title">Release</h1><p id="plan">${words}</p>`)
        .replace("<html", `<html ${attributes}`)
        .replace("<body>", `<body ${attributes}>`);
    const readRoots = () =>
      page.evaluate(() =>
        [document.documentElement, document.body].map((root) => ({
          class: [...root.classList].filter((n) => n !== "from-script").join(" "),
          script: root.classList.contains("from-script"),
          view: root.getAttribute("data-view"),
        })),
      );

    const written = 'class="compact  wide" data-view="summary"';
    const served = await serve(revision("First", "Ship Monday.", written));
    await openPage(page, served.baseUrl);
    await page.evaluate(() => {
      for (const root of [document.documentElement, document.body]) {
        root.classList.remove("compact");
        root.classList.add("from-script");
        root.dataset["view"] = "full";
      }
    });

    const indexFile = path.join(served.pageDir, "index.html");
    const publish = async (title: string, words: string, attributes: string) => {
      fs.writeFileSync(indexFile, revision(title, words, attributes), "utf8");
      await told(page);
      await expect(page).toHaveTitle(title);
      await expect(page.locator("#plan")).toHaveText(words);
    };

    const kept = { class: "wide", script: true, view: "full" };
    await publish("Second", "Ship Tuesday.", written);
    expect(await readRoots()).toEqual([kept, kept]);

    await publish(
      "Third",
      "Ship Wednesday.",
      'class="compact\n  wide\n  tall" data-view="summary"',
    );
    const taller = { ...kept, class: "wide tall" };
    expect(await readRoots()).toEqual([taller, taller]);

    await publish("Fourth", "Ship Thursday.", 'class="" data-view="detail"');
    const bare = { class: "", script: true, view: "detail" };
    expect(await readRoots()).toEqual([bare, bare]);

    await publish("Fifth", "Ship Friday.", 'class="compact"');
    const again = { class: "compact", script: true, view: null };
    expect(await readRoots()).toEqual([again, again]);
  });
});

test("naming a section keeps what the page's script drew and wired", async ({
  page,
  serve,
}) => {
  const script = `<script>
    const hours = document.getElementById("hours");
    const total = document.getElementById("total");
    const draw = () => { total.textContent = "$" + hours.value / 2; };
    hours.addEventListener("input", draw);
    draw();
  </script>`;
  const revision = (opening: string, words: string) =>
    leafPage(
      "Cost",
      `<h1 id="title">Cost</h1>${opening}<h2>${words}</h2>
        <label>Hours <input id="hours" type="number" value="420"></label>
        <output id="total"></output></section>`,
    ).replace("</body>", `${script}</body>`);

  const served = await serve(revision("<section>", "Work it out"));
  await openPage(page, served.baseUrl);
  await expect(page.locator("#total")).toHaveText("$210");

  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    revision('<section id="short"><p>Go.</p></section><section id="sums">', "The sums"),
    "utf8",
  );
  await told(page);
  await expect(page.locator("#sums h2")).toHaveText("The sums");
  await expect(page.locator("#total")).toHaveText("$210");
  await page.locator("#hours").fill("500");
  await expect(page.locator("#total")).toHaveText("$250");
});

test("revision updates body siblings cleanly and retains header input, layout, and lf-scroll body classes", async ({
  browser,
  page,
  serve,
}) => {
  await test.step("header, nav, and footer patch alongside main while keeping chrome and input", async () => {
    const first = leafPage(
      "Sibling first",
      '<h1 id="title">Release</h1><p id="plan">Ship Monday.</p>',
    )
      .replace(
        "<body>",
        '<body class="before"><header id="masthead"><label>Name <input id="name" value="Max"></label><nav id="routes"><a href="#plan">Plan</a></nav></header>',
      )
      .replace(
        "</body>",
        '<footer id="site-footer"><p id="site-note">First footer.</p></footer></body>',
      );
    const served = await serve(first);
    await openPage(page, served.baseUrl);

    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(page.getByRole("contentinfo")).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(page.locator("#name")).toBeFocused();
    await page.locator("#name").fill("Maximilian");
    const chrome = await holding(page.locator("body > div.lf-chrome"));
    const origin = await page.evaluate(() => performance.timeOrigin);

    const second = first
      .replace("Sibling first", "Sibling second")
      .replace('class="before"', 'class="after"')
      .replace("Ship Monday.", "Ship Tuesday.")
      .replace("First footer.", "Revised footer.")
      .replace(">Plan</a>", ">Release plan</a>");
    await saveSource(served, page, second);
    await expect(page).toHaveTitle("Sibling second");
    await expect(page.locator("#site-note")).toHaveText("Revised footer.");
    await expect(page.locator("#routes a")).toHaveText("Release plan");
    await expect(page.locator("#plan")).toHaveText("Ship Tuesday.");
    await expect(page.locator("#name")).toHaveValue("Maximilian");
    await expect(page.locator("#name")).toBeFocused();
    await expect(page.locator("body")).toHaveClass("after");
    await expect(page.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
    expect(await chrome.same()).toBe(true);

    const third = second
      .replace(
        '<footer id="site-footer"><p id="site-note">Revised footer.</p></footer>',
        '<aside id="next">Next release</aside>',
      )
      .replace("Sibling second", "Sibling third");
    await saveSource(served, page, third);
    await expect(page).toHaveTitle("Sibling third");
    await expect(page.locator("#site-footer")).toHaveCount(0);
    await expect(page.locator("#next")).toHaveText("Next release");
    expect(await chrome.same()).toBe(true);
  });

  await test.step("body keeps authored lf-scroll class, mounts once, and follows layout margin changes", async () => {
    const first = leafPage("Scroll body", '<p id="words">Initial words.</p>').replace(
      "<body>",
      '<body class="lf-scroll before">',
    );
    const served = await serve(first);
    const context = await browser.newContext();
    await context.addInitScript(() => {
      const win = window as PatchProbeWindow;
      win.__lfWordInsertions = 0;
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            // The inert copy shows the words until the page is drawn (first-paint.ts).
            if (!(node instanceof Element) || node.closest("[inert]")) continue;
            if (node.id === "words" || node.querySelector("#words")) {
              win.__lfWordInsertions = (win.__lfWordInsertions ?? 0) + 1;
            }
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const scrollPage = await context.newPage();
    await openPage(scrollPage, served.baseUrl);
    await expect(scrollPage.locator("#words")).toHaveText("Initial words.");
    expect(
      await scrollPage.evaluate(() => (window as PatchProbeWindow).__lfWordInsertions),
    ).toBe(1);
    await expect(scrollPage.locator("body")).toHaveClass("lf-scroll before");
    await expect(scrollPage.locator("body")).toHaveAttribute("data-lf-scrolls", /.*/);
    expect(
      await scrollPage.evaluate(() => getComputedStyle(document.body).marginTop),
    ).toBe("0px");

    const indexFile = path.join(served.pageDir, "index.html");
    const second = first
      .replace('class="lf-scroll before"', 'class="lf-scroll after"')
      .replace("Initial words.", "Revised words.")
      .replace('<main class="layout-column">', "<main>");
    fs.writeFileSync(indexFile, second, "utf8");
    await told(scrollPage);
    await expect(scrollPage.locator("#words")).toHaveText("Revised words.");
    await expect(scrollPage.locator("body")).toHaveClass("lf-scroll after");
    expect(
      await scrollPage.evaluate(() => getComputedStyle(document.body).marginTop),
    ).toBe("8px");

    fs.writeFileSync(
      indexFile,
      second.replace("<main>", '<main class="layout-column">'),
      "utf8",
    );
    await told(scrollPage);
    expect(
      await scrollPage.evaluate(() => getComputedStyle(document.body).marginTop),
    ).toBe("0px");
  });
});

test("revision preserves non-authored DOM owners, relocated nodes, and unnamed twin paragraphs", async ({
  page,
  serve,
}) => {
  const body = `
<h1 id="ow-title">Owners</h1>
<details id="ow-details"><summary>Evidence</summary><p>The measured run.</p></details>
<pre id="ow-code"><code class="language-python">def run(value):
    return value + 1
</code></pre>
<div id="ow-built"></div>
<p id="ow-land">A paragraph the keyboard can land on.</p>
<p id="ow-edited">The cutover has not started.</p>
<div id="mv-box"></div>
<p id="mv-moved">The move has not started.</p>
<p id="mv-kept">A paragraph that stays where it was written.</p>
<section id="tw"><p>The twins have not started.</p></section>
`;
  const module =
    '<script type="module">' +
    "document.getElementById('ow-built').append(Object.assign(document.createElement('span'), {id: 'ow-made', textContent: 'built by the page'}));" +
    "document.getElementById('mv-box').append(document.getElementById('mv-moved'));" +
    "</script>";
  const first = leafPage("Owners first", body, { head: module });
  const second = first
    .replace("Owners first", "Owners second")
    .replace(
      "The cutover has not started.",
      "The cutover finished on the second attempt.",
    )
    .replace("The move has not started.", "The move finished on the second attempt.")
    .replace(
      "<p>The twins have not started.</p>",
      "<p>A finding above it.</p><p>The twins finished on the second attempt.</p>",
    );

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#ow-made")).toHaveText("built by the page");
  await expect(page.locator("#mv-box > #mv-moved")).toHaveCount(1);

  const moved = await holding(page.locator("#mv-moved"));
  const twin = await holding(page.locator("#tw p").first());
  const twinText = await twin.firstChild();
  await page.locator("#ow-details > summary").click();
  await expect(page.locator("#ow-details")).toHaveAttribute("open", "");
  await page.locator("#ow-land").evaluate((el) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  });

  const firstSpan = await holding(page.locator("#ow-code code span").first());
  const spanCount = await page.locator("#ow-code code span").count();
  expect(spanCount).toBeGreaterThan(1);

  await saveSource(served, page, second);
  await expect(page).toHaveTitle("Owners second");
  await expect(page.locator("#ow-edited")).toHaveText(
    "The cutover finished on the second attempt.",
  );

  expect({
    open: await page.locator("#ow-details").evaluate((el) => el.hasAttribute("open")),
    spans: await page.locator("#ow-code code span").count(),
    sameSpan: await firstSpan.same(),
    made: (await page.locator("#ow-made").count()) > 0,
    landing: await page.locator("#ow-land").getAttribute("tabindex"),
    focused: await page
      .locator("#ow-land")
      .evaluate((el) => document.activeElement === el),
  }).toEqual({
    open: true,
    spans: spanCount,
    sameSpan: true,
    made: true,
    landing: "-1",
    focused: true,
  });

  expect({
    moved: await page.locator("#mv-moved").textContent(),
    sameNode: await moved.same(),
    inBox: await page.locator("#mv-moved").evaluate((el) => el.parentElement!.id),
    copies: await page.locator("#mv-moved").count(),
    twins: await page.locator("#tw p").allTextContents(),
    twinKept: await page
      .locator("#tw p")
      .evaluateAll((els, p) => els.includes(p), twin.handle),
    twinConnected: await twinText.evaluate((node) => Boolean(node?.isConnected)),
  }).toEqual({
    moved: "The move finished on the second attempt.",
    sameNode: true,
    inBox: "mv-box",
    copies: 1,
    twins: ["A finding above it.", "The twins finished on the second attempt."],
    twinKept: true,
    twinConnected: true,
  });
});

test(
  "revision of the head swaps only the nodes it changes and preserves sheet cascade",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const source = (title: string, ...head: readonly string[]) =>
      leafPage(
        title,
        '<p id="first">First</p><p id="second">Second</p>' +
          "<script>document.querySelector('meta[name=theme-color]').content = 'red';" +
          "document.head.append(Object.assign(document.createElement('style')," +
          " {id: 'scripted', textContent: '#second { color: rgb(9, 9, 9); }'}));" +
          "</script>",
        { head: head.join("") },
      );
    const sheet = (name: string) => `<link rel="stylesheet" href="/page/${name}.css">`;
    const theme = '<meta name="theme-color" content="blue">';
    const inline = (px: number) => `<style>#first { outline-width: ${px}px; }</style>`;

    const files = {
      "page/a.css": "#first { color: rgb(0, 0, 1); }",
      "page/b.css": "#first { color: rgb(0, 0, 2); }",
      "page/c.css": "#first { color: rgb(0, 0, 3); }",
    };
    const served = await serve(
      source("One", theme, sheet("a"), inline(1), sheet("b"), sheet("c")),
      { files },
    );
    await openPage(page, served.baseUrl);
    const first = page.locator("#first");
    await expect(first).toHaveCSS("color", "rgb(0, 0, 3)");
    await expect(page.locator("meta[name=theme-color]")).toHaveAttribute(
      "content",
      "red",
    );

    const headNodes = await Promise.all([
      holding(page.locator('link[href$="/a.css"]')),
      holding(page.locator('link[href$="/b.css"]')),
      holding(page.locator('link[href$="/c.css"]')),
      holding(page.locator("#scripted")),
    ]);
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith(".css")) asked.push(r.url());
    });

    await saveSource(
      served,
      page,
      source("Two", theme, sheet("a"), inline(2), sheet("c"), sheet("b")),
    );
    await expect(page).toHaveTitle("Two");
    await expect(first).toHaveCSS("color", "rgb(0, 0, 2)");
    await expect(page.locator("meta[name=theme-color]")).toHaveAttribute(
      "content",
      "blue",
    );
    await expect(page.locator("#second")).toHaveCSS("color", "rgb(9, 9, 9)");

    const order = await page.evaluate(() =>
      [...document.head.querySelectorAll('link[href*="/page/"], style')]
        .filter(
          (node) => !node.hasAttribute("data-lf-runtime") && node.id !== "scripted",
        )
        .map(
          (node) =>
            (node as HTMLLinkElement).href?.match(/(\w)\.css$/)?.[1] ??
            node.textContent,
        ),
    );
    expect({
      kept: (await Promise.all(headNodes.map((n) => n.connected()))).every(Boolean),
      order,
    }).toEqual({
      kept: true,
      order: ["a", "#first { outline-width: 2px; }", "c", "b"],
    });
    expect(asked.filter((u) => !u.endsWith("/b.css"))).toEqual([]);
  },
);

test(
  "revision updates changed frames, stylesheets, and pictures across all markup forms without disturbing untouched frames",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = (title: string) => {
      const frames = ["edited", "styled", "kept"]
        .map((name) => `<iframe id="${name}" src="/page/${name}.html"></iframe>`)
        .join("");
      return leafPage(
        title,
        `<img id="picture" alt="A dot" src="/page/dot.svg">${frames}` +
          '<picture><source srcset="/page/dot.svg 1x, /page/dot.svg 2x">' +
          '<img id="source" alt="A dot" src="/page/other.svg"></picture>' +
          '<p id="styled-bg" style="background-image: url(/page/dot.svg)">Styled</p>' +
          '<svg id="drawing" width="60" height="20"><use href="/page/dot.svg#a"/></svg>' +
          '<p id="after">After the frames.</p><div style="height: 9000px"></div>' +
          '<iframe id="lazy" loading="lazy" src="/page/edited.html"></iframe>',
      );
    };
    const dot = (width: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20">` +
      `<g id="a"><rect width="${width}" height="20"/></g></svg>`;
    const preview = (words: string, head: string = "") =>
      `<!doctype html><title>${words}</title>${head}<p>${words}</p><input>`;

    const files = {
      "page/edited.html": preview("loose rows"),
      "page/styled.html": preview("styled", '<link rel="stylesheet" href="rows.css">'),
      "page/rows.css": "p { line-height: 40px; }",
      "page/kept.html": preview("kept"),
      "page/dot.svg": dot(20),
      "page/other.svg": dot(20),
    };
    const served = await serve(source("Before"), { files });
    await openPage(page, served.baseUrl);

    const words = (frame: string) => page.frameLocator(`#${frame}`).locator("p");
    await expect(words("edited")).toHaveText("loose rows");
    await expect(words("styled")).toHaveCSS("line-height", "40px");
    const firstRoot = (
      (await page.locator("#picture").getAttribute("src")) ?? ""
    ).replace(/page\/dot\.svg$/, "");

    const typed = page.frameLocator("#kept").locator("input");
    await typed.fill("typed");
    await page.locator("#after").click();
    await page.frameLocator("#edited").locator("input").click();
    const beforeHistory = await page.evaluate(() => history.length);

    await page.locator("#after").scrollIntoViewIfNeeded();
    const stood = await page.locator("#after").boundingBox();

    const filesDir = path.join(served.pageDir, "page");

    await saveSource(served, page, source("Words alone"));
    await expect(page).toHaveTitle("Words alone");
    await expect(typed).toHaveValue("typed");
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    fs.writeFileSync(path.join(filesDir, "edited.html"), preview("tight rows"), "utf8");
    await told(page);
    await expect(words("edited")).toHaveText("tight rows");
    await expect(typed).toHaveValue("typed");
    expect(await page.locator("#after").boundingBox()).toEqual(stood);
    await expect(page.locator("#edited")).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    // Saving a stylesheet and picture without editing index.html refreshes every form.
    fs.writeFileSync(
      path.join(filesDir, "rows.css"),
      "p { line-height: 20px; }",
      "utf8",
    );
    fs.writeFileSync(path.join(filesDir, "dot.svg"), dot(60), "utf8");
    await told(page);
    await expect(words("styled")).toHaveCSS("line-height", "20px");
    for (const pic of ["picture", "source"]) {
      await expect(page.locator(`#${pic}`)).toHaveJSProperty("naturalWidth", 60);
    }
    for (const part of ["styled-bg", "drawing"]) {
      const html = await page.locator(`#${part}`).evaluate((e) => e.outerHTML);
      expect(html).not.toContain(firstRoot);
    }
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    // Saving changed files alongside index.html re-fetches them too.
    fs.writeFileSync(
      path.join(filesDir, "rows.css"),
      "p { line-height: 30px; }",
      "utf8",
    );
    fs.writeFileSync(path.join(filesDir, "dot.svg"), dot(80), "utf8");
    await saveSource(served, page, source("After"));
    await expect(page).toHaveTitle("After");
    await expect(words("styled")).toHaveCSS("line-height", "30px");
    for (const pic of ["picture", "source"]) {
      await expect(page.locator(`#${pic}`)).toHaveJSProperty("naturalWidth", 80);
    }
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    await page.locator("#lazy").scrollIntoViewIfNeeded();
    await expect(words("lazy")).toHaveText("tight rows");
    await expect(typed).toHaveValue("typed");
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);
  },
);

test("preview iframe restarts only for files in its dependency graph", async ({
  page,
  serve,
}) => {
  const dot = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
  const files: Record<string, string> = {
    "styles.css": "h1 { color: rgb(1, 1, 1); }",
    "a/form.html":
      '<!doctype html><link rel=stylesheet href=form.css><p class="dot">' +
      'Form</p><img alt="" src="shown%201@2x.svg"><input>' +
      "<script>fetch('rows.json').catch(() => {})</script>",
    "a/form.css": '@import "../base.css"; .dot { background: url(dot.svg); }',
    "base.css": "p { color: rgb(1, 1, 1); }",
    "a/rows.json": "[1]",
    "a/dot.svg": dot,
    "a/shown 1@2x.svg": dot,
    "pair.html": '<!doctype html><input><iframe src="a/form.html"></iframe>',
    "b/form.html": "<!doctype html><link rel=stylesheet href=wide-form.css><input>",
    "b/wide-form.css": "input { margin: 0; }",
    "b/form.css": "",
  };
  const shown = ["a/form", "pair", "b/form"] as const;
  const served = await serve(
    leafPage(
      "Preview",
      "<h1>Preview</h1>" +
        shown
          .map((name) => `<iframe id="${name[0]}" src="/page/${name}.html"></iframe>`)
          .join(""),
      { head: '<link rel="stylesheet" href="/page/styles.css">' },
    ),
    {
      files: Object.fromEntries(
        Object.entries(files).map(([name, words]) => [`page/${name}`, words]),
      ),
    },
  );
  await openPage(page, served.baseUrl);
  const previews = shown.map((name) => page.frameLocator(`#${name[0]}`));

  const save = async (name: string, words: string) => {
    for (const preview of previews) {
      await preview.locator("input").fill("typed");
      await preview.locator("html").evaluate((root) => {
        Reflect.set(root, "held", true);
      });
    }
    fs.writeFileSync(path.join(served.pageDir, "page", name), words, "utf8");
    await told(page);
    for (const frame of page.frames().slice(1)) {
      await frame.waitForLoadState();
    }
    return Promise.all(
      previews.map((preview) =>
        preview.locator("html").evaluate((root) => Reflect.get(root, "held") === true),
      ),
    );
  };

  expect(await save("styles.css", "h1 { color: rgb(2, 2, 2); }")).toEqual([
    true,
    true,
    true,
  ]);
  await expect(page.locator("h1")).toHaveCSS("color", "rgb(2, 2, 2)");
  for (const preview of previews) {
    await expect(preview.locator("input")).toHaveValue("typed");
  }

  expect(await save("b/wide-form.css", "input { margin: 9px; }")).toEqual([
    true,
    true,
    false,
  ]);
  expect(await save("b/form.css", "p { margin: 0; }")).toEqual([true, true, true]);

  for (const [name, words] of [
    ["base.css", "p { color: rgb(2, 2, 2); }"],
    ["a/form.css", `${files["a/form.css"]} p { margin: 0; }`],
    ["a/dot.svg", dot.replaceAll("9", "8")],
    ["a/shown 1@2x.svg", dot.replaceAll("9", "8")],
    ["a/rows.json", "[2]"],
  ] as const) {
    expect(await save(name, words), name).toEqual([false, false, true]);
  }
  await expect(previews[0]!.locator("p")).toHaveCSS("color", "rgb(2, 2, 2)");
});

test("rewriting a code block reboxes its new lines while leaving untouched blocks intact", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Boxes first",
    '<pre id="kept"><code>one\n  two\n</code></pre>' +
      '<pre id="rewritten"><code>alpha\n  beta\n</code></pre>',
  );
  const second = first
    .replace("Boxes first", "Boxes second")
    .replace("alpha\n  beta\n", "alpha\n  beta\n    gamma\n");

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#rewritten [data-lf-pre-line]")).toHaveCount(2);
  const keptLine = await holding(page.locator("#kept [data-lf-pre-line]").first());

  await saveSource(served, page, second);
  await expect(page).toHaveTitle("Boxes second");
  const lines = page.locator("#rewritten [data-lf-pre-line]");
  await expect(lines).toHaveCount(3);
  expect(
    await lines.evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).style.getPropertyValue("--lf-code-hang")),
    ),
  ).toEqual(["2", "4", "6"]);
  expect(await page.locator("#rewritten").textContent()).toBe(
    "alpha\n  beta\n    gamma\n",
  );
  expect(await keptLine.same()).toBe(true);
});

test("reordering an input block, rewriting select options, and editing unnamed fields preserve user work", async ({
  page,
  serve,
}) => {
  await test.step("reordered sibling input keeps node, focus, and backward caret selection", async () => {
    const late = '<p id="mv-late">The cutover ran second.</p>\n';
    const first = leafPage(
      "Moved first",
      `<h1 id="mv-title">Moved</h1>
<p id="mv-intro">The steps, in the order they ran.</p>
${late}<p id="mv-note"><label>Note <input id="mv-input" type="text"></label></p>
`,
    );
    const second = first
      .replace("Moved first", "Moved second")
      .replace(late, "")
      .replace("</label></p>\n", `</label></p>\n${late}`);

    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const box = page.locator("#mv-input");
    await box.fill("needs a rollback");
    await box.evaluate((input: HTMLInputElement) =>
      input.setSelectionRange(6, 9, "backward"),
    );
    const keptInput = await holding(box);

    await saveSource(served, page, second);
    await expect(page).toHaveTitle("Moved second");
    expect({
      order: await page.locator("main > p").evaluateAll((ps) => ps.map((p) => p.id)),
      same: await keptInput.same(),
      focused: await box.evaluate((input) => document.activeElement === input),
      caret: await box.evaluate((input: HTMLInputElement) => [
        input.selectionStart,
        input.selectionEnd,
        input.selectionDirection,
      ]),
    }).toEqual({
      order: ["mv-intro", "mv-note", "mv-late"],
      same: true,
      focused: true,
      caret: [6, 9, "backward"],
    });
  });

  await test.step("rewriting select options into an optgroup keeps the user's selection", async () => {
    const options =
      "<option>Starter</option><option>Team</option><option>Scale</option>";
    const first = leafPage(
      "Plan first",
      `<p><label>Plan <select id="plan">${options}</select></label></p>`,
    );
    const second = first
      .replace("Plan first", "Plan second")
      .replace(
        options,
        '<optgroup label="Small"><option>Starter</option><option>Team</option></optgroup><option selected>Scale</option>',
      );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    await page.locator("#plan").selectOption("Team");

    await saveSource(served, page, second);
    await expect(page).toHaveTitle("Plan second");
    await expect(page.locator("#plan")).toHaveValue("Team");
  });

  await test.step("changing two unnamed fields defers until blur and rescues both into the panel draft", async () => {
    const fields =
      '<input aria-label="Billing note"><input aria-label="Shipping note">';
    const first = leafPage(
      "Fields first",
      `<h1>Review form</h1><section id="fields">${fields}</section>`,
    );
    const second = first
      .replace("Fields first", "Fields second")
      .replace(
        fields,
        '<input aria-label="Billing note" placeholder="optional">' +
          '<input aria-label="Shipping note" placeholder="optional">' +
          '<input aria-label="Gift note">',
      );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    await page.getByRole("textbox", { name: "Billing note" }).fill("invoice me");
    const shipping = page.getByRole("textbox", { name: "Shipping note" });
    await shipping.click();
    await page.keyboard.insertText("cold");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");

    await saveSource(served, page, second);
    await page.keyboard.insertText("X");
    await expect(page).toHaveTitle("Fields first");

    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await expect(page).toHaveTitle("Fields second");
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll<HTMLInputElement>("#fields input")].map(
          (f) => f.value,
        ),
      ),
    ).toEqual(["", "", ""]);
    await expect(panelField(page)).toHaveJSProperty(
      "value",
      "Billing note: invoice me\n\nShipping note: coXld",
    );
    // Each field's words leave the page and are reported apart, so the second report
    // can reach the collector after a consume has drained the first.
    const lost = new Set<unknown>();
    while (lost.size < 2) {
      for (const problem of await consumeBrowserErrors(
        page,
        { code: "words-left-screen", words: "invoice me" },
        { code: "words-left-screen", words: "coXld" },
      ))
        lost.add(problem.values["words"]);
    }
  });
});

test("reordering a live sample keeps its iframe document, unsent editor, and child focus", async ({
  page,
  serve,
}) => {
  const paragraph = '<p id="sample-before">This paragraph comes first.</p>\n';
  const first = leafPage(
    "Sample first",
    `<h1 id="sample-title">Live sample revision</h1>
${paragraph}<lf-sample id="sample-held" label="Live draft" window>
  <template id="sample-source" data-sample>
    <h1>Practice draft</h1>
    <lf-draft id="sample-draft"><pre>Authored sample words.</pre></lf-draft>
  </template>
</lf-sample>
`,
  );
  const second = first
    .replace("Sample first", "Sample second")
    .replace(paragraph, "")
    .replace("</lf-sample>\n", `</lf-sample>\n${paragraph}`);

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  const sample = page.locator("#sample-held");
  await expect(
    sample.getByRole("button", { name: "Reset", exact: true }),
  ).toBeEnabled();
  const frame = sample.locator("iframe");
  const heldDoc = await frame.evaluateHandle(
    (el: HTMLIFrameElement) => el.contentDocument,
  );
  const child = page.frameLocator("#sample-held iframe");
  await child.locator('#sample-draft [data-lf-draft-action="edit"]').click();
  const editor = child.locator("#sample-draft leaf-text");
  await writeField(editor, "Unsent sample words.");
  await expect(editor).toBeFocused();

  await saveSource(served, page, second);
  await expect(page).toHaveTitle("Sample second");
  await expect(page.locator("#sample-held + #sample-before")).toBeAttached();
  expect(
    await frame.evaluate(
      (el: HTMLIFrameElement, doc) => el.contentDocument === doc,
      heldDoc,
    ),
  ).toBe(true);
  await expect(editor).toHaveJSProperty("value", "Unsent sample words.");
  await expect(editor).toBeFocused();
});

test("a revision that rewrites a sample's template shows the new one", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Sample template",
    `
<h1 id="sample-title">Sample template</h1>
<lf-sample id="sample-held" label="Live draft">
  <template id="sample-source" data-sample>
    <h1>Practice draft</h1>
  </template>
</lf-sample>
`,
  );
  const served = await serve(first);
  await openPage(page, served.baseUrl);
  const child = page.frameLocator("#sample-held iframe");
  await expect(child.locator("h1")).toHaveText("Practice draft");
  const sample = page.locator("#sample-held");
  const held = await sample.elementHandle();
  try {
    await served.publish(
      2,
      first.replace("Practice draft", "Practice revised"),
      "Rewrite the sample",
    );
    await waitForRevision(page, 2);
    await expect(child.locator("h1")).toHaveText("Practice revised");
    expect(await sample.evaluate((el, prev) => el === prev, held)).toBe(true);
  } finally {
    await held?.dispose();
  }
});

test("prose revisions keep unaffected selections and match unnamed siblings by content across insertions", async ({
  page,
  serve,
}) => {
  await test.step("unrelated rewrite keeps selection, text node, and commentability", async () => {
    const first = leafPage(
      "Prose first",
      `
<h1 id="pr-title">Prose</h1>
<p id="pr-kept">The account the user is halfway through, held across the revision.</p>
<p id="pr-edited">The cutover has not started.</p>
<button id="pr-control" type="button">Inspect</button>`,
    );
    const second = first
      .replace("Prose first", "Prose second")
      .replace(
        "The cutover has not started.",
        "The cutover finished on the second attempt.",
      );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    await page.locator("#pr-control").focus();
    const keptEl = await holding(page.locator("#pr-kept"));
    const keptText = await keptEl.firstChild();
    const held = await keptEl.handle.evaluate((el) => {
      const node = el.firstChild!;
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    });
    expect(held).toBe("account");

    await saveSource(served, page, second);
    await expect(page).toHaveTitle("Prose second");
    await expect(page.locator("#pr-edited")).toHaveText(
      "The cutover finished on the second attempt.",
    );
    expect({
      selection: await page.evaluate(() => getSelection()!.toString()),
      sameNode: await page.evaluate(
        (node) => getSelection()!.anchorNode === node,
        keptText,
      ),
      sameElement: await keptEl.same(),
    }).toEqual({ selection: "account", sameNode: true, sameElement: true });

    await page.keyboard.press("c");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "account",
    );
    await expect(
      (await panelVersions(page)).locator(".lf-fp-version[data-lf-current]"),
    ).toContainText("Current · edited since v1");
  });

  await test.step("inserting a heading above an edited paragraph and inserting a paragraph above unnamed prose preserve the selected node", async () => {
    const proseOrder = [1, 2, 3, 4]
      .map((n) => `<p>Paragraph ${n}. ${"Settled words. ".repeat(6)}</p>`)
      .join("\n");
    const first = leafPage(
      "Unnamed first",
      '<h1 id="un-title">Unnamed</h1>\n' +
        '<section id="kinds"><p>The cutover has not started.</p></section>\n' +
        `<section id="order">${proseOrder}</section>`,
    );
    const second = first
      .replace("Unnamed first", "Unnamed second")
      .replace(
        "<p>The cutover has not started.</p>",
        "<h2>Progress</h2>\n<p>The cutover finished on the second attempt.</p>",
      );
    const third = second
      .replace("Unnamed second", "Unnamed third")
      .replace(
        "<p>Paragraph 1.",
        "<p>Paragraph 0. A finding the revision put above everything else.</p>\n<p>Paragraph 1.",
      );

    const served = await serve(first);
    await openPage(page, served.baseUrl);

    const kindsP = await holding(page.locator("#kinds p").first());
    const kindsText = await kindsP.firstChild();
    const heldCutover = await kindsP.handle.evaluate((el) => {
      const node = el.firstChild!;
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    });
    expect(heldCutover).toBe("cutover");

    await saveSource(served, page, second);
    await expect(page).toHaveTitle("Unnamed first");
    await openLatestByKeys(page);
    await expect(page).toHaveTitle("Unnamed second");
    await expect(page.locator("#kinds h2")).toHaveText("Progress");
    expect({
      words: await page.locator("#kinds p").first().textContent(),
      sameParagraph: await kindsP.same(),
      sameNode: await page.evaluate(
        (node) => getSelection()!.anchorNode === node,
        kindsText,
      ),
      selection: await page.evaluate(() => getSelection()!.toString()),
    }).toEqual({
      words: "The cutover finished on the second attempt.",
      sameParagraph: true,
      sameNode: true,
      selection: "cutover",
    });

    const orderP = await holding(page.locator("#order p").nth(1));
    const orderText = await orderP.firstChild();
    const heldPara = await orderP.handle.evaluate((el) => {
      const node = el.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    });
    expect(heldPara).toBe("Paragraph 2");

    await saveSource(served, page, third);
    await expect(page).toHaveTitle("Unnamed second");
    await openLatestByKeys(page);
    await expect(page).toHaveTitle("Unnamed third");
    expect({
      words: await page
        .locator("#order p")
        .evaluateAll((ps) => ps.map((p) => p.textContent!.trim().split(".")[0])),
      selection: await page.evaluate(() => getSelection()!.toString()),
      sameNode: await page.evaluate(
        (node) => getSelection()!.anchorNode === node,
        orderText,
      ),
      sameParagraph: await orderP.same(page.locator("#order p").nth(2)),
    }).toEqual({
      words: [
        "Paragraph 0",
        "Paragraph 1",
        "Paragraph 2",
        "Paragraph 3",
        "Paragraph 4",
      ],
      selection: "Paragraph 2",
      sameNode: true,
      sameParagraph: true,
    });
  });

  await test.step("rewriting inline markup around selected prose keeps words and backward direction", async () => {
    const first = leafPage(
      "Replaced inline",
      '<h1>Replaced inline</h1><p id="prose">The amber passage keeps <strong>its own identity</strong>.</p>',
    );
    const second = first.replace(
      "<strong>its own identity</strong>",
      "<em>its own identity</em>",
    );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const birth = await page.evaluate(() => performance.timeOrigin);
    await page.evaluate(() => {
      const prose = document.getElementById("prose")!;
      const strong = prose.querySelector("strong")!.firstChild!;
      getSelection()!.setBaseAndExtent(
        strong,
        strong.textContent!.length,
        prose.firstChild!,
        4,
      );
    });
    expect(await page.evaluate(() => String(getSelection()))).toBe(
      "amber passage keeps its own identity",
    );
    await saveSource(served, page, second);
    await openLatestByKeys(page);
    await expect(page.locator("#prose em")).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(birth);
    expect(
      await page.evaluate(() => {
        const sel = getSelection()!;
        const probe = document.createRange();
        probe.setStart(sel.anchorNode!, sel.anchorOffset);
        return {
          text: sel.toString(),
          backward:
            probe.compareBoundaryPoints(Range.START_TO_START, sel.getRangeAt(0)) > 0,
        };
      }),
    ).toEqual({
      text: "amber passage keeps its own identity",
      backward: true,
    });
  });

  await test.step("rewording the middle of a multi-paragraph selection keeps the highlight across its ends", async () => {
    const first = leafPage(
      "Three paragraphs",
      '<h1>Three paragraphs</h1><p id="p1">First paragraph starts here.</p>' +
        '<p id="p2">Middle paragraph before the edit.</p>' +
        '<p id="p3">Third paragraph ends here.</p>',
    );
    const second = first.replace(
      "Middle paragraph before the edit.",
      "Middle paragraph with revised wording.",
    );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const birth = await page.evaluate(() => performance.timeOrigin);
    await page.evaluate(() => {
      const start = document.getElementById("p1")!.firstChild!;
      const end = document.getElementById("p3")!.firstChild!;
      getSelection()!.setBaseAndExtent(start, 6, end, 15);
    });
    expect(await page.evaluate(() => String(getSelection()))).toContain(
      "Middle paragraph before the edit.",
    );
    await saveSource(served, page, second);
    await openLatestByKeys(page);
    await expect(page.locator("#p2")).toHaveText(
      "Middle paragraph with revised wording.",
    );
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(birth);
    const after = await page.evaluate(() => String(getSelection()));
    expect(after).toContain("paragraph starts here.");
    expect(after).toContain("Middle paragraph with revised wording.");
    expect(after).toContain("Third paragraph");
  });
});

test("revision patches templates, unnamed widgets, quoted samples, multiline classes, and retains media src", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Patched first",
    '<h1 id="pt-title">Patched</h1>\n' +
      '<template id="tm-held" data-sample><p class="tm-line">The first account.</p></template>\n' +
      '<template id="tl-held" data-sample>\n' +
      '  <p class="tl-line">The first line.</p>\n' +
      '  <p class="tl-line">The <lf-gloss>second<span popover>held inside</span></lf-gloss> line.</p>\n' +
      '  <p class="tl-line">The third line.</p>\n' +
      "</template>\n" +
      '<p id="tl-after">A <lf-gloss>term<span popover>after the template</span></lf-gloss> the template does not hold.</p>\n' +
      '<p id="nm-kept">A <lf-gloss>cutover<span popover>the cutover of the store</span></lf-gloss> the user is asking about.</p>\n' +
      '<p id="nm-edited">The store has not moved.</p>\n' +
      '<lf-sample id="qt-spec" label="an inert pick">\n' +
      '  <lf-options id="qt-opts">\n' +
      '    <lf-option id="qt-a">Alpha</lf-option>\n' +
      '    <lf-option id="qt-b">Beta</lf-option>\n' +
      "  </lf-options>\n" +
      "</lf-sample>\n" +
      '<p id="cs-note" class="note\n    aside">The cutover has not started.</p>\n' +
      `<img id="md-shot" src="/${MEDIA_PATH}" alt="a shot">`,
  );
  const second = first
    .replace("Patched first", "Patched second")
    .replace("The first account.", "The second account, rewritten.")
    .replace("inside</span></lf-gloss> line.", "inside</span></lf-gloss> line, ok.")
    .replace("The store has not moved.", "The store moved.")
    .replace(">Beta<", ">Beta, rewritten<")
    .replace(
      "The cutover has not started.",
      "The cutover finished on the second attempt.",
    );

  const served = await serve(first, { files: MEDIA });
  await openPage(page, served.baseUrl);
  const readTemplate = () =>
    page.evaluate(
      () =>
        (document.getElementById("tm-held") as HTMLTemplateElement).content.textContent,
    );
  expect(await readTemplate()).toBe("The first account.");

  const readQuoted = async () => ({
    choose: (await widgetVerbsInPage.call("verbs", page.locator("#qt-opts")))["choose"]
      ?.available,
    label: ((await page.locator("#qt-b").textContent()) ?? "").trim(),
  });
  expect(await readQuoted()).toEqual({ choose: false, label: "Beta" });
  await expect(page.locator("lf-gloss")).toHaveCount(2);

  const afterGloss = await holding(page.locator("#tl-after > lf-gloss"));
  const keptGloss = await holding(page.locator("#nm-kept > lf-gloss"));
  await keptGloss.handle.evaluate((el) => {
    (el as HTMLElement).dataset["userHeld"] = "open";
  });
  const src = await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    const shot = document.getElementById("md-shot")!;
    win.__mdLoads = 0;
    shot.addEventListener("load", () => {
      win.__mdLoads = (win.__mdLoads ?? 0) + 1;
    });
    return shot.getAttribute("src");
  });

  await saveSource(served, page, second);
  await expect(page).toHaveTitle("Patched second");
  await expect(page.locator("#qt-b")).toContainText("Beta, rewritten");
  await expect(page.locator("#cs-note")).toHaveText(
    "The cutover finished on the second attempt.",
  );
  expect(await readTemplate()).toBe("The second account, rewritten.");

  const kept = await page.evaluate(() => {
    const content = (document.getElementById("tl-held") as HTMLTemplateElement).content;
    const lines = [...content.querySelectorAll("p")];
    return {
      words: lines.map((line) => line.textContent),
      nodes: content.childNodes.length,
      unnamedHeld:
        document.querySelector<HTMLElement>("#nm-kept > lf-gloss")?.dataset["userHeld"],
      unnamedEdited: document.getElementById("nm-edited")!.textContent,
      classes: [...document.getElementById("cs-note")!.classList].sort(),
      src: document.getElementById("md-shot")!.getAttribute("src"),
      loads: (window as PatchProbeWindow).__mdLoads,
    };
  });
  expect({
    ...kept,
    afterKept: await afterGloss.same(),
    unnamedKept: await keptGloss.same(),
  }).toEqual({
    words: ["The first line.", "The secondheld inside line, ok.", "The third line."],
    nodes: 7,
    afterKept: true,
    unnamedKept: true,
    unnamedHeld: "open",
    unnamedEdited: "The store moved.",
    classes: ["aside", "note"],
    src,
    loads: 0,
  });
  expect(await readQuoted()).toEqual({ choose: false, label: "Beta, rewritten" });
});

test("revision redraws rewritten widgets, keeps untouched widgets and children, and updates tabs", async ({
  page,
  serve,
}) => {
  await test.step("rewritten options and arriving tally draw while untouched options with delivery-rooted media stay intact", async () => {
    const files = {
      "page/held.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>',
    };
    const first = leafPage(
      "Widgets first",
      `
<lf-group id="wd-store-ask" label="Which store?"><h2 id="wd-store-ask-h">Which store?</h2>
<lf-options id="wd-store">
  <lf-option id="wd-keep">Keep the store
  <img src="/page/held.svg" alt="Leaf" data-evidence="/${MEDIA_PATH}">
  <svg width="16" height="16"><image width="16" height="16" xlink:href="/page/held.svg"></image></svg>
  <style>#wd-keep { --held-image: url("/page/held.svg"); }</style>
  <script type="module">if (false) import("/runtime/leaf.js");</script>
  <script>if (false) import("/runtime/leaf.js");</script>
</lf-option>
  <lf-option id="wd-drop">Drop the store</lf-option>
</lf-options></lf-group>
<lf-group id="wd-when-ask" label="Which schedule?"><h2 id="wd-when-ask-h">Which schedule?</h2>
<lf-options id="wd-when">
  <lf-option id="wd-now">Start now</lf-option>
  <lf-option id="wd-later">Start later</lf-option>
</lf-options></lf-group>`,
    );
    const second = first
      .replace("Widgets first", "Widgets second")
      .replace(
        '<lf-group id="wd-store-ask" label="Which store?">',
        '\n<lf-group id="wd-store-ask" label="Which store?">',
      )
      .replace(
        '<lf-option id="wd-later">Start later</lf-option>',
        '<lf-option id="wd-later">Start later</lf-option>\n  <lf-option id="wd-never">Do not start at all</lf-option>',
      )
      .replace(
        '<lf-group id="wd-when-ask" label="Which schedule?">',
        '<p><lf-tally id="arriving-tally" for="wd-when-ask" next></lf-tally></p><lf-group id="wd-when-ask" label="Which schedule?">',
      );
    const served = await serve(first, { files: { ...files, ...MEDIA } });
    await openPage(page, served.baseUrl);

    const mark = page.locator("#wd-keep .lf-pick");
    await mark.focus();
    await expect(mark).toBeFocused();
    const store = await holding(page.locator("#wd-store"));

    await saveSource(served, page, second);
    await expect(page).toHaveTitle("(2) Widgets second");
    await expect(page.locator("#wd-never")).toContainText("Do not start at all");
    await expect(page.locator("#wd-never .lf-pick")).toHaveCount(1);
    await expect(page.locator("#arriving-tally .lf-tally-count")).toHaveText(
      "1 left to answer",
    );
    expect(await store.same()).toBe(true);
    await expect(page.locator("#wd-keep .lf-pick")).toBeFocused();
    await page.keyboard.press("1");
    await expect(page.locator("#wd-keep")).toHaveAttribute("selected", "");
    await page.locator("#wd-never .lf-pick").click();
    await roundTrip(page);
    await expect(page.locator("#wd-never")).toHaveAttribute("selected", "");
  });

  await test.step("rewriting one option keeps parent options, untouched option, and focused write-in field", async () => {
    const first = leafPage(
      "Held first",
      `
<lf-group id="ask" label="Which store?"><h2 id="ask-h">Which store?</h2>
<lf-options id="store">
  <lf-option id="keep" label="Keep"><strong>Keep</strong> the store as it is.</lf-option>
  <lf-option id="drop" label="Drop"><strong>Drop</strong> the store.</lf-option>
</lf-options></lf-group>
<p id="after">After.</p>`,
    );
    const second = first
      .replace("Held first", "Held second")
      .replace("the store as it is.", "the store as it is, rewritten.")
      .replace("After.", "After, rewritten.");

    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const field = page.locator("#store .lf-options-write leaf-text");
    await field.click();
    await page.keyboard.type("A third way");
    await expect(field).toHaveJSProperty("value", "A third way");
    const group = await holding(page.locator("#store"));
    const untouched = await holding(page.locator("#drop"));

    await saveSource(served, page, second);
    await expect(page.locator("#keep")).toContainText("rewritten");
    expect({
      group: await group.same(),
      untouched: await untouched.same(),
    }).toEqual({ group: true, untouched: true });
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "A third way");
    await page.locator("#drop .lf-pick").click();
    await expect(page.locator("#drop")).toHaveAttribute("selected", "");
  });

  await test.step("rewriting one tab keeps tab set and active tab while adding a tab rebuilds the strip", async () => {
    const tabs = (lede: string, extra: string = "") => `<lf-tabs id="tp-views">
  <lf-tab id="tp-plan" label="Plan"><p id="tp-lede">${lede}</p></lf-tab>
  <lf-tab id="tp-ask-tab" label="Ask">
    <lf-group id="tp-store-ask" label="Which store?">
    <h2 id="tp-store-ask-h">Which store?</h2>
    <lf-options id="tp-store">
      <lf-option id="tp-keep">Keep the store</lf-option>
      <lf-option id="tp-drop">Drop the store</lf-option>
    </lf-options></lf-group>
  </lf-tab>${extra}
</lf-tabs>`;
    const served = await serve(leafPage("Tabs first", tabs("Ship on Monday.")));
    await openPage(page, served.baseUrl);
    await page.getByRole("tab", { name: "Ask" }).click();
    await expect(page.locator("#tp-ask-tab")).toBeVisible();
    const tabsNode = await holding(page.locator("#tp-views"));
    const storeNode = await holding(page.locator("#tp-store"));

    await served.publish(
      2,
      leafPage("Tabs second", tabs("Ship on Tuesday.")),
      "move the ship date",
    );
    await waitForRevision(page, 2);
    await expect(page.locator("#tp-lede")).toHaveText("Ship on Tuesday.");
    expect((await tabsNode.same()) && (await storeNode.same())).toBe(true);
    await expect(page.locator("#tp-ask-tab")).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(2);

    await served.publish(
      3,
      leafPage(
        "Tabs third",
        tabs(
          "Ship on Tuesday.",
          '\n  <lf-tab id="tp-notes" label="Notes"><p>Later.</p></lf-tab>',
        ),
      ),
      "add a notes tab",
    );
    await waitForRevision(page, 3);
    await expect(page.getByRole("tab")).toHaveCount(3);
    await page.getByRole("tab", { name: "Notes" }).click();
    await expect(page.locator("#tp-notes")).toBeVisible();
  });
});

test("custom data widgets redraw on data edits and shadow/board grips keep focus and redraw labels", async ({
  page,
  serve,
}) => {
  const files = {
    "page/registry.json": JSON.stringify({
      "lf-drawn-data": {
        description: "Text its module draws once, at upgrade.",
        attributes: { properties: {}, required: ["id"] },
        content: "data",
      },
      "lf-gripped": {
        description: "Words beside a control its module draws.",
        attributes: { properties: { id: { type: "string" } }, required: ["id"] },
        content: "markup",
        shadow: true,
      },
    }),
    "page/widgets/lf-drawn-data.js": widgetFixture("drawn-data"),
    "page/widgets/lf-gripped.js": widgetFixture("shadow-grip"),
  };

  const source = (data: string, words: string, colLabel: string, card: string) =>
    leafPage(
      "Custom widgets",
      `<h1>Custom widgets</h1><lf-drawn-data id="dd"><pre>${data}</pre></lf-drawn-data>` +
        `<lf-gripped id="held"><p>${words}</p></lf-gripped>` +
        `<lf-board id="work"><lf-column id="doing" label="${colLabel}">` +
        `<lf-card id="card-a" label="A"><strong>A</strong> ${card}</lf-card>` +
        '<lf-card id="card-b" label="B"><strong>B</strong> Second.</lf-card>' +
        "</lf-column></lf-board>",
    );

  const served = await serve(source("one", "One.", "Doing", "First."), {
    files,
  });
  await openPage(page, served.baseUrl);
  await expect(page.locator("#dd output")).toHaveText("one");
  await page.locator("#held button").focus();

  await served.publish(2, source("two", "Two.", "Doing", "First."), "reword");
  await waitForRevision(page, 2);
  await expect(page.locator("#dd output")).toHaveText("two");
  await expect(page.locator("#held p")).toHaveText("Two.");
  await expect(page.locator("#held button")).toBeFocused();

  await page.locator("#card-b .lf-grip").focus();
  await served.publish(
    3,
    source("two", "Two.", "Next up", "First, reworded."),
    "reword card and rename column",
  );
  await waitForRevision(page, 3);
  await expect(page.locator("#doing > .lf-column-name")).toHaveText("Next up");
  await expect(page.locator("#card-a")).toContainText("First, reworded.");
  await expect(page.locator("#card-b .lf-grip")).toBeFocused();
});

for (const departure of ["focused", "redrawn", "link", "selection"] as const) {
  test(`revision releases removed served markup from memory (${departure})`, async ({
    page,
    serve,
  }) => {
    const first = leafPage(
      "Served",
      '<h1>Served</h1><section id="served"><h2>Served section</h2>' +
        '<lf-activity id="served-feed"></lf-activity><p>Served words, and' +
        ' <a id="served-link" href="#destination">a link in them</a>.</p>' +
        '<p id="served-selection">A passage with a saved caret.</p></section>' +
        '<div style="height:1600px"></div>' +
        '<h2 id="destination">Destination</h2>' +
        '<lf-group id="question" label="A decision?"><h2 id="question-h">A decision?</h2>' +
        '<lf-options id="answer"><lf-option id="yes">Yes</lf-option></lf-options></lf-group>',
    );
    const link =
      departure === "redrawn"
        ? '<aside><p><a id="served-link" href="#revised">a link in them</a></p></aside>'
        : "";
    const second = leafPage(
      "Revised",
      `<h1 id="revised">Revised</h1><p>Revised words.</p>${link}`,
    );
    const served = await serve(first);
    await openPage(page, served.baseUrl);

    await page.locator("#served-link").focus();
    await page.keyboard.press("Shift");
    const entries = await page.evaluate(() => history.length);
    if (departure === "link") {
      await page.locator("#served-link").click();
      await expect(page.locator("#destination")).toBeFocused();
    } else if (departure === "selection") {
      await page.locator("#served-selection").click();
      expect(
        await page.evaluate(() => getSelection()!.anchorNode!.parentElement!.id),
      ).toBe("served-selection");
      await page.keyboard.press("q");
      await expect(page.locator("#question")).toBeFocused();
    }
    if (departure === "link" || departure === "selection") {
      expect(await page.evaluate(() => history.length)).toBe(entries + 1);
      await scrollSettled(page);
    }
    await rendered(page);

    await page.evaluate(() => {
      const win = window as PatchProbeWindow;
      win.__held = ["served", "served-feed", "served-link", "served-selection"].map(
        (id) => new WeakRef(document.getElementById(id)!),
      );
      const control = document.createElement("p");
      document.body.append(control);
      control.remove();
      win.__control = new WeakRef(control);
    });

    await served.publish(2, second, "remove the served section");
    await waitForRevision(page, 2);
    await rendered(page);
    if (departure === "redrawn")
      await expect(page.locator("#served-link")).toBeFocused();

    const cdp = await openDevtools(page);
    await expect
      .poll(async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        expect(
          await page.evaluate(
            () => (window as PatchProbeWindow).__control!.deref() === undefined,
          ),
        ).toBe(true);
        return page.evaluate(() =>
          (window as PatchProbeWindow)
            .__held!.map((ref) => ref.deref()?.id)
            .filter((id): id is string => Boolean(id)),
        );
      })
      .toEqual([]);
  });
}

for (const subject of ["diff", "selection"] as const) {
  test(`live revision updates closed questions door while preserving open anchored box (${subject})`, async ({
    page,
    serve,
  }) => {
    const reading =
      subject === "diff"
        ? '<lf-diff id="reading"><pre>diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before()\n+after()\n</pre></lf-diff>'
        : '<p id="reading">Work under discussion.</p>';
    const first = leafPage("Questions arriving", `<h1 id="h">Decisions</h1>${reading}`);
    const questions = [0, 1, 2]
      .map(
        (i) =>
          `<lf-group id="question-${i}" label="Decision ${i}?"><h2 id="question-${i}-h">Decision ${i}?</h2>` +
          `<lf-options id="options-${i}"><lf-option id="yes-${i}">Yes</lf-option></lf-options></lf-group>`,
      )
      .join("");
    const second = first.replace(reading, questions + reading);

    const served = await serve(first, { packages: ["diff"] });
    await openPage(page, served.baseUrl);
    const door = page.locator(".lf-fp-icon");
    await expect(door).toHaveAttribute("aria-label", /^Threads · (?!\d)/);

    const target =
      subject === "selection"
        ? page.locator("#reading")
        : page.locator("#reading [data-line]").last();
    if (subject === "selection") {
      await target.click({ clickCount: 3 });
    } else {
      await target.click({ modifiers: ["Alt"] });
    }
    const editor = page.locator(".lf-response-control");
    if (subject !== "selection") {
      await expect(editor).toBeFocused();
    }
    const keptBox = await holding(editor);

    const indexFile = path.join(served.pageDir, "index.html");
    fs.writeFileSync(indexFile, second, "utf8");
    await expect(page.locator("lf-options")).toHaveCount(3);
    await expect(door).toHaveAttribute("aria-label", /^Threads · 3 questions · /);
    if (subject === "selection") {
      expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe(
        "Work under discussion.",
      );
    } else {
      await expect(editor).toBeFocused();
    }
    await expect(editor).toBeInViewport();
    expect(await keptBox.same()).toBe(true);

    await writeField(editor, "Keep this comment while questions change.");
    await editor.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(5, 9));
    fs.writeFileSync(indexFile, first, "utf8");
    await expect(page.locator("lf-options")).toHaveCount(0);
    await expect(door).toHaveAttribute("aria-label", /^Threads · (?!\d)/);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty(
      "value",
      "Keep this comment while questions change.",
    );
    expect(await keptBox.same()).toBe(true);
    expect(
      await editor.evaluate((node: HTMLTextAreaElement) => [
        node.selectionStart,
        node.selectionEnd,
      ]),
    ).toEqual([5, 9]);
  });
}

test("revision held by comment anchor scope installs immediately on Escape before the next clock tick", async ({
  browser,
  serve,
}) => {
  const paragraph = "<p>Work under discussion.</p>";
  const first = leafPage(
    "Comment scope",
    `<h1 id="h">Decisions</h1><section id="subject">${paragraph}</section>`,
  );
  const second = first
    .replace("</section>", `${paragraph}</section>`)
    .replace(
      "</main>",
      '<lf-group id="question" label="Decision?"><h2 id="question-h">Decision?</h2>' +
        '<lf-options id="options"><lf-option id="yes">Yes</lf-option></lf-options></lf-group></main>',
    );
  const served = await serve(first);
  const context = await browser.newContext();
  await context.clock.install();
  const page = await context.newPage();
  await openPage(page, served.baseUrl);

  await page.locator("#subject p").click({ clickCount: 3 });
  const editor = page.locator(".lf-response-control");
  await writeField(editor, "This occurrence matters.");

  await saveSource(served, page, second);
  await expect(page.locator("#subject p")).toHaveCount(1);
  await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
    "aria-label",
    /^Threads · (?!\d)/,
  );
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", "This occurrence matters.");

  await pausedAfterTick(page);
  await editor.press("Escape");
  await beforeNextTick(
    page,
    async () => (await page.locator("#subject p").count()) === 2,
    "the revision waited for the clock after the box was put away",
  );
  await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
    "aria-label",
    /^Threads · 1 question, 1 draft unsent · /,
  );
});

test("revision held by a selection installs immediately when the selection clears before the next clock tick", async ({
  browser,
  serve,
}) => {
  const first = leafPage(
    "Selection scope",
    '<h1 id="h">Decisions</h1><p id="subject">Work under discussion.</p>',
  );
  const second = first.replace("Work under discussion.", "Work settled on Tuesday.");
  const served = await serve(first);
  const context = await browser.newContext();
  await context.clock.install();
  const page = await context.newPage();
  await openPage(page, served.baseUrl);

  await page.evaluate(() => {
    const text = document.getElementById("subject")!.firstChild!;
    getSelection()!.setBaseAndExtent(text, 0, text, "Work under".length);
  });

  await saveSource(served, page, second);
  await expect(page.locator("#subject")).toHaveText("Work under discussion.");
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Work under");

  await pausedAfterTick(page);
  await page.evaluate(() => getSelection()!.empty());
  await beforeNextTick(
    page,
    async () =>
      (await page.locator("#subject").textContent()) === "Work settled on Tuesday.",
    "the revision waited for the clock after the selection went",
  );
});

test("live revision preserves unchanged authored textarea and defers attribute changes until blur", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Editor continuity",
    '<h1 id="h">Review</h1><label for="note">Review note</label>' +
      '<textarea id="note"></textarea><p id="news">Original account.</p>',
  );
  const served = await serve(first);
  await openPage(page, served.baseUrl);

  const editor = page.locator("#note");
  await writeField(editor, "Keep my words.");
  const keptNote = await holding(editor);
  await editor.evaluate((node: HTMLTextAreaElement) => {
    node.setSelectionRange(2, 7);
  });

  const indexFile = path.join(served.pageDir, "index.html");
  const second = first.replace("Original account.", "A revised account.");
  fs.writeFileSync(indexFile, second, "utf8");
  await expect(page.locator("#news")).toHaveText("A revised account.");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Keep my words.");
  expect(await keptNote.same()).toBe(true);
  expect(
    await editor.evaluate((node: HTMLTextAreaElement) => [
      node.selectionStart,
      node.selectionEnd,
    ]),
  ).toEqual([2, 7]);

  const third = second.replace('id="note"', 'id="note" placeholder="New instruction"');
  await saveSource(served, page, third);
  await expect(editor).not.toHaveAttribute("placeholder", "New instruction");
  await expect(editor).toHaveValue("Keep my words.");
  await editor.press("Tab");
  await expect(editor).toHaveAttribute("placeholder", "New instruction");
});

const MARKUP_HOLDERS = {
  "shadow root":
    '<div id="holder" class="first"><template shadowrootmode="open">' +
    '<p>Old words.</p><input id="plan" aria-label="Plan" autocomplete="off">' +
    "</template></div>",
  "preformatted block":
    '<pre id="holder" class="first">Old words.\n' +
    '<input id="plan" aria-label="Plan" autocomplete="off"></pre>',
} as const;

for (const [holder, markup] of Object.entries(MARKUP_HOLDERS)) {
  test(`revision rewriting whole-drawn markup around a focused field waits until blur (${holder})`, async ({
    page,
    serve,
  }) => {
    const first = leafPage(
      "Markup holder",
      `<h1 id="h">Form</h1>${markup}<p id="after">First.</p>`,
    );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const field = page.locator("#holder #plan");
    await field.click();
    await page.keyboard.type("Paris");
    const keptField = await holding(field);

    const second = first
      .replace('class="first"', 'class="second"')
      .replace("First.", "Second.");
    await saveSource(served, page, second);
    await expect(page.locator("#after")).toHaveText("Second.");
    await expect(page.locator("#holder")).toHaveClass("second");

    const third = second
      .replace("Old words.", "New words.")
      .replace("Second.", "Third.");
    await saveSource(served, page, third);
    await page.keyboard.type(" trip");
    await expect(page.locator("#after")).toHaveText("Second.");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Paris trip");
    expect(await keptField.same()).toBe(true);

    await page.locator("#h").click();
    await expect(page.locator("#after")).toHaveText("Third.");
    await expect(page.locator("#holder")).toContainText("New words.");
    if (holder === "shadow root") {
      await expect(panelField(page)).toHaveJSProperty("value", "Plan: Paris trip");
      await consumeBrowserErrors(page, {
        code: "words-left-screen",
        words: "Paris trip",
      });
    } else {
      await expect(field).toHaveValue("Paris trip");
    }
  });
}

for (const tag of ["lf-options", "lf-playground"] as const) {
  test(`revision settling a question waits while the user types and clears their answer (${tag})`, async ({
    page,
    serve,
  }) => {
    const choice = tag === "lf-options";
    const inside = choice
      ? '<lf-option id="slate">Slate</lf-option>'
      : '<form><label>Material <input name="material"></label><button>Use this</button></form>';
    const first = leafPage(
      "Roof",
      `<lf-group id="ask"><h2 id="h">Which roof?</h2><${tag} id="roof">${inside}</${tag}></lf-group><p id="after">First.</p>`,
    );
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    const roof = page.locator("#roof");
    const box = choice
      ? roof.locator("leaf-text")
      : roof.getByRole("textbox", { name: "Material" });

    await box.click();
    await page.keyboard.type("Copper, with ");
    const second = first
      .replace(`<${tag} id="roof">`, `<${tag} id="roof" settled>`)
      .replace("First.", "Second.");
    await saveSource(served, page, second);

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    served.nudge();
    await told(page);
    await page.keyboard.type("Zinc, with a cedar crown");
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "Zinc, with a cedar crown");
    await expect(page.locator("#after")).toHaveText("First.");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();

    await sending(page, "the answer", () =>
      choice
        ? page.keyboard.press("Enter")
        : page.getByRole("button", { name: "Use this" }).click(),
    );
    await expect(page.locator("#after")).toHaveText("Second.");
    // Sent, the words fold with the form that holds them, whose line names them.
    if (!choice) {
      await expect(roof.locator(".lf-settled")).toContainText(
        "Zinc, with a cedar crown",
      );
      await consumeBrowserErrors(page, {
        code: "words-left-screen",
        words: "Zinc, with a cedar crown",
      });
    }
    const answers = (await served.readEvents()).filter((e) => e.kind === "action");
    expect(JSON.stringify(answers.at(-1)?.["detail"])).toContain(
      "Zinc, with a cedar crown",
    );
  });
}

test("revision taking a question out waits for a user in its empty answer, but not once they have sent one", async ({
  page,
  serve,
}) => {
  const ask = (id: string) =>
    `<lf-group id="${id}-ask" label="Which ${id}?"><h2 id="${id}-h">Which ${id}?</h2><lf-options id="${id}" multiple><lf-option id="${id}-slate">Slate</lf-option></lf-options></lf-group>`;
  const version = (after: string, ...asks: string[]) =>
    leafPage("Asks", `<h1>Asks</h1>${asks.join("")}<p id="after">${after}</p>`);
  const served = await serve(version("First.", ask("wall"), ask("roof")));
  await openPage(page, served.baseUrl);
  const roof = page.locator("#roof leaf-text");
  await roof.click();
  await saveSource(served, page, version("Second.", ask("wall")));
  await expect(latestPress(page)).toBeVisible();
  await page.keyboard.type("Zinc, with a cedar crown");
  await expect(roof).toBeFocused();
  await expect(roof).toHaveJSProperty("value", "Zinc, with a cedar crown");
  await expect(page.locator("#after")).toHaveText("First.");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await expect(page.locator("#after")).toHaveText("Second.");

  const wall = page.locator("#wall leaf-text");
  await wall.click();
  await page.keyboard.type("Lime");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await expect(wall).toBeFocused();
  await saveSource(served, page, version("Third.", ask("roof")));
  await expect(page.locator("#after")).toHaveText("Third.");

  await roof.click();
  await page.keyboard.type("Tin");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await page.keyboard.press("ControlOrMeta+z");
  await expect(roof).toHaveJSProperty("value", "Tin");
  await saveSource(served, page, version("Fourth."));
  await expect(latestPress(page)).toBeVisible();
  await page.keyboard.type(", and cedar");
  await expect(roof).toHaveJSProperty("value", "Tin, and cedar");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await expect(page.locator("#after")).toHaveText("Fourth.");
});

test("live revision reorders the page and question inventory together and drops removed descriptors", async ({
  page,
  serve,
}) => {
  const question = (id: string, label: string) =>
    `<lf-group id="${id}-ask" label="${label}?"><h2 id="${id}-ask-h">${label}?</h2>` +
    `<lf-options id="${id}-options"><lf-option id="${id}-yes">Yes</lf-option></lf-options></lf-group>`;
  const firstQ = question("first", "First");
  const secondQ = question("second", "Second");
  const first = leafPage(
    "Ask order first",
    `<h1>Two questions</h1>${firstQ}${secondQ}${question("gone", "Gone")}`,
  );
  const second = leafPage(
    "Ask order second",
    `<h1>Two questions</h1>${secondQ}${firstQ}<p>The third decision is gone.</p>`,
  );

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await expectQuestionsAnswered(page, "0/3");
  await openQuestions(page);
  const cards = page.locator(`${panelView("work-list")} .lf-fp-work-item`);
  await expect(cards).toHaveCount(3);

  const groupIds = () =>
    page
      .locator("main > lf-group")
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("id")));
  const askedKeys = () =>
    cards.evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset["lfKey"]));

  expect(await groupIds()).toEqual(["first-ask", "second-ask", "gone-ask"]);
  expect(await askedKeys()).toEqual([
    "widget:first-options",
    "widget:second-options",
    "widget:gone-options",
  ]);

  await served.publish(2, second, "reverse the questions, remove the third");
  await waitForRevision(page, 2);
  expect(await groupIds()).toEqual(["second-ask", "first-ask"]);
  await expect(cards).toHaveCount(2);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await openQuestions(page);
  await expect(cards).toHaveCount(2);
  expect(await askedKeys()).toEqual(["widget:second-options", "widget:first-options"]);

  const descriptors = await revisionPatchesInPage.call("describedWidgets", page);
  for (const gone of ["gone-ask", "gone-options", "gone-yes"]) {
    expect(descriptors).not.toContain(gone);
  }
});
