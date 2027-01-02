/**
 * Unit and CLI tests for `leaf-dev placement` (`cards`, `marks`, `pins`).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Cause, Effect, Exit } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { WINDOWS } from "../lib/browser.ts";
import { userError } from "../lib/cli.ts";
import { media, shot } from "../lib/gallery.ts";
import type { ImageEditor } from "../lib/images.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { useTempDirs } from "../test-helpers.ts";
import {
  CASES as CARD_CASES,
  cardFindings,
  cardFixture,
  type CardPlacementReading,
  cardResult,
  cardsPage,
  cardTile,
  described,
  LAYOUTS as CARD_LAYOUTS,
  windowSections,
} from "./_placement/cards.ts";
import { captureOutcome, frame } from "./_placement/harness.ts";
import {
  CASES as MARK_CASES,
  cropBox,
  HOLDERS,
  LAYOUTS as MARK_LAYOUTS,
  markFixture,
  type MarkRecord,
  markSentence,
  writeMarksReport,
} from "./_placement/marks.ts";
import {
  accepted,
  anchors,
  type Box,
  CASES as PIN_CASES,
  events as pinEvents,
  faults,
  type PinReading,
  source as pinSource,
  unaccepted,
} from "./_placement/pin-cases.ts";
import {
  frameForPinCase,
  type PinArmResult,
  writePinsReport,
} from "./_placement/pins.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev/leaf-dev");
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const identityPng: ImageEditor = (data) => Effect.succeed(data);
const box = (left: number, top: number, right: number, bottom: number): Box => ({
  left,
  top,
  right,
  bottom,
});

const makeTempDir = useTempDirs("leaf-placement-test-");
let tmpDir: string;
beforeEach(() => {
  tmpDir = makeTempDir();
});

describe("placement gallery harness", () => {
  it("writes content-addressed media, frames boxes, and renders lf-shot pairs", () => {
    const first = media(path.join(tmpDir, "media"), FAKE_PNG);
    expect(first).toBe(media(path.join(tmpDir, "media"), FAKE_PNG));
    expect(first).toMatch(/^\/media\/[0-9a-f]{16}\.png$/);
    expect(frame([box(5, 10, 50, 80), box(40, 70, 115, 95)], 16, 120, 100)).toEqual([
      0, 0, 120, 100,
    ]);
    expect(shot("s1", 'a "quote"', null, "/media/a.png")).toBe(
      '<a href="/media/a.png"><img src="/media/a.png" alt="a &quot;quote&quot;"></a>',
    );
    expect(shot("s2", "pair", "/media/b.png", "/media/a.png")).toBe(
      '<lf-shot id="s2" before="/media/b.png" after="/media/a.png" alt="pair"></lf-shot>',
    );
  });

  it("captures both typed failures and thrown defects while propagating interrupts", async () => {
    const typed = await Effect.runPromise(
      captureOutcome(Effect.fail(userError("bad page\ndetails"))),
    );
    expect(typed.ok).toBe(false);
    if (!typed.ok) {
      expect(typed.message).toBe("bad page");
      expect(typed.trace).toContain("bad page");
    }

    const defect = await Effect.runPromise(
      captureOutcome(
        Effect.sync(() => {
          JSON.parse("{broken");
        }),
      ),
    );
    expect(defect.ok).toBe(false);
    if (!defect.ok) {
      expect(defect.message).toContain("JSON");
      expect(defect.trace).toContain("SyntaxError");
    }

    const interrupted = await Effect.runPromiseExit(captureOutcome(Effect.interrupt));
    expect(
      Exit.isFailure(interrupted) && Cause.hasInterruptsOnly(interrupted.cause),
    ).toBe(true);
  });
});

describe("placement pins", () => {
  it("builds valid catalog markup, events, faults, and reports", async () => {
    const html = pinSource();
    expect(pinEvents()).toHaveLength(
      PIN_CASES.reduce((n, c) => n + c.anchors.length, 0),
    );
    for (const c of PIN_CASES) {
      expect(html).toContain(`id="case-${c.name}"`);
      for (const a of anchors(c)) expect(html).toContain(`id="${a.element}"`);
    }
    const reading: PinReading = {
      width: 200,
      height: 200,
      box: box(10, 10, 190, 190),
      words: [box(50, 50, 100, 70)],
      markers: [box(10, 50, 20, 65)],
      controls: [box(110, 50, 140, 70)],
      drawings: [box(150, 50, 180, 70)],
      targets: [
        {
          for: "t0",
          parts: [box(20, 20, 40, 40)],
          run: false,
          blocks: [box(60, 20, 100, 40)],
        },
        { for: "t1", parts: [box(20, 100, 40, 120)], run: false, blocks: [] },
        { for: "t2", parts: [box(20, 140, 40, 160)], run: false, blocks: [] },
      ],
      pins: [
        { for: "t0", row: 0, place: "pin", entries: [box(10, 20, 210, 75)] },
        { for: "t1", row: 1, place: "pin", entries: [box(15, 60, 35, 80)] },
        { for: "t2", row: 2, place: "pin", entries: [] },
      ],
    };
    const found = faults(reading);
    for (const f of [
      ["beside", "t0"],
      ["controls", "t0"],
      ["drawings", "t0"],
      ["markers", "t0"],
      ["offscreen", "t0"],
      ["overlap", "t0"],
      ["words", "t0"],
      ["far", "t1"],
      ["overlap", "t1"],
      ["hidden", "t2"],
    ])
      expect(found).toContainEqual(f);

    const quoteDeep = PIN_CASES.find((c) => c.name === "quote-deep")!;
    expect(accepted(quoteDeep, "far", "desktop")).toBe(true);
    expect(accepted(quoteDeep, "words", "desktop")).toBe(false);
    const farReading: PinReading = {
      width: 400,
      height: 400,
      box: box(10, 10, 200, 100),
      words: [],
      markers: [],
      controls: [],
      drawings: [],
      targets: [
        {
          for: "quote-deep-p",
          parts: [box(10, 10, 50, 30)],
          run: false,
          blocks: [],
        },
      ],
      pins: [
        { for: "quote-deep-p", row: 0, place: "pin", entries: [box(100, 10, 120, 30)] },
      ],
    };
    expect(unaccepted(quoteDeep, farReading, "desktop")).toEqual([]);
    const over: PinReading = {
      ...farReading,
      targets: [{ ...farReading.targets[0]!, run: true }],
      pins: [{ ...farReading.pins[0]!, entries: [box(30, 10, 60, 30)] }],
    };
    expect(unaccepted(quoteDeep, over, "desktop")).toEqual([
      ["deciding", "quote-deep-p"],
    ]);
    expect(frameForPinCase([farReading])).toEqual([0, 0, 216, 116]);

    const makeArm = (commit: string): PinArmResult => ({
      commit,
      cases: Object.fromEntries(
        PIN_CASES.map((c) => {
          const cap = {
            faults: [],
            unaccepted: [],
            shotBytes: FAKE_PNG,
            reading: {
              ...farReading,
              targets: [
                {
                  for: c.anchors[0]!.element,
                  parts: [box(12, 12, 40, 25)],
                  run: false,
                  blocks: [],
                },
              ],
            },
          };
          return [c.name, { desktop: cap, phone: cap }];
        }),
      ),
    });
    const outDir = path.join(tmpDir, "run"),
      reportDir = path.join(tmpDir, "report");
    fs.mkdirSync(outDir, { recursive: true });
    const pagePath = await Effect.runPromise(
      writePinsReport(
        { base: makeArm("1111111111aaaa"), head: makeArm("2222222222bbbb") },
        outDir,
        identityPng,
        reportDir,
      ),
    );
    const pageHtml = fs.readFileSync(pagePath, "utf8");
    expect(pageHtml).toContain("against the base, 1111111111");
    expect(pageHtml).toContain("<lf-shot ");
  });
});

describe("placement cards", () => {
  it("validates cases, fixtures, findings, results, tiles, and gallery page", () => {
    for (const c of CARD_CASES) {
      const isComment = c.route === "comment";
      expect(Boolean(c.quote && c.part)).toBe(false);
      expect(Boolean(c.carry && !isComment)).toBe(false);
      expect(isComment).toBe(c.thread.length === 0);
      if (!isComment) {
        expect(c.thread.length % 2).toBe(1);
        expect(c.arrives).toBeNull();
      }
      if (c.route !== "tap" && c.route !== "marker")
        expect(c.windows.some((w) => w.touch)).toBe(false);
    }
    for (const layout of Object.keys(CARD_LAYOUTS) as ReadonlyArray<
      keyof typeof CARD_LAYOUTS
    >) {
      const html = cardFixture(layout);
      expect(html).toContain('id="p-medium"');
      expect(html).toContain('id="toolbar-lens"');
    }
    const wordsCase = CARD_CASES.find((c) => c.name === "words")!;
    const reading: CardPlacementReading = {
      window: [1440, 900],
      scrollY: 120,
      measure: 400,
      gap: 16,
      boundary: box(20, 20, 1420, 880),
      surface: box(700, 100, 1000, 260),
      natural: 350,
      least: 320,
      side: "right",
      held: "left",
      panel: null,
      block: box(200, 100, 720, 200),
      quote: [box(680, 120, 710, 140)],
    };
    const found = cardFindings(reading);
    expect("size" in found && [found.size, found.covers_quote, found.narrower]).toEqual(
      [[300, 160], true, 20],
    );
    const [sentence, tags] = cardResult(wordsCase, found, 40, "card", {
      ...found,
      held: "right",
      size: [280, 140],
    });
    expect(sentence).toBe(
      "The card stands beside its subject, on the right, 300 × 160 px, held by its left edge.",
    );
    expect(tags).toContainEqual([
      "warn",
      "20 px narrower than the least width, until a message stands tall",
    ]);
    expect(tags).toContainEqual([
      "danger",
      "covers the quoted words, though both fit in the window",
    ]);
    expect(tags).toContainEqual(["danger", "the box was held by its right edge"]);
    expect(tags).toContainEqual(["danger", "20 px wider than the box"]);
    expect(
      cardResult(
        wordsCase,
        cardFindings({ ...reading, surface: null, panel: box(0, 400, 390, 844) }),
        0,
        "card",
      ),
    ).toEqual(["The thread opens in the panel.", []]);
    expect(described(wordsCase, WINDOWS.macbook)).toContain("1440×900");
    const tileHtml = cardTile(
      wordsCase,
      WINDOWS.macbook,
      { base: { image: "/media/b.png", sentence, tags }, head: { failed: "timeout" } },
      "card",
    );
    expect(tileHtml).toContain("Failed: timeout");
    expect(
      cardsPage(
        windowSections(new Map([[WINDOWS.macbook, [tileHtml]]])),
        { head: { directory: tmpDir, commit: "abcdef123456" } },
        "chromium",
      ),
    ).toContain("dev/ts/commands/_placement/cards.ts");
  });
});

describe("placement marks", () => {
  it("validates cases, crops tall holders, formats sentences, and writes a gallery", async () => {
    for (const c of MARK_CASES) expect(HOLDERS[c.holder]).toBeDefined();
    for (const layout of Object.keys(MARK_LAYOUTS) as ReadonlyArray<
      keyof typeof MARK_LAYOUTS
    >) {
      const onLayout = MARK_CASES.filter((c) => HOLDERS[c.holder]!.layout === layout);
      expect(markFixture(onLayout, layout)).toContain(`id="case-${onLayout[0]!.name}"`);
    }
    const shotPath = path.join(tmpDir, "shot.png");
    fs.writeFileSync(shotPath, FAKE_PNG);
    const rec: MarkRecord = {
      case: "column-paragraph",
      mark: "aim",
      arm: "head",
      spill: 14,
      shot: shotPath,
      holder: box(10, 10, 90, 400),
      reading: {
        box: box(20, 30, 80, 60),
        focused: null,
        flush: false,
        carrier: "p#column-paragraph",
        cut: { left: 2, right: 0, top: 0, bottom: 0 },
        over: { left: 0, right: 1, top: 0, bottom: 0 },
      },
    };
    expect(markSentence(rec)).toBe(
      "cut 2px at left; over its words 1px at right; the box round it scrolls 14px across",
    );
    expect(markSentence({ ...rec, reading: { ...rec.reading!, carrier: null } })).toBe(
      "no mark drawn",
    );
    expect(markSentence({ case: "x", mark: "aim", arm: "head", failed: "boom" })).toBe(
      "failed: boom",
    );
    const crop = cropBox([rec]);
    expect(crop[3] - crop[1]).toBeLessThanOrEqual(260);
    // Tall holder (10..600 -> framed 0..616) with marked box well below the top (300..330):
    // bottom uses original top + 120 (= 120), not reassigned top + 120 (= 384).
    expect(
      cropBox([
        {
          ...rec,
          holder: box(10, 10, 90, 600),
          reading: { ...rec.reading!, box: box(20, 300, 80, 330) },
        },
      ]),
    ).toEqual([0, 264, 106, 366]);
    const outDir = path.join(tmpDir, "marks-run"),
      reportDir = path.join(tmpDir, "marks-report");
    fs.mkdirSync(outDir, { recursive: true });
    const pagePath = await Effect.runPromise(
      writeMarksReport(
        [MARK_CASES[0]!],
        [rec],
        { head: { directory: tmpDir, commit: "123456789abc" } },
        "chromium",
        outDir,
        identityPng,
        reportDir,
      ),
    );
    const html = fs.readFileSync(pagePath, "utf8");
    expect(html).toContain("dev/ts/commands/_placement/marks.ts");
    expect(html).toContain("cut 2px at left");
  });
});

it("lists its commands from the launcher", () => {
  const { stdout } = spawnSync(LAUNCHER, ["placement", "--help"], { encoding: "utf8" });
  for (const name of ["cards", "marks", "pins"]) expect(stdout).toContain(name);
});
