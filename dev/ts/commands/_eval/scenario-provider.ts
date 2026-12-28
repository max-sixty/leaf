/**
 * Promptfoo's provider for every authored column of an eval run.
 *
 * A short authoring case (`metadata.authoring`) is one prompt, whose saved page its case's
 * assertions grade. A complete task names its executor and scenario
 * (`metadata.executor`, `metadata.scenario`), and the prompt is only its address. The
 * column's config names the harness, model, condition and arm.
 *
 * Each call gets a fresh evidence directory, so repetitions never share one, and the
 * response's `metadata.work` names it. Its screenshots go in a directory of the same name
 * under the run's screenshot tree, which is all a screenshot judge may read. Both take a
 * random name, since an author, fork or judge reads these paths, and the case, arm and
 * condition each describe what is being measured (`run.ts`).
 *
 * Several columns run in this one process at once, so a call takes its model and the
 * host's login as values of its own, and changes nothing another call reads. A sample that
 * fails is Promptfoo's provider error.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Duration, Effect, Layer } from "effect";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../../server/source/revisions.ts";
import { tryUser, userError } from "../../lib/cli.ts";
import type { AgentHarness, EvalHarness } from "../../lib/harnesses/models.ts";
import { type AuthoringCase, executeAuthoring } from "./authoring.ts";
import * as bun from "./bun.ts";
import type { WindowName } from "./eval-cases.ts";
import type { ExecutorOptions } from "./executor.ts";
import * as fork from "./fork.ts";
import {
  arrangementExpectedChecks,
  deliveryExpectedChecks,
  executeArrangementScenario,
  executeDeliveryScenario,
  executeUsabilityScenario,
  usabilityExpectedChecks,
} from "./session.ts";
import * as website from "./website.ts";

/** A column of the results: who authors its samples, on what, and where they go. */
export interface ColumnConfig {
  /** The host's Claude Code configuration, which holds its login. Promptfoo's own
   *  environment leaves the variable out, so that its providers can't read the user's
   *  settings. */
  readonly claude_config_dir: string;
  /** `null` in a judge's column, whose fixed answers no harness authors. */
  readonly harness: AgentHarness | null;
  readonly model: string | null;
  readonly judge_harness?: EvalHarness;
  readonly user_harness: EvalHarness;
  readonly condition: string;
  /** The arm's copy of the plugin. */
  readonly payload: string;
  readonly samples: string;
  readonly screenshots: string;
  readonly viewports: ReadonlyArray<WindowName>;
  /** How long one sample may take, in milliseconds. */
  readonly timeout: number;
  /** Read by Promptfoo, whose retry would replace a failed, side-effecting sample. */
  readonly maxRetries: 0;
}

/** What a test's metadata tells its provider. */
interface SampleCase extends AuthoringCase {
  readonly authoring?: boolean;
  readonly executor?: string;
  readonly scenario?: string;
}

interface SampleOptions extends Required<ExecutorOptions> {
  readonly condition: string;
  readonly viewports: ReadonlyArray<WindowName>;
  readonly shots: string;
  readonly userHarness: EvalHarness;
}

/** What runs a complete task, and the checks each of its samples reports. */
interface Executor {
  readonly execute: (
    scenario: string,
    payload: string,
    work: string,
    options: SampleOptions,
  ) => Effect.Effect<
    { readonly output: string; readonly metadata: object },
    unknown,
    BunServices.BunServices | FileLock | RevisionCache
  >;
  readonly expectedChecks: (scenario: string) => ReadonlyArray<string>;
}

/** Each executor by the name `metadata.executor` gives it, whose scenarios are in
 *  `evals/workflows/<name>_eval.yaml`. */
const EXECUTORS: Readonly<Record<string, Executor>> = {
  arrangement: {
    execute: executeArrangementScenario,
    expectedChecks: arrangementExpectedChecks,
  },
  bun: { execute: bun.executeScenario, expectedChecks: bun.expectedChecks },
  delivery: {
    execute: executeDeliveryScenario,
    expectedChecks: deliveryExpectedChecks,
  },
  fork: { execute: fork.executeScenario, expectedChecks: fork.expectedChecks },
  usability: {
    execute: executeUsabilityScenario,
    expectedChecks: usabilityExpectedChecks,
  },
  // The arm's hosted server owns the model.
  website: { execute: website.executeScenario, expectedChecks: website.expectedChecks },
};

export const executorNamed = (name: string): Executor => {
  const found = Object.hasOwn(EXECUTORS, name) ? EXECUTORS[name] : undefined;
  if (found === undefined) {
    const names = Object.keys(EXECUTORS).join(", ");
    throw userError(`no eval executor '${name}'; metadata.executor is one of ${names}`);
  }
  return found;
};

/** Author one sample of `test` in `column`. */
const authorSample = Effect.fn("scenarioProvider.authorSample")(function* (
  prompt: string,
  test: SampleCase,
  column: ColumnConfig,
) {
  const { harness, model, condition, payload, samples, viewports } = column;
  if (harness === null || model === null) {
    return yield* userError(
      `${test.case} has a fixed answer, so no harness authors it`,
    );
  }
  const work = yield* tryUser(() => {
    fs.mkdirSync(samples, { recursive: true });
    return fs.mkdtempSync(path.join(samples, "sample-"));
  });
  const shots = path.join(column.screenshots, path.basename(work));
  const options: SampleOptions = {
    ...{ harness, model, condition, viewports, shots },
    userHarness: column.user_harness,
  };
  const response = yield* test.authoring
    ? executeAuthoring(prompt, payload, work, test, options)
    : tryUser(() => executorNamed(test.executor ?? "")).pipe(
        Effect.flatMap(({ execute }) =>
          execute(test.scenario ?? "", payload, work, options),
        ),
      );
  return { ...response, metadata: { ...response.metadata, work } };
});

export default class ScenarioProvider {
  readonly #id: string;
  /** Promptfoo reads `maxRetries` here. */
  readonly config: ColumnConfig;

  constructor({ id, config }: { readonly id: string; readonly config: ColumnConfig }) {
    this.#id = id;
    this.config = config;
  }

  id(): string {
    return this.#id;
  }

  callApi(
    prompt: string,
    { test }: { readonly test: { readonly metadata: SampleCase } },
    { abortSignal }: { readonly abortSignal?: AbortSignal } = {},
  ) {
    const { claude_config_dir, timeout } = this.config;
    const host = ConfigProvider.fromEnvRecord({
      CLAUDE_CONFIG_DIR: claude_config_dir,
    }).pipe(ConfigProvider.orElse(ConfigProvider.fromEnv()));
    return Effect.runPromise(
      authorSample(prompt, test.metadata, this.config).pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(timeout),
          orElse: () =>
            Effect.fail(userError(`the sample ran past ${timeout / 3_600_000} hours`)),
        }),
        Effect.provide(
          Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
            Layer.provideMerge(BunServices.layer),
            Layer.provideMerge(ConfigProvider.layer(host)),
          ),
        ),
      ),
      abortSignal === undefined ? {} : { signal: abortSignal },
    );
  }
}
