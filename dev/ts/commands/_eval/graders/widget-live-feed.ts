/**
 * Grade the `lf-event-feed` that `evals/widget-live-feed-package/case.yaml` asks for by
 * opening the saved page in a browser. It passes where:
 *
 * 1. a local package declares it, with `"scrollable": "end"` there or `data-scrollable="end"` on
 *    the element;
 * 2. that package's CSS adapts to width with `@container`;
 * 3. its `<lf-age datetime="…">` elements draw relative ages;
 * 4. its scrolling box overflows and opens at the bottom;
 * 5. the page throws nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { Predicate } from "effect";
import { cssNodes, parseStylesheet } from "../../../../../server/source/css.ts";
import { rendered } from "../../../lib/browser.ts";
import { filesUnder, type GraderContext, localPackages } from "./saved-page.ts";
import { failed, gradeWidget, type LivePage, type Verdict } from "./widget-operate.ts";

const usesContainerQuery = (root: string): boolean =>
  filesUnder(root, ".css").some(
    (rel) =>
      !rel.split(path.sep).includes("vendor") &&
      cssNodes(parseStylesheet(fs.readFileSync(path.join(root, rel), "utf8"))).some(
        (node) => node.type === "at-rule" && node.lowerName === "container",
      ),
  );

const operate = async ({ view, directory }: LivePage): Promise<Verdict> => {
  await rendered(view);
  const feed = view.locator("lf-event-feed").first();
  if ((await feed.count()) === 0) return failed("no <lf-event-feed> element on page");

  const declaring = (await localPackages(directory)).filter(({ declarations }) =>
    Object.hasOwn(declarations, "lf-event-feed"),
  );
  const boundEnd = declaring.some(({ declarations }) => {
    const entry = declarations["lf-event-feed"];
    return Predicate.hasProperty(entry, "scrollable") && entry.scrollable === "end";
  });
  const containerQuery = declaring.some(({ root }) => usesContainerQuery(root));
  const ages = await feed
    .locator("lf-age")
    .evaluateAll(
      (nodes) =>
        nodes.filter(
          (age) => age.getAttribute("datetime") && age.shadowRoot?.textContent?.trim(),
        ).length,
    );
  const scroller = await feed.locator(":scope, *").evaluateAll((nodes) => {
    for (const node of nodes) {
      const { overflowY } = getComputedStyle(node);
      const { scrollTop, clientHeight, scrollHeight } = node;
      if (/^(auto|scroll)$/.test(overflowY) && scrollHeight > clientHeight + 4) {
        const tag = node.tagName.toLowerCase();
        return { tag, scrollTop, clientHeight, scrollHeight, overflowY };
      }
    }
    return null;
  });

  const problems: Array<string> = [];
  if (declaring.length === 0) {
    problems.push("no local package declares <lf-event-feed>");
  }
  if (!boundEnd && (await feed.getAttribute("data-scrollable")) !== "end") {
    problems.push(
      '<lf-event-feed> neither declares `"scrollable": "end"` in registry.json nor sets `data-scrollable="end"`',
    );
  }
  if (!containerQuery) {
    problems.push(
      "local package CSS has no `@container` rule for container-width adaptation",
    );
  }
  if (ages < 5) {
    problems.push(
      `expected at least 5 rendered \`<lf-age datetime=…>\` elements with relative text, found ${ages}`,
    );
  }
  if (scroller === null) {
    problems.push(
      "no overflowing scrolling container (`overflow-y: auto|scroll` with `scrollHeight > clientHeight`) found inside <lf-event-feed>",
    );
  } else {
    const { scrollTop, clientHeight, scrollHeight } = scroller;
    if (scrollTop <= 0 || scrollHeight - (scrollTop + clientHeight) > 32) {
      problems.push(
        `feed did not open at the bottom (scrollTop=${scrollTop}, clientHeight=${clientHeight}, scrollHeight=${scrollHeight})`,
      );
    }
  }
  return {
    pass: problems.length === 0,
    reason:
      problems.join("; ") ||
      `<lf-event-feed> opened at bottom with ${ages} live <lf-age> timestamps and @container styling`,
    details: {
      declared: declaring.length > 0,
      declared_bound_end: boundEnd,
      uses_container_query: containerQuery,
      age_count: ages,
      scroller,
    },
  };
};

export default (_output: string, context: GraderContext) =>
  gradeWidget(context, "widget_live_feed", operate);
