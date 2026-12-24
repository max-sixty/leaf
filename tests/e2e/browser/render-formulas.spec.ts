/** A formula's LaTeX, typeset as MathML the browser draws, reads as its source. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type * as Anchors from "../../in_page/anchors.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  openPanelThread,
  openQuestionsTab,
  PANEL_THREAD,
  postUserComment,
  runLeaf,
  runLeafJson,
  threadRow,
} from "../harness/page-doors.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, select } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(tag: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(tag, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, checksum]);
}

function solidPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  row[0] = 0;
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const LONG = Array.from({ length: 30 }, (_, n) => `a_{${n + 1}} x^{${n + 1}}`).join(
  " + ",
);

const FORMULAS = leafPage(
  "Formulas",
  '<h1>Cost</h1><p id="cost">Each request costs <code class="language-math">' +
    "c(x) = h x + c_0</code> cached reads, over the run.</p>" +
    '<pre id="objective"><code class="language-math">' +
    "J(X) = \\frac{\\int_K^X c(x)\\,dx}{X - K}</code></pre>" +
    `<p id="series">The series runs <code class="language-math">${LONG}</code>.</p>`,
);

interface WordBox {
  readonly x: number;
  readonly right: number;
  readonly y: number;
}

function wordAt(
  page: Parameters<typeof openPage>[0],
  id: string,
  word: string,
): Promise<WordBox> {
  return page.evaluate(
    ([holderId, sought]: readonly [string, string]) => {
      const holder = document.getElementById(holderId);
      if (!holder) throw new Error(`missing #${holderId}`);
      const walker = document.createTreeWalker(
        holder.shadowRoot ?? holder,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        const at = text.data.indexOf(sought);
        if (at < 0 || text.parentElement?.localName === "style") continue;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + sought.length);
        const box = range.getBoundingClientRect();
        return { x: box.x, right: box.right, y: box.y + box.height / 2 };
      }
      throw new Error(`no ${sought} in #${holderId}`);
    },
    [id, word] as const,
  );
}

test(
  "a formula is drawn as MathML and quoted by its LaTeX",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(FORMULAS);
    await openPage(page, served.url);

    const drawn = await page.evaluate(() =>
      [...document.querySelectorAll("code.language-math")].map((code) => {
        const math = code.firstElementChild?.shadowRoot?.querySelector("math");
        return math
          ? {
              display: math.getAttribute("display"),
              height: math.getBoundingClientRect().height,
            }
          : null;
      }),
    );
    expect(drawn.map((formula) => formula && formula.display)).toEqual([
      null,
      "block",
      null,
    ]);
    expect(drawn.every((formula) => formula !== null && formula.height > 0)).toBe(true);
    expect(
      await page.evaluate(() => {
        const p = document.getElementById("series")!;
        return p.scrollWidth <= p.clientWidth;
      }),
    ).toBe(true);

    const start = await wordAt(page, "cost", "costs");
    const formula = await page.locator("#cost code").boundingBox();
    if (!formula) throw new Error("missing #cost code bounding box");
    const end = await wordAt(page, "cost", "cached");
    for (const [x, quote] of [
      [formula.x + formula.width / 2, "costs c(x) = h x + c_0"],
      [end.right - 1, "costs c(x) = h x + c_0 cached"],
    ] as const) {
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await select(page, [start.x + 1, start.y], [x, start.y]);
      const anchor = await anchors.call("selectedPassage", page);
      expect(anchor?.quote).toBe(quote);
    }

    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.mouse.click(formula.x + formula.width / 2, start.y);
    expect(await anchors.call("selectedPassage", page)).toBeNull();
  },
);

test("travel reaches a comment on a formula alone", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Formula far down",
      '<h1>Cost</h1><div style="height: 300vh"></div>' +
        '<p id="cost">Each request costs <code class="language-math">' +
        "c(x) = h x + c_0</code> cached reads.</p>",
    ),
  );
  await postUserComment(page, served.baseUrl, "Per request?", {
    anchor: { element: "cost", quote: "c(x) = h x + c_0" },
  });
  await openPage(page, served.baseUrl);
  const formula = page.locator("#cost code");
  await expect(formula).not.toBeInViewport();
  await page.keyboard.press("t");
  await expect(formula).toBeInViewport();
});

test("a formula temml refuses keeps its source and says why", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Refused formula",
      '<p id="broken">Half of <code class="language-math">\\frac{a}{</code>.</p>',
    ),
  );
  await openPage(page, served.url);
  await consumeBrowserErrors(page, "Unexpected end of input");
  const code = page.locator("#broken code");
  expect(
    await code.evaluate((el: HTMLElement) => [
      el.innerHTML,
      el.dataset["lfFormula"] ?? null,
    ]),
  ).toEqual(["\\frac{a}{", null]);
});

test("echoed formulas typeset canonically and follow live revisions", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Formula echoes", "<h1>Formula echoes</h1>"),
    { packages: ["default", "reading"], reading: true },
  );
  const imageFile = path.join(isolatedSession.dir, "curve.png");
  fs.writeFileSync(imageFile, solidPng(24, 24, [120, 140, 160]));
  const media = await runLeafJson<{ files: readonly { path: string }[] }>(
    ["page", "media", served.pageDir, imageFile],
    isolatedSession.env,
  );
  const imagePath = media.files[0]?.path;
  if (!imagePath) throw new Error("leaf page media returned no path");

  const body = `
      <h1>Formula echoes</h1>
      <lf-toc id="toc" open></lf-toc>
      <section id="sec-math">
        <h2>Rate <code class="language-math">x^2</code></h2>
        <figure id="fig-math">
          <img id="img-math" src="${imagePath}" alt="Curve">
          <figcaption>Compare <code class="language-math">x^2</code> with <code class="language-math">x^2</code></figcaption>
        </figure>
        <lf-group id="q-math">
          <h3>Keep <code class="language-math">\\alpha + \\beta</code>?</h3>
          <lf-options id="opt-math">
            <lf-option id="opt-yes">Use <code class="language-math">x^2</code></lf-option>
            <lf-option id="opt-no">Keep <code class="language-math">\\frac{a}{</code></lf-option>
          </lf-options>
        </lf-group>
      </section>
      <section id="sec-rev">
        <h2><code class="language-math">x^2</code></h2>
      </section>
    `;
  const stamped = await served.publish(
    2,
    leafPage("Formula echoes", body),
    "Formula echoes",
  );
  const threadId = await postUserComment(page, served.baseUrl, "```math\nE = mc^2\n```", {
    anchor: { element: "fig-math" },
    revision: stamped.revision,
  });
  await openPage(page, served.baseUrl);
  // The malformed option formula reports once from its authored element, never again
  // from echoes.
  await consumeBrowserErrors(page, "Unexpected end of input");

  const mathInfo = (selector: string) =>
    page.evaluate((sel: string) =>
      [...document.querySelectorAll<HTMLElement>(sel)].map((code) => ({
        text: code.textContent,
        formula: code.dataset["lfFormula"] ?? null,
        hasMath: Boolean(code.firstElementChild?.shadowRoot?.querySelector("math")),
        bg: getComputedStyle(code).backgroundColor,
      })),
    selector);

  // 1. TOC heading echo typesets as MathML with transparent background and LaTeX text.
  const tocSel = '#toc a[href="#sec-math"] .lf-phrasing code.language-math';
  await expect(page.locator(`${tocSel}[data-lf-formula="inline"]`)).toHaveCount(1);
  expect(await mathInfo(tocSel)).toEqual([
    {
      text: "x^2",
      formula: "inline",
      hasMath: true,
      bg: "rgba(0, 0, 0, 0)",
    },
  ]);

  // 2. Repeated identical formulas in figure caption echo cleanly in MediaViewer.
  await page.locator("#img-math").click();
  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  await expect(viewer).toBeVisible();
  const capSel = ".lf-media-viewer-caption .lf-phrasing code.language-math";
  await expect(page.locator(`${capSel}[data-lf-formula="inline"]`)).toHaveCount(2);
  const capEntries = await mathInfo(capSel);
  expect(capEntries).toHaveLength(2);
  expect(capEntries.every((e) => e.hasMath && e.text === "x^2")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // 3. Threads list row echoes the message's inline formula as MathML.
  const row = await threadRow(page, threadId);
  const rowSel = `.lf-fp-thread[data-lf-key="${threadId}"] .lf-phrasing code.language-math`;
  await expect(row.locator('code.language-math[data-lf-formula="inline"]')).toHaveCount(
    1,
  );
  expect((await mathInfo(rowSel))[0]?.hasMath).toBe(true);
  await openPanelThread(page, threadId);
  await expect(
    page.locator(
      `${PANEL_THREAD} .lf-quote-label .lf-phrasing code.language-math[data-lf-formula="inline"]`,
    ),
  ).toHaveCount(2);

  // 4. Questions prompt & choice buttons: valid formula typesets, malformed stays raw
  // code without firing another error.
  await page.locator(".lf-fp-exit").click();
  await (await openQuestionsTab(page)).click();
  const card = page.locator('.lf-fp-work-item[data-lf-key="widget:opt-math"]');
  await expect(
    card.locator('.lf-fp-prompt .lf-phrasing code.language-math[data-lf-formula="inline"]'),
  ).toHaveCount(1);
  await expect(
    card.locator('.lf-fp-answer .lf-phrasing code.language-math[data-lf-formula="inline"]'),
  ).toHaveCount(1);
  const malformed = await mathInfo(
    '.lf-fp-work-item[data-lf-key="widget:opt-math"] .lf-fp-answer .lf-phrasing code.language-math',
  );
  expect(malformed.map((m) => m.hasMath)).toEqual([true, false]);
  expect(malformed[1]?.text).toBe("\\frac{a}{");
  await page.locator(".lf-fp-exit").click();

  // 5. Live revisions on a trailing heading (`x^2` → `\frac{a}{b}` → plain
  // `<code>hello</code>`) leave no stale shadow root or `data-lf-formula` in the TOC
  // echo.
  const indexPath = path.join(served.pageDir, "index.html");
  const current = fs.readFileSync(indexPath, "utf8");
  fs.writeFileSync(
    indexPath,
    current.replace(
      '<h2><code class="language-math">x^2</code></h2>',
      '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
    ),
    "utf8",
  );
  await runLeaf(["page", "state", served.pageDir], isolatedSession.env);
  await page.waitForFunction(() => {
    const code = document.querySelector<HTMLElement>(
      '#toc a[href="#sec-rev"] .lf-phrasing code.language-math',
    );
    return (
      code?.textContent === "\\frac{a}{b}" &&
      code.dataset["lfFormula"] === "inline" &&
      Boolean(code.firstElementChild?.shadowRoot?.querySelector("math"))
    );
  });

  const revised = fs.readFileSync(indexPath, "utf8");
  fs.writeFileSync(
    indexPath,
    revised.replace(
      '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
      "<h2><code>hello</code></h2>",
    ),
    "utf8",
  );
  await runLeaf(["page", "state", served.pageDir], isolatedSession.env);
  await page.waitForFunction(() => {
    const code = document.querySelector<HTMLElement>(
      '#toc a[href="#sec-rev"] .lf-phrasing code',
    );
    return (
      code?.textContent === "hello" &&
      !code.classList.contains("language-math") &&
      !code.hasAttribute("data-lf-formula") &&
      !code.firstElementChild?.shadowRoot
    );
  });
});
