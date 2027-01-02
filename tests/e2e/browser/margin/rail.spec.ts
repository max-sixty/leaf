/** Where the margin's rail stands beside the column, when its markers fall to pins, and
 *  how the user reaches it. */
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginRail from "../../../in_page/margin_rail.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { commentOn, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  expectNear,
  marginsLaidOut,
  openNewPage,
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
  tabOnto,
  told,
} from "../../harness/waits.ts";
import {
  contributions,
  MARGIN_ENTRY_KEYBOARD_PAGE,
  putCardAway,
  readMainColumn,
  rowFor,
} from "./helpers.ts";

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const marginRail = inPage<typeof MarginRail>("tests/in_page/margin_rail.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

function readMarkerCoords(page: Page) {
  return page.evaluate(() =>
    Object.fromEntries(
      [
        ...document.querySelectorAll<HTMLElement>(
          ".lf-margin-cluster .lf-margin-marker",
        ),
      ].map((marker) => {
        const box = marker.getBoundingClientRect();
        const id =
          marker.closest<HTMLElement>("[data-lf-margin-for]")!.dataset["lfMarginFor"]!;
        return [id, { top: box.top + scrollY, bottom: box.bottom + scrollY }];
      }),
    ),
  );
}

test.describe("rail layout, fallbacks, and keyboard navigation", () => {
  test.use({ watchShifts: false });

  test("a held marker keeps the keyboard when the rail falls and custom units keep cards", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE, {
      events: [
        commentOn("lede"),
        commentOn("how-cap", "Hold this thread's marker with the keyboard."),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);

    await test.step("focused marker survives rail-to-pin posture change", async () => {
      const row = rowFor(page, "how-cap");
      await expect(row).toHaveAttribute("data-lf-place", "rail");
      const marker = row.locator(".lf-margin-marker.lf-margin-entry");
      await marker.focus();
      await expect(marker).toBeFocused();
      await resized(page, 700, 900);
      await marginsLaidOut(page);
      await expect(row).toHaveAttribute("data-lf-place", "pin");
      await expect(marker).toBeVisible();
      await expect(marker).toBeFocused();
    });

    await test.step("page body and column units still keep cards above 640px", async () => {
      await resized(page, 1440, 900);
      await page.addStyleTag({
        content:
          ":root { --lf-col: min(100%, 46rem) } body { max-width: 860px; margin-inline: auto }",
      });
      await marginsLaidOut(page);
      expectNear(
        await page.locator("#lede").evaluate((el) => el.getBoundingClientRect().width),
        736,
        1,
      );
      await rowFor(page, "lede").locator(".lf-margin-marker").click();
      await expect(page.locator(".lf-margin-preview")).toBeVisible();
      for (const [w, expected] of [
        [641, true],
        [640, false],
      ] as const) {
        await resized(page, w, 900);
        expect(await marginRail.call("holdsCard", page), `w=${w}`).toBe(expected);
      }
    });
  });

  test("the rail stands where the room beside the column holds it", async ({
    browser,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE, { events: [commentOn("lede")] });
    for (const touch of [false, true]) {
      await test.step(touch ? "finger" : "mouse", async () => {
        const page = await openNewPage(browser, served.url, {
          viewport: { width: 1200, height: 900 },
          hasTouch: touch,
        });
        expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(
          touch,
        );
        const rail = await page.evaluate(() =>
          Number.parseFloat(
            getComputedStyle(document.querySelector("main")!).getPropertyValue(
              "--lf-rail",
            ),
          ),
        );
        const floor = 80 + 720 + rail;
        const places = new Set<string>();
        for (let w = Math.round(floor) + 30; w > Math.round(floor) - 30; w -= 6) {
          await resized(page, w, 900);
          await marginsLaidOut(page);
          const r = await page.evaluate(() => ({
            place:
              document.querySelector<HTMLElement>('[data-lf-margin-for="lede"]')!
                .dataset["lfPlace"] ?? "",
            column: Math.round(
              document.querySelector("#lede")!.getBoundingClientRect().width,
            ),
            shell: document.body.clientWidth,
          }));
          expect(r.column, JSON.stringify(r)).toBe(720);
          if (Math.abs(r.shell - floor) <= 2) continue;
          expect(r.place, JSON.stringify({ r, rail, floor })).toBe(
            r.shell > floor ? "rail" : "pin",
          );
          places.add(r.place);
        }
        expect([...places].sort()).toEqual(["pin", "rail"]);
      });
    }
  });

  test("the first rail allocation matches its native row", async ({
    browser,
    serve,
  }) => {
    const source = leafPage(
      "First rail allocation",
      '<h1>First rail allocation</h1><p id="subject">A passage without an existing margin entry.</p>' +
        '<p id="next-subject">Another passage beside the same rail.</p>',
      { head: "<style>:root {--lf-focus-ring-w:7px; --lf-focus-ring-gap:4px}</style>" },
    );
    const served = await serve(source);
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 1400, height: 900 },
      hasTouch: true,
    });
    await expect(page.locator(".lf-margin-entry")).toHaveCount(0);
    const prospective = await marginRail.call("spot", page, "subject");
    expect(prospective.right - prospective.left).toBeCloseTo(55, 4);
    await expect(page.locator(".lf-margin-entry")).toHaveCount(0);

    await page.locator("#subject").click({ modifiers: ["Alt"] });
    const editor = page.locator(".lf-response-control");
    await expect(editor).toBeFocused();
    await editor.pressSequentially("The first comment");
    await sending(page, "the first rail comment", () => editor.press("Control+Enter"));
    const entry = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
    await expect(entry).toBeVisible();
    const actual = await entry.evaluate((node) => {
      const row = node.closest(".lf-margin-cluster")!.getBoundingClientRect();
      return {
        left: row.left,
        right: row.right,
        entry: (node as HTMLElement).offsetWidth,
      };
    });
    expect(actual.entry).toBe(44);
    expect(actual.left).toBeCloseTo(prospective.left, 4);
    expect(actual.right).toBeCloseTo(prospective.right, 4);

    const reused = await marginRail.call("spot", page, "next-subject");
    expect(reused.right - reused.left).toBeCloseTo(55, 4);
    expect(reused.writes).toBe(0);

    await marginRail.call("offerDetails", page);
    await entry.focus();
    await expect(
      rowFor(page, "subject").locator(":scope > .lf-margin-options"),
    ).toBeVisible();
    const expanded = await marginRail.call("spot", page, "next-subject");
    expect(expanded.right - expanded.left).toBeCloseTo(55, 4);
  });

  test("a live page leaves no empty thread column and keeps its reading position", async ({
    browser,
    serve,
  }) => {
    const prose = leafPage("A passage", '<p id="passage">A passage to discuss.</p>');
    const catalog = leafPage("A passage", '<p id="passage">A passage to discuss.</p>', {
      head: "<style>main { box-sizing: border-box; width: 100%; max-width: var(--lf-wide); margin-inline: auto; }</style>",
    });

    for (const [name, width, wide, source] of [
      ["prose-1208", 1208, false, prose],
      ["catalog-1000", 1000, true, catalog],
      ["catalog-1720", 1720, true, catalog],
    ] as const) {
      await test.step(name, async () => {
        const served = await serve(source);
        const page = await openNewPage(browser, served.url, {
          viewport: { width, height: 900 },
        });
        const position = () =>
          page.locator("main").evaluate((main) => {
            const b = main.getBoundingClientRect();
            const s = document.body.getBoundingClientRect();
            return {
              left: b.left,
              width: b.width,
              shellWidth: s.width,
              offset: (b.left + b.right - s.left - s.right) / 2,
            };
          });

        const initial = await position();
        expectNear(initial.offset, wide ? 0 : -120, 48, initial);
        expect(initial.width, JSON.stringify(initial)).toBeGreaterThanOrEqual(
          Math.min(wide ? 888 : 768, initial.shellWidth - 95) - 1,
        );

        const comment = await served.appendEvent(
          commentOn("passage", "A first thought"),
        );
        await told(page);
        const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
        await expect(marker).toBeVisible();
        expect(await position()).toEqual(initial);
        await marker.click();
        await expect(page.locator(".lf-margin-preview")).toBeVisible();
        expect(await position()).toEqual(initial);

        await served.appendEvent({
          kind: "resolve",
          author: "user",
          thread: comment.id,
        });
        await told(page);
        await threadReading.waitFor("holdsOpenThreads", page, [0], {
          polling: PROBE_POLL_MS,
        });
        expect(await position()).toEqual(initial);
      });
    }
  });

  test("a page that can grow margin status reserves its rail before the first gesture", async ({
    page,
    serve,
  }) => {
    const served = await serve.authored("triage-board");
    await openPage(page, served.baseUrl);
    await marginsLaidOut(page);
    const column = await readMainColumn(page);

    await page.locator("#card-export .lf-grip").focus();
    await page.keyboard.press("c");
    await writeField(page.locator(".lf-response-control"), "Which customer?");
    await sending(page, "the comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await marginsLaidOut(page);
    await expect(page.locator(".lf-margin-cluster")).toHaveCount(1);
    expect(await readMainColumn(page)).toEqual(column);
  });

  test("the page form decides the rail and body can say otherwise", async ({
    browser,
    serve,
  }) => {
    for (const [name, main, body, place] of [
      ["column", '<main class="layout-column">', "<body>", "rail"],
      ["no-layout", "<main>", "<body>", "pin"],
      ["no-layout-keeps-the-rail", "<main>", '<body data-rail="right">', "rail"],
      [
        "column-gives-it-up",
        '<main class="layout-column">',
        '<body data-rail="none">',
        "pin",
      ],
    ] as const) {
      await test.step(name, async () => {
        const source = leafPage(
          "rail by form",
          '<div><h1 id="t">Rail by form</h1><p id="p">A paragraph with a comment on it.</p></div>',
        )
          .replace('<main class="layout-column">', main)
          .replace("<body>", body);
        const served = await serve(source, { events: [commentOn("p")] });
        const page = await openNewPage(browser, served.url, {
          viewport: { width: 1440, height: 900 },
        });
        await marginsLaidOut(page);
        const row = rowFor(page, "p");
        await expect(row).toHaveAttribute("data-lf-place", place);
        const padEnd = () =>
          page.evaluate(() =>
            Number.parseFloat(getComputedStyle(document.body).paddingInlineEnd),
          );
        expect((await padEnd()) > 0).toBe(body.includes('data-rail="right"'));
        await resized(page, 390, 844);
        await marginsLaidOut(page);
        await expect(row).toHaveAttribute("data-lf-place", "pin");
        expect(await padEnd()).toBe(0);
      });
    }

    await test.step("workspace keeps no rail even when asked", async () => {
      const source = leafPage(
        "workspace page",
        '<header><h1 id="t">Workspace</h1></header><lf-pane id="pane" label="Queue"><div><p id="p">A paragraph.</p></div></lf-pane>',
        { layout: "workspace" },
      ).replace("<body>", '<body data-rail="right">');
      const served = await serve(source, { events: [commentOn("p")] });
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      await marginsLaidOut(page);
      await expect(rowFor(page, "p")).toHaveAttribute("data-lf-place", "pin");
      expect(
        await page.evaluate(
          () => document.querySelector("main")!.getBoundingClientRect().right,
        ),
      ).toBe(1440);
    });
  });

  test("layoutless main rail hangs from content edge without double counting padding", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "layoutless padded rail",
      '<section id="card"><h1 id="t">Settings</h1><p id="p">A card filling main\'s content box.</p></section>',
      {
        head: "<style>main { padding: 20px 24px; border: 2px solid var(--lf-rule); }</style>",
        layout: null,
      },
    ).replace("<body>", '<body data-rail="right">');
    const served = await serve(source, { events: [commentOn("card")] });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);

    await expect(rowFor(page, "card")).toHaveAttribute("data-lf-place", "rail");
    const r = await page.evaluate(() => {
      const card = document.getElementById("card")!.getBoundingClientRect();
      const row = document
        .querySelector('[data-lf-margin-for="card"]')!
        .getBoundingClientRect();
      return {
        cardRight: card.right,
        mainRight: document.querySelector("main")!.getBoundingClientRect().right,
        rowLeft: row.left,
        rowRight: row.right,
        hang: Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--lf-rail-hang"),
        ),
        shellRight: document.body.getBoundingClientRect().right,
      };
    });
    expectNear(r.mainRight - r.cardRight, 26, 0.5, r);
    const expectedLeft = r.cardRight + r.hang;
    expectNear(r.rowLeft, expectedLeft, 0.5, r);
    const spot = await marginRail.call("spot", page, "p");
    expectNear(spot.left, expectedLeft, 0.5, { spot, r });
    expect(r.rowRight, JSON.stringify(r)).toBeLessThanOrEqual(r.shellRight + 0.5);
  });

  test("rail rows keep wide tables, same-line target order, and quoted passages level", async ({
    page,
    serve,
  }) => {
    const sentences = Array.from(
      { length: 40 },
      (_, i) => `Sentence number ${i} says something about the release.`,
    ).join(" ");
    const cols = Array.from(
      { length: 12 },
      (_, i) => `<td>column ${i} with a long heading</td>`,
    ).join("");
    const source = leafPage(
      "Rail placement cases",
      `<h1 id="t">Rail placement</h1><p id="before">A paragraph above the table.</p>
<div><table id="wide-table"><tr><td id="first-cell">First</td>${cols}</tr></table></div>
<p>Swap <lf-suggestion id="zz-first"><lf-old>a</lf-old><lf-new>b</lf-new></lf-suggestion>
  then <lf-suggestion id="mm-second"><lf-old>c</lf-old><lf-new>d</lf-new></lf-suggestion>
  then <lf-suggestion id="aa-third"><lf-old>e</lf-old><lf-new>f</lf-new></lf-suggestion>.</p>
<div style="height: 160px"></div>
<p id="long">${sentences} Finally the last words land.</p>`,
    );
    const served = await serve(source, {
      events: [
        commentOn("first-cell"),
        commentOn("long", "On the paragraph"),
        commentOn("long", "On its end", "the last words land"),
        commentOn("long", "On its end again", "the last words land"),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);

    await test.step("comment in a table wider than the column keeps the rail", async () => {
      expect(
        await page
          .locator("#wide-table")
          .evaluate((t) => t.scrollWidth > t.clientWidth + 1),
      ).toBe(true);
      await expect(rowFor(page, "first-cell")).toHaveAttribute("data-lf-place", "rail");
    });

    await test.step("rows sharing one line stack in target reading order", async () => {
      const tops = await Promise.all(
        ["zz-first", "mm-second", "aa-third"].map(
          async (id) => (await rowFor(page, id).boundingBox())!.y,
        ),
      );
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
      expect(new Set(tops).size).toBe(3);
    });

    await test.step("quoted passage stands its own rail row level with its words", async () => {
      const read = await page.evaluate(() => {
        const p = document.getElementById("long")!;
        const node = p.firstChild as Text;
        const at = node.data.indexOf("the last words land");
        const words = document.createRange();
        words.setStart(node, at);
        words.setEnd(node, at + "the last words land".length);
        return {
          paragraph: p.getBoundingClientRect().top,
          line: words.getClientRects()[0]!.top,
          rows: [
            ...document.querySelectorAll<HTMLElement>('[data-lf-margin-for="long"]'),
          ]
            .map((row) => ({
              place: row.dataset["lfPlace"],
              top: row.getBoundingClientRect().top,
              threads:
                row.querySelector(".lf-margin-marker .lf-badge-count")?.textContent ??
                "1",
            }))
            .sort((a, b) => a.top - b.top),
        };
      });
      expect(
        read.rows.map((r) => r.threads),
        JSON.stringify(read),
      ).toEqual(["1", "2"]);
      const [whole, passage] = read.rows;
      expect([whole?.place, passage?.place], JSON.stringify(read)).toEqual([
        "rail",
        "rail",
      ]);
      expect(Math.abs(whole!.top - read.paragraph), JSON.stringify(read)).toBeLessThan(
        1,
      );
      expect(Math.abs(passage!.top - read.line), JSON.stringify(read)).toBeLessThan(1);
    });
  });

  test("a paragraph's markers stand clear of a wide table under it", async ({
    page,
    serve,
  }) => {
    const words = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const cells = Array.from({ length: 11 }, (_, i) => `<td>Column ${i}</td>`).join("");
    const served = await serve(
      leafPage(
        "Wide table",
        `<h1>Stock</h1><p>An opening line.</p>
<p id="days">Open on ${words.join(", ")}.</p>
<table id="stock">${`<tr>${cells}</tr>`.repeat(6)}</table>`,
      ),
      { events: words.map((day) => commentOn("days", `About ${day}`, day)) },
    );
    await openPage(page, served.url);
    const markers = page.locator('[data-lf-margin-for="days"][data-lf-place="rail"]');
    // Room for two markers beside the column, then for all of them.
    for (const width of [940, 1440]) {
      await resized(page, width, 900);
      await marginsLaidOut(page);
      await expect(markers).toHaveCount(words.length);
      const table = (await page.locator("#stock").boundingBox())!;
      const first = (await markers.first().boundingBox())!;
      expect(first.x + first.width, "the table runs under the rail").toBeLessThan(
        table.x + table.width,
      );
      for (const marker of await markers.all()) {
        const box = (await marker.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(table.y);
      }
    }
  });

  test("neighboring paragraphs' markers open their own comments, one card after another", async ({
    page,
    serve,
  }) => {
    const words = ["Monday", "Tuesday"];
    const days = (id: string) => `<p id="${id}">Open on ${words.join(" and ")}.</p>`;
    const served = await serve(
      leafPage("Neighbors", `<h1>Hours</h1>${days("shop")}${days("yard")}`),
      {
        events: ["shop", "yard"].flatMap((id) =>
          words.map((day) => commentOn(id, `The ${id} on ${day}`, day)),
        ),
      },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    // Each press but the first is on a neighbor of the thread whose card stands open.
    for (const id of ["shop", "yard"]) {
      const line = (await page.locator(`#${id}`).boundingBox())!;
      for (const [i, day] of words.entries()) {
        const marker = rowFor(page, id).locator(".lf-margin-marker").nth(i);
        const box = (await marker.boundingBox())!;
        expect(box.y + box.height / 2).toBeGreaterThan(line.y);
        expect(box.y + box.height / 2).toBeLessThan(line.y + line.height);
        await marker.click();
        await expect(page.locator(".lf-margin-preview .lf-msg-text")).toHaveText(
          `The ${id} on ${day}`,
        );
        await rendered(page);
      }
    }
  });

  test("a row returns to its target once its options are put away", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Held options",
        '<p><span id="above-target">Above</span> and <span id="held-target">held</span>.</p><p id="away">Elsewhere.</p>',
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    await marginRail.call("offerChoices", page, "held", "idle");
    await marginsLaidOut(page);
    const row = rowFor(page, "held-target");
    const stands = async () => {
      const { x, y } = (await row.boundingBox())!;
      return { x, y };
    };
    const beside = await stands();

    await contributions.call("withdraw", page, "held");
    await marginsLaidOut(page);
    await marginRail.call("offerActivation", page, "above");
    await marginsLaidOut(page);
    await marginRail.call("offerChoices", page, "held", "idle");
    await marginsLaidOut(page);
    const pushed = await stands();
    expect(pushed.x).toBeGreaterThan(beside.x);

    await row.locator(":scope > .lf-margin-more").click();
    await expect(
      row.getByRole("button", { name: "Edit held", exact: true }),
    ).toBeVisible();
    await marginRail.call("offerChoices", page, "held", "engaged");
    await contributions.call("withdraw", page, "above");
    await marginsLaidOut(page);
    expect(await stands()).toEqual(pushed);

    await page.locator("#away").click();
    await rendered(page);
    expect(await stands()).toEqual(beside);
  });

  // A row on a line a box scrolls sideways stands in a carrier, whose own box reads a
  // frame late as the page scrolls.
  test("the rail's tab stop follows a carried row back into view", async ({
    page,
    serve,
  }) => {
    const filler = (n: number) => "<p>A filler paragraph.</p>".repeat(n);
    const line = "A line wider than its box, which scrolls it sideways. ".repeat(4);
    const served = await serve(
      leafPage(
        "Carried rows",
        `<h1>Carried rows</h1><div style="overflow-x: auto">
         <p id="first" style="white-space: nowrap">${line}</p></div>
         ${filler(10)}<p id="second">The second finding.</p>${filler(30)}`,
      ),
      { events: [commentOn("first"), commentOn("second")] },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await rendered(page);
    const first = rowFor(page, "first").locator(".lf-margin-marker");
    const second = rowFor(page, "second").locator(".lf-margin-marker");
    await expect(page.locator(".lf-margin-carrier").filter({ has: first })).toHaveCount(
      1,
    );
    await expect(first).toHaveAttribute("tabindex", "0");

    await page.mouse.move(300, 300);
    for (const [by, stop, other] of [
      [600, second, first],
      [-600, first, second],
    ] as const) {
      await page.mouse.wheel(0, by);
      await scrollSettled(page);
      await rendered(page);
      await expect(stop).toHaveAttribute("tabindex", "0");
      await expect(other).toHaveAttribute("tabindex", "-1");
    }
  });

  test("the margin layer follows the page in the tab order", async ({
    page,
    serve,
  }) => {
    const served = await serve(MARGIN_ENTRY_KEYBOARD_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const accept = rowFor(page, "sug-refill").locator(
      "[data-lf-margin-entry-key=accept]",
    );
    await page.locator("#after-margin-entries").focus();
    let reached = 0;
    for (let i = 1; i < 80; i += 1) {
      await page.keyboard.press("Tab");
      if (await accept.evaluate((el) => el === document.activeElement)) {
        reached = i;
        break;
      }
    }
    expect(reached, "Tab never reached the suggestion's Accept").toBeGreaterThan(0);
    for (let i = 0; i < reached; i += 1) await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#after-margin-entries")).toBeFocused();
  });

  test(
    "Tab enters the rail at the row the window shows",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const rows = Array.from({ length: 12 }, (_, n) => `row-${n}`);
      const near = [...rows.slice(0, 4), "late", ...rows.slice(4)]
        .map(
          (at) =>
            `<p id="${at}" style="min-height: 6rem">A finding about the release.</p>`,
        )
        .join("");
      const gap = '<div style="height: 6000px"></div>';
      const body =
        `<h1>Rail way in</h1>${near}${gap}` +
        '<p id="far" style="position: sticky; top: 0">The far finding.</p>' +
        `${gap}<button id="last" style="position: fixed; top: 1rem; left: 1rem">Last</button>`;
      const served = await serve(leafPage("Rail way in", body), {
        events: [...rows, "far"].map((at) => commentOn(at)),
      });
      await openPage(page, served.url);
      await resized(page, 1440, 900);
      await marginsLaidOut(page);

      const markers = await readMarkerCoords(page);
      const late = await page.evaluate(
        () => document.getElementById("late")!.getBoundingClientRect().top + scrollY,
      );
      const viewportHeight = await page.evaluate(() => innerHeight);
      const stillAt = async (top: number) => {
        await scrollSettled(page);
        await rendered(page);
        expectNear(await page.evaluate(() => scrollY), top, 1);
      };
      const scrollToY = async (top: number) => {
        await page.locator("#last").focus();
        await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
        await stillAt(top);
      };
      const focusedRow = () =>
        page.evaluate(() => {
          let at: Element | null = document.activeElement;
          while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
          return at?.matches(".lf-margin-marker")
            ? (at.closest<HTMLElement>("[data-lf-margin-for]")?.dataset[
                "lfMarginFor"
              ] ?? null)
            : null;
        });
      const tabIn = async () => {
        for (let i = 0; i < 20; i += 1) {
          await page.keyboard.press("Tab");
          const reached = await focusedRow();
          if (reached) return reached;
        }
        throw new Error("Tab never reached the rail");
      };

      const between = (markers["row-3"]!.bottom + late) / 2;
      await scrollToY(between);
      expect(await tabIn()).toBe("row-4");

      await scrollToY(between);
      await served.appendEvent(commentOn("late"));
      await told(page);
      await expect(rowFor(page, "late").locator(".lf-margin-marker")).toBeVisible();
      await rendered(page);
      expect(await tabIn()).toBe("late");

      await scrollToY((markers["row-1"]!.bottom + markers["row-2"]!.top) / 2);
      expect(await tabIn()).toBe("row-2");

      const halfPast = markers["row-6"]!.top + 20;
      await scrollToY(halfPast);
      expect(await tabIn()).toBe("row-7");
      await stillAt(halfPast);

      await page.keyboard.press("Home");
      expect(await focusedRow()).toBe("row-7");
      await page.keyboard.press("ArrowUp");
      expect(await focusedRow()).not.toBe("row-6");
      await page.keyboard.press("Tab");
      expect(await focusedRow()).toBeNull();
      await page.keyboard.press("Shift+Tab");
      expect(await focusedRow()).toBe("row-7");
      await stillAt(halfPast);

      const carried = markers["row-7"]!.top + 20;
      await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), carried);
      await stillAt(carried);
      expect(await focusedRow()).toBe("row-7");
      await page.keyboard.press("Tab");
      expect(await focusedRow()).toBeNull();
      await page.keyboard.press("Shift+Tab");
      expect(await focusedRow()).toBe("row-8");
      await stillAt(carried);

      const lastNear = markers["row-11"]!.bottom;
      const far = markers["far"]!.top;
      expect(far - lastNear).toBeGreaterThan(3 * viewportHeight);
      await scrollToY(far - viewportHeight - 200);
      expect(await tabIn()).toBe("far");
      await scrollSettled(page);
      await rendered(page);
      const box = (await rowFor(page, "far")
        .locator(".lf-margin-marker")
        .boundingBox())!;
      expect(
        box.y >= 0 && box.y <= viewportHeight - box.height,
        JSON.stringify(box),
      ).toBe(true);
      await scrollToY(lastNear + 200);
      expect(await tabIn()).toBe("row-11");
    },
  );

  test(
    "the rail's tab stop moves in the frame that draws a scroll",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const rows = Array.from({ length: 30 }, (_, n) => `row-${n}`);
      const body =
        "<h1>A scroll's frame</h1>" +
        rows
          .map(
            (at) =>
              `<p id="${at}" style="min-height: 6rem">A finding about the release.</p>`,
          )
          .join("");
      const served = await serve(leafPage("A scroll's frame", body), {
        events: rows.map((at) => commentOn(at)),
      });
      await openPage(page, served.url);
      await resized(page, 1440, 900);
      await marginsLaidOut(page);

      const markers = await readMarkerCoords(page);
      const between = (upper: string, lower: string) =>
        (markers[upper]!.bottom + markers[lower]!.top) / 2;
      await page.evaluate(
        (top) => scrollTo({ top, behavior: "instant" }),
        between("row-14", "row-15"),
      );
      await scrollSettled(page);
      await rendered(page);

      const read = await page.evaluate(
        async (by) => {
          scrollBy({ top: -by, behavior: "instant" });
          await new Promise<void>((done) =>
            requestAnimationFrame(() => setTimeout(done)),
          );
          const name = (m: HTMLElement) =>
            m.closest<HTMLElement>("[data-lf-margin-for]")!.dataset["lfMarginFor"]!;
          const all = [
            ...document.querySelectorAll<HTMLElement>(
              ".lf-margin-cluster .lf-margin-marker",
            ),
          ];
          const shown = all
            .map((marker) => ({ marker, box: marker.getBoundingClientRect() }))
            .filter(({ box }) => box.bottom > 0 && box.top < innerHeight)
            .sort((a, b) => a.box.top - b.box.top);
          return {
            stops: all.filter((m) => m.tabIndex === 0).map(name),
            highest: name(shown[0]!.marker),
          };
        },
        between("row-14", "row-15") - between("row-11", "row-12"),
      );
      expect(read).toEqual({ stops: ["row-12"], highest: "row-12" });
    },
  );
});

const PIN_AND_RAIL_BODY =
  '<h1>Held marker</h1><section style="position:relative">' +
  '<div id="pin-target" style="height:100px;width:calc(100% + 96px);max-width:none">Wide figure</div>' +
  '<p id="rail-target" style="position:absolute;top:0;left:0;margin:0">Rail target</p></section>';

async function verifyRowStaysReachable(
  page: Page,
  heldRow: Locator,
  heldControl: Locator,
  addedRow: Locator,
  addedId: "rail" | "pin",
  afterAdded: () => Promise<void>,
): Promise<void> {
  for (const focused of [false, true]) {
    await test.step(`focused=${focused}`, async () => {
      if (focused) await tabOnto(heldControl);
      else await page.mouse.move(20, 20);
      const before = (await heldRow.boundingBox())!;
      await marginRail.call("offerActivation", page, addedId);
      try {
        await marginsLaidOut(page);
        await expect(addedRow).toHaveAttribute("data-lf-place", addedId);
        await expect(addedRow).toBeVisible();
        const a = (await heldRow.boundingBox())!;
        const b = (await addedRow.boundingBox())!;
        expect(a).toEqual(before);
        if (focused) await expect(heldControl).toBeFocused();
        expect(
          a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height,
        ).toBe(false);
        await afterAdded();
        await addedRow
          .getByRole("button", { name: `Activate ${addedId}`, exact: true })
          .click();
        expect(await contributions.call("presses", page, addedId)).toEqual([
          "activate",
        ]);
      } finally {
        await contributions.call("withdraw", page, addedId);
        await putCardAway(page);
        await focusInPage.call("releaseFocus", page);
        await marginsLaidOut(page);
      }
    });
  }
}

test("new rail keeps a pin reachable", async ({ browser, serve }) => {
  const served = await serve(leafPage("Held pin and new rail", PIN_AND_RAIL_BODY), {
    events: [commentOn("pin-target", "Hold the figure marker")],
  });
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  await marginsLaidOut(page);
  const pin = rowFor(page, "pin-target");
  await expect(pin).toHaveAttribute("data-lf-place", "pin");
  const marker = pin.getByRole("button", { name: "Thread,", exact: false });
  await verifyRowStaysReachable(
    page,
    pin,
    marker,
    rowFor(page, "rail-target"),
    "rail",
    async () => {
      await marker.press("Enter");
      await rendered(page);
      await expect(page.locator("#lf-margin-preview")).toContainText(
        "Hold the figure marker",
      );
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    },
  );
});

test("new pin keeps a rail reachable", async ({ browser, serve }) => {
  const served = await serve(leafPage("Held rail and new pin", PIN_AND_RAIL_BODY));
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  await marginRail.call("offerActivation", page, "rail");
  await marginsLaidOut(page);
  const rail = rowFor(page, "rail-target");
  await expect(rail).toHaveAttribute("data-lf-place", "rail");
  const control = rail.getByRole("button", { name: "Activate rail", exact: true });
  await verifyRowStaysReachable(
    page,
    rail,
    control,
    rowFor(page, "pin-target"),
    "pin",
    async () => {
      const pressed = (await contributions.call("presses", page, "rail")).length;
      await control.press("Enter");
      expect(await contributions.call("presses", page, "rail")).toHaveLength(
        pressed + 1,
      );
    },
  );
});
