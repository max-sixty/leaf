/**
 * Score what leaf.page's hosted agent does with the comments and presses visitors send.
 *
 * The arm's `worker/server` owns the model, instructions and delivery. Each scenario runs
 * the arm's website server on one of the site's own pages and a private login home, posts
 * the visitor's moves in order as the page would, and starts a turn for each over the
 * server's HTTP routes, as the Worker does. The page's log holds the replies and progress
 * messages a visitor reads, and its observations each turn's status, tokens and end.
 *
 * The checks here settle what the files settle: that every turn completed, that each move
 * got the one answer its kind is due, whether the page changed where the scenario says it
 * should, and that only the first reply carries the site's line about installing Leaf.
 * Promptfoo's judge reads the words and the change each move made to the page for the
 * rest, and can open the page's files as they stood `before` the moves and after each
 * (`after-1`), the comments the page already held (`events.jsonl`) and Leaf's reference on
 * its widgets (`reference.json`), which the sample's screenshot directory holds. Both the
 * agent and a Codex judge run on this machine's ChatGPT login.
 */
import fs from "node:fs";
import path from "node:path";
import { Duration, Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import type * as CodexModelMod from "../../../../server/agents/inference/codex-model.ts";
import type { EventRecord } from "../../../../server/records/events.ts";
import type { ObservationRecord } from "../../../../server/records/observations.ts";
import {
  elementAttrs,
  htmlElements,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { DATA_DIR, EVENTS_FILE } from "../../../../server/storage/files.ts";
import { HOSTED_TURN_RECORDS } from "../../../../worker/server/agent.ts";
import { SITE_MANIFEST, WEBSITE_AGENT } from "../../../../worker/server/constants.ts";
import {
  AGENT_PATHS,
  type AgentAnswer,
  type SiteManifest,
} from "../../../../worker/server/protocol.ts";
import { loadArm } from "../../lib/arm-records.ts";
import { armEnvironment, runArmLeaf, scrubApiKeys } from "../../lib/arms.ts";
import { tryAsync, tryUser } from "../../lib/cli.ts";
import { copyTree, PAGE_FILES_DIR, walkFiles } from "../../lib/fixtures.ts";
import { holdsWithin, type JsonRecord } from "../../lib/harnesses/child.ts";
import { priceUsage } from "../../lib/harnesses/models.ts";
import {
  childHome,
  childState,
  codexHome,
  installCodexPlugin,
  scratch,
} from "../../lib/harnesses/sandbox.ts";
import { tokenUsage } from "../../lib/harnesses/traces.ts";
import { makePageClient } from "../../lib/page-client.ts";
import { namedSource } from "../../lib/page-fixtures.ts";
import { copyPageLogs, successfulReplies } from "../../lib/page-logs.ts";
import { runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  HOSTED_PACKAGE,
  hostedCodex,
  scopedServer,
  serveSite,
} from "../../lib/website.ts";
import { definition } from "./eval-cases.ts";
import {
  captureAnchor,
  readArmEvents,
  readArmObservations,
  spent,
  TURN_LIMIT,
} from "./executor.ts";
import { buildSource } from "./live-copies.ts";

/** A comment, on the page or on the words `quote` of `element`. */
interface Comment {
  readonly comment: string;
  readonly on?: { readonly element: string; readonly quote?: string };
}

/** A message in the thread of the comment before it. */
interface Reply {
  readonly reply: string;
}

/** A press on a page's own control, as the page posts it. */
interface Press {
  readonly widget: string;
  readonly verb: string;
  readonly detail: JsonRecord;
}

type Move = Comment | Reply | Press;

interface Inputs {
  /** The name of the page's source among the site's pages. */
  readonly page: string;
  readonly moves: ReadonlyArray<Move>;
  /** Whether the moves call for a change to what the page says or draws. Left out where
   *  either would do, and for a press, whose answer is on the page. */
  readonly page_changes?: boolean;
}

const { cases: CASES } = definition<{
  readonly cases: Readonly<Record<string, { readonly inputs: Inputs }>>;
}>("website_eval");

const isPress = (move: Move): move is Press => "widget" in move;

/** A move, and what came of it. */
export interface AnsweredMove {
  readonly move: Move;
  /** The words of each reply to a message, or of each answer a press has on the page. */
  readonly answers: ReadonlyArray<string>;
}

/** The site's line about installing Leaf, which a session's first reply ends with. The
 *  judge reads the replies without it, since `install-line` has checked it. */
const INSTALL_LINE =
  /\s*This is a demo\. \[Get Leaf[^\]]*\]\((?:https:\/\/leaf\.page)?\/#install\)\.?\s*$/;

const pageCheck = ({ page_changes }: Inputs): ReadonlyArray<string> =>
  page_changes === undefined ? [] : [page_changes ? "page-changed" : "page-kept"];

export const expectedChecks = (scenario: string): ReadonlyArray<string> => {
  const { inputs } = CASES[scenario]!;
  return [
    "completed",
    "answered",
    ...(inputs.moves.every(isPress) ? [] : ["install-line"]),
    ...pageCheck(inputs),
  ];
};

/** Whether each check of `inputs` holds. `siteWrote` holds the presses that ended with no
 *  words from the agent, which the site then answers itself. */
export const grade = (
  inputs: Inputs,
  {
    answered,
    statuses,
    siteWrote,
    changes,
  }: {
    readonly answered: ReadonlyArray<AnsweredMove>;
    readonly statuses: ReadonlyArray<unknown>;
    readonly siteWrote: number;
    readonly changes: string;
  },
): Readonly<Record<string, boolean>> => {
  const { length } = inputs.moves;
  const replies = answered.filter(({ move }) => !isPress(move));
  // A decided suggestion is settled in the page's own words, with no answer beside it.
  const due = (move: Move) => (isPress(move) && move.verb === "decide" ? 0 : 1);
  const checks: Record<string, boolean> = {
    completed:
      answered.length === length &&
      statuses.length === length &&
      statuses.every((status) => status === "completed"),
    answered:
      siteWrote === 0 &&
      answered.length === length &&
      answered.every(({ move, answers }) => answers.length === due(move)),
    "install-line": replies.every(({ answers }, index) =>
      answers.every((text) => INSTALL_LINE.test(text) === (index === 0)),
    ),
  };
  for (const name of pageCheck(inputs)) {
    checks[name] = (changes !== "") === (name === "page-changed");
  }
  return checks;
};

/** A site of one page, served at the root from `page` beside it. */
const singlePageSite = (site: string): void => {
  const release = "0".repeat(64);
  const manifest: SiteManifest = {
    release,
    scope: "1.1",
    routes: { layer: [], session: [], files: [] },
    pages: {
      "/": {
        directory: "page",
        assets: `/_leaf-release/${release}/root`,
        kind: "example",
        layer: "layer",
        state: "/_leaf/state/root.json",
        states: {},
        revisions: [],
        title: "Hosted eval page",
        description: "Hosted agent reply evaluation.",
        image: "/media/card.png",
      },
    },
  };
  const target = path.join(site, SITE_MANIFEST);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(manifest));
};

/** Start a turn for `event`, and say whether one runs for it. */
const startTurn = (origin: string, event: string) =>
  tryAsync(async () => {
    const url = `${origin}${AGENT_PATHS.start}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      throw new Error(`${url} returned ${response.status}: ${await response.text()}`);
    }
    return ((await response.json()) as AgentAnswer).status === "started";
  });

/** Copy the files `page`'s agent may change, each data source with a value to a line. */
const keepAuthored = (page: string, to: string): void => {
  fs.mkdirSync(to, { recursive: true });
  for (const name of ["index.html", "page", DATA_DIR, PAGE_FILES_DIR]) {
    const from = path.join(page, name);
    if (fs.existsSync(from)) copyTree(from, path.join(to, name));
  }
  for (const file of walkFiles(path.join(to, DATA_DIR))) {
    if (!file.endsWith(".json")) continue;
    const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);
  }
};

/** The directory that holds a page's files after so many of a scenario's moves. */
const stateAfter = (moves: number): string =>
  moves === 0 ? "before" : `after-${moves}`;

/** The words of each answer `html` holds to the press `id` (`answer-choice`). */
const pressAnswers = (html: string, id: string): ReadonlyArray<string> =>
  [...htmlElements(parseSourceDocument(html).tree)]
    .filter((element) => elementAttrs(element)["data-press"] === id)
    .map(({ sourceCodeLocation }) => {
      const { startOffset, endOffset } = sourceCodeLocation!;
      return html.slice(startOffset, endOffset);
    });

/** Run a scenario's moves through the hosted server of the arm at `payload`, with this
 *  machine's Codex login, and return Promptfoo's response, which `work` keeps. */
export const executeScenario = Effect.fn("website.executeScenario")(function* (
  scenario: string,
  payload: string,
  work: string,
  { shots }: { readonly shots: string },
) {
  const { inputs } = CASES[scenario]!;
  const write = (name: string, value: unknown) =>
    tryUser(() =>
      fs.writeFileSync(path.join(work, name), `${JSON.stringify(value, null, 2)}\n`),
    );
  const cwd = yield* scratch;
  const state = childState(cwd);
  const site = path.join(cwd, "site");
  const page = path.join(site, "page");
  const at = { arm: payload, page };
  const readPage = tryUser(() =>
    fs.readFileSync(path.join(page, "index.html"), "utf8"),
  );
  yield* buildSource(
    payload,
    state,
    yield* namedSource(inputs.page),
    page,
    path.relative(REPO_ROOT, path.join(payload, HOSTED_PACKAGE)),
  );
  yield* tryUser(() => singlePageSite(site));
  /** Keep the page as it stands after `moves` of the scenario's moves. */
  const keepState = (moves: number) =>
    tryUser(() => keepAuthored(page, path.join(shots, stateAfter(moves))));
  yield* keepState(0);
  const reference = yield* runArmLeaf(payload, state, ["page", "reference", page]);
  yield* tryUser(() => {
    fs.writeFileSync(path.join(shots, "reference.json"), reference);
    const held = path.join(page, EVENTS_FILE);
    if (fs.existsSync(held)) fs.copyFileSync(held, path.join(shots, EVENTS_FILE));
  });

  const home = childHome(cwd);
  const config = yield* tryUser(() =>
    fs.readFileSync(path.join(payload, "worker", "codex-config.toml"), "utf8"),
  );
  // Reached through a link, so that no path the agent sees names this checkout.
  const codex = path.join(home, "codex");
  yield* tryUser(() => fs.symlinkSync(hostedCodex(), codex));
  const programs = path.join(codex, "bin");
  const login = yield* codexHome(path.join(home, ".codex"), config);
  const ambient = armEnvironment({
    HOME: home,
    CODEX_HOME: login,
    XDG_STATE_HOME: state,
    LEAF_SITE_ROOT: site,
    LEAF_AGENT: WEBSITE_AGENT,
  });
  const env = scrubApiKeys({
    ...ambient,
    PATH: [programs, ambient["PATH"]].join(path.delimiter),
  });
  yield* installCodexPlugin(
    ...([path.join(programs, "codex"), payload, cwd, env] as const),
    path.join(work, "codex-plugin.log"),
  );

  const { CODEX_MODEL: model } = yield* tryAsync(() =>
    loadArm<typeof CodexModelMod>(payload, "agents/inference/codex-model.ts"),
  );
  const launcher = path.join(payload, "bin", "leaf");
  yield* write("runtime.json", {
    server: path.join(payload, "worker", "server", "main.ts"),
    leaf_command: launcher,
    leaf_root: fs.existsSync(launcher)
      ? (yield* runArmLeaf(payload, state, ["--root"])).trim()
      : payload,
  });

  /** `move` as the page posts it, under an id of the shape the browser gives one. */
  const gesture = Effect.fnUntraced(function* (move: Move, before?: string) {
    const attempt = SecureRandom.uuidV4Unsafe().replaceAll("-", "");
    if (isPress(move)) return { kind: "action", attempt, ...move };
    if ("reply" in move) {
      return { kind: "reply", attempt, parent: before, text: move.reply };
    }
    const { comment: text, on } = move;
    if (on === undefined) return { kind: "comment", attempt, text };
    const { element, quote } = on;
    const anchor =
      quote === undefined
        ? { element }
        : yield* captureAnchor(payload, yield* readPage, element, quote);
    return { kind: "comment", attempt, text, anchor };
  });

  const log = path.join(work, "adapter.log");
  const ids: Array<string> = [];
  const converse = Effect.gen(function* () {
    const origin = yield* scopedServer({
      command: [...serveSite(payload), "--port", "0", "--site-root", site],
      logPath: log,
      event: "container_http_ready",
      healthPath: "/health",
      patienceSeconds: 30,
      cwd: payload,
      env,
    });
    // The website serves its pages to anyone, so it ignores the key a client sends.
    const client = makePageClient(`${origin}/?t=public`);
    for (const move of inputs.moves) {
      const { id } = yield* client.post(yield* gesture(move, ids[0]));
      ids.push(id);
      if (!(yield* startTurn(origin, id))) break;
      const ended = readArmObservations(at, [HOSTED_TURN_RECORDS.following]).pipe(
        Effect.map((records) => records.some(({ eventId }) => eventId === id)),
      );
      // A turn that never ends leaves the scenario incomplete, for the checks to say.
      const patience = Duration.toSeconds(TURN_LIMIT);
      if (!(yield* holdsWithin(ended, patience, Effect.sleep("100 millis")))) break;
      yield* keepState(ids.length);
    }
  });
  const evidence = tryUser(() => {
    const sessions = path.join(login, "sessions");
    if (fs.existsSync(sessions)) copyTree(sessions, path.join(work, "sessions"));
  }).pipe(Effect.andThen(copyPageLogs(page, work)), Effect.ignore);
  yield* converse.pipe(Effect.scoped, Effect.ensuring(evidence));

  const events: ReadonlyArray<EventRecord> = yield* readArmEvents(at);
  const html = yield* readPage;
  const answered = ids.map((id, index): AnsweredMove => {
    const move = inputs.moves[index]!;
    const answers = isPress(move)
      ? pressAnswers(html, id)
      : successfulReplies(events, id).map((reply) => String(reply["text"]));
    return { move, answers };
  });
  const records = (yield* readArmObservations(at, [
    HOSTED_TURN_RECORDS.following,
    HOSTED_TURN_RECORDS.terminal,
    "press_answered_by_site",
    "turn_item_completed",
  ])).filter(({ eventId }) => ids.includes(String(eventId)));
  const of = (type: string) =>
    records.filter((record: ObservationRecord) => record.type === type);
  const completed = new Map(
    of(HOSTED_TURN_RECORDS.following).map((turn) => [
      turn["turnId"],
      turn["completed"],
    ]),
  );
  const ended = of(HOSTED_TURN_RECORDS.terminal);
  const statuses = ended
    .filter((turn) => completed.get(turn["turnId"]) === true)
    .map((turn) => turn["status"]);
  const diffs = yield* Effect.forEach(ids, (_, index) => {
    const states = [stateAfter(index), stateAfter(index + 1)];
    return runProcess(
      "git",
      ["diff", "--no-index", "--no-color", "--unified=8", ...states],
      { cwd: shots },
    ).pipe(Effect.map(({ stdout }) => stdout));
  });
  const progress = events
    .filter(
      (event) =>
        event.kind === "reply" &&
        event.progress &&
        ids.includes(event.start?.item ?? ""),
    )
    .map(({ text }) => text);

  const count = (turn: ObservationRecord, name: string) => Number(turn[name] ?? 0);
  const usage = ended.map((turn) => ({
    input_tokens: count(turn, "inputTokens"),
    cache_read_input_tokens: count(turn, "cachedInputTokens"),
    cache_creation_input_tokens: null,
    output_tokens: count(turn, "outputTokens"),
  }));
  // A price counts the tokens read from the cache apart from the rest.
  const cost = usage.reduce((sum, turn) => {
    const fresh = turn.input_tokens - turn.cache_read_input_tokens;
    return sum + (priceUsage({ ...turn, input_tokens: fresh }, model) ?? 0);
  }, 0);
  const response = {
    output: JSON.stringify({
      moves: answered.map(({ move, answers }, index) => ({
        move,
        answers: answers.map((text) => text.replace(INSTALL_LINE, "")),
        page_diff: diffs[index],
      })),
      shown_while_waiting: progress,
      files: shots,
    }),
    ...spent(cost, tokenUsage(usage)),
    metadata: {
      model,
      checks: grade(inputs, {
        answered,
        statuses,
        siteWrote: of("press_answered_by_site").length,
        changes: diffs.join(""),
      }),
      timings: ended.map(({ turnId, durationMs }) => ({
        turn: turnId,
        completed_ms: durationMs,
      })),
      failed_commands: of("turn_item_completed").filter(
        ({ exitCode }) => typeof exitCode === "number" && exitCode !== 0,
      ).length,
    },
  };
  yield* write("result.json", response);
  return response;
}, Effect.scoped);
