/** Unit tests for `leaf-dev probe` and `leaf-dev words` parsing and report builders. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isHttpUrl, parseStep } from "./probe.ts";
import {
  keyed,
  type PageArmLine,
  renderCell,
  renderReport,
  renderTable,
  type WordRow,
} from "./words.ts";

const tempDirs: Array<string> = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const sampleRow = (over: Partial<WordRow> = {}): WordRow => ({
  step: "t (thread.next)",
  seat: "1 of 2",
  says: "walk",
  press: null,
  walk: "1 of 2",
  typed: "",
  heard: ["Thread 1"],
  focus: "button",
  view: null,
  scroll: 0,
  later: "1 of 2",
  later_says: "walk",
  heard_later: [],
  shot: "shots/review-a-plan/head/001.jpg",
  ...over,
});

describe("probe helpers", () => {
  it("parses --do steps and classifies http(s) URLs", () => {
    expect(parseStep("press:Tab")).toEqual({
      raw: "press:Tab",
      verb: "press",
      arg: "Tab",
    });
    expect(parseStep("click:a[href='#x:1']")).toEqual({
      raw: "click:a[href='#x:1']",
      verb: "click",
      arg: "a[href='#x:1']",
    });
    expect(parseStep("hover:.foo")).toBeNull();
    expect(parseStep("press:")).toBeNull();
    expect(parseStep("nocolon")).toBeNull();
    expect(isHttpUrl("http://127.0.0.1:8080/")).toBe(true);
    expect(isHttpUrl("https://leaf.page/")).toBe(true);
    expect(isHttpUrl("review-a-plan")).toBe(false);
    expect(isHttpUrl("./foo.html")).toBe(false);
  });
});

describe("words report formatting", () => {
  it("keys repeated steps in order and highlights arm differences", () => {
    expect([
      ...keyed([
        sampleRow({ step: "n", seat: "1 of 2" }),
        sampleRow({ step: "n", seat: "2 of 2" }),
      ]).keys(),
    ]).toEqual(["n\x000", "n\x001"]);
    expect(
      renderCell(sampleRow({ seat: "old" }), sampleRow({ seat: "new" }), (r) => r.seat),
    ).toBe('<td data-differs=""><del>old</del> new</td>');
    expect(
      renderCell(
        sampleRow({ seat: "same" }),
        sampleRow({ seat: "same" }),
        (r) => r.seat,
      ),
    ).toBe("<td>same</td>");
    expect(renderCell(sampleRow({ seat: "gone" }), undefined, (r) => r.seat)).toBe(
      "<td><del>gone</del></td>",
    );

    const headLine: PageArmLine = {
      page: "review-a-plan",
      arm: "head",
      commit: "aaaaaaaaaa",
      rows: [sampleRow({ seat: "new" })],
    };
    const baseLine: PageArmLine = {
      page: "review-a-plan",
      arm: "base",
      commit: "bbbbbbbbbb",
      rows: [sampleRow({ seat: "old" })],
    };
    expect(
      renderTable("review-a-plan", { base: baseLine, head: headLine }),
    ).toMatchObject({ rows: 1, differ: 1 });

    const out = mkdtempSync(path.join(os.tmpdir(), "leaf-words-test-"));
    tempDirs.push(out);
    const html = readFileSync(
      renderReport({ "review-a-plan": { base: baseLine, head: headLine } }, out),
      "utf8",
    );
    expect(html).toContain("Rows the arms differ in:");
    expect(html).toContain("review-a-plan</a> 1 of 1");
    expect(html).toContain("base at bbbbbbbbb, head at aaaaaaaaa");
  });
});
