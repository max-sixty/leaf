/** What a live revision's patch changes: the markup and words it rewrote, the nodes,
 *  widgets, previews, and editors it keeps, and the markup it releases. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as Clock from "../../../../dev/leaf_dev/in_page/clock.ts";
import type * as ProjectionRevisionPatches from "../../../in_page/projection_revision_patches.ts";
import type * as WidgetVerbs from "../../../in_page/widget_verbs.ts";
import { openDevtools, panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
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
import {
  addMedia,
  createCustomPackage,
  DEFAULT_SERVE_PACKAGES,
  expectQuestionsAnswered,
  LIVE_V2,
  nudge,
  openLatestByKeys,
  openQuestions,
  openVersionsMenu,
  solidPng,
  textField,
  WIDGET_FIXTURES,
  writePageFiles,
  writeText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const clockInPage = inPage<typeof Clock>("dev/leaf_dev/in_page/clock.js");
const revisionPatchesInPage = inPage<typeof ProjectionRevisionPatches>(
  "tests/in_page/projection_revision_patches.js",
);
const widgetVerbsInPage = inPage<typeof WidgetVerbs>("tests/in_page/widget_verbs.js");

interface PatchProbeWindow extends Window {
  __lfRootWrites?: string[];
  heldChrome?: Element | null;
  __lfWordInsertions?: number;
  __mvMoved?: Element | null;
  __twParagraph?: Element | null;
  __twNode?: Node | null;
  __owFirstSpan?: Element | null;
  kept?: Record<string, Node | null>;
  __kept?: Element | null;
  __mvInput?: Element | null;
  heldSampleDocument?: Document | null;
  __prKept?: Element | null;
  __prNode?: Node | null;
  __tlAfter?: Element | null;
  __nmGloss?: HTMLElement | null;
  __mdLoads?: number;
  __kdNode?: Node | null;
  __kdParagraph?: Element | null;
  __poNode?: Node | null;
  __poParagraph?: Element | null;
  __wdStore?: Element | null;
  __group?: Element | null;
  __untouched?: Element | null;
  __tpTabs?: Element | null;
  __tpStore?: Element | null;
  __held?: WeakRef<Element>[];
  __control?: WeakRef<Element>;
  heldAnchoredCommentBox?: Element | null;
  heldNote?: Element | null;
  heldField?: Element | null;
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

async function beforeNextTick(
  page: Page,
  done: () => Promise<boolean>,
): Promise<boolean> {
  try {
    for (let i = 0; i < 30; i += 1) {
      if (await done()) return true;
      await page.clock.runFor(50);
    }
    return await done();
  } finally {
    await page.clock.resume();
  }
}

test("revision leaves untouched root attributes alone and applies authored style rewrites cleanly", async ({
  page,
  serve,
}) => {
  const empty = '<body class="live-second" data-live-body="second" style="--live-body: 2';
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
  expect(await page.evaluate(() => [...document.body.style].includes("--live-empty"))).toBe(
    true,
  );
  expect(await page.evaluate(() => getComputedStyle(document.body).borderTopWidth)).toBe(
    "2px",
  );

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
  expect(await page.evaluate(() => [...document.body.style].includes("--live-added"))).toBe(
    true,
  );
  expect(await page.evaluate(() => getComputedStyle(document.body).outlineWidth)).toBe(
    "5px",
  );
  expect(await page.evaluate(() => getComputedStyle(document.body).minWidth)).toBe("2px");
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
    await page.evaluate(() => {
      (window as PatchProbeWindow).heldChrome =
        document.querySelector("body > div.lf-chrome");
    });
    const origin = await page.evaluate(() => performance.timeOrigin);

    const second = first
      .replace("Sibling first", "Sibling second")
      .replace('class="before"', 'class="after"')
      .replace("Ship Monday.", "Ship Tuesday.")
      .replace("First footer.", "Revised footer.")
      .replace(">Plan</a>", ">Release plan</a>");
    const indexFile = path.join(served.pageDir, "index.html");
    fs.writeFileSync(indexFile, second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Sibling second");
    await expect(page.locator("#site-note")).toHaveText("Revised footer.");
    await expect(page.locator("#routes a")).toHaveText("Release plan");
    await expect(page.locator("#plan")).toHaveText("Ship Tuesday.");
    await expect(page.locator("#name")).toHaveValue("Maximilian");
    await expect(page.locator("#name")).toBeFocused();
    await expect(page.locator("body")).toHaveClass("after");
    await expect(page.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
    expect(
      await page.evaluate(
        () =>
          (window as PatchProbeWindow).heldChrome ===
          document.querySelector("body > div.lf-chrome"),
      ),
    ).toBe(true);

    const third = second
      .replace(
        '<footer id="site-footer"><p id="site-note">Revised footer.</p></footer>',
        '<aside id="next">Next release</aside>',
      )
      .replace("Sibling second", "Sibling third");
    fs.writeFileSync(indexFile, third, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Sibling third");
    await expect(page.locator("#site-footer")).toHaveCount(0);
    await expect(page.locator("#next")).toHaveText("Next release");
    expect(
      await page.evaluate(
        () =>
          (window as PatchProbeWindow).heldChrome ===
          document.querySelector("body > div.lf-chrome"),
      ),
    ).toBe(true);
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
            if (!(node instanceof Element)) continue;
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
      await scrollPage.evaluate(
        () => (window as PatchProbeWindow).__lfWordInsertions,
      ),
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

  await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    win.__mvMoved = document.getElementById("mv-moved");
    const paragraph = document.querySelector("#tw p")!;
    win.__twParagraph = paragraph;
    win.__twNode = paragraph.firstChild;
  });
  await page.locator("#ow-details > summary").click();
  await expect(page.locator("#ow-details")).toHaveAttribute("open", "");
  await page.locator("#ow-land").evaluate((el) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  });

  const spanCount = await page.evaluate(() => {
    const spans = document.querySelectorAll("#ow-code code span");
    (window as PatchProbeWindow).__owFirstSpan = spans[0] ?? null;
    return spans.length;
  });
  expect(spanCount).toBeGreaterThan(1);

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page).toHaveTitle("Owners second");
  await expect(page.locator("#ow-edited")).toHaveText(
    "The cutover finished on the second attempt.",
  );

  const kept = await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    return {
      open: document.getElementById("ow-details")!.hasAttribute("open"),
      spans: document.querySelectorAll("#ow-code code span").length,
      sameSpan: win.__owFirstSpan === document.querySelector("#ow-code code span"),
      made: Boolean(document.getElementById("ow-made")),
      landing: document.getElementById("ow-land")!.getAttribute("tabindex"),
      focused: document.activeElement === document.getElementById("ow-land"),
    };
  });
  expect(kept).toEqual({
    open: true,
    spans: spanCount,
    sameSpan: true,
    made: true,
    landing: "-1",
    focused: true,
  });

  const rewritten = await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    const paragraphs = [...document.querySelectorAll("#tw p")];
    return {
      moved: document.getElementById("mv-moved")!.textContent,
      sameNode: win.__mvMoved === document.getElementById("mv-moved"),
      inBox: document.getElementById("mv-moved")!.parentElement!.id,
      copies: document.querySelectorAll("#mv-moved").length,
      twins: paragraphs.map((p) => p.textContent),
      twinKept: paragraphs.includes(win.__twParagraph!),
      twinConnected: win.__twNode!.isConnected,
    };
  });
  expect(rewritten).toEqual({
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
  { tag: "@firefox" },
  async ({ isolatedSession, page, serve }) => {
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

    const pageFilesDir = writePageFiles(
      isolatedSession.dir,
      {
        "a.css": "#first { color: rgb(0, 0, 1); }",
        "b.css": "#first { color: rgb(0, 0, 2); }",
        "c.css": "#first { color: rgb(0, 0, 3); }",
      },
      "head-swap",
    );
    const served = await serve(
      source("One", theme, sheet("a"), inline(1), sheet("b"), sheet("c")),
      { pageFilesDir },
    );
    await openPage(page, served.baseUrl);
    const first = page.locator("#first");
    await expect(first).toHaveCSS("color", "rgb(0, 0, 3)");
    await expect(page.locator("meta[name=theme-color]")).toHaveAttribute(
      "content",
      "red",
    );

    await page.evaluate(() => {
      const win = window as PatchProbeWindow;
      win.kept = {
        a: document.querySelector('link[href$="/a.css"]'),
        b: document.querySelector('link[href$="/b.css"]'),
        c: document.querySelector('link[href$="/c.css"]'),
        scripted: document.getElementById("scripted"),
      };
    });
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith(".css")) asked.push(r.url());
    });

    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      source("Two", theme, sheet("a"), inline(2), sheet("c"), sheet("b")),
      "utf8",
    );
    await told(page);
    await expect(page).toHaveTitle("Two");
    await expect(first).toHaveCSS("color", "rgb(0, 0, 2)");
    await expect(page.locator("meta[name=theme-color]")).toHaveAttribute(
      "content",
      "blue",
    );
    await expect(page.locator("#second")).toHaveCSS("color", "rgb(9, 9, 9)");

    const state = await page.evaluate(() => {
      const win = window as PatchProbeWindow;
      return {
        kept: Object.values(win.kept!).every((node) => node?.isConnected),
        order: [...document.head.querySelectorAll('link[href*="/page/"], style')]
          .filter(
            (node) => !node.hasAttribute("data-lf-runtime") && node.id !== "scripted",
          )
          .map(
            (node) =>
              (node as HTMLLinkElement).href?.match(/(\w)\.css$/)?.[1] ??
              node.textContent,
          ),
      };
    });
    expect(state).toEqual({
      kept: true,
      order: ["a", "#first { outline-width: 2px; }", "c", "b"],
    });
    expect(asked.filter((u) => !u.endsWith("/b.css"))).toEqual([]);
  },
);

test(
  "revision updates changed frames, stylesheets, and pictures across all markup forms without disturbing untouched frames",
  { tag: "@firefox" },
  async ({ isolatedSession, page, serve }) => {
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

    const pageFilesDir = writePageFiles(
      isolatedSession.dir,
      {
        "edited.html": preview("loose rows"),
        "styled.html": preview("styled", '<link rel="stylesheet" href="rows.css">'),
        "rows.css": "p { line-height: 40px; }",
        "kept.html": preview("kept"),
        "dot.svg": dot(20),
        "other.svg": dot(20),
      },
      "changed-files",
    );
    const served = await serve(source("Before"), { pageFilesDir });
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

    const indexFile = path.join(served.pageDir, "index.html");
    const filesDir = path.join(served.pageDir, "page");

    fs.writeFileSync(indexFile, source("Words alone"), "utf8");
    await told(page);
    await expect(page).toHaveTitle("Words alone");
    await expect(typed).toHaveValue("typed");
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    fs.writeFileSync(
      path.join(filesDir, "edited.html"),
      preview("tight rows"),
      "utf8",
    );
    await told(page);
    await expect(words("edited")).toHaveText("tight rows");
    await expect(typed).toHaveValue("typed");
    expect(await page.locator("#after").boundingBox()).toEqual(stood);
    await expect(page.locator("#edited")).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);

    fs.writeFileSync(path.join(filesDir, "rows.css"), "p { line-height: 20px; }", "utf8");
    fs.writeFileSync(path.join(filesDir, "dot.svg"), dot(60), "utf8");
    fs.writeFileSync(indexFile, source("After"), "utf8");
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

    await page.locator("#lazy").scrollIntoViewIfNeeded();
    await expect(words("lazy")).toHaveText("tight rows");
    await expect(typed).toHaveValue("typed");
    expect(await page.evaluate(() => history.length)).toBe(beforeHistory);
  },
);

test("preview iframe restarts only for files in its dependency graph", async ({
  isolatedSession,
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
  const pageFilesDir = writePageFiles(isolatedSession.dir, files, "preview-deps");
  const served = await serve(
    leafPage(
      "Preview",
      "<h1>Preview</h1>" +
        shown
          .map((name) => `<iframe id="${name[0]}" src="/page/${name}.html"></iframe>`)
          .join(""),
      { head: '<link rel="stylesheet" href="/page/styles.css">' },
    ),
    { pageFilesDir },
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
  await page.evaluate(() => {
    (window as PatchProbeWindow).__kept = document.querySelector(
      "#kept [data-lf-pre-line]",
    );
  });

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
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
  expect(
    await page.evaluate(
      () =>
        (window as PatchProbeWindow).__kept ===
        document.querySelector("#kept [data-lf-pre-line]"),
    ),
  ).toBe(true);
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
    await page.evaluate(() => {
      (window as PatchProbeWindow).__mvInput = document.getElementById("mv-input");
    });

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Moved second");
    expect(
      await page.evaluate(() => {
        const input = document.getElementById("mv-input") as HTMLInputElement;
        return {
          order: [...document.querySelectorAll("main > p")].map((p) => p.id),
          same: input === (window as PatchProbeWindow).__mvInput,
          focused: document.activeElement === input,
          caret: [input.selectionStart, input.selectionEnd, input.selectionDirection],
        };
      }),
    ).toEqual({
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

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Plan second");
    await expect(page.locator("#plan")).toHaveValue("Team");
  });

  await test.step("changing two unnamed fields defers until blur and rescues both into the panel draft", async () => {
    const fields = '<input aria-label="Billing note"><input aria-label="Shipping note">';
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

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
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
    await consumeBrowserErrors(page, { code: "words-left-screen" });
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
  await expect(sample.getByRole("button", { name: "Reset", exact: true })).toBeEnabled();
  const frame = sample.locator("iframe");
  await frame.evaluate((el: HTMLIFrameElement) => {
    (window as PatchProbeWindow).heldSampleDocument = el.contentDocument;
  });
  const child = page.frameLocator("#sample-held iframe");
  await child.locator('#sample-draft [data-lf-draft-action="edit"]').click();
  const editor = child.locator("#sample-draft leaf-text");
  await writeText(editor, "Unsent sample words.");
  await expect(editor).toBeFocused();

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page).toHaveTitle("Sample second");
  await expect(page.locator("#sample-held + #sample-before")).toBeAttached();
  expect(
    await frame.evaluate(
      (el: HTMLIFrameElement) =>
        el.contentDocument === (window as PatchProbeWindow).heldSampleDocument,
    ),
  ).toBe(true);
  await expect(editor).toHaveJSProperty("value", "Unsent sample words.");
  await expect(editor).toBeFocused();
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
    const held = await page.evaluate(() => {
      const node = document.getElementById("pr-kept")!.firstChild!;
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const win = window as PatchProbeWindow;
      win.__prKept = document.getElementById("pr-kept");
      win.__prNode = node;
      return selection.toString();
    });
    expect(held).toBe("account");

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Prose second");
    await expect(page.locator("#pr-edited")).toHaveText(
      "The cutover finished on the second attempt.",
    );
    expect(
      await page.evaluate(() => {
        const win = window as PatchProbeWindow;
        return {
          selection: getSelection()!.toString(),
          sameNode: getSelection()!.anchorNode === win.__prNode,
          sameElement: win.__prKept === document.getElementById("pr-kept"),
        };
      }),
    ).toEqual({ selection: "account", sameNode: true, sameElement: true });

    await page.keyboard.press("c");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "account",
    );
    await expect(
      (await openVersionsMenu(page)).locator(".lf-fp-version[data-lf-current]"),
    ).toContainText("Current · Draft after v1");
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
    const indexFile = path.join(served.pageDir, "index.html");

    const heldCutover = await page.evaluate(() => {
      const node = document.querySelector("#kinds p")!.firstChild!;
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const win = window as PatchProbeWindow;
      win.__kdNode = node;
      win.__kdParagraph = node.parentElement;
      return selection.toString();
    });
    expect(heldCutover).toBe("cutover");

    fs.writeFileSync(indexFile, second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Unnamed first");
    await openLatestByKeys(page);
    await expect(page).toHaveTitle("Unnamed second");
    await expect(page.locator("#kinds h2")).toHaveText("Progress");
    expect(
      await page.evaluate(() => {
        const win = window as PatchProbeWindow;
        return {
          words: document.querySelector("#kinds p")!.textContent,
          sameParagraph: win.__kdParagraph === document.querySelector("#kinds p"),
          sameNode: getSelection()!.anchorNode === win.__kdNode,
          selection: getSelection()!.toString(),
        };
      }),
    ).toEqual({
      words: "The cutover finished on the second attempt.",
      sameParagraph: true,
      sameNode: true,
      selection: "cutover",
    });

    const heldPara = await page.evaluate(() => {
      const secondP = [...document.querySelectorAll("#order p")][1]!;
      const node = secondP.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 11);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const win = window as PatchProbeWindow;
      win.__poNode = node;
      win.__poParagraph = secondP;
      return selection.toString();
    });
    expect(heldPara).toBe("Paragraph 2");

    fs.writeFileSync(indexFile, third, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Unnamed second");
    await openLatestByKeys(page);
    await expect(page).toHaveTitle("Unnamed third");
    expect(
      await page.evaluate(() => {
        const win = window as PatchProbeWindow;
        const paragraphs = [...document.querySelectorAll("#order p")];
        return {
          words: paragraphs.map((p) => p.textContent!.trim().split(".")[0]),
          selection: getSelection()!.toString(),
          sameNode: getSelection()!.anchorNode === win.__poNode,
          sameParagraph: win.__poParagraph === paragraphs[2],
        };
      }),
    ).toEqual({
      words: ["Paragraph 0", "Paragraph 1", "Paragraph 2", "Paragraph 3", "Paragraph 4"],
      selection: "Paragraph 2",
      sameNode: true,
      sameParagraph: true,
    });
  });
});

test("revision patches templates, unnamed widgets, quoted samples, multiline classes, and retains media src", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(leafPage("Seed", "<h1>Seed</h1>"));
  const mediaPath = await addMedia(
    served.pageDir,
    solidPng(16, 16, [120, 140, 160]),
    "shot.png",
    isolatedSession.dir,
    isolatedSession.env,
  );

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
      `<img id="md-shot" src="${mediaPath}" alt="a shot">`,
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

  await served.publish(2, first, "first patched page");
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

  const src = await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    win.__tlAfter = document.querySelector("#tl-after > lf-gloss");
    win.__nmGloss = document.querySelector<HTMLElement>("#nm-kept > lf-gloss");
    win.__nmGloss!.dataset["userHeld"] = "open";
    const shot = document.getElementById("md-shot")!;
    win.__mdLoads = 0;
    shot.addEventListener("load", () => {
      win.__mdLoads = (win.__mdLoads ?? 0) + 1;
    });
    return shot.getAttribute("src");
  });

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page).toHaveTitle("Patched second");
  await expect(page.locator("#qt-b")).toContainText("Beta, rewritten");
  await expect(page.locator("#cs-note")).toHaveText(
    "The cutover finished on the second attempt.",
  );
  expect(await readTemplate()).toBe("The second account, rewritten.");

  const kept = await page.evaluate(() => {
    const win = window as PatchProbeWindow;
    const content = (document.getElementById("tl-held") as HTMLTemplateElement).content;
    const lines = [...content.querySelectorAll("p")];
    return {
      words: lines.map((line) => line.textContent),
      nodes: content.childNodes.length,
      afterKept: win.__tlAfter === document.querySelector("#tl-after > lf-gloss"),
      unnamedKept: win.__nmGloss === document.querySelector("#nm-kept > lf-gloss"),
      unnamedHeld: document.querySelector<HTMLElement>("#nm-kept > lf-gloss")?.dataset[
        "userHeld"
      ],
      unnamedEdited: document.getElementById("nm-edited")!.textContent,
      classes: [...document.getElementById("cs-note")!.classList].sort(),
      src: document.getElementById("md-shot")!.getAttribute("src"),
      loads: win.__mdLoads,
    };
  });
  expect(kept).toEqual({
    words: [
      "The first line.",
      "The secondheld inside line, ok.",
      "The third line.",
    ],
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
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("rewritten options and arriving tally draw while untouched options with delivery-rooted media stay intact", async () => {
    const pageFilesDir = writePageFiles(
      isolatedSession.dir,
      {
        "held.svg":
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>',
      },
      "widgets-patch",
    );
    const served = await serve(leafPage("Seed", "<h1>Seed</h1>"), { pageFilesDir });
    const mediaPath = await addMedia(
      served.pageDir,
      solidPng(16, 16, [120, 140, 160]),
      "evidence.png",
      isolatedSession.dir,
      isolatedSession.env,
    );
    const first = leafPage(
      "Widgets first",
      `
<lf-group id="wd-store-ask" label="Which store?"><h2 id="wd-store-ask-h">Which store?</h2>
<lf-options id="wd-store">
  <lf-option id="wd-keep">Keep the store
  <img src="/page/held.svg" alt="Leaf" data-evidence="${mediaPath}">
  <svg width="16" height="16"><image width="16" height="16" xlink:href="/page/held.svg"></image></svg>
  <style>#wd-keep { --held-image: url("/page/held.svg"); }</style>
  <script type="module">if (false) import("/runtime/widget-api.js");</script>
  <script>if (false) import("/runtime/widget-api.js");</script>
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
    await served.publish(2, first, "widgets first");
    await openPage(page, served.baseUrl);

    const mark = page.locator("#wd-keep .lf-pick");
    await mark.focus();
    await expect(mark).toBeFocused();
    await page.evaluate(() => {
      (window as PatchProbeWindow).__wdStore = document.getElementById("wd-store");
    });

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
    await expect(page).toHaveTitle("(2) Widgets second");
    await expect(page.locator("#wd-never")).toContainText("Do not start at all");
    await expect(page.locator("#wd-never .lf-pick")).toHaveCount(1);
    await expect(page.locator("#arriving-tally .lf-tally-count")).toHaveText(
      "1 left to answer",
    );
    expect(
      await page.evaluate(
        () => (window as PatchProbeWindow).__wdStore === document.getElementById("wd-store"),
      ),
    ).toBe(true);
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
    await page.evaluate(() => {
      const win = window as PatchProbeWindow;
      win.__group = document.getElementById("store");
      win.__untouched = document.getElementById("drop");
    });

    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);
    await expect(page.locator("#keep")).toContainText("rewritten");
    expect(
      await page.evaluate(() => {
        const win = window as PatchProbeWindow;
        return {
          group: win.__group === document.getElementById("store"),
          untouched: win.__untouched === document.getElementById("drop"),
        };
      }),
    ).toEqual({ group: true, untouched: true });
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
    await page.evaluate(() => {
      const win = window as PatchProbeWindow;
      win.__tpTabs = document.getElementById("tp-views");
      win.__tpStore = document.getElementById("tp-store");
    });

    await served.publish(
      2,
      leafPage("Tabs second", tabs("Ship on Tuesday.")),
      "move the ship date",
    );
    await waitForRevision(page, 2);
    await expect(page.locator("#tp-lede")).toHaveText("Ship on Tuesday.");
    expect(
      await page.evaluate(() => {
        const win = window as PatchProbeWindow;
        return (
          win.__tpTabs === document.getElementById("tp-views") &&
          win.__tpStore === document.getElementById("tp-store")
        );
      }),
    ).toBe(true);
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
  isolatedSession,
  page,
  serve,
}) => {
  const pkgRel = await createCustomPackage(
    isolatedSession.dir,
    isolatedSession.env,
    (pkgDir) => {
      fs.writeFileSync(
        path.join(pkgDir, "registry.json"),
        JSON.stringify({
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
        "utf8",
      );
      fs.mkdirSync(path.join(pkgDir, "widgets"), { recursive: true });
      fs.copyFileSync(
        path.join(WIDGET_FIXTURES, "drawn-data.js"),
        path.join(pkgDir, "widgets", "lf-drawn-data.js"),
      );
      fs.copyFileSync(
        path.join(WIDGET_FIXTURES, "shadow-grip.js"),
        path.join(pkgDir, "widgets", "lf-gripped.js"),
      );
    },
    "custom-patch-widgets",
  );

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
    packages: [...DEFAULT_SERVE_PACKAGES, pkgRel],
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

for (const departure of ["focused", "link", "selection"] as const) {
  test(`revision releases removed served markup from memory (${departure})`, async ({
    page,
    serve,
  }) => {
    const cdp = await openDevtools(page);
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
    const second = leafPage("Revised", "<h1>Revised</h1><p>Revised words.</p>");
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
    if (departure !== "focused") {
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

    await expect
      .poll(async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        expect(
          await page.evaluate(
            () => (window as PatchProbeWindow).__control!.deref() === undefined,
          ),
        ).toBe(true);
        return page.evaluate(() =>
          (window as PatchProbeWindow).__held!
            .map((ref) => ref.deref()?.id)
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
    const door = page.locator(".lf-fp-leaf");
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
    await editor.evaluate((node) => {
      (window as PatchProbeWindow).heldAnchoredCommentBox = node;
    });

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
    expect(
      await editor.evaluate(
        (node) => node === (window as PatchProbeWindow).heldAnchoredCommentBox,
      ),
    ).toBe(true);

    await writeText(editor, "Keep this comment while questions change.");
    await editor.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(5, 9));
    fs.writeFileSync(indexFile, first, "utf8");
    await expect(page.locator("lf-options")).toHaveCount(0);
    await expect(door).toHaveAttribute("aria-label", /^Threads · (?!\d)/);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty(
      "value",
      "Keep this comment while questions change.",
    );
    expect(
      await editor.evaluate(
        (node) => node === (window as PatchProbeWindow).heldAnchoredCommentBox,
      ),
    ).toBe(true);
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
  await writeText(editor, "This occurrence matters.");

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page.locator("#subject p")).toHaveCount(1);
  await expect(page.locator(".lf-fp-leaf")).toHaveAttribute(
    "aria-label",
    /^Threads · (?!\d)/,
  );
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", "This occurrence matters.");

  await pausedAfterTick(page);
  await editor.press("Escape");
  expect(
    await beforeNextTick(
      page,
      async () => (await page.locator("#subject p").count()) === 2,
    ),
    "the revision waited for the clock after the box was put away",
  ).toBe(true);
  await expect(page.locator(".lf-fp-leaf")).toHaveAttribute(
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

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page.locator("#subject")).toHaveText("Work under discussion.");
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Work under");

  await pausedAfterTick(page);
  await page.locator("#h").click();
  expect(
    await beforeNextTick(
      page,
      async () =>
        (await page.locator("#subject").textContent()) === "Work settled on Tuesday.",
    ),
    "the revision waited for the clock after the selection went",
  ).toBe(true);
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
  await writeText(editor, "Keep my words.");
  await editor.evaluate((node: HTMLTextAreaElement) => {
    (window as PatchProbeWindow).heldNote = node;
    node.setSelectionRange(2, 7);
  });

  const indexFile = path.join(served.pageDir, "index.html");
  const second = first.replace("Original account.", "A revised account.");
  fs.writeFileSync(indexFile, second, "utf8");
  await expect(page.locator("#news")).toHaveText("A revised account.");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Keep my words.");
  expect(
    await editor.evaluate((node) => node === (window as PatchProbeWindow).heldNote),
  ).toBe(true);
  expect(
    await editor.evaluate((node: HTMLTextAreaElement) => [
      node.selectionStart,
      node.selectionEnd,
    ]),
  ).toEqual([2, 7]);

  const third = second.replace('id="note"', 'id="note" placeholder="New instruction"');
  fs.writeFileSync(indexFile, third, "utf8");
  await told(page);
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
    await field.evaluate((node) => {
      (window as PatchProbeWindow).heldField = node;
    });

    const indexFile = path.join(served.pageDir, "index.html");
    const second = first
      .replace('class="first"', 'class="second"')
      .replace("First.", "Second.");
    fs.writeFileSync(indexFile, second, "utf8");
    await told(page);
    await expect(page.locator("#after")).toHaveText("Second.");
    await expect(page.locator("#holder")).toHaveClass("second");

    const third = second
      .replace("Old words.", "New words.")
      .replace("Second.", "Third.");
    fs.writeFileSync(indexFile, third, "utf8");
    await told(page);
    await page.keyboard.type(" trip");
    await expect(page.locator("#after")).toHaveText("Second.");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Paris trip");
    expect(
      await field.evaluate((node) => node === (window as PatchProbeWindow).heldField),
    ).toBe(true);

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
      ? textField(roof, "Something else", { exact: true })
      : roof.getByRole("textbox", { name: "Material" });

    await box.click();
    await page.keyboard.type("Copper, with ");
    const second = first
      .replace(`<${tag} id="roof">`, `<${tag} id="roof" settled>`)
      .replace("First.", "Second.");
    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await told(page);

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    nudge(served.pageDir);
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
    const answers = (await served.readEvents()).filter((e) => e.kind === "action");
    expect(JSON.stringify(answers.at(-1)?.["detail"])).toContain(
      "Zinc, with a cedar crown",
    );
  });
}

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
    cards.evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLElement).dataset["lfKey"]),
    );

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
  expect(await askedKeys()).toEqual([
    "widget:second-options",
    "widget:first-options",
  ]);

  const descriptors = await revisionPatchesInPage.call("describedWidgets", page);
  for (const gone of ["gone-ask", "gone-options", "gone-yes"]) {
    expect(descriptors).not.toContain(gone);
  }
});
