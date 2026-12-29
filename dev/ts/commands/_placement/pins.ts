/**
 * Seat comment pins on a catalogue of targets and show where each one stands.
 *
 *   dev/leaf-dev placement pins [--base[=REF]]
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Command } from "effect/cli";
import type * as Playwright from "playwright-core";
import { escapeHtml } from "../../../../server/source/html.ts";
import { type Arm, chooseArms, optionalBaseFlag as baseFlag } from "../../lib/arms.ts";
import {
  inPage,
  launchHeadlessShell,
  linuxFontEnv,
  loadPage,
  openTab,
  takeScreenshot,
} from "../../lib/browser.ts";
import { runDirectory, tryAsync } from "../../lib/cli.ts";
import type * as PinReadingMod from "../../../in_page/pin_reading.ts";
import { galleryPage, media, shot } from "../../lib/gallery.ts";
import {
  type CanvasRect,
  type ImageEditor,
  openImageEditor,
} from "../../lib/images.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { serveArmSource } from "../../lib/visits.ts";
import { frame } from "./harness.ts";
import {
  accepted,
  anchors,
  CASES,
  events,
  faults,
  PIN_VIEWPORTS,
  type PinCase,
  type PinFault,
  type PinReading,
  type PinViewport,
  source,
  unaccepted,
  VIEWPORTS,
} from "./pin-cases.ts";

const pinReading = inPage<typeof PinReadingMod>("dev/in_page/pin_reading.js");

const REPORT = path.join(REPO_ROOT, ".tmp", "pins", "report");
const SCALE = 2;
const BLUE = [40, 110, 230] as const;
const PAIRS =
  " Choose Pixels for changed pixels: red where the base drew something, such as a pin it has moved, and blue where this tree draws it. Slider shows the two images under a divider.";

interface PinCapture {
  readonly faults: ReadonlyArray<PinFault>;
  readonly unaccepted: ReadonlyArray<PinFault>;
  readonly reading: PinReading;
  readonly shotBytes: Uint8Array;
}
export interface PinArmResult {
  readonly commit: string;
  readonly cases: Readonly<Record<string, Readonly<Record<PinViewport, PinCapture>>>>;
}
export interface PinArmsResult {
  readonly base?: PinArmResult;
  readonly head: PinArmResult;
}

export const frameForPinCase = (readings: ReadonlyArray<PinReading>): CanvasRect => {
  const [l, t, r, b] = frame(
    readings.flatMap((rd) => [rd.box, ...rd.pins.flatMap((p) => p.entries)]),
    16,
    readings[0]!.width,
    readings[0]!.height,
  );
  return [Math.trunc(l), Math.trunc(t), Math.trunc(r), Math.trunc(b)];
};

const formatFaults = (item: PinCase, vp: PinViewport, found: ReadonlyArray<PinFault>) =>
  found.length === 0
    ? "none"
    : found
        .map(([k, t]) => `${k} (${t})${accepted(item, k, vp) ? " — accepted" : ""}`)
        .join(", ");

export const writePinsReport = Effect.fn(function* (
  arms: PinArmsResult,
  outDir: string,
  editPng: ImageEditor,
  reportDir: string = REPORT,
) {
  const mediaDir = path.join(reportDir, "media");
  fs.rmSync(mediaDir, { recursive: true, force: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const cropPin = (seen: PinCapture, rect: CanvasRect, outPath: string) =>
    editPng(seen.shotBytes, {
      marks: [{ color: BLUE, outlined: seen.reading.targets.flatMap((t) => t.parts) }],
      scale: SCALE,
      crop: rect,
    }).pipe(Effect.tap((bytes) => Effect.sync(() => fs.writeFileSync(outPath, bytes))));

  const head = arms.head.cases;
  const base = arms.base;
  const failing = CASES.filter((c) =>
    VIEWPORTS.some((vp) => head[c.name]![vp].unaccepted.length > 0),
  );
  const summary =
    failing.length === 0
      ? "<p>No case has a fault its <code>allow</code> does not accept.</p>"
      : `<p>Cases with a fault their <code>allow</code> does not accept:</p><ul>${failing.map((c) => `<li><a href="#${c.name}">${c.name}</a></li>`).join("")}</ul>`;

  const sections: Array<string> = [];
  for (const item of CASES) {
    const rows: Array<string> = [];
    for (const vp of VIEWPORTS) {
      const seen = head[item.name]![vp],
        before = base?.cases[item.name]?.[vp];
      const rect = frameForPinCase(
        before ? [seen.reading, before.reading] : [seen.reading],
      );
      const stem = path.join(outDir, `${item.name}-${vp}`);
      const afterBytes = yield* cropPin(seen, rect, `${stem}.head.png`);
      let line = `<p><strong>${vp}</strong>: faults ${formatFaults(item, vp, seen.faults)}`;
      let beforeImage: string | null = null;
      if (before) {
        line += `; on the base, ${formatFaults(item, vp, before.faults)}`;
        beforeImage = media(mediaDir, yield* cropPin(before, rect, `${stem}.base.png`));
      }
      rows.push(
        `${line}</p>\n${shot(`${item.name}-${vp}-shot`, `the ${item.name} case at ${vp} width`, beforeImage, media(mediaDir, afterBytes))}`,
      );
    }
    sections.push(
      `<section id="${item.name}">\n<h2>${item.name}</h2>\n<p>${escapeHtml(item.says)}</p>\n` +
        (item.why ? `<p>Accepted: ${escapeHtml(item.why)}</p>\n` : "") +
        `${rows.join("\n")}\n</section>`,
    );
  }

  const pagePath = path.join(reportDir, "pins.html");
  fs.writeFileSync(
    pagePath,
    galleryPage(
      "Pin cases",
      "Where Leaf seats a comment's pin on each of a catalogue of targets.",
      `<header id="intro">\n<h1>Pin cases</h1>\n<p>${CASES.length} cases on this working tree` +
        `${base ? ` against the base, ${base.commit.slice(0, 10)}` : ""}, at ` +
        `${VIEWPORTS.map((v) => `${v} (${PIN_VIEWPORTS[v].size[0]}px)`).join(" and ")}. Targets are outlined in blue.${base ? PAIRS : ""}</p>\n` +
        `<p>These are few, and not chosen to flatter the placement: they are the shapes that came to mind for a pin to sit on. Where a page shows a placement that looks wrong, add its shape here as a case.</p>\n` +
        `${summary}\n</header>\n${sections.join("\n")}`,
    ),
    "utf8",
  );
  return pagePath;
});

const captureArm = Effect.fn(function* (
  browser: Playwright.Browser,
  armName: "base" | "head",
  arm: Arm,
  fixturePath: string,
  scratch: string,
  outDir: string,
) {
  const armOut = path.join(outDir, armName);
  fs.mkdirSync(armOut, { recursive: true });
  const served = yield* serveArmSource(
    arm.directory,
    fixturePath,
    path.join(scratch, armName),
  );
  for (const ev of events())
    yield* tryAsync(() =>
      served.client.post({
        kind: ev.kind,
        revision: ev.revision,
        text: ev.text,
        anchor: ev.anchor,
      }),
    );

  const cases: Record<string, Record<PinViewport, PinCapture>> = Object.fromEntries(
    CASES.map((c) => [c.name, {} as Record<PinViewport, PinCapture>]),
  );
  for (const vp of VIEWPORTS) {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const page = yield* openTab(browser, PIN_VIEWPORTS[vp], {
          scale: SCALE,
        });
        yield* tryAsync(async () => {
          await loadPage(page, served.address);
          for (const item of CASES) {
            const reading: PinReading = await pinReading.call(
              "read",
              page,
              anchors(item),
            );
            const shotBytes = await takeScreenshot(page);
            fs.writeFileSync(
              path.join(armOut, `${item.name}-${vp}-full.png`),
              shotBytes,
            );
            cases[item.name]![vp] = {
              faults: faults(reading),
              unaccepted: unaccepted(item, reading, vp),
              reading,
              shotBytes,
            };
          }
        });
      }),
    );
  }
  return { commit: arm.commit, cases } satisfies PinArmResult;
}, Effect.scoped);

export const pinsCommand = Command.make(
  "pins",
  { base: baseFlag },
  Effect.fn(function* ({ base }) {
    const fontEnv = yield* linuxFontEnv;
    const { outDir, scratch } = yield* runDirectory(REPO_ROOT, "pins");
    const arms = yield* chooseArms(Option.getOrUndefined(base), scratch);
    const browser = yield* launchHeadlessShell({ env: fontEnv });
    const { edit: editPng } = yield* openImageEditor(browser);
    const fixturePath = path.join(scratch, "cases.html");
    fs.writeFileSync(fixturePath, source(), "utf8");
    const baseResult = arms.base
      ? yield* captureArm(browser, "base", arms.base, fixturePath, scratch, outDir)
      : undefined;
    const headResult = yield* captureArm(
      browser,
      "head",
      arms.head,
      fixturePath,
      scratch,
      outDir,
    );
    const pagePath = yield* writePinsReport(
      baseResult ? { base: baseResult, head: headResult } : { head: headResult },
      outDir,
      editPng,
    );
    yield* Console.log(pagePath);
    yield* Console.log(`dev/leaf-dev preview --source ${pagePath} --slot pins --user`);
  }, Effect.scoped),
).pipe(
  Command.withShortDescription(
    "Seat every pin case on this working tree, and write a Leaf page of crops.",
  ),
  Command.withDescription(
    "Seat comment pins on a catalogue of targets and write a Leaf page of crops at .tmp/pins/report/pins.html, optionally compared against --base[=REF].",
  ),
);
