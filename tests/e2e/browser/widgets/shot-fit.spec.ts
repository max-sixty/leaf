/** How a screenshot comparison fits a box that scrolls, where scrollbars take room,
 *  as they do on Windows and Linux. */
import crypto from "node:crypto";
import zlib from "node:zlib";
import { chromium } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, resized } from "../../harness/waits.ts";
import { createWatchedBrowser } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) {
    c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(tag: string, data: Uint8Array): Buffer {
  const type = Buffer.from(tag, "ascii");
  const body = Buffer.concat([type, data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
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
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const SCROLLBAR = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(\`* { scrollbar-width: auto !important; scrollbar-color: auto !important; }
    *::-webkit-scrollbar { width: 15px; height: 15px; }\`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})()`;

const BEFORE_PNG = solidPng(1200, 700, [210, 220, 235]);
const AFTER_PNG = solidPng(1200, 700, [235, 215, 205]);
const BEFORE_PATH = `/media/${crypto.createHash("sha256").update(BEFORE_PNG).digest("hex").slice(0, 16)}.png`;
const AFTER_PATH = `/media/${crypto.createHash("sha256").update(AFTER_PNG).digest("hex").slice(0, 16)}.png`;
const CAPTURES: Readonly<Record<string, Uint8Array>> = {
  [BEFORE_PATH]: BEFORE_PNG,
  [AFTER_PATH]: AFTER_PNG,
};
const SHOT = `<lf-shot id="pair" alt="the rail" before="${BEFORE_PATH}" after="${AFTER_PATH}"></lf-shot>`;

for (const holder of ["author's box", "workspace"] as const) {
  test(`a shot keeps one size beside a scrollbar that comes and goes (${holder})`, async ({
    browserName,
    serve,
  }) => {
    test.skip(
      browserName === "firefox",
      "uses Chromium's classic 15px ::-webkit-scrollbar gutter",
    );

    const pages: Record<typeof holder, string> = {
      "author's box": leafPage(
        "Box",
        `<h1>Box</h1><div id="box" style="overflow:auto;width:480px">${SHOT}</div>`,
      ),
      workspace: leafPage(
        "Workspace",
        `<header><h1>Workspace</h1></header><section id="box"><h2>Rail</h2>${SHOT}</section>`,
        { layout: "workspace" },
      ),
    };
    const served = await serve(pages[holder], { media: CAPTURES });

    // Launch Chromium without `--hide-scrollbars` so classic scrollbar gutters take room.
    const raw = await chromium.launch({
      ignoreDefaultArgs: ["--hide-scrollbars"],
    });
    const watched = createWatchedBrowser(raw, {
      watchShifts: false,
      cpuThrottle: null,
    });
    let bodyPassed = false;
    try {
      const page = await watched.newPage({
        viewport: { width: 1200, height: 900 },
        colorScheme: "light",
      });
      await page.addInitScript(SCROLLBAR);
      await openPage(page, served.url);
      await resized(page, 1000, 1500);

      const shot = page.locator("#pair");
      const box = page.locator("#box");
      for (const view of ["Pair", "Slider"] as const) {
        await shot.getByRole("radio", { name: view, exact: true }).click();
        const fits = await box.evaluate(async (container: HTMLElement) => {
          const target = container.querySelector("#pair");
          if (!target) throw new Error("missing #pair");
          const size = (): [number, number] => {
            const { width, height } = target.getBoundingClientRect();
            return [width, height];
          };
          const frame = () =>
            new Promise<number>((resolve) => requestAnimationFrame(resolve));
          const [width, height] = size();
          container.style.maxBlockSize = "100px";
          for (let n = 0; n < 4; n += 1) await frame();
          const scrolled = size();
          const least = container.scrollHeight;
          const moved: Array<[number, [number, number], [number, number]]> = [];
          for (let room = least; room <= least + 15; room += 1) {
            container.style.maxBlockSize = `${room}px`;
            const first = size();
            for (let n = 0; n < 4; n += 1) {
              await frame();
              const next = size();
              if (`${next}` === `${first}`) continue;
              moved.push([room, first, next]);
              break;
            }
          }
          container.style.maxBlockSize = "";
          return {
            narrower: width - scrolled[0],
            shorter: height - scrolled[1],
            moved,
          };
        });
        expect(fits.narrower, `${view}: ${JSON.stringify(fits)}`).toBe(15);
        expect(fits.shorter, `${view}: ${JSON.stringify(fits)}`).toBeGreaterThan(1);
        expect(fits.moved, `${view}: ${JSON.stringify(fits)}`).toEqual([]);
      }
      bodyPassed = true;
    } finally {
      try {
        await watched.finish({ drainWatches: bodyPassed });
      } finally {
        await raw.close();
      }
    }
  });
}

test("fit says its share of what full frame shows", async ({ page, serve }) => {
  const focusedShot = SHOT.replace(" before=", ' focus="100 80 300 180" before=');
  const served = await serve(
    leafPage("Focus", `<h1>Focus</h1><div style="width:480px">${focusedShot}</div>`),
    { media: CAPTURES },
  );
  await openPage(page, served.url);

  const shot = page.locator("#pair");
  await shot.getByRole("button", { name: "Image options" }).click();
  const fit = shot.getByRole("button", { name: "Fit", exact: true });
  const drawn = shot.locator(".lf-shotframe img").first();
  const shares = new Set<number>();
  for (const full of [false, true, false]) {
    await shot.getByRole("checkbox", { name: "Full frame", exact: true }).setChecked(full);
    const box = await drawn.boundingBox();
    if (!box) throw new Error("shot frame image missing bounding box");
    const share = Math.round((100 * box.width) / 1200);
    await fit.hover();
    await expect(fit).toHaveAccessibleDescription(`Fit · ${share}%`);
    shares.add(share);
  }
  expect(shares.size, JSON.stringify([...shares])).toBe(2);
});
