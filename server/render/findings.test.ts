import { assert, describe, it } from "@effect/vitest";
import {
  dedupeFindings,
  findingSeverity,
  findingToJson,
  formatFindingSaid,
  formatFindingText,
  isRefusingCode,
  isUnreadCode,
  makeFinding,
  outputFindings,
} from "./findings";

describe("render/findings", () => {
  it("formats refusing, advice, and unread findings with exact wording", () => {
    const unmarkable = makeFinding("unmarkable", {
      at: "<div id=ghost>",
      values: { w: 40, h: 18 },
    });
    assert.strictEqual(findingSeverity(unmarkable.code), "error");
    assert.isTrue(isRefusingCode(unmarkable.code));
    assert.strictEqual(
      formatFindingSaid(unmarkable),
      "<div id=ghost> shows 40x18px of words, but neither it nor anything inside it" +
        " draws a box; put the words in an element that takes a box",
    );
    assert.strictEqual(
      formatFindingText(unmarkable),
      "<div id=ghost> shows 40x18px of words, but neither it nor anything inside it" +
        " draws a box; put the words in an element that takes a box (fails the check so" +
        " that each comment marks and reaches the element or part it anchors to)",
    );

    const missing = makeFinding("no-browser", {
      values: { error: "no browser launched: none." },
    });
    assert.isTrue(isUnreadCode(missing.code));
    assert.strictEqual(findingSeverity(missing.code), "advice");
    assert.include(formatFindingSaid(missing), "no browser launched: none. ");
    assert.include(
      formatFindingSaid(missing),
      "The browser checks did not run, so a failure only they would find shows",
    );

    const pastInline = makeFinding("past-column", {
      at: "<a> in <section id=alerts>",
      values: { past: 8, kind: "inline" },
    });
    assert.strictEqual(
      formatFindingText(pastInline),
      "<a> in <section id=alerts> is set 8px past the column, out in the margin; " +
        "data-width does not widen an inline element — remove white-space: nowrap" +
        " (on it or its children) if set and set overflow-wrap: anywhere so long" +
        " tokens wrap, or fit a wide child, such as an image, to the column",
    );

    const builtSvg = makeFinding("past-column", {
      at: "<text> in <lf-chart id=c>",
      values: { past: 3, kind: "svg-child", built: true },
    });
    assert.include(formatFindingText(builtSvg), 'asReadingRegion({ name: "" })');

    const dup = makeFinding("unmarkable", {
      at: "<div id=ghost>",
      values: { h: 18, w: 40 },
    });
    assert.strictEqual(dedupeFindings([unmarkable, dup]).length, 1);

    const json = findingToJson(
      makeFinding("past-column", {
        at: "<div id=wide>",
        values: { past: 74 },
        widths: [360, 400],
      }),
    );
    assert.strictEqual(json.severity, "advice");
    assert.deepStrictEqual(json.widths, [360, 400]);
    assert.include(json.text!, "at 360–400px wide, <div id=wide> is set 74px");
  });

  it("validates exercised widget outputs against schemas, resources, and unique record keys", () => {
    const registry = {
      $modules: {
        "lf-counter": "widgets/lf-counter.js",
        "lf-local": "page/local.js",
      },
      $data: {
        contracts: {
          counts: {
            schema: {
              type: "object",
              properties: { count: { type: "integer" } },
              required: ["count"],
            },
          },
          gallery: {
            schema: {
              type: "object",
              properties: {
                images: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      url: { type: "string" },
                    },
                  },
                },
              },
            },
            resources: ["images[].url"],
            records: { items: "images", key: "id" },
          },
        },
      },
    };

    const found = outputFindings(
      [
        {
          tag: "lf-counter",
          id: "ok",
          output: "total",
          contract: "counts",
          value: { count: 2 },
        },
        {
          tag: "lf-counter",
          id: "bad",
          output: "total",
          contract: "counts",
          value: { count: "wrong" },
        },
        {
          tag: "lf-local",
          id: "g1",
          output: "items",
          contract: "gallery",
          value: {
            images: [{ id: "a", url: "/not-media/pic.png" }],
          },
        },
        {
          tag: "lf-local",
          id: "g2",
          output: "items",
          contract: "gallery",
          value: {
            images: [
              { id: "dup", url: "https://example.com/a.png" },
              { id: "dup", url: "https://example.com/b.png" },
            ],
          },
        },
      ],
      registry,
    );

    assert.strictEqual(found.length, 3);
    assert.strictEqual(found[0]!.at, "<lf-counter id=bad>");
    assert.strictEqual(found[0]!.values?.["owner"], "package");
    assert.include(String(found[0]!.values?.["error"]), "$.count");

    assert.strictEqual(found[1]!.values?.["owner"], "page");
    assert.include(
      String(found[1]!.values?.["error"]),
      "canonical /media/ URL or an HTTP(S) URL",
    );

    assert.include(
      String(found[2]!.values?.["error"]),
      "record keys must be unique",
    );
  });
});
