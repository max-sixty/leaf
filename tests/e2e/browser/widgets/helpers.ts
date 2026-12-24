/** Shared media, widget-fixture, and layout helpers for widget browser specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { expect, type Locator, type Page } from "playwright/test";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { closePanelMenu, panelMenu } from "../../harness/waits.ts";

export type ServedPage = Awaited<ReturnType<ServeFixture>>;

export { widgetFixture } from "../startup/helpers.ts";

export function solidPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Buffer {
  const chunk = (tag: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(tag, "ascii"), data]);
    const head = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    head.writeUInt32BE(data.length, 0);
    crc.writeUInt32BE(zlib.crc32(body), 0);
    return Buffer.concat([head, body, crc]);
  };
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk(
      "IDAT",
      zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row))),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function mediaPath(bytes: Uint8Array): string {
  return `/media/${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.png`;
}

export function pageWidgets(
  registry: Readonly<Record<string, unknown>>,
  widgets: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    "page/registry.json": JSON.stringify(registry, null, 2),
    ...Object.fromEntries(
      Object.entries(widgets).map(([file, code]) => [`page/widgets/${file}`, code]),
    ),
  };
}

export function exampleMediaDir(): string {
  const lock = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".config", "leaf-assets.json"), "utf8"),
  ) as { revision: string };
  const cacheRoot = process.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  return path.join(
    cacheRoot,
    "leaf-dev",
    "leaf-assets",
    lock.revision,
    "examples",
    "media",
  );
}

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return box;
}

/** Verify the Leaf menu's Accept all row count (0 means absent), then close the menu. */
export async function expectAcceptAll(page: Page, count: number): Promise<void> {
  const menu = await panelMenu(page);
  const row = menu.locator('.lf-fp-item[data-lf-row="blanket:accept"]');
  if (count > 0) {
    await expect(row).toBeEnabled();
    await expect(row).toContainText(`Accept all (${count})`);
  } else {
    await expect(row).toHaveCount(0);
  }
  await closePanelMenu(page);
}

/** Verify each key badge's `data-lf-key-face` matches `keys` (empty string = absent). */
export async function expectKeyFaces(
  badges: Locator,
  ...keys: readonly string[]
): Promise<void> {
  await expect(badges).toHaveCount(keys.length);
  for (const [i, key] of keys.entries()) {
    if (key) {
      await expect(badges.nth(i)).toHaveAttribute("data-lf-key-face", key);
    } else {
      await expect(badges.nth(i)).not.toHaveAttribute("data-lf-key-face", /.*/);
    }
  }
}

export const QUESTION_WITH_CONTEXT_PAGE = leafPage(
  "ask with context",
  `
<h1 id="h">A decision with context</h1>
${Array.from(
  { length: 8 },
  (_, i) => `<p id="lead-${i}">Earlier finding ${i}. ${"Background. ".repeat(18)}</p>`,
).join("")}
<lf-group id="storage-decision" label="What should a full store do?">
  <h2 id="storage-heading">What should a full store do?</h2>
  <p id="storage-context-1">The beta never reached the cap, so this is the first
  user's experience of it. The observed reopen rate favors eviction.</p>
  <p id="storage-context-2">The options are useful only after that premise is in view;
  arriving straight at them starts in the middle of the question.</p>
  <lf-options id="storage-options">
    <lf-option id="storage-evict" label="Drop the oldest documents">    <strong>Drop the oldest documents</strong> Editing continues and the server keeps the work.
    <em>My take: use this limit.</em></lf-option>
    <lf-option id="storage-stop" label="Pause offline editing">    <strong>Pause offline editing</strong> Nothing leaves, but the editor becomes read-only.</lf-option>
  </lf-options>
</lf-group>
${Array.from(
  { length: 8 },
  (_, i) => `<p id="tail-${i}">Later finding ${i}. ${"Background. ".repeat(18)}</p>`,
).join("")}
`,
);
