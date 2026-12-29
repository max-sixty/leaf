/**
 * Shared Playwright JSON report types and spec walker (`leaf-dev suite flake`,
 * `leaf-dev suite profile`).
 */
import type {
  JSONReport,
  JSONReportSpec,
  JSONReportSuite,
  JSONReportTest,
} from "playwright/types/testReporter";

export type PlaywrightReport = Partial<JSONReport>;
export type PlaywrightTest = JSONReportTest;

/** Visit every spec in a Playwright JSON report with its title and nested describe lines. */
export const walkPlaywrightSpecs = (
  report: PlaywrightReport,
  visit: (
    spec: JSONReportSpec,
    title: string,
    suiteLines: ReadonlyArray<number>,
  ) => void,
): void => {
  const within = (
    suite: JSONReportSuite,
    titles: ReadonlyArray<string>,
    lines: ReadonlyArray<number>,
  ): void => {
    for (const spec of suite.specs ?? [])
      visit(spec, [...titles, spec.title].join(" › "), lines);
    for (const child of suite.suites ?? [])
      within(child, child.title ? [...titles, child.title] : titles, [
        ...lines,
        child.line ?? 0,
      ]);
  };
  for (const suite of report.suites ?? []) within(suite, [], []);
};
