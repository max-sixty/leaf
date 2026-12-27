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
    expect([...diff.changed].sort()).toEqual([
      "a-diff",
      "b-base-only",
      "z-head-only",
    ]);
    expect(diff.summary).toBe(
      '<p>Changed: <a href="#a-diff">a-diff</a>, <a href="#b-base-only">b-base-only</a>, <a href="#z-head-only">z-head-only</a>.</p>',
    );
  });

  it("renders disclosure and side-by-side reports for changed, failed, and missing items", () => {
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

    const disclosureDir = path.join(tmpDir, "disclosure");
    const stale = path.join(disclosureDir, "media", "stale.png");
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, PNG_A);

    const disclosureHtml = fs.readFileSync(
      writeGalleryReport(
        {
          title: "Marks",
          pageDescription: "Desc.",
          style: "<style>.marks{}</style>",
          displaySize: [360, 110],
          comparison: "disclosure",
          sectionsClass: "marks",
          sections: SECTIONS,
          intro: (c) => `Intro ${c.base?.slice(0, 6)}.`,
          footer: (c) => `Foot ${c.head.slice(0, 6)}.`,
        },
        arms,
        disclosureDir,
      ),
      "utf8",
    );
    expect(fs.existsSync(stale)).toBe(false);
    expect(disclosureHtml).toContain("Intro 111122.");
    expect(disclosureHtml).toContain("Foot abcdef.");
    expect(disclosureHtml).toContain('<details id="changed-comparison">');
    expect(disclosureHtml).toContain('<lf-shot id="changed-shot"');
    expect(disclosureHtml).not.toContain('id="same-comparison"');
    expect(disclosureHtml).toContain("<p>Not drawn on base: read: missing box</p>");
    expect(disclosureHtml).toContain(
      "<p>Not drawn on head: load: boom &lt;script&gt;</p>",
    );

    const sideBySideHtml = fs.readFileSync(
      writeGalleryReport(
        {
          title: "Faces",
          pageDescription: "Desc.",
          style: "<style>.faces{}</style>",
          displaySize: [144, 120],
          comparison: "side-by-side",
          figuresClass: "faces",
          missingAltPrefix: "No row: ",
          sections: SECTIONS,
          intro: () => "Intro.",
        },
        arms,
        path.join(tmpDir, "side-by-side"),
      ),
      "utf8",
    );
    const changedFig =
      sideBySideHtml.match(/<figure id="changed">.*?<\/figure>/s)?.[0] ?? "";
    expect(changedFig.match(/<img /g)).toHaveLength(2);
    expect(changedFig).toContain("<strong>(changed)</strong>");
    const sameFig =
      sideBySideHtml.match(/<figure id="same">.*?<\/figure>/s)?.[0] ?? "";
    expect(sameFig.match(/<img /g)).toHaveLength(1);
    expect(sameFig).not.toContain("(changed)");
    expect(sideBySideHtml).toContain(
      '<img width="144" height="120" alt="No row: Missing alt">',
    );
    // Failed item gets its failure message instead of a "No row:" placeholder.
    expect(sideBySideHtml).not.toContain("No row: Failed alt");
  });
});
