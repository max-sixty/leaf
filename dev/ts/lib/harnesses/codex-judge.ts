/**
 * A Promptfoo grading provider that asks Codex, for text rubrics and for ones that look at
 * a run's screenshots.
 *
 * Each call runs in a disposable `CODEX_HOME` that shares the host's login and may read
 * only `screenshots`. Promptfoo's own Codex provider runs the turn, and owns its answer's
 * schema, its tokens and its cost.
 */
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import type { ApiProvider, ProviderResponse } from "promptfoo";
import { stringify } from "smol-toml";
import { tryAsync } from "../errors.ts";
import { resolvePath } from "../paths.ts";
import type { JsonRecord } from "./child.ts";
import { childHome, codexHome, codexProgram, scratch } from "./sandbox.ts";

export interface CodexJudgeConfig {
  readonly model: string;
  /** The only directory the judge may read, if any. */
  readonly screenshots?: string | null;
  /** The JSON Schema its answer holds to. */
  readonly output_schema?: JsonRecord | null;
  /** Instructions to add to Codex's own. */
  readonly system?: string;
}

/**
 * The judge's `config.toml`. Its permission profile grants the paths a program needs to
 * run (`:minimal`), which leave out the repository, `screenshots`, and `codex` itself,
 * which starts itself again as its sandbox's helper.
 */
export const judgeToml = (
  codex: string,
  { screenshots, system }: Pick<CodexJudgeConfig, "screenshots" | "system">,
): string =>
  stringify({
    web_search: "disabled",
    default_permissions: "judge",
    ...(system === undefined ? {} : { developer_instructions: system }),
    features: { apps: false },
    permissions: {
      judge: {
        filesystem: {
          ":minimal": "read",
          ...(screenshots ? { [`${resolvePath(screenshots)}/**`]: "read" } : {}),
          [codex]: "read",
        },
      },
    },
  });

/** Make the disposable `home`, and return the config of the provider that runs in it. */
export const codexJudgeConfig = Effect.fnUntraced(function* (
  home: string,
  config: CodexJudgeConfig,
) {
  const codex = yield* codexProgram;
  const CODEX_HOME = yield* codexHome(`${home}/.codex`, judgeToml(codex, config));
  return {
    model: config.model,
    codex_path_override: codex,
    // The host's CLI knows the pinned model on the host's ChatGPT login, whatever range
    // of versions Promptfoo was tested with.
    skip_codex_version_check: true,
    ...(config.output_schema ? { output_schema: config.output_schema } : {}),
    working_dir: home,
    skip_git_repo_check: true,
    cli_env: { HOME: home, CODEX_HOME },
  };
});

const judge = Effect.fn("codexJudge")(function* (
  config: CodexJudgeConfig,
  ...call: Parameters<ApiProvider["callApi"]>
) {
  const native = yield* codexJudgeConfig(childHome(yield* scratch), config);
  const { loadApiProvider } = yield* tryAsync(() => import("promptfoo"));
  const provider = yield* Effect.acquireRelease(
    tryAsync(() =>
      loadApiProvider("openai:codex-sdk", {
        // Empty keys hide the ambient ones, which would bill an API account.
        options: { config: native, env: { OPENAI_API_KEY: "", CODEX_API_KEY: "" } },
      }),
    ),
    (loaded) => Effect.promise(async () => loaded.cleanup?.()),
  );
  return yield* tryAsync(() => provider.callApi(...call));
}, Effect.scoped);

export default class CodexJudge implements ApiProvider {
  readonly config: CodexJudgeConfig;

  constructor({ config }: { readonly config: CodexJudgeConfig }) {
    this.config = config;
  }

  id(): string {
    // Promptfoo's `agent-rubric` takes only providers whose id has a prefix it knows.
    return "openai:codex-sdk:judge";
  }

  callApi(...call: Parameters<ApiProvider["callApi"]>): Promise<ProviderResponse> {
    return judge(this.config, ...call).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
  }
}
