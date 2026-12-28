/**
 * Grade an authored page by whether every widget it placed, in the page or in a
 * thread's markup, draws.
 *
 * It reads the executor's final `page check --render` on the saved page, which runs the
 * page and opens every thread whose messages carry markup (`server/render/readings.ts`,
 * `threadFindings`), and counts the findings that say a widget or the page's code failed
 * rather than how the page lays out. It passes when that check ran every browser gate it
 * asked for, `render check` among them, and reported no such failure.
 *
 * Its metadata also carries the same findings from each `page check` the author ran, so a
 * run tells whether a check said what failed, and the tags each part of the page placed,
 * so the failure rate per widget kind reads from `results.json`.
 */
import { Predicate } from "effect";
import { loggedFragment } from "../../../../../server/records/threads.ts";
import type { SourceDocument } from "../../../../../server/source/html.ts";
import {
  type Grade,
  grade,
  type GraderContext,
  savedDocument,
  savedEvents,
  savedPageDir,
} from "./saved-page.ts";

/** The findings that say something failed to run or draw: what the runtime posts as the
 *  page's `error` (a widget failing soft, an uncaught exception), a module that never
 *  upgraded, a render that threw, and a browser run that never reached a stage. */
const FAILED: ReadonlySet<unknown> = new Set([
  "browser-error",
  "console-error",
  "missing-upgrades",
  "not-ready",
  "page-exception",
  "page-report",
  "reading-overran",
  "thread-not-drawn",
]);
const FAILED_WIDGET = /<(lf-[a-z0-9-]+)[^>]*> failed/;

interface Finding {
  readonly code: string;
  readonly severity: unknown;
  readonly text: string;
}

export interface CheckReading {
  readonly status: number;
  readonly findings: ReadonlyArray<Finding>;
  readonly browser: unknown;
}

/** The one-line JSON document a `page check` printed, wherever its output holds one. An
 *  author may have reshaped it, as with `jq`, before the trace saw it, so it keeps only
 *  the findings that still have a code. */
export const checkReading = (output: string): CheckReading | null => {
  const start = output.indexOf('{"status"');
  if (start < 0) return null;
  let document: unknown;
  try {
    document = JSON.parse(output.slice(start).split("\n", 1)[0]!);
  } catch {
    return null;
  }
  if (!Predicate.isObject(document)) return null;
  const { status, findings, browser } = document as Record<string, unknown>;
  return {
    status: Number(status),
    findings: (Array.isArray(findings) ? findings : []).flatMap((finding: unknown) => {
      if (!Predicate.isObject(finding)) return [];
      const { code, severity, text, values } = finding as Record<string, unknown>;
      if (!Predicate.isString(code)) return [];
      return [
        {
          code,
          severity,
          text: Predicate.isString(text) && text ? text : JSON.stringify(values ?? {}),
        },
      ];
    }),
    browser,
  };
};

const failures = (reading: CheckReading | null) =>
  (reading?.findings ?? [])
    .filter(({ code }) => FAILED.has(code))
    .map(({ code, text }) => ({
      code,
      widget: FAILED_WIDGET.exec(text)?.[1] ?? null,
      text: text.slice(0, 600),
    }));

const said = (findings: ReadonlyArray<Pick<Finding, "code" | "text">>) =>
  findings.map(({ code, text }) => `${code}: ${text.slice(0, 160)}`);

/** Why the final render check gave no complete browser reading, or null when it did. */
const unrunBrowser = ({ status, findings, browser }: CheckReading): string | null => {
  const notes = said(findings);
  if (!Predicate.isObject(browser)) {
    const why =
      notes.join("; ") || (status === 0 ? "no browser reading" : `status ${status}`);
    return `unscored: render check did not run (${why})`;
  }
  const { asked, ran } = browser as Record<string, unknown>;
  if (!Array.isArray(asked) || !Array.isArray(ran) || asked.length === 0) {
    return `unscored: render check did not run (${["no browser gates asked", ...notes].join("; ")})`;
  }
  const missing = [...new Set([...asked, "render check"])].filter(
    (gate) => !ran.includes(gate),
  );
  return missing.length === 0
    ? null
    : `unscored: browser gate did not run (${[`missed ${missing.join(", ")}`, ...notes].join("; ")})`;
};

/** The widget tags a document places, those its quoted samples place included. */
const placedTags = (document: SourceDocument): ReadonlyArray<string> =>
  [
    ...new Set(
      [document, ...document.samples.map((sample) => sample.document)].flatMap((doc) =>
        doc.lfElements.map(({ tag }) => tag),
      ),
    ),
  ].sort();

export default async (_output: string, context: GraderContext): Promise<Grade> => {
  const { check_output, check_log = [] } = context.providerResponse.metadata;
  const final = checkReading(check_output?.render ?? "");
  if (final === null) {
    return grade(
      "draw_failures",
      false,
      "unscored: the final render check printed no reading",
      {},
    );
  }
  const session = check_log.flatMap(({ input, output }, call) => {
    if (output === undefined) return [];
    // A shell's `command`, or the arguments of Codex's `leaf` MCP tool.
    const command = String(input.command || (input.args ?? []).join(" "));
    const reading = checkReading(output);
    return [
      {
        call,
        render: command.includes("--render"),
        status: reading?.status ?? null,
        failures: failures(reading),
      },
    ];
  });
  const failed = failures(final);
  const problem =
    said(failed).join("; ") ||
    unrunBrowser(final) ||
    (final.status !== 0 && final.findings.length === 0
      ? `unscored: render check exited with status ${final.status} and no findings`
      : null);
  const page = savedPageDir(context);
  return grade("draw_failures", problem === null, problem ?? "every widget drew", {
    final: failed,
    final_browser: final.browser ?? null,
    session,
    placed: {
      page: placedTags(savedDocument(page)),
      messages: (await savedEvents(page)).flatMap((event) => {
        const fragment = loggedFragment(event);
        return fragment === null ? [] : [placedTags(fragment)];
      }),
    },
  });
};
