/**
 * Short cases that author one page with native tools.
 *
 * Each call owns a scratch workspace, credential home, temporary directory and Leaf
 * state. The author initializes the page with the arm's launcher, as in a real authoring
 * run, or revises the `reading` page a case seeds (`metadata.seed`). Either way, the
 * packages the finished page selects, its theme among them, are the author's choice, and
 * a case can score them. The agent may edit, run commands and check rendering; this
 * executor then checks the final page itself, plain and with `--render`, without
 * repairing it. The plain HTML control gets the same request with no Leaf in reach,
 * writes `index.html` itself, and is captured and judged from a static server.
 *
 * Authors' render checks follow the viewed window as in normal use, and the executor's
 * keep the fixed one. Captures use the run's viewports, which the author is told nothing
 * of, since a person asking for a page doesn't say what size it will be judged at: a
 * request that turns on a window says so itself.
 *
 * The page, prompt, native trace and both checks' output stay in the sample's evidence
 * directory, whether or not the sample finished. The shared authoring prompt lives in
 * `evals/workflows/authoring_eval.yaml`.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { RENDER_VIEWPORT_VAR } from "../../../../server/pages/page-check.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../../server/platform/env.ts";
import { mediaName } from "../../../../server/serving/media.ts";
import type * as DataMod from "../../../../server/source/data.ts";
import type * as LayerMod from "../../../../server/source/layer.ts";
import { MEDIA_DIR } from "../../../../server/source/urls.ts";
import { armModule, underState } from "../../lib/arm-modules.ts";
import { armEnvironment, execArmLeaf, MODELS, runArmLeaf } from "../../lib/arms.ts";
import { launchHeadlessShell, openTab, WINDOWS } from "../../lib/browser.ts";
import { tryAsync, tryUser } from "../../lib/cli.ts";
import { requireValue } from "../../lib/errors.ts";
import { copyTree, isDir, isFile, walkFiles } from "../../lib/fixtures.ts";
import { clockS } from "../../lib/harnesses/child.ts";
import {
  childHome,
  childState,
  sandboxedBrowser,
  scratch,
} from "../../lib/harnesses/sandbox.ts";
import { runAgent, type WatchedPage } from "../../lib/harnesses/sessions.ts";
import {
  authorFailure,
  blocks,
  completed,
  tokenUsage,
  type Trace,
  traceSummary,
} from "../../lib/harnesses/traces.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  DEFAULT_VIEWPORTS,
  definition,
  EVAL,
  fill,
  selectedViewports,
  stageTaskFiles,
  type WindowName,
} from "./eval-cases.ts";
import { capturePhase, evalRun, isLeaf, pinnedShell } from "./eval-pages.ts";
import { type ExecutorOptions, pageServices, spent } from "./executor.ts";
import { loadPlainHtml, servePlainHtml } from "./plain-html.ts";
import { draft, stamp } from "./usability-fixtures.ts";

const WORKFLOW = definition<{
  readonly prompt: string;
  readonly delivery: Readonly<Record<string, string>>;
  readonly target: Readonly<Record<"create" | "revise", string>>;
}>("authoring_eval");

/** An initial `reading` page and optional workspace files staged before revising. */
interface AuthoringSeed {
  /** Path under `evals/` to the initial `index.html`. */
  readonly html: string;
  /** Optional directory under `evals/` copied into the author's working directory. */
  readonly workspace?: string;
}

/** What a case's `metadata` says of how to author it (`evals/README.md`, "Case format"). */
export interface AuthoringCase {
  readonly case: string;
  readonly files?: string;
  readonly installed?: ReadonlyArray<string>;
  readonly seed?: AuthoringSeed;
  readonly conditions?: ReadonlyArray<string>;
}

interface AuthoringOptions extends ExecutorOptions {
  readonly condition?: string;
  /** Where a judge's images go. Without it they stay with the evidence, and the response
   *  carries no `capture_evidence`. */
  readonly shots?: string;
  readonly viewports?: ReadonlyArray<WindowName>;
}

// ============================================================================
// Evidence
// ============================================================================

const byName = (dir: string, prefix = ""): Readonly<Record<string, string>> =>
  Object.fromEntries(
    walkFiles(dir).map((file) => [prefix + path.relative(dir, file), file]),
  );

/**
 * Keep the images a judge reads in `shots`, which outlasts the workspace: the case's
 * `inputs`, the page's media and which input each is an exact copy of, and the rendered
 * screens. Those are `arrival`, the page on arrival at each viewport, which every
 * condition has, then the render check's sweep where the caller names its `screens`.
 */
export const captureEvidence = ({
  page,
  inputs,
  screens,
  shots,
  arrival,
}: {
  readonly page: string;
  readonly inputs: string | null;
  readonly screens: string | null;
  readonly shots: string;
  readonly arrival: ReadonlyArray<string>;
}) => {
  fs.mkdirSync(shots, { recursive: true });
  const keep = (from: string | null, name: string): string => {
    const kept = path.join(shots, name);
    if (from !== null && isDir(from)) copyTree(from, kept);
    return kept;
  };
  const sources = byName(keep(inputs, "inputs"));
  const media = byName(keep(path.join(page, MEDIA_DIR), MEDIA_DIR), `/${MEDIA_DIR}/`);
  const bytes = (file: string) => fs.readFileSync(file);
  const copiesOf = (file: string) =>
    Object.keys(sources).filter((name) => bytes(sources[name]!).equals(bytes(file)));
  return {
    inputs: sources,
    media,
    exact_inputs: Object.fromEntries(
      Object.entries(media).map(([url, file]) => [url, copiesOf(file)]),
    ),
    screens: [
      ...arrival,
      ...walkFiles(keep(screens, "screens")).filter((file) => file.endsWith(".png")),
    ],
  };
};

/** The command line a tool call ran: a shell's `command`, or the arguments of Codex's
 *  `leaf` MCP tool, which runs a Leaf command without a shell. */
const leafCommand = (call: Readonly<Record<string, unknown>>): string =>
  String(
    call["command"] ||
      (Array.isArray(call["args"]) ? call["args"].map(String).join(" ") : ""),
  );

const resultText = (content: unknown): string =>
  Array.isArray(content)
    ? content.map((part: { readonly text?: string }) => part.text ?? "").join("\n")
    : typeof content === "string"
      ? content
      : "";

/**
 * Each tool call the author made, in order and whole, with the whole output of its
 * `page check` and `package check` calls, so a reader can tell what a check reported and
 * whether a later call changed the package or page in answer. A call is its tool's name
 * and input as the harness recorded them: a shell command, an Edit's strings, a Write's
 * text or a Codex patch's `changes`.
 */
export const checkLog = (trace: Trace) => {
  const said = blocks(trace);
  const results = new Map(
    said
      .filter(({ type }) => type === "tool_result")
      .map(({ tool_use_id, content }) => [tool_use_id, content]),
  );
  return said
    .filter(({ type }) => type === "tool_use")
    .map(({ id, name, input = {} }) => ({
      tool: name,
      input,
      ...(/pa(ge|ckage) check/.test(leafCommand(input))
        ? { output: resultText(results.get(id)) }
        : {}),
    }));
};

/** Each data source of the page, read by the arm that wrote it under the state home that
 *  holds the packages it selects. */
export const boundSources = Effect.fn("authoring.boundSources")(function* ({
  arm,
  state,
  page,
}: WatchedPage) {
  const [{ readPageCandidate }, { readData }, services] = yield* Effect.all([
    armModule<typeof LayerMod>(arm, "source/layer.ts"),
    armModule<typeof DataMod>(arm, "source/data.ts"),
    pageServices(arm),
  ]);
  const read = Effect.gen(function* () {
    const composed = yield* requireValue(
      yield* readPageCandidate(page),
      `${page} has no layer`,
    );
    return (yield* readData(page, composed.registry)).sources;
  });
  return yield* underState(state, services, read);
});

// ============================================================================
// Checking the finished page
// ============================================================================

/** What the executor found of the page its author left. */
interface Checked {
  readonly output: string;
  readonly plain: string;
  readonly render: string;
  readonly valid: boolean;
  /** Whether a browser can open the page, for its captures. */
  readonly operable: boolean;
}

const checkLeaf = Effect.fnUntraced(function* ({ arm, state, page }: WatchedPage) {
  const document = path.join(page, "index.html");
  const check = (...flags: ReadonlyArray<string>) =>
    execArmLeaf(arm, state, ["page", "check", page, ...flags]).pipe(
      Effect.map(({ exitCode, stdout, stderr }) => ({
        passed: exitCode === 0,
        said: stdout + stderr,
      })),
    );
  const plain = yield* check();
  const render = yield* check("--render");
  const written = isFile(document);
  return {
    output: written ? fs.readFileSync(document, "utf8") : "",
    plain: plain.said,
    render: render.said,
    valid: render.passed,
    operable: plain.passed && written,
  } satisfies Checked;
});

const checkPlainHtml = Effect.fnUntraced(function* (page: string) {
  const url = yield* servePlainHtml(page);
  const browser = yield* launchHeadlessShell();
  const view = yield* openTab(browser, WINDOWS.desktop);
  const errors: Array<string> = [];
  view.on("pageerror", (error) => errors.push(String(error)));
  const [output, drawn] = yield* tryAsync(async () => {
    await loadPlainHtml(view, url);
    return [await view.content(), await view.locator("body > *").count()] as const;
  });
  const valid =
    isFile(path.join(page, "index.html")) && drawn > 0 && errors.length === 0;
  return {
    output,
    plain: "Plain HTML has no source check\n",
    render: errors.join("\n") || "Browser loaded the rendered page\n",
    valid,
    operable: valid,
  } satisfies Checked;
}, Effect.scoped);

// ============================================================================
// Authoring
// ============================================================================

/** Author the page `prompt` asks for with the arm at `payload`, and return Promptfoo's
 *  response for it, which `result.json` in `evidence` keeps. */
export const executeAuthoring = Effect.fn("authoring.execute")(function* (
  prompt: string,
  payload: string,
  evidence: string,
  metadata: AuthoringCase,
  {
    harness = "claude-code",
    model = MODELS[harness],
    condition = "leaf",
    shots,
    viewports = DEFAULT_VIEWPORTS,
  }: AuthoringOptions = {},
) {
  const started = yield* clockS;
  const leaf = isLeaf(condition);
  const write = (name: string, text: string) =>
    tryUser(() => fs.writeFileSync(path.join(evidence, name), text));

  const cwd = yield* scratch;
  const at = { arm: payload, state: childState(cwd), page: path.join(cwd, "page") };
  const archived = path.join(evidence, "page");
  const images = yield* stageTaskFiles(
    metadata.files ?? metadata.case.split("/", 1)[0]!,
    cwd,
  );
  const inputMedia = yield* tryUser(() =>
    Object.fromEntries(
      Object.entries(images === null ? {} : byName(images)).map(([name, file]) => [
        name,
        `/${MEDIA_DIR}/${mediaName(fs.readFileSync(file), path.extname(file))}`,
      ]),
    ),
  );
  if (leaf) {
    // As packages the user installed on this machine before asking for the page.
    for (const installed of metadata.installed ?? []) {
      yield* runArmLeaf(payload, at.state, ["package", "install", installed]);
    }
    if (metadata.seed !== undefined) {
      const evalsDir = path.join(REPO_ROOT, "evals");
      if (metadata.seed.workspace !== undefined) {
        yield* tryUser(() =>
          copyTree(path.join(evalsDir, metadata.seed!.workspace!), cwd),
        );
      }
      const initial = yield* tryUser(() =>
        fs.readFileSync(path.join(evalsDir, metadata.seed!.html), "utf8"),
      );
      yield* draft(at, initial);
      yield* stamp(at, "Initial revision");
    }
  } else {
    yield* tryUser(() => fs.mkdirSync(at.page));
  }
  const setupSeconds = (yield* clockS) - started;

  const browser = yield* sandboxedBrowser(yield* pinnedShell, childHome(cwd));
  const request = fill(WORKFLOW.prompt, {
    prompt,
    target: fill(WORKFLOW.target[metadata.seed ? "revise" : "create"], {
      page: at.page,
    }),
    delivery: WORKFLOW.delivery[condition]!,
    cwd,
    browser,
  });
  yield* write("prompt-1.txt", request);

  const authorAndCheck = Effect.gen(function* () {
    const authorStarted = yield* clockS;
    const trace = yield* runAgent(harness, {
      cwd,
      prompt: request,
      model,
      out: path.join(evidence, "stream.jsonl"),
      stderr: path.join(evidence, "err.txt"),
      ...(leaf ? { payload, dirs: [payload] } : {}),
      env: {
        PATH: armEnvironment({}, { payload: leaf ? payload : undefined })["PATH"]!,
        XDG_STATE_HOME: at.state,
        [BROWSER_EXECUTABLE_VAR]: browser,
        [RENDER_VIEWPORT_VAR]: "",
      },
    });
    const authorSeconds = (yield* clockS) - authorStarted;

    const checked = yield* leaf ? checkLeaf(at) : checkPlainHtml(at.page);
    const run = evalRun({
      ...{ subject: metadata.case, payload, directory: evidence },
      ...{ shots: shots ?? path.join(evidence, "screens") },
      ...{ harness, condition, viewports },
    });
    const captured = checked.operable ? yield* capturePhase(run, 1, at.page) : null;
    yield* write("check-plain.txt", checked.plain);
    yield* write("check.txt", checked.render);

    // What each widget bound to a `source` draws, which the HTML names but doesn't hold,
    // so a rubric can read a patch or a code view as the reader sees it.
    const sources = leaf && checked.valid ? yield* boundSources(at) : {};
    const captureEvidenceIn = (kept: string) =>
      tryUser(() =>
        captureEvidence({
          page: at.page,
          inputs: images,
          // A case that compares conditions judges each on what all of them have, so
          // Leaf's sweep stays the author's feedback and isn't extra evidence.
          screens: (metadata.conditions ?? ["leaf"]).every(isLeaf)
            ? path.join(at.state, "leaf", "screenshots")
            : null,
          shots: kept,
          arrival: Object.values(captured?.captures ?? {}).flat(),
        }),
      );
    const kept = shots === undefined ? null : yield* captureEvidenceIn(shots);

    const summary = traceSummary(trace);
    const failure = authorFailure(trace);
    return {
      output: checked.output,
      ...spent(summary.cost_usd, tokenUsage([summary])),
      metadata: {
        checks: { completed: completed(trace), "page-valid": checked.valid },
        trace: summary,
        diagnostics: {
          subject: metadata.case,
          harness,
          condition,
          payload,
          comparison: {
            // The user's task, which pair judges hold equal across conditions, without
            // Leaf's instruction to use its skill.
            brief: prompt.startsWith(EVAL.skill_prefix)
              ? prompt.slice(EVAL.skill_prefix.length)
              : prompt,
            decision_task: null,
            phases: { "": "1" },
            author_phases: [1],
            widths: Object.fromEntries(
              Object.entries(selectedViewports(viewports)).map(([name, window]) => [
                name,
                window.size,
              ]),
            ),
          },
          phases: { "1": { page: archived, trace: summary, ...captured } },
        },
        check_output: { plain: checked.plain, render: checked.render },
        condition,
        check_log: checkLog(trace),
        payload,
        setup_seconds: setupSeconds,
        author_seconds: authorSeconds,
        input_media: inputMedia,
        page_data: Object.fromEntries(
          Object.entries(sources).map(([source, reading]) => [
            source,
            "value" in reading ? reading.value : reading.error,
          ]),
        ),
        ...(kept === null ? {} : { capture_evidence: kept }),
      },
      ...(failure === null ? {} : { error: failure }),
    };
  });

  const retire = Effect.gen(function* () {
    if (leaf) {
      const said = yield* runArmLeaf(payload, at.state, [
        "server",
        "stop",
        at.page,
      ]).pipe(Effect.catch((error) => Effect.succeed(error.message)));
      yield* write("stop.txt", said);
    }
    yield* tryUser(() => {
      if (isDir(at.page)) copyTree(at.page, archived);
    });
  });
  const response = yield* authorAndCheck.pipe(Effect.onExit(() => retire));
  yield* write("result.json", JSON.stringify(response, null, 2));
  return response;
}, Effect.scoped);
