/** The room a box that scrolls sideways keeps under its last line for its scrollbar. An
 *  overlay scrollbar widens to a 15px track over the box's block end under the pointer. */
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import {
  expectDiagramClearOfTrack,
  scrollbarClearance,
  WIDE_TABLE_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

/** Whether a box scrolls sideways, and how far its last line of text stands from the
 *  inside of its lower border. */
const lastLine = (page: Page, selector: string) =>
  page.locator(selector).evaluate((box) => {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let last = -Infinity;
    for (let node; (node = walk.nextNode() as Text | null);) {
      if (!node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) last = Math.max(last, r.bottom);
    }
    const s = getComputedStyle(box);
    return {
      scrolls: box.scrollWidth > box.clientWidth,
      clear: Math.round(
        box.getBoundingClientRect().bottom - parseFloat(s.borderBottomWidth) - last,
      ),
      pad: parseFloat(s.paddingBottom),
    };
  });

async function expectScrollsClear(page: Page, selector: string): Promise<void> {
  const reading = await lastLine(page, selector);
  expect(reading.scrolls, `${selector} fits, so it proves nothing`).toBe(true);
  expect(reading.clear, selector).toBeGreaterThanOrEqual(15);
}

test("text that scrolls sideways leaves its last line clear of the bar", async ({
  page,
  serve,
}) => {
  const wide = "word ".repeat(60);
  const served = await serve(
    WIDE_TABLE_PAGE.replace(
      "</table>",
      `</table>
<pre id="keeps" style="white-space: pre"><code>${wide}\n${wide}</code></pre>
<pre id="fits"><code>short</code></pre>`,
    ),
  );
  await openPage(page, served.url);
  await expectScrollsClear(page, "#sessions");
  await expectScrollsClear(page, "#keeps");

  // A box that fits keeps the same room, so becoming scrollable moves nothing below it.
  const fits = await lastLine(page, "#fits");
  expect(fits.scrolls).toBe(false);
  expect(fits.clear).toBeGreaterThanOrEqual(fits.pad + 8);
  expect(fits.clear).toBeLessThanOrEqual(fits.pad + 11);

  // A block child holding the room would drop the block's inline-end padding from what
  // it scrolls, enough to stop a block that overflowed by less than that, and loop.
  const widths = await page.locator("#keeps").evaluate((box) => {
    const width = box.scrollWidth;
    const bare = document.createElement("style");
    bare.textContent = "pre::after { display: none !important }";
    document.head.append(bare);
    const without = box.scrollWidth;
    bare.remove();
    return { width, without };
  });
  expect(widths.width).toBe(widths.without);
});

test("a box keeps its height and what follows it as it starts to scroll", async ({
  page,
  serve,
}) => {
  const words = "0123456789".repeat(6);
  const boxes = {
    code: `<pre style="white-space: pre">${words}</pre>`,
    table: `<table><tr><td>${words}</td></tr></table>`,
    widget: `<div style="overflow:auto hidden;white-space:pre">${words}</div>`,
  };
  const served = await serve(
    leafPage(
      "Stable scrollbar clearance",
      // Each box stands in a plain wrapper, since in a flow a block may grow into the
      // wide room rather than overflow.
      Object.entries(boxes)
        .map(
          ([name, box]) =>
            `<div id="${name}" style="width:1000px">${box}<button>Following control</button></div>`,
        )
        .join(""),
    ),
  );
  await openPage(page, served.url);
  await page
    .locator("#widget > div")
    .evaluate((element) => element.classList.add("lf-text-scroller"));
  for (const name of Object.keys(boxes)) {
    await test.step(name, async () => {
      const [wide, ...narrow] = await page
        .locator(`#${name}`)
        .evaluate(async (section: HTMLElement) => {
          const box = section.firstElementChild!;
          const following = section.lastElementChild!;
          const read = () => ({
            height: box.getBoundingClientRect().height,
            following: following.getBoundingClientRect().top,
            scrolls: box.scrollWidth > box.clientWidth,
          });
          const readings = [read()];
          section.style.width = "200px";
          readings.push(read());
          for (let i = 0; i < 3; i++) {
            await new Promise(requestAnimationFrame);
            readings.push(read());
          }
          return readings;
        });
      expect(wide!.scrolls).toBe(false);
      expect(narrow).toEqual(Array(4).fill({ ...wide!, scrolls: true }));
    });
  }
});

test("a drawn diagram keeps clear of its overlay scrollbar", async ({
  page,
  serve,
}) => {
  await expectDiagramClearOfTrack(page, serve, 0);
});

test("a call tree and a diff's file that scroll leave their last line clear of the bar", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Wide calls",
      '<h1 id="t">Call change</h1>' +
        '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>' +
        '<lf-diff id="patch" source="patch-data"></lf-diff>',
    ),
    { packages: ["diff"] },
  );
  const node = (label: string, line: number, status: string, children: object[]) => ({
    key: label,
    label,
    status,
    kind: "call",
    children,
    file: "app.py",
    line,
  });
  // A call's name wraps, so only calls nested past the tree's width make it scroll.
  let calls = node("last()", 2, "added", []);
  for (let depth = 0; depth < 60; depth++)
    calls = node(`call_${depth}()`, 1, "same", [calls]);
  await served.setData("calls-data", {
    mode: "diff",
    from: "main",
    to: "feature",
    trees: [{ entry: calls.key, tree: calls }],
  });
  await served.setData(
    "patch-data",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
      `@@ -1 +1,2 @@\n changed()\n+${Array(40).fill("argument").join("_")}()\n`,
  );
  await openPage(page, served.url);
  await expect(page.locator("#calls .lf-call-group")).toHaveAttribute("open", "");
  await expect(page.locator("#patch[data-lf-rendered]")).toBeAttached();
  await expectScrollsClear(page, "#calls .lf-call-group-body");
  await expectScrollsClear(page, "#patch code[data-code]");
});

test.describe("the clearance reading", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "the reading is the render gate's, which runs in Chromium",
  );

  test("reads main when it is the scroller", async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Scrolling main",
        '<button style="flex: 0 0 600px; height: 40px; margin: 0">Wide choice</button>',
        { layout: null },
      ).replace(
        "<main>",
        '<main style="display: flex; box-sizing: content-box; width: 240px; max-width: none; overflow: auto; padding: 0; border: 0">',
      ),
    );
    await openPage(page, served.url);
    expect(
      await page.locator("main").evaluate((box) => box.scrollWidth > box.clientWidth),
    ).toBe(true);
    expect(await scrollbarClearance(page)).toEqual([
      expect.objectContaining({ at: expect.stringMatching(/^<main/), clear: 0 }),
    ]);
    await page.addStyleTag({ content: "main { padding-bottom: 15px !important; }" });
    expect(await scrollbarClearance(page)).toEqual([]);
  });

  test("reads the ink an SVG draws inside its scaled viewport", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Drawing clearance",
        '<h1 id="t">Drawing clearance</h1>' +
          '<div id="drawing"><svg width="600" height="100" viewBox="0 0 300 50">' +
          '<defs><rect width="300" height="50"/></defs>' +
          '<rect id="ink" width="300" height="50"/></svg></div>',
        {
          head: `<style>
  #drawing { width:240px; overflow:auto; transform:scale(.75); transform-origin:top left; }
  #drawing svg { display:block; max-width:none; }
</style>`,
        },
      ),
    );
    await openPage(page, served.url);
    const drawing = page.locator("#drawing");
    expect(
      await drawing.evaluate(
        (box: HTMLElement) =>
          box.scrollWidth > box.clientWidth && box.offsetHeight === box.clientHeight,
      ),
      "the drawing must overflow sideways without a classic track",
    ).toBe(true);
    expect(await scrollbarClearance(page)).toEqual([
      expect.objectContaining({ at: "<div id=drawing>", clear: 0 }),
    ]);
    // The SVG still reaches the bottom; its drawing alone gains 20 CSS px of room
    // through the viewBox's 2x scale, 15 screen px after the CSS scale.
    await page.locator("#ink").evaluate((rect) => rect.setAttribute("height", "40"));
    expect(await scrollbarClearance(page)).toEqual([]);
    // A nested clip hides the same lower ink without adding space to the SVG.
    await drawing.evaluate((box: HTMLElement) => {
      const svg = box.querySelector("svg")!;
      svg.querySelector("#ink")!.setAttribute("height", "50");
      const clip = document.createElement("div");
      clip.style.cssText = "width:600px; height:80px; overflow:hidden";
      box.style.height = "100px";
      box.append(clip);
      clip.append(svg);
    });
    expect(await scrollbarClearance(page)).toEqual([]);
  });

  test("the reading takes in controls, wrapped text and words in an open shadow tree", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const pkg = path.join(isolatedSession.dir, "shadow-package");
    addTestWidgetPackage(pkg, "lf-callout", {
      moduleFixture: "shadow-text-callout.js",
      declaration: { shadow: true },
    });
    const wide = "sideways words ".repeat(30);
    const served = await serve(
      leafPage(
        "Scrollbar room",
        `<h1 id="t">Reading a scrolling box</h1>
<div id="strip"><button>First choice</button><button>Middle choice</button><button>Last choice</button></div>
<div id="flow"><span>${wide}</span><span>${wide}</span><span>${wide}</span></div>
<div id="shadow"><lf-callout id="words">${wide}</lf-callout></div>
<div id="raw-words">${wide}</div>
<div id="slotted"><div id="slot-host" style="display: block; width: 600px"><button style="display: block; width: 600px; height: 40px; margin: 0">Slotted choice</button><p style="height: 100px; margin: 0">Hidden words below the clip</p></div></div>
<div id="fits">Short words</div>
<div id="hidden">${wide}</div>`,
        {
          head: `<style>
          #strip, #flow, #shadow, #raw-words, #slotted, #fits, #hidden {
            box-sizing: content-box; width: 240px; overflow: auto;
            padding: 0; border: 0; margin-block: 20px; line-height: 20px;
            white-space: nowrap;
          }
          #strip { display: flex; }
          #strip button { flex: 0 0 180px; height: 40px; margin: 0; }
          #flow { height: 40px; }
          #flow span { display: block; }
          #hidden { scrollbar-width: none; }
          #shadow lf-callout { display: inline; padding: 0; border: 0; margin: 0; }
        </style>`,
        },
      ),
      { packages: [pkg] },
    );
    await openPage(page, served.url);
    await page.evaluate(() => {
      const raw = document.getElementById("raw-words")!;
      raw.attachShadow({ mode: "open" }).append(raw.textContent!);
      raw.textContent = "";
      document.getElementById("slot-host")!.attachShadow({ mode: "open" }).innerHTML =
        '<div style="height: 40px; overflow: hidden; line-height: 20px"><slot></slot></div>';
    });
    const short = ["strip", "flow", "shadow", "raw-words", "slotted"];
    const boxes = () =>
      page.evaluate(
        (ids) =>
          ids.map((id) => {
            const box = document.getElementById(id)!;
            return {
              id,
              width: box.scrollWidth,
              scrolls: box.scrollWidth > box.clientWidth,
            };
          }),
        [...short, "hidden", "fits"],
      );
    const before = await boxes();
    expect(before.filter((b) => !b.scrolls).map((b) => b.id)).toEqual(["fits"]);
    expect(
      await page
        .locator("#flow")
        .evaluate((box) => box.scrollHeight > box.clientHeight),
    ).toBe(true);
    expect(
      await page.locator("#words").evaluate((el) => el.textContent),
      "the widget's words must stand in its shadow tree",
    ).toBe("");

    const strip = page.locator("#strip");
    const found = async () => (await scrollbarClearance(page)).map((f) => f.at).sort();
    const expected = short.map((id) => `<div id=${id}>`).sort();
    const findings = await scrollbarClearance(page);
    expect(findings.map((f) => f.at).sort()).toEqual(expected);
    for (const { clear, required } of findings) {
      expect(required).toBe(15);
      expect(clear).toBeLessThan(15);
    }
    await strip.evaluate((box) => (box.style.visibility = "hidden"));
    expect(await found()).not.toContain("<div id=strip>");
    await strip.evaluate((box) => (box.style.visibility = ""));
    await strip.evaluate((box) => {
      box.style.transform = "scale(.5)";
      box.style.transformOrigin = "top left";
    });
    expect(await found()).toContain("<div id=strip>");

    await test.step("room under each box clears it, and costs no reach", async () => {
      await page.addStyleTag({
        content: `${short.map((id) => `#${id}`).join()} { padding-bottom: 15px; }`,
      });
      await page.locator("#flow").evaluate((box) => {
        box.scrollTop = box.scrollHeight;
      });
      for (const transform of ["scale(.5)", "scale(2)", "none"]) {
        await strip.evaluate((box, transform) => {
          box.style.transform = transform;
        }, transform);
        expect(await scrollbarClearance(page), transform).toEqual([]);
      }
      const choice = (name: string) => page.getByRole("button", { name });
      await choice("Middle choice").press("Shift+Tab");
      await expect(choice("First choice")).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const last = choice("Last choice");
      await expect(last).toBeFocused();
      expect(await last.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      // Native focus scrolling can finish after focus arrives, notably on macOS.
      const reached = () =>
        last.evaluate((el) => {
          const box = el.parentElement!.getBoundingClientRect();
          const control = el.getBoundingClientRect();
          return {
            left: el.parentElement!.scrollLeft,
            past: control.right - box.right,
            clear: box.bottom - control.bottom,
          };
        });
      await expect.poll(async () => (await reached()).past).toBeLessThanOrEqual(1);
      const { left, clear } = await reached();
      expect(left).toBeGreaterThan(0);
      expect(clear).toBeGreaterThanOrEqual(15);
      expect(await scrollbarClearance(page)).toEqual([]);
      expect(await boxes()).toEqual(before);
    });
  });
});
