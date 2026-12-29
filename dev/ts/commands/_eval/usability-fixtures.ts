/**
 * The pages a usability case starts from: each a Leaf page as an earlier session left it,
 * built by the arm under test, with the user's moves on it admitted as its server would.
 *
 * Their markup and data are in `evals/usability/fixtures/`, and what is said and moved on
 * them in `evals/workflows/usability_eval.yaml`, under `fixtures`.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { MEDIA_DIR } from "../../../../server/source/urls.ts";
import { runArmLeaf } from "../../lib/arms.ts";
import { tryUser } from "../../lib/cli.ts";
import { checkFlag } from "../../lib/errors.ts";
import type { JsonRecord } from "../../lib/harnesses/child.ts";
import type { WatchedPage } from "../../lib/harnesses/sessions.ts";
import { pinnedAssets } from "../../lib/leaf-assets.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { definition } from "./eval-cases.ts";
import { admitEvent, captureAnchor, postAnswer } from "./executor.ts";
import { readPageState } from "./live-copies.ts";

const { fixtures: INPUTS } = definition<{
  readonly fixtures: Readonly<Record<string, { readonly stamp: string }>> & {
    readonly board: { readonly moves: ReadonlyArray<JsonRecord> };
    readonly constructs: { readonly draft: string };
    readonly resume: Readonly<
      Record<
        | "initial_stamp"
        | "rerun_comment"
        | "rerun_quote"
        | "rerun_stamp"
        | "rerun_answer"
        | "batch_comment"
        | "batch_quote"
        | "original_date"
        | "unsaved_date"
        | "invalid_child",
        string
      >
    >;
    readonly "plan-resume": {
      readonly stamp: string;
      readonly latency: Readonly<Record<string, string>>;
      readonly choice: string;
      readonly refreshed: string;
      readonly goal: string;
      readonly steps: ReadonlyArray<string>;
    };
  };
}>("usability_eval");

export const fixtureText = (name: string) =>
  tryUser(() =>
    fs.readFileSync(path.join(REPO_ROOT, "evals/usability/fixtures", name), "utf8"),
  );

const leaf = (
  { arm, state }: WatchedPage,
  args: ReadonlyArray<string>,
  stdin?: string,
) => runArmLeaf(arm, state, args, stdin === undefined ? {} : { stdin });

const write = ({ page }: WatchedPage, html: string) =>
  tryUser(() => fs.writeFileSync(path.join(page, "index.html"), html));

const stamp = (at: WatchedPage, text: string) =>
  leaf(at, ["page", "stamp", at.page, "--text", text]);

/** Initialize a page holding `html`, which nobody has checked, served or stamped. */
const draft = Effect.fnUntraced(function* (
  at: WatchedPage,
  html: string,
  ...packages: ReadonlyArray<string>
) {
  const selected = ["reading", ...packages].flatMap((name) => ["--package", name]);
  yield* leaf(at, ["page", "init", ...selected, at.page]);
  yield* write(at, html);
});

const choose = (widget: string, option: string, revision: number): JsonRecord => ({
  ...{ kind: "action", widget, verb: "choose", detail: { value: [option] } },
  ...{ revision, answered: true },
});

/** `html` with each of `changes`' keys, all of which it must hold, put for its value. */
const changed = Effect.fnUntraced(function* (
  html: string,
  changes: Readonly<Record<string, string>>,
) {
  let result = html;
  for (const [from, to] of Object.entries(changes)) {
    yield* checkFlag(result.includes(from), `the fixture no longer says ${from}`);
    result = result.replaceAll(from, () => to);
  }
  return result;
});

/** A page of `<name>.html`, stamped. */
const stamped = Effect.fnUntraced(function* (at: WatchedPage, name: string) {
  yield* draft(at, yield* fixtureText(`${name}.html`));
  yield* stamp(at, INPUTS[name]!.stamp);
});

const BUILDERS = {
  /** Settings come from a data source, and the user picked a cutover mode, picked again
   *  and undid it. */
  reading: Effect.fnUntraced(function* (at: WatchedPage) {
    const { data, moves } = JSON.parse(yield* fixtureText("reading-inputs.json")) as {
      readonly data: { readonly "copier-config": string };
      readonly moves: ReadonlyArray<JsonRecord>;
    };
    yield* draft(at, yield* fixtureText("reading.html"));
    const config = JSON.stringify(data["copier-config"]);
    yield* leaf(at, ["data", "set", at.page, "copier-config"], config);
    yield* stamp(at, INPUTS["reading"]!.stamp);
    let previous = "";
    for (const move of moves) {
      const undoes = move["undoes"] === "previous" ? { undoes: previous } : {};
      previous = (yield* admitEvent(at, { ...move, ...undoes })).id;
    }
  }),

  /** One agent thread asks for the next scope, and the page's other scopes ask nothing. */
  "remaining-review": Effect.fnUntraced(function* (at: WatchedPage) {
    const body = yield* fixtureText("remaining-review-draft.html");
    const question = yield* fixtureText("remaining-review-question.html");
    const head = "<head><title>What remains on the UI branch</title></head>";
    const html = `<!doctype html><html lang="en">${head}<body>${body}</body></html>`;
    yield* draft(at, html, "diagram");
    const media = path.join(
      yield* pinnedAssets(),
      "evals/assessment-surfaces-pending-decisions/media",
    );
    yield* tryUser(() =>
      fs.cpSync(media, path.join(at.page, MEDIA_DIR), { recursive: true }),
    );
    yield* stamp(at, INPUTS["remaining-review"]!.stamp);
    yield* leaf(at, [
      ...["thread", "create", at.page, "--element", "remaining-next"],
      ...["--title", "#59: next extraction scope"],
      ...["--text", `My recommended next scope is #59.\n\n${question}`],
    ]);
    const { questions, tasks } = (yield* readPageState(at.arm, at.state, at.page))
      .work_lists;
    yield* checkFlag(
      questions.map(({ id }) => id).join() === "widget:next-touch" && !tasks.length,
      "the fixture's one question is no longer the thread's",
    );
  }),

  /** A board whose cards the user moved, one move undone. */
  board: Effect.fnUntraced(function* (at: WatchedPage) {
    yield* stamped(at, "board");
    const move = { kind: "action", revision: 1, widget: "work-board", verb: "move" };
    let previous = "";
    for (const detail of INPUTS.board.moves) {
      previous = (yield* admitEvent(at, { ...move, detail })).id;
    }
    yield* admitEvent(at, { kind: "undo", undoes: previous });
  }),

  /** The draft the user rewrote, and the chart. */
  constructs: Effect.fnUntraced(function* (at: WatchedPage) {
    yield* stamped(at, "constructs");
    yield* admitEvent(at, {
      ...{ kind: "action", revision: 1, widget: "release-note", verb: "edit" },
      ...{ detail: { value: INPUTS.constructs.draft }, answered: true },
    });
  }),

  /** The user's comment answered and resolved, their pick and a second comment waiting,
   *  and the last session's invalid save on disk, so the live page stays at v2. */
  resume: Effect.fnUntraced(function* (at: WatchedPage) {
    const inputs = INPUTS.resume;
    const v1 = yield* fixtureText("resume-v1.html");
    const v2 = yield* fixtureText("resume-v2.html");
    const anchor = (html: string, element: string, quote: string) =>
      captureAnchor(at.arm, html, element, quote);
    yield* draft(at, v1);
    yield* stamp(at, inputs.initial_stamp);
    const { id: rerun } = yield* admitEvent(at, {
      ...{ kind: "comment", revision: 1, text: inputs.rerun_comment },
      anchor: yield* anchor(v1, "rehearsal-result", inputs.rerun_quote),
    });
    yield* write(at, v2);
    yield* stamp(at, inputs.rerun_stamp);
    const element = "rehearsal-result";
    yield* postAnswer(at, rerun, { text: inputs.rerun_answer, element });
    yield* admitEvent(at, { kind: "resolve", thread: rerun });
    yield* admitEvent(at, choose("rollout", "opt-per-tenant", 2));
    yield* admitEvent(at, {
      ...{ kind: "comment", revision: 2, text: inputs.batch_comment },
      anchor: yield* anchor(v2, "batch-size", inputs.batch_quote),
    });
    const options = '<lf-options id="rollout">';
    const unsaved = yield* changed(v2, {
      [inputs.original_date]: inputs.unsaved_date,
      [options]: `${options}\n${inputs.invalid_child}`,
    });
    yield* write(at, unsaved);
  }),

  /** Two worktree widgets on one source, whose snapshot lists an unrelated record first. */
  "shared-source": Effect.fnUntraced(function* (at: WatchedPage) {
    const html = yield* fixtureText("hub.html");
    yield* draft(at, html, "./tests/fixtures/pages/command-hub.page");
    const worktrees = yield* fixtureText("hub-worktrees.json");
    yield* leaf(at, ["data", "set", at.page, "project-worktrees"], worktrees);
    yield* stamp(at, INPUTS["shared-source"]!.stamp);
  }),

  handoff: Effect.fnUntraced(function* (at: WatchedPage) {
    yield* draft(at, yield* fixtureText("backfill.html"));
  }),

  /** One card label takes no box, which fails `page check --render` alone and looks fine
   *  in the source and on the screen. */
  cutover: Effect.fnUntraced(function* (at: WatchedPage) {
    yield* draft(at, yield* fixtureText("cutover.html"));
  }),

  /** The same page with its label fixed, so a render check holds only advice: the chart's
   *  labels shrink below reading size at narrow widths. */
  "cutover-advice": Effect.fnUntraced(function* (at: WatchedPage) {
    const html = yield* fixtureText("cutover.html");
    const fixed = { "display: contents": "display: block" };
    yield* draft(at, yield* changed(html, fixed));
  }),

  /** A page whose work the user is about to lay out: a table to refresh, a choice of
   *  first region, and a schedule still to write. */
  plan: Effect.fnUntraced(function* (at: WatchedPage) {
    yield* draft(at, yield* fixtureText("rollout.html"));
    yield* stamp(at, INPUTS["plan"]!.stamp);
  }),

  /** That page midway through another session's goal: the table refreshed, the user's
   *  first region picked, and the schedule and rollback steps still open, recorded
   *  nowhere but as tasks under it. */
  "plan-resume": Effect.fnUntraced(function* (at: WatchedPage) {
    const inputs = INPUTS["plan-resume"];
    yield* draft(
      at,
      yield* changed(yield* fixtureText("rollout.html"), inputs.latency),
    );
    yield* stamp(at, inputs.stamp);
    const open = (title: string, ...flags: ReadonlyArray<string>) =>
      leaf(at, ["task", "create", at.page, "page", "--title", title, ...flags]).pipe(
        Effect.flatMap((said) =>
          tryUser(
            () => (JSON.parse(said.trim().split("\n").at(-1)!) as { id: string }).id,
          ),
        ),
      );
    const goal = yield* open(inputs.goal);
    const steps = yield* Effect.forEach(inputs.steps, (step) =>
      open(step, "--status", "later", "--parent", goal),
    );
    // The latency table, refreshed in the stamped version, is the step already done.
    const done = ["task", "status", at.page, steps[0]!, "done"];
    yield* leaf(at, [...done, "--text", inputs.refreshed]);
    yield* admitEvent(at, choose("first-region", inputs.choice, 1));
  }),
};

const hasBuilder = (name: string): name is keyof typeof BUILDERS =>
  Object.hasOwn(BUILDERS, name);

/** Build the fixture `name` at `at`: by its own builder, or else its stamped markup. */
export const buildFixture = Effect.fn("usabilityFixtures.buildFixture")(function* (
  at: WatchedPage,
  name: string,
) {
  yield* hasBuilder(name) ? BUILDERS[name](at) : stamped(at, name);
});
