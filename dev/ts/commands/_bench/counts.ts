/**
 * Chromium's counts of the work a span of a page's life causes, for `leaf-dev bench`
 * (`openCounter`): V8 executed blocks, styled elements, style/layout passes, dirty
 * layout boxes, and each function's hottest block.
 */
import type * as Playwright from "playwright-core";
import { functionName, withTrace } from "./profile.ts";
import { FUNCTION_FLOOR } from "./report.ts";

// A function whose hottest block runs fewer times than this in a span is left out of
// the span's functions, keeping results to functions that might name a walk.
export const KEPT = Math.floor(FUNCTION_FLOOR / 3);

type CountResult = readonly [
  counts: Record<string, number>,
  hottest: Record<string, number>,
];

/**
 * Start V8 block coverage before `page` loads and return a counter for spans whose
 * scripts come from `origin`.
 */
export const openCounter = async (page: Playwright.Page, origin: string) => {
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

  return async (act: () => Promise<unknown>): Promise<CountResult> => {
    // Taking coverage resets its counts, so the span counts from here.
    await session.send("Profiler.takePreciseCoverage");
    const [, trace] = await withTrace(page, { categories: ["devtools.timeline"] }, act);
    const { result: scripts } = await session.send("Profiler.takePreciseCoverage");
    const counts = { blocks: 0, styles: 0, passes: 0, boxes: 0 };
    for (const { name, args } of trace) {
      if (name === "UpdateLayoutTree") {
        const styled = args?.elementCount ?? 0;
        counts.styles += styled;
        if (styled > 0) counts.passes += 1;
      } else if (name === "Layout" && args?.beginData !== undefined) {
        counts.boxes += args.beginData.dirtyObjects ?? 0;
        counts.passes += 1;
      }
    }
    const hottest: Record<string, number> = {};
    const pagePath = new URL(page.url()).pathname;
    for (const { url, functions } of scripts) {
      if (!url.startsWith(`${origin}/`)) continue;
      const inline = new URL(url).pathname === pagePath;
      for (const fn of functions) {
        let most = 0;
        for (const { count } of fn.ranges) {
          counts.blocks += count;
          most = Math.max(most, count);
        }
        if (most < KEPT) continue;
        const start = fn.ranges[0]!.startOffset;
        const key = inline
          ? functionName(fn.functionName, "inline", `@${start}`)
          : functionName(fn.functionName, url, await line(url, start));
        hottest[key] = (hottest[key] ?? 0) + most;
      }
    }
    return [counts, hottest];
  };
};
