/**
 * Chromium's counts of the work a span of a page's life causes, for `leaf-dev bench`
 * (`openCounter`): V8 executed blocks, styled elements, style/layout passes, dirty
 * layout boxes, and each function's hottest block.
 */
import type * as Playwright from "playwright-core";
import { functionName } from "./profile.ts";
import { FUNCTION_FLOOR } from "./report.ts";

// A function whose hottest block runs fewer times than this in a span is left out of
// the span's functions, keeping results to functions that might name a walk.
export const KEPT = Math.floor(FUNCTION_FLOOR / 3);

type CountResult = readonly [
  counts: Record<string, number>,
  hottest: Record<string, number>,
];

interface RenderTraceEvent {
  readonly name?: string;
  readonly args?: {
    readonly elementCount?: number;
    readonly beginData?: { readonly dirtyObjects?: number };
  };
}

const renderPasses = async (
  page: Playwright.Page,
  act: () => Promise<unknown>,
): Promise<Array<readonly ["style" | "layout", number]>> => {
  const browser = page.context().browser()!;
  await browser.startTracing(page, { categories: ["devtools.timeline"] });
  let traceBuf: Buffer;
  try {
    await act();
  } finally {
    traceBuf = await browser.stopTracing();
  }
  const trace = (
    JSON.parse(traceBuf.toString("utf8")) as {
      readonly traceEvents: ReadonlyArray<RenderTraceEvent>;
    }
  ).traceEvents;
  const passes: Array<readonly ["style" | "layout", number]> = [];
  for (const event of trace) {
    if (event.name === "UpdateLayoutTree") {
      passes.push(["style", event.args?.elementCount ?? 0]);
    } else if (event.name === "Layout" && event.args?.beginData !== undefined) {
      passes.push(["layout", event.args.beginData.dirtyObjects ?? 0]);
    }
  }
  return passes;
};

interface CoverageScript {
  readonly url: string;
  readonly functions: ReadonlyArray<{
    readonly functionName: string;
    readonly ranges: ReadonlyArray<{
      readonly startOffset: number;
      readonly endOffset: number;
      readonly count: number;
    }>;
  }>;
}

export interface PageCounter {
  readonly counted: (act: () => Promise<unknown>) => Promise<CountResult>;
  readonly close: () => Promise<void>;
}

/**
 * Start V8 block coverage before `page` loads and return a counter for spans whose
 * scripts come from `origin`.
 */
export const openCounter = async (
  page: Playwright.Page,
  origin: string,
): Promise<PageCounter> => {
  const session = await page.context().newCDPSession(page);
  await session.send("Profiler.enable");
  await session.send("Profiler.startPreciseCoverage", {
    callCount: true,
    detailed: true,
  });
  const sources = new Map<string, string>();

  const line = async (url: string, offset: number): Promise<number> => {
    const text = sources.get(url) ?? (await (await page.request.get(url)).text());
    sources.set(url, text);
    return text.slice(0, offset).split("\n").length;
  };

  const counted = async (act: () => Promise<unknown>): Promise<CountResult> => {
    // Taking coverage resets its counts, so the span counts from here.
    await session.send("Profiler.takePreciseCoverage");
    const passes = await renderPasses(page, act);
    const { result: scripts } = (await session.send(
      "Profiler.takePreciseCoverage",
    )) as {
      readonly result: ReadonlyArray<CoverageScript>;
    };
    const counts: Record<string, number> = {
      blocks: 0,
      styles: 0,
      passes: 0,
      boxes: 0,
    };
    for (const [kind, n] of passes) {
      if (kind === "style") counts["styles"]! += n;
      else counts["boxes"]! += n;
      if (kind === "layout" || n > 0) counts["passes"]! += 1;
    }
    const hottest: Record<string, number> = {};
    const pagePath = new URL(page.url()).pathname;
    for (const script of scripts) {
      const url = script.url;
      if (!url.startsWith(`${origin}/`)) continue;
      for (const fn of script.functions) {
        let most = 0;
        for (const range of fn.ranges) {
          counts["blocks"]! += range.count;
          if (range.count > most) most = range.count;
        }
        if (most >= KEPT && fn.ranges.length > 0) {
          const start = fn.ranges[0]!.startOffset;
          const isInline = new URL(url).pathname === pagePath;
          const where = isInline ? "inline" : url;
          const at: string | number = isInline ? `@${start}` : await line(url, start);
          const key = functionName(fn.functionName, where, at);
          hottest[key] = (hottest[key] ?? 0) + most;
        }
      }
    }
    return [counts, hottest];
  };

  return {
    counted,
    close: async () => {
      await session.detach().catch(() => undefined);
    },
  };
};
