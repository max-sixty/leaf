/**
 * Score the hosted agent's replies, including the progress messages its visitors read.
 *
 * The arm's `worker/server` owns the model, instructions and delivery. Each scenario runs
 * the arm's website server against a one-page site and a private login home, posting
 * questions and starting turns over its HTTP routes. The page's log holds the replies and
 * progress messages a visitor reads, and its observations each turn's status and end.
 * Promptfoo judges what the replies say; the fixed checks ask only that every turn
 * completed and answered its own question once. The server's own records time each turn.
 */
import fs from "node:fs";
import path from "node:path";
import { Duration, Effect } from "effect";
import type * as CodexModelMod from "../../../../server/agents/inference/codex-model.ts";
import { parseJsonlObjects } from "../../../../server/records/events.ts";
import type { ObservationRecord } from "../../../../server/records/observations.ts";
import { HOSTED_TURN_RECORDS } from "../../../../worker/server/agent.ts";
import { SITE_MANIFEST, WEBSITE_AGENT } from "../../../../worker/server/manifest.ts";
import { AGENT_PATHS, type SiteManifest } from "../../../../worker/server/protocol.ts";
import { loadArm } from "../../lib/arm-records.ts";
import { tryAsync, tryUser } from "../../lib/cli.ts";
import { holdsWithin } from "../../lib/harnesses/child.ts";
import { armEnvironment, scrubApiKeys } from "../../lib/harnesses/environment.ts";
import {
  childHome,
  childState,
  codexHome,
  codexProgram,
  installCodexPlugin,
  scratch,
} from "../../lib/harnesses/sandbox.ts";
import { makePageClient } from "../../lib/page-client.ts";
import { copyPageLogs, successfulReplies } from "../../lib/page-logs.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { HOSTED_PACKAGE, scopedServer, serveSite } from "../_site/common.ts";
import { definition } from "./eval-cases.ts";
import { readArmEvents, readArmObservations, TURN_LIMIT } from "./executor.ts";
import { buildSource } from "./live-copies.ts";

const { cases: CASES } = definition<{
  readonly cases: Readonly<
    Record<string, { readonly inputs: { readonly questions?: ReadonlyArray<string> } }>
  >;
}>("website_eval");

const questionsOf = (scenario: string): ReadonlyArray<string> =>
  CASES[scenario]?.inputs.questions ?? [];

interface AnsweredTurn {
  readonly question: string;
  readonly replies: ReadonlyArray<unknown>;
}

export const expectedChecks = (_scenario: string): ReadonlyArray<string> => [
  "completed",
  "replied",
];

/** Part of a scenario, or an answer that a turn failed, establishes no reply. */
export const grade = (
  scenario: string,
  turns: ReadonlyArray<AnsweredTurn>,
  statuses: ReadonlyArray<unknown>,
) => {
  const { length } = questionsOf(scenario);
  return {
    completed:
      turns.length === length &&
      statuses.length === length &&
      statuses.every((status) => status === "completed"),
    replied:
      turns.length === length && turns.every(({ replies }) => replies.length === 1),
  };
};

/** Each hosted turn's time from its start to completion, from the server's own log. */
export const turnTimings = (log: string) => {
  if (!fs.existsSync(log)) return [];
  const completed = parseJsonlObjects(fs.readFileSync(log))
    .map(({ record }) => record)
    .filter(
      ({ component, event }) =>
        component === "leaf-agent" && event === HOSTED_TURN_RECORDS.terminal,
    );
  const turns = new Map(completed.map((turn) => [turn["turnId"], turn["durationMs"]]));
  return [...turns].map(([turn, completed_ms]) => ({ turn, completed_ms }));
};

/** A site of one page, served at the root from `page` beside it. */
const singlePageSite = (site: string): void => {
  const release = "0".repeat(64);
  const manifest: SiteManifest = {
    release,
    scope: "1.1",
    drafts_format: "drafts",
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
  });

/** Run a scenario's questions through the hosted server of the arm at `payload`, with
 *  this machine's Codex login, and return Promptfoo's response, which `work` keeps. */
export const executeScenario = Effect.fn("website.executeScenario")(function* (
  scenario: string,
  payload: string,
  work: string,
) {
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
    path.join(REPO_ROOT, "evals", "website-replies", "page.html"),
    page,
    path.relative(REPO_ROOT, path.join(payload, HOSTED_PACKAGE)),
  );
  yield* tryUser(() => singlePageSite(site));

  const home = childHome(cwd);
  const config = yield* tryUser(() =>
    fs.readFileSync(path.join(payload, "worker", "codex-config.toml"), "utf8"),
  );
  const env = scrubApiKeys(
    armEnvironment({
      HOME: home,
      CODEX_HOME: yield* codexHome(path.join(home, ".codex"), config),
      XDG_STATE_HOME: state,
      LEAF_SITE_ROOT: site,
      LEAF_AGENT: WEBSITE_AGENT,
      UV_PROJECT_ENVIRONMENT: undefined,
      VIRTUAL_ENV: undefined,
    }),
  );
  yield* installCodexPlugin(
    ...([yield* codexProgram, payload, cwd, env] as const),
    path.join(work, "codex-plugin.log"),
  );

  const { CODEX_MODEL: model } = yield* tryAsync(() =>
    loadArm<typeof CodexModelMod>(payload, "agents/inference/codex-model.ts"),
  );
  const before = yield* readPage;
  const launcher = path.join(payload, "bin", "leaf");
  yield* write("runtime.json", {
    server: path.join(payload, "worker", "server", "main.ts"),
    leaf_command: launcher,
    leaf_root: fs.existsSync(launcher)
      ? (yield* runChecked(launcher, ["--root"])).trim()
      : payload,
  });

  const log = path.join(work, "adapter.log");
  const inputs: Array<unknown> = [];
  const turns: Array<AnsweredTurn> = [];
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
    for (const [number, question] of questionsOf(scenario).entries()) {
      const { id } = yield* client.post({
        kind: "comment",
        attempt: `website-eval-question-${number}`,
        text: question,
      });
      inputs.push(id);
      yield* startTurn(origin, id);
      const ended = readArmObservations(at, [HOSTED_TURN_RECORDS.following]).pipe(
        Effect.map((records) => records.some(({ eventId }) => eventId === id)),
      );
      // A turn that never ends leaves the scenario incomplete, for the checks to say.
      const patience = Duration.toSeconds(TURN_LIMIT);
      if (!(yield* holdsWithin(ended, patience, Effect.sleep("100 millis")))) break;
      const replies = successfulReplies(yield* readArmEvents(at), id);
      turns.push({ question, replies });
    }
  });
  yield* converse.pipe(Effect.scoped, Effect.ensuring(copyPageLogs(page, work)));

  const records = (yield* readArmObservations(at, [
    HOSTED_TURN_RECORDS.following,
    HOSTED_TURN_RECORDS.terminal,
  ])).filter(({ eventId }) => inputs.includes(eventId));
  const of = (type: string) =>
    records.filter((record: ObservationRecord) => record.type === type);
  const completed = new Map(
    of(HOSTED_TURN_RECORDS.following).map((turn) => [
      turn["turnId"],
      turn["completed"],
    ]),
  );
  const statuses = of(HOSTED_TURN_RECORDS.terminal)
    .filter((turn) => completed.get(turn["turnId"]) === true)
    .map((turn) => turn["status"]);
  const progress = (yield* readArmEvents(at))
    .filter(
      (event) =>
        event.kind === "reply" && event.ephemeral && inputs.includes(event.start?.item),
    )
    .map(({ text }) => ({ text }));
  const response = {
    output: JSON.stringify({
      model,
      turns,
      progress,
      page: { before, after: yield* readPage },
    }),
    metadata: {
      model,
      checks: grade(scenario, turns, statuses),
      timings: turnTimings(log),
    },
  };
  yield* write("result.json", response);
  return response;
}, Effect.scoped);
