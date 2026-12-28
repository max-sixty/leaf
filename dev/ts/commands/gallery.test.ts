/**
 * Unit tests for the shared gallery report builder (`dev/ts/lib/gallery.ts`).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compared,
  type GalleryArms,
  type GallerySection,
  writeGalleryReport,
} from "../lib/gallery.ts";

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);

const SECTIONS: ReadonlyArray<GallerySection> = [
  {
    id: "group",
    title: "Group",
    lede: "Group lede.",
    items: [
      { name: "changed", alt: "Changed alt", caption: "Changed tile" },
      { name: "same", alt: "Same alt", caption: "Same tile" },
      { name: "failed", alt: "Failed alt", caption: "Failed tile" },
      { name: "missing", alt: "Missing alt", caption: "Missing tile" },
    ],
  },
  { id: "plain", title: "Plain", items: [] },
];

let tmpDir: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-gallery-test-"));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("gallery report assembly", () => {
  it("reports unchanged, differing, and single-arm items via compared", () => {
    expect(compared(["a"], { a: PNG_A }, undefined)).toEqual({
      changed: new Set(),
      summary: "",
    });
    expect(compared(["a"], { a: PNG_A }, { a: PNG_A })).toEqual({
      changed: new Set(),
      summary: "<p>Nothing changed.</p>",
    });
    const diff = compared(
      ["z-head-only", "a-diff", "m-same", "b-base-only"],
      { "z-head-only": PNG_A, "a-diff": PNG_A, "m-same": PNG_A },
      { "a-diff": PNG_B, "m-same": PNG_A, "b-base-only": PNG_B },
    );
    expect([...diff.changed].sort()).toEqual(["a-diff", "b-base-only", "z-head-only"]);
    expect(diff.summary).toBe(
      '<p>Changed: <a href="#a-diff">a-diff</a>, <a href="#b-base-only">b-base-only</a>, <a href="#z-head-only">z-head-only</a>.</p>',
    );
  });

  it("renders changed, unchanged, failed, and missing items in one disclosure layout", () => {
    const arms: GalleryArms = {
      head: {
        commit: "abcdef1234567890",
        shots: { changed: PNG_A, same: PNG_A },
        failed: { failed: "load: boom <script>" },
      },
      base: {
        commit: "1111222233334444",
        shots: { changed: PNG_B, same: PNG_A },
        failed: { failed: "read: missing box" },
      },
    };

    const reportDir = path.join(tmpDir, "report");
    const stale = path.join(reportDir, "media", "stale.png");
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, PNG_A);

    const html = fs.readFileSync(
      writeGalleryReport(
        {
          title: "Marks",
          pageDescription: "Desc.",
          style: "<style>.gallery{}</style>",
          displaySize: [360, 110],
          sections: SECTIONS,
          intro: (c) => `Intro ${c.head.slice(0, 6)} ${c.base?.slice(0, 6)}.`,
        },
        arms,
        reportDir,
      ),
      "utf8",
    );
    const figure = (name: string) =>
      html.match(new RegExp(`<figure id="${name}">.*?</figure>`, "s"))?.[0] ?? "";

    expect(fs.existsSync(stale)).toBe(false);
    expect(html).toContain("Intro abcdef 111122.");
    expect(html).toContain('<div class="gallery" data-width="available">');
    expect(html).toContain("<header><h2>Group</h2><p>Group lede.</p></header>");
    expect(html).toContain("<header><h2>Plain</h2></header>");

    expect(figure("changed").match(/<img /g)).toHaveLength(1);
    expect(figure("changed")).toContain(
      '<details id="changed-comparison"><summary>Changed · compare with base</summary>' +
        '<lf-shot id="changed-shot"',
    );
    expect(figure("same").match(/<img /g)).toHaveLength(1);
    expect(figure("same")).not.toContain("<details");

    expect(figure("failed")).toContain(
      "<p>Not drawn on head: load: boom &lt;script&gt;</p>",
    );
    expect(figure("failed")).toContain("<p>Not drawn on base: read: missing box</p>");
    expect(figure("failed")).not.toContain("<p>Not drawn.</p>");
    expect(figure("missing")).toBe(
      '<figure id="missing"><figcaption>Missing tile<p>Not drawn.</p></figcaption></figure>',
    );
  });
});
