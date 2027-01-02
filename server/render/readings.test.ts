import { assert, describe, it } from "@effect/vitest";
import {
  arrangementChanges,
  elementDeclarations,
  type GeometryReading,
  openWidgets,
  shrunkLabelAdvice,
  SWEEP_WIDTHS,
  sweptFaults,
} from "./readings";

describe("render/readings", () => {
  it("reports swept faults by element and unbroken width run, keeping the worst reading in each run", () => {
    const widths = [...SWEEP_WIDTHS].reverse();

    const readingAt = (width: number, loaded = false): GeometryReading => {
      const spill = (width >= 1560 && width <= 1600) || width <= 600;
      const drawings =
        width <= 800
          ? [
              {
                at: "<svg> in <figure id=f>",
                place: { id: "f", steps: [{ child: 0 }] },
                labels: 1,
                drawn: 8.8,
                set: 11,
                words: "mild",
              },
              {
                at: "<svg> in <figure id=f>",
                place: { id: "f", steps: [{ child: 1 }] },
                labels: 3,
                drawn: 5,
                set: 11,
                words: "worst",
              },
            ]
          : [];
      const clipped = [
        ["narrow", width <= 440] as const,
        ["mid", width >= 520 && width <= 560] as const,
        ["loaded", loaded] as const,
      ]
        .filter(([, isClipped]) => isClipped)
        .map(([id]) => ({
          code: "clipped-control",
          at: `<button id=${id}>`,
          place: { id, steps: [] },
          control: "pick",
          id,
          lost: width,
          by: "<div id=row>",
        }));

      return {
        overflow: 0,
        controls: true,
        misplaced: spill
          ? [
              {
                code: "past-column",
                at: "<pre>",
                place: { id: "x", steps: [{ child: 0 }] },
                past: width,
              },
            ]
          : [],
        contained: [],
        clipped,
        covered: [],
        labels: { threshold_px: 10, drawings },
      };
    };

    const readings = widths.map((w) => [w, readingAt(w)] as const);
    const swept = sweptFaults([[1280, readingAt(1280, true)], ...readings]);

    assert.deepStrictEqual(
      swept.map((f) => [f.code, f.at ?? "", f.widths]),
      [
        ["past-column", "<pre>", [1560, 1600]],
        ["clipped-control", "<button id=loaded>", [1280, 1280]],
        ["past-column", "<pre>", [360, 600]],
        ["clipped-control", "<button id=mid>", [520, 560]],
        ["clipped-control", "<button id=narrow>", [360, 440]],
      ],
    );

    const spill = swept[0]!;
    const clipped = swept[4]!;
    assert.strictEqual(clipped.code, "clipped-control");
    assert.strictEqual(clipped.values?.["lost"], 440);
    assert.strictEqual(spill.values?.["past"], 1600);
    assert.deepStrictEqual(spill.widths, [1560, 1600]);

    const advice = shrunkLabelAdvice(readings);
    assert.deepStrictEqual(
      advice.map((f) => [
        f.at,
        f.widths,
        f.values?.["labels"],
        f.values?.["words"],
        f.values?.["drawn"],
      ]),
      [
        ["<svg> in <figure id=f>", [360, 800], 1, "mild", 8.8],
        ["<svg> in <figure id=f>", [360, 800], 3, "worst", 5],
      ],
    );
    assert.deepStrictEqual([...new Set(advice.map((f) => f.values?.["width"]))], [360]);
    for (const item of [...swept, ...advice]) {
      assert.isFalse("place" in (item.values ?? {}));
    }
  });

  it("names page-scrolls widest overflowing elements only when present", () => {
    const empty: Omit<GeometryReading, "overflow"> = {
      controls: true,
      misplaced: [],
      contained: [],
      clipped: [],
      covered: [],
    };
    assert.deepStrictEqual(sweptFaults([[400, { ...empty, overflow: 206 }]]), []);

    const plain = sweptFaults([[400, { ...empty, overflow: 206, widest: [] }]]);
    assert.strictEqual(plain.length, 1);
    assert.deepStrictEqual(plain[0], {
      code: "page-scrolls",
      values: { past: 206 },
      widths: [400, 400],
    });

    const widest440 = [{ at: "<pre id=capture-lines>", past: 643 }];
    const widest360 = [
      { at: "<pre id=capture-lines>", past: 723 },
      { at: "<table id=runs>", past: 180 },
    ];
    const [named] = sweptFaults([
      [440, { ...empty, overflow: 643, widest: widest440 }],
      [360, { ...empty, overflow: 723, widest: widest360 }],
    ]);
    assert.isDefined(named);
    assert.deepStrictEqual(named!.widths, [360, 440]);
    assert.strictEqual(named!.values?.["past"], 723);
    assert.deepStrictEqual(named!.values?.["widest"], widest360);
  });

  it("gives the most a block runs out by over its widths, at whichever end that is", () => {
    const at = (past: number): GeometryReading => ({
      overflow: 0,
      controls: true,
      misplaced: [
        { code: "past-room", at: "<div id=plan>", place: { id: "plan" }, past },
      ],
      contained: [],
      clipped: [],
      covered: [],
    });
    const given = (...samples: Array<readonly [number, number]>) =>
      sweptFaults(samples.map(([width, past]) => [width, at(past)] as const)).map(
        ({ widths, values }) => [widths, values?.["past"]],
      );
    assert.deepStrictEqual(given([1920, 432], [1280, 112], [840, 12]), [
      [[840, 1920], 432],
    ]);
    assert.deepStrictEqual(given([600, 20], [480, 140], [360, 260]), [
      [[360, 600], 260],
    ]);
  });

  it("collapses repeated sibling arrangement changes and caps the summary", () => {
    const wide = [
      { path: "body > :nth-child(1)", at: "<header id=h>", rows: "3" },
      ...Array.from({ length: 60 }, (_, idx) => ({
        path: `body > :nth-child(2) > :nth-child(${idx + 1})`,
        at: `<summary> in <details id=sq-${idx + 1}>`,
        rows: "7",
      })),
      { path: "body > :nth-child(3)", at: "<section id=a>", rows: "2+2" },
      { path: "body > :nth-child(4)", at: "<aside id=b>", rows: "2" },
      { path: "body > :nth-child(5)", at: "<nav id=c>", rows: "4" },
    ];
    const narrow = [
      { path: "body > :nth-child(1)", at: "<header id=h>", rows: "2+1" },
      ...Array.from({ length: 60 }, (_, idx) => ({
        path: `body > :nth-child(2) > :nth-child(${idx + 1})`,
        at: `<summary> in <details id=sq-${idx + 1}>`,
        rows: "6",
      })),
      { path: "body > :nth-child(3)", at: "<section id=a>", rows: "1+1+1+1" },
      { path: "body > :nth-child(4)", at: "<aside id=b>", rows: "1+1" },
      { path: "body > :nth-child(5)", at: "<nav id=c>", rows: "2+2" },
    ];
    const empty: Omit<GeometryReading, "arrangement"> = {
      overflow: 0,
      controls: true,
      misplaced: [],
      contained: [],
      clipped: [],
      covered: [],
    };
    const [change] = arrangementChanges([
      [1000, { ...empty, arrangement: wide }],
      [960, { ...empty, arrangement: narrow }],
    ]);
    assert.deepStrictEqual(change, [
      1000,
      "body > :nth-child(1)",
      "<header id=h> 3 → 2+1; " +
        "<summary> in <details id=sq-1> 7 → 6 (×60); " +
        "<section id=a> 2+2 → 1+1+1+1; " +
        "and 2 more",
    ]);
  });

  it("extracts element declarations and open widgets from a registry", () => {
    const registry = {
      $events: { protocol: 1 },
      "lf-card": { content: "markup" },
      "lf-tabs": { content: "members" },
      "lf-chart": { content: "empty" },
    };
    assert.deepStrictEqual(Object.keys(elementDeclarations(registry)), [
      "lf-card",
      "lf-tabs",
      "lf-chart",
    ]);
    assert.deepStrictEqual(openWidgets(registry), ["lf-card", "lf-tabs"]);
  });
});
