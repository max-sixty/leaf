/**
 * `leaf-dev eval report` — render Promptfoo runs as one Leaf browser of scores, judgments
 * and outputs.
 *
 * Every native result stays visible, including single arms, unequal repetitions and failed
 * attempts. Copies of one result appear once, naming every run that holds them; a changed
 * grade is a result of its own. Requests, viewports and phases come from the retained
 * results, never today's catalog.
 *
 * A campaign author's review is Leaf markup, whose tabs come before one holding the browser
 * (`report-cite.ts`). Scores never infer a decision; only the review's question makes one.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { tryUser, userError } from "../../lib/cli.ts";
import { galleryPage } from "../../lib/gallery.ts";
import {
  citationsBySample,
  citedImages,
  composeReview,
  readReview,
} from "./report-cite.ts";
import {
  judgedPairs,
  readExplorations,
  readTasks,
  type Records,
  sortedBy,
} from "./report-data.ts";
import { markup, STYLE } from "./report-html.ts";
import { gatherEvidence, preparePage, undrawable } from "./report-io.ts";
import {
  judgePreferences,
  observations,
  scores,
  visualPairs,
} from "./report-overview.ts";
import { judgeImages, taskTab } from "./report-task.ts";

const UNREVIEWED = '<h1 id="title">Authoring comparisons</h1>';

/** Read the runs, and the review of them. */
const readRuns = (directories: ReadonlyArray<string>, source: string) => {
  const runs = directories.map((run) => fs.realpathSync(run));
  if (new Set(runs.map((run) => path.basename(run))).size < runs.length) {
    throw userError("Each run directory needs a distinct name to cite.");
  }
  const tasks = readTasks(runs);
  const samples = tasks.flatMap((task) => task.samples);
  const named = samples.flatMap((sample) =>
    sample.runs.map(
      (run) => [`${path.basename(run)}/${sample.sample}`, sample] as const,
    ),
  );
  const review = readReview(source, new Map(named));
  // The review owns the reader's sequence; the order runs came in carries no meaning.
  const cited = review.citations.flatMap(({ cited: what }) =>
    "outputs" in what ? what.outputs.map(({ sample }) => sample.subject) : [],
  );
  const records: Records = {
    runs,
    tasks: sortedBy(tasks, ({ subject, title }) => [
      cited.includes(subject) ? cited.indexOf(subject) : cited.length,
      title.toLowerCase(),
      subject,
    ]),
    pairs: judgedPairs(runs, tasks),
    explorations: readExplorations(runs),
  };
  return { records, review, samples };
};

/** Write `page`, a Leaf page of the samples in `runs`, creating it where it is absent, and
 *  return its `index.html`. Nothing is written until the runs and the review read. */
export const buildReport = Effect.fn("evalReport.buildReport")(function* (options: {
  readonly page: string;
  readonly runs: ReadonlyArray<string>;
  /** The HTTP URL serving `PAGE/evidence`. */
  readonly outputUrl?: string | undefined;
  /** The campaign's review, a file of Leaf markup. */
  readonly review?: string | undefined;
}) {
  const page = path.resolve(options.page);
  const { records, review, samples } = yield* tryUser(() =>
    readRuns(
      options.runs,
      options.review === undefined
        ? UNREVIEWED
        : fs.readFileSync(options.review, "utf8"),
    ),
  );
  yield* preparePage(page);
  const graded = samples.flatMap((s) => s.gradingResult?.componentResults ?? []);
  const observed = records.explorations.flatMap(
    ({ found }) => found?.observations ?? [],
  );
  const evidence = yield* gatherEvidence(page, options.outputUrl, samples, [
    ...citedImages(review),
    ...graded.flatMap(judgeImages),
    ...observed.flatMap((o) => o.evidence).filter((file) => undrawable(file) === null),
  ]);
  return yield* tryUser(() => {
    const cited = citationsBySample(review);
    const browser = markup`<lf-tabs id="report-views" data-width="available">
      ${judgePreferences(records, evidence)}
      ${visualPairs(records, evidence)}
      ${scores(records, evidence)}
      ${records.tasks.map((task) => taskTab(task, records, cited, evidence))}
      ${observations(records, evidence)}</lf-tabs>`;
    const index = path.join(page, "index.html");
    fs.writeFileSync(
      index,
      galleryPage(
        review.title,
        "Saved authored pages side by side, with their original review conditions, costs and judgments.",
        composeReview(review, browser, evidence),
        { head: `<style>${STYLE}</style>`, layout: "layout-workspace" },
      ),
    );
    return index;
  });
});

export const evalReportCommand = Command.make(
  "report",
  {
    page: Argument.Directory("page"),
    runs: Argument.Directory("runs", { mustExist: true }).pipe(
      Argument.variadic({ min: 1 }),
    ),
    outputUrl: Flag.String("output-url").pipe(
      Flag.optional,
      Flag.withDescription(
        "HTTP URL serving PAGE/evidence, for saved pages and traces.",
      ),
    ),
    review: Flag.File("review", { mustExist: true }).pipe(
      Flag.optional,
      Flag.withDescription(
        'Leaf markup of the campaign\'s review, with its saved outputs cited (evals/README.md, "Render a report").',
      ),
    ),
  },
  Effect.fn(function* ({ outputUrl, page, review, runs }) {
    const index = yield* buildReport({
      page,
      runs,
      outputUrl: Option.getOrUndefined(outputUrl),
      review: Option.getOrUndefined(review),
    });
    yield* Console.log(index);
    yield* Console.log(`Saved outputs: ${path.join(page, "evidence")}`);
  }),
).pipe(
  Command.withShortDescription("Render runs and their judgments as one Leaf page."),
  Command.withDescription(
    "Write PAGE, a Leaf page of the authored-task samples in RUNS.\n\n" +
      "RUNS are run directories, such as those under `.tmp/eval/`, including any `eval run --from` runs that judged their samples. PAGE is created when absent, and its `index.html` is rewritten otherwise. Serve it with `leaf server start PAGE`. Serve PAGE/evidence with a static server and pass its URL as --output-url to open saved pages and raw evidence from the report. Without that URL the report names the exported files but does not claim they are reachable.",
  ),
);
