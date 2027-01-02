/**
 * Settled-page probe readings, responsive width sweep, fault-run aggregation,
 * arrangement breakpoint detection, shrunk-label advice, SVG contrast advice, and
 * preview-shift advice.
 */
import { Clock, Duration, Effect, Predicate } from "effect";
import type * as Playwright from "playwright-core";
import { fieldValues, isQuiet } from "../../browser/runtime/shared/question";
import { sortJsonValue } from "../platform/util";
import { unreadyFinding, withHoldingPresses } from "./console";
import {
  dedupeFindings,
  hasFinding,
  makeFinding,
  readProbeFinding,
  type RenderFinding,
} from "./findings";
import {
  evaluateProbe,
  oneFrame,
  rendered,
  startNearWork,
  tryPlaywright,
  waitForProbe,
} from "./probes";

/** Responsive sweep widths: 360px to 1920px in 40px steps. */
export const SWEEP_WIDTHS: ReadonlyArray<number> = Array.from(
  { length: (1920 - 360) / 40 + 1 },
  (_, index) => 360 + index * 40,
);

/** Many times what the sweep takes a page that draws promptly. */
const SWEEP_LIMIT = Duration.minutes(1);

/** Maximum distinct change groups named in one arrangement screen's description. */
const MAX_ARRANGEMENT_CHANGES = 3;

export type ArrangementChange = readonly [
  width: number,
  selector: string,
  summary: string,
];

export interface GeometryReading {
  readonly overflow: number;
  /** Whether the page shows any control of Leaf's floating panel. */
  readonly controls: boolean;
  readonly widest?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  readonly misplaced: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly contained: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly clipped: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly covered: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly arrangement?:
    | ReadonlyArray<{
        readonly path: string;
        readonly at: string;
        readonly rows: string;
      }>
    | undefined;
  readonly labels?:
    | {
        readonly threshold_px: number;
        readonly drawings: ReadonlyArray<Readonly<Record<string, unknown>>>;
      }
    | undefined;
}

export interface PageReadingContext {
  readonly page: Playwright.Page;
  readonly errors: ReadonlyArray<RenderFinding>;
  readonly registry: Readonly<Record<string, unknown>>;
  readonly replayed: boolean;
  readonly unsettled: ReadonlyArray<RenderFinding>;
}

/** Element declarations in a registry (every entry whose key does not start with `$`). */
export const elementDeclarations = (
  registry: Readonly<Record<string, unknown>>,
): Record<string, Readonly<Record<string, unknown>>> => {
  const out: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const [key, value] of Object.entries(registry)) {
    if (!key.startsWith("$") && Predicate.isObject(value)) {
      out[key] = value;
    }
  }
  return out;
};

/** The widgets whose content is the page's own markup or members. */
export const openWidgets = (
  registry: Readonly<Record<string, unknown>>,
): Array<string> => {
  const tags: Array<string> = [];
  for (const [tag, entry] of Object.entries(elementDeclarations(registry))) {
    const content = entry["content"];
    if (content === "markup" || content === "members") {
      tags.push(tag);
    }
  }
  return tags;
};

const canonicalJson = (value: unknown): string => JSON.stringify(sortJsonValue(value));

const keyedRecords = (
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Map<string, RenderFinding> => {
  const out = new Map<string, RenderFinding>();
  for (const record of records) {
    const code = typeof record["code"] === "string" ? record["code"] : "";
    const key = `${canonicalJson(record["place"])}\0${code}`;
    out.set(key, readProbeFinding(record, { dropKeys: ["place"] }));
  }
  return out;
};

const overflowFaults = (
  overflow: number,
  misplaced: ReadonlyArray<Readonly<Record<string, unknown>>>,
  widest: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined,
): Map<string, RenderFinding> => {
  const out = new Map<string, RenderFinding>();
  if (widest !== undefined && widest !== null) {
    const values: Record<string, unknown> = {
      past: overflow,
      ...(widest.length > 0 ? { widest } : {}),
    };
    out.set("the window\0page-scrolls", makeFinding("page-scrolls", { values }));
  }
  for (const [key, finding] of keyedRecords(misplaced)) {
    out.set(key, finding);
  }
  return out;
};

interface SweepRun {
  readonly widths: Array<number>;
  finding: RenderFinding;
}

/** How many pixels a finding says something is out by, or 0 where it gives no size. */
const pixelsOut = ({ values }: RenderFinding): number =>
  Math.max(
    0,
    ...["past", "lost", "across", "down"]
      .map((key) => values?.[key])
      .filter((value) => typeof value === "number"),
  );

/** Group each fault into unbroken width runs. A run gives the largest size the fault
 *  reached in it, which can be at either end: a page too wide for a phone is worst at its
 *  narrowest, and a block placed from a wide column's start at its widest. */
const aggregateSwept = <Sample>(
  readings: ReadonlyArray<readonly [number, Sample]>,
  extractFaults: (sample: Sample) => Map<string, RenderFinding>,
): Array<RenderFinding> => {
  const runs: Array<SweepRun> = [];
  const latest = new Map<string, { step: number; run: SweepRun }>();

  for (let step = 0; step < readings.length; step++) {
    const [width, sample] = readings[step]!;
    for (const [key, finding] of extractFaults(sample)) {
      const prev = latest.get(key);
      if (prev !== undefined && prev.step === step - 1) {
        prev.run.widths.push(width);
        if (pixelsOut(finding) >= pixelsOut(prev.run.finding))
          prev.run.finding = finding;
        latest.set(key, { step, run: prev.run });
      } else {
        const run: SweepRun = { widths: [width], finding };
        runs.push(run);
        latest.set(key, { step, run });
      }
    }
  }

  return runs.map((run) => ({
    ...run.finding,
    widths: [Math.min(...run.widths), Math.max(...run.widths)] as const,
  }));
};

/**
 * Sideways overflow, misplaced boxes, clipped content, clipped controls, and
 * covered words across geometry samples, grouped into unbroken width runs
 * widest-first.
 */
export const sweptFaults = (
  samples: ReadonlyArray<readonly [number, GeometryReading]>,
): Array<RenderFinding> => {
  const extractOne = (reading: GeometryReading): Map<string, RenderFinding> => {
    const out = overflowFaults(reading.overflow, reading.misplaced, reading.widest);
    if (!reading.controls) out.set("controls", makeFinding("controls-hidden"));
    for (const [k, v] of keyedRecords(reading.contained)) out.set(k, v);
    for (const [k, v] of keyedRecords(reading.clipped)) out.set(k, v);
    for (const [k, v] of keyedRecords(reading.covered)) out.set(k, v);
    return out;
  };

  const atAny = (readingsAtWidth: ReadonlyArray<GeometryReading>) => {
    // The first sample wins on key collision.
    let found = new Map<string, RenderFinding>();
    for (const reading of readingsAtWidth) {
      const merged = extractOne(reading);
      for (const [k, v] of found) {
        merged.set(k, v);
      }
      found = merged;
    }
    return found;
  };

  const byWidth = new Map<number, Array<GeometryReading>>();
  for (const [width, reading] of samples) {
    let list = byWidth.get(width);
    if (list === undefined) {
      list = [];
      byWidth.set(width, list);
    }
    list.push(reading);
  }
  const ordered = [...byWidth.entries()].sort(([a], [b]) => b - a);
  return aggregateSwept(ordered, atAny);
};

/** Advice naming each drawing whose fit shrinks labels below readable size. */
export const shrunkLabelAdvice = (
  readings: ReadonlyArray<readonly [number, GeometryReading]>,
): Array<RenderFinding> =>
  aggregateSwept(
    readings.map(([width, reading]) => [width, [width, reading] as const] as const),
    ([width, reading]) => {
      const out = new Map<string, RenderFinding>();
      const labels = reading.labels;
      if (labels === undefined) return out;
      const threshold = labels.threshold_px;
      for (const drawing of labels.drawings) {
        const key = `${canonicalJson(drawing["place"])}\0shrunk-labels`;
        const at = typeof drawing["at"] === "string" ? drawing["at"] : "";
        out.set(
          key,
          makeFinding("shrunk-labels", {
            at,
            values: {
              threshold,
              labels: drawing["labels"],
              width,
              words: drawing["words"],
              drawn: drawing["drawn"],
              set: drawing["set"],
            },
          }),
        );
      }
      return out;
    },
  );

const boxKind = (at: string): string => at.replace(/ id=[^>]+/g, "");

/**
 * Detect responsive flex/grid arrangement breakpoints widest-first, collapsing
 * repeated sibling transitions.
 */
export const arrangementChanges = (
  readings: ReadonlyArray<readonly [number, GeometryReading]>,
): Array<ArrangementChange> => {
  const changes: Array<ArrangementChange> = [];
  for (let i = 0; i + 1 < readings.length; i++) {
    const [high, above] = readings[i]!;
    const [, below] = readings[i + 1]!;
    const wideList = above.arrangement ?? [];
    const narrowList = below.arrangement ?? [];
    const wide = new Map(wideList.map((box) => [box.path, box]));
    const narrow = new Map(narrowList.map((box) => [box.path, box.rows]));
    const moved = wideList
      .filter((box) => narrow.get(box.path) !== box.rows)
      .map((box) => box.path);
    if (moved.length === 0) continue;

    const groups = new Map<
      string,
      { readonly before: string; readonly after: string; readonly ats: Array<string> }
    >();
    for (const boxPath of moved) {
      const box = wide.get(boxPath)!;
      const before = box.rows;
      const after = narrow.get(boxPath) ?? "unarranged";
      const key = `${boxKind(box.at)}\0${before}\0${after}`;
      let group = groups.get(key);
      if (group === undefined) {
        group = { before, after, ats: [] };
        groups.set(key, group);
      }
      group.ats.push(box.at);
    }
    const items = [...groups.values()];
    const parts = items
      .slice(0, MAX_ARRANGEMENT_CHANGES)
      .map(
        ({ before, after, ats }) =>
          `${ats[0]} ${before} → ${after}${ats.length > 1 ? ` (×${ats.length})` : ""}`,
      );
    if (items.length > MAX_ARRANGEMENT_CHANGES) {
      const extra = items
        .slice(MAX_ARRANGEMENT_CHANGES)
        .reduce((sum, group) => sum + group.ats.length, 0);
      parts.push(`and ${extra} more`);
    }
    changes.push([high, moved[0]!, parts.join("; ")]);
  }
  return changes;
};

// --- Effectful page readings ---

export const finishAtTop = (page: Playwright.Page) =>
  Effect.gen(function* () {
    const acted = yield* evaluateProbe<boolean>(page, "finishAtTop");
    if (acted) {
      yield* rendered(page);
    }
  });

export const settleAt = (page: Playwright.Page, width: number, height: number) =>
  Effect.gen(function* () {
    yield* tryPlaywright(() => page.setViewportSize({ width, height }));
    yield* rendered(page);
    yield* finishAtTop(page);
  });

/** Read the page at each of `widths`, stopping at the first that ends past `limit`. */
export const sweep = (
  page: Playwright.Page,
  widths: ReadonlyArray<number>,
  openTags: ReadonlyArray<string>,
  limit: Duration.Duration = SWEEP_LIMIT,
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const size = page.viewportSize();
    const height = size?.height ?? 720;
    const readings: Array<readonly [number, GeometryReading]> = [];
    for (const width of widths) {
      yield* settleAt(page, width, height);
      const reading = yield* evaluateProbe<GeometryReading>(
        page,
        "geometryReading",
        openTags,
      );
      readings.push([width, reading]);
      const took = (yield* Clock.currentTimeMillis) - started;
      if (took > Duration.toMillis(limit) && readings.length < widths.length) {
        const slow = makeFinding("slow-resize", {
          values: {
            seconds: took / 1000 / readings.length,
            read: readings.length,
            of: widths.length,
            width,
          },
        });
        return { readings, slow: [slow] };
      }
    }
    return { readings, slow: [] };
  });

const widgetFindingsOnPage = (context: PageReadingContext) =>
  Effect.gen(function* () {
    const { page } = context;
    const invalidPaints = yield* evaluateProbe<
      ReadonlyArray<Readonly<Record<string, unknown>>>
    >(page, "invalidPaints");
    const unreachable = yield* evaluateProbe<
      ReadonlyArray<Readonly<Record<string, unknown>>>
    >(page, "unreachableWords");
    let relative: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
    if (context.replayed) {
      yield* evaluateProbe(page, "replayStates");
      yield* waitForProbe(page, "replayDrawn");
      relative = yield* evaluateProbe<ReadonlyArray<Readonly<Record<string, unknown>>>>(
        page,
        "relativeReplays",
      );
    }
    yield* oneFrame(page);
    return [
      ...invalidPaints.map((r) => readProbeFinding(r)),
      ...unreachable.map((r) => readProbeFinding(r)),
      ...relative.map((r) => readProbeFinding(r)),
    ];
  });

export const pageFindings = (context: PageReadingContext) =>
  Effect.gen(function* () {
    const { page } = context;
    const unmarkable = yield* evaluateProbe<
      ReadonlyArray<Readonly<Record<string, unknown>>>
    >(page, "unmarkableElements");
    const widgets = yield* widgetFindingsOnPage(context);
    const deadLabels = yield* evaluateProbe<
      ReadonlyArray<Readonly<Record<string, unknown>>>
    >(page, "deadLabels");
    return [
      ...context.errors,
      ...widgets,
      ...unmarkable.map((r) => readProbeFinding(r)),
      ...deadLabels.map((r) => readProbeFinding(r)),
      ...context.unsettled,
    ];
  });

export const threadFindings = (
  context: PageReadingContext,
  known: ReadonlyArray<RenderFinding>,
) =>
  Effect.gen(function* () {
    const { page } = context;
    const added: Array<RenderFinding> = [];

    const threads = yield* evaluateProbe<ReadonlyArray<string>>(
      page,
      "threadsHoldingMarkup",
    );
    for (const thread of threads) {
      yield* evaluateProbe(page, "openThreadToCheck", thread);
      yield* waitForProbe(page, "threadOpening", [thread]);
      const answer = yield* evaluateProbe<Readonly<Record<string, unknown>>>(
        page,
        "threadOpening",
        thread,
      );
      if (!answer["shown"]) {
        const error =
          typeof answer["error"] === "string" ? answer["error"] : "nothing drew it";
        added.push(makeFinding("thread-not-drawn", { values: { thread, error } }));
        continue;
      }
      yield* rendered(page);
      const nearResult = yield* startNearWork(page, undefined, {
        fixedServer: true,
      }).pipe(Effect.result);
      if (nearResult._tag === "Failure") {
        if (nearResult.failure._tag === "PageNotReadyError") {
          added.push(unreadyFinding(nearResult.failure));
          continue;
        }
        return yield* Effect.fail(nearResult.failure);
      }
      yield* waitForProbe(page, "pageSettled");
      added.push(...(yield* widgetFindingsOnPage(context)));
    }
    return dedupeFindings(added).filter((f) => !hasFinding(known, f));
  });

export const previewShiftAdvice = (
  page: Playwright.Page,
  registry: Readonly<Record<string, unknown>> = {},
) =>
  Effect.gen(function* () {
    const tuningTags = Object.entries(elementDeclarations(registry))
      .filter(([, decl]) => {
        const { question, verbs } = decl as {
          readonly question?: string;
          readonly verbs?: Readonly<
            Record<string, { readonly detail?: unknown; readonly task?: unknown }>
          >;
        };
        // The settings a widget keeps of the fields its page's author wrote in it.
        return Object.entries(verbs ?? {}).some(
          ([verb, { detail }]) =>
            isQuiet({ question, verbs }, verb) && fieldValues(detail) !== undefined,
        );
      })
      .map(([tag]) => tag)
      .sort();

    yield* evaluateProbe(page, "previewShiftStart", tuningTags);
    const worstByBar = new Map<string, Readonly<Record<string, unknown>>>();

    yield* withHoldingPresses(
      page,
      Effect.gen(function* () {
        while (yield* evaluateProbe<boolean>(page, "previewShiftNext")) {
          yield* rendered(page);
          const result = yield* evaluateProbe<Readonly<Record<string, unknown>> | null>(
            page,
            "previewShiftMeasure",
          );
          if (!Predicate.isObject(result)) continue;
          const barAt = typeof result["at"] === "string" ? result["at"] : "";
          const shift = result["shift"];
          if (!Predicate.isObject(shift)) continue;
          const px = typeof shift["px"] === "number" ? shift["px"] : 0;
          const prev = worstByBar.get(barAt);
          const prevPx =
            prev !== undefined && typeof prev["px"] === "number" ? prev["px"] : -1;
          if (prev === undefined || px > prevPx) {
            worstByBar.set(barAt, shift);
          }
        }
      }),
    );

    return [...worstByBar.entries()].map(([barAt, shift]) =>
      makeFinding("preview-shift", { at: barAt, values: shift }),
    );
  });

const colorSchemesFn = (): ReadonlyArray<string> => {
  const g = globalThis as unknown as {
    readonly document: { readonly documentElement: unknown };
    getComputedStyle(element: unknown): { readonly colorScheme: string };
  };
  return g.getComputedStyle(g.document.documentElement).colorScheme.split(/\s+/);
};

/**
 * Run `read` in the opposite color scheme when the page declares both `light` and
 * `dark`, then restore `scheme`. Returns `undefined` on a single-scheme page.
 */
export const inOtherScheme = <A, E, R>(
  page: Playwright.Page,
  scheme: "light" | "dark",
  read: (other: "light" | "dark") => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const schemes = yield* tryPlaywright(() => page.evaluate(colorSchemesFn));
    if (!schemes.includes("light") || !schemes.includes("dark")) return undefined;
    const other: "light" | "dark" = scheme === "light" ? "dark" : "light";
    yield* tryPlaywright(() => page.emulateMedia({ colorScheme: other }));
    yield* rendered(page);
    yield* finishAtTop(page);
    const result = yield* read(other);
    yield* tryPlaywright(() => page.emulateMedia({ colorScheme: scheme }));
    yield* rendered(page);
    yield* finishAtTop(page);
    return result;
  });

interface ContrastReadingPayload {
  readonly labelled: boolean;
  readonly drawings: ReadonlyArray<
    Readonly<Record<string, unknown>> & { readonly at: string }
  >;
}

/**
 * Advice naming each SVG drawing with labels below readable contrast, checked in the
 * active color scheme and (when the page draws SVG labels and supports both schemes) in
 * the alternate scheme as well.
 */
export const contrastAdvice = (page: Playwright.Page, scheme: "light" | "dark") =>
  Effect.gen(function* () {
    const toFindings = (
      drawings: ContrastReadingPayload["drawings"],
      inScheme: "light" | "dark",
    ) =>
      drawings.map(({ at, ...values }) =>
        makeFinding("low-contrast", { at, values: { ...values, scheme: inScheme } }),
      );
    const first = yield* evaluateProbe<ContrastReadingPayload>(page, "lowContrastSvg");
    const findings = toFindings(first.drawings, scheme);
    if (first.labelled) {
      const second = yield* inOtherScheme(page, scheme, (other) =>
        evaluateProbe<ContrastReadingPayload>(page, "lowContrastSvg").pipe(
          Effect.map((reading) => toFindings(reading.drawings, other)),
        ),
      );
      if (second !== undefined) findings.push(...second);
    }
    return findings;
  });
