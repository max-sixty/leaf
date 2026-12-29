/**
 * One question put to a model, for an experiment's reader, subject or judge
 * (`dev/AGENTS.md`, "Experiments"). `system` is the caller's instructions, `prompt` the
 * user's message, and `images` the PNG files to show with it.
 *
 * `EVAL_HARNESS` picks the harness that answers, `claude-code` unless set, and
 * `EVAL_JUDGE_HARNESS` the one that judges, which is the same unless set.
 *
 * Each runs on the host's signed-in login, never an ambient provider key, in an empty
 * directory of its own, with none of the host's settings, plugins, hooks, memory or
 * project instructions. They differ in where `system` goes:
 *
 * - `claude-code` takes it as the whole system prompt, and runs with no tools. Claude Code
 *   still adds a few lines to the request, such as the directory and the date.
 * - `codex` takes it as developer instructions, after Codex's own system prompt
 *   (`codex-judge.ts`).
 * - `antigravity` has no place for it but the start of the user's message: `agy` has no
 *   flag for one, and may leave a rules file as long as `AGENTS.md` out of the request
 *   (`antigravity-judge.ts`).
 *
 * An image is shown under a generic name, from a directory that holds nothing else, so a
 * file's name or neighbors can't hint at the answer. `cost` is in dollars at API prices,
 * and absent where it isn't known.
 */
import { copyFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderResponse } from "promptfoo";
import AntigravityJudge from "./antigravity-judge.ts";
import CodexJudge from "./codex-judge.ts";
import { armEnvironment, scrubApiKeys } from "./environment.ts";
import {
  type EvalHarness,
  HARNESSES,
  isEvalHarness,
  JUDGE_MODELS,
  MODELS,
} from "./models.ts";

export { JUDGE_MODELS, MODELS };

interface Question {
  readonly model: string;
  readonly system: string;
  readonly prompt: string;
  readonly images: ReadonlyArray<string>;
}

export interface Answer {
  readonly output: string;
  readonly tokenUsage?: NonNullable<ProviderResponse["tokenUsage"]>;
  readonly cost?: number;
}

const checkHarness = (variable: string, name: string): EvalHarness => {
  if (isEvalHarness(name)) return name;
  throw new Error(
    `Unsupported ${variable}=${JSON.stringify(name)}; expected ${HARNESSES.join(" or ")}`,
  );
};

export const evalHarness = (): EvalHarness => {
  const { EVAL_HARNESS } = process.env;
  return checkHarness("EVAL_HARNESS", EVAL_HARNESS ?? "claude-code");
};

export const evalJudgeHarness = (): EvalHarness => {
  const { EVAL_JUDGE_HARNESS } = process.env;
  return EVAL_JUDGE_HARNESS === undefined
    ? evalHarness()
    : checkHarness("EVAL_JUDGE_HARNESS", EVAL_JUDGE_HARNESS);
};

/** Run `use` with an empty directory, which goes once it finishes. */
const withDirectory = async <A>(use: (directory: string) => Promise<A>): Promise<A> => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "leaf-ask-"));
  try {
    return await use(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/** Run `use` with `images` copied under generic names into a directory of their own,
 *  which is `null` where there are none. */
const withStaged = <A>(
  images: ReadonlyArray<string>,
  use: (directory: string | null, files: ReadonlyArray<string>) => Promise<A>,
): Promise<A> =>
  images.length === 0
    ? use(null, [])
    : withDirectory(async (directory) => {
        const files = images.map((_, index) =>
          join(directory, images.length === 1 ? "image.png" : `image-${index + 1}.png`),
        );
        await Promise.all(images.map((image, index) => copyFile(image, files[index]!)));
        return use(directory, files);
      });

/** What a judge answered, or its error thrown. */
const answered = ({ error, output, tokenUsage, cost }: ProviderResponse): Answer => {
  if (error) throw new Error(error);
  return {
    output: typeof output === "string" ? output : JSON.stringify(output),
    ...(tokenUsage === undefined ? {} : { tokenUsage }),
    ...(cost === undefined ? {} : { cost }),
  };
};

const askClaude = ({ model, system, prompt, images }: Question): Promise<Answer> =>
  // Claude Code lists every file under its directory when a prompt holds an `@`.
  withDirectory(async (cwd) => {
    const shown = await Promise.all(
      images.map(async (file) => ({
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: "image/png" as const,
          data: (await readFile(file)).toString("base64"),
        },
      })),
    );
    async function* input(): AsyncGenerator<SDKUserMessage> {
      yield {
        type: "user",
        session_id: "",
        parent_tool_use_id: null,
        message: { role: "user", content: [...shown, { type: "text", text: prompt }] },
      };
    }
    const run = query({
      prompt: input(),
      options: {
        model,
        cwd,
        env: scrubApiKeys(armEnvironment({ CLAUDE_CONFIG_DIR: undefined })),
        tools: [],
        allowedTools: [],
        strictMcpConfig: true,
        settingSources: [],
        settings: { autoMemoryEnabled: false, disableAllHooks: true },
        persistSession: false,
        permissionMode: "dontAsk",
        systemPrompt: system,
        maxTurns: 1,
      },
    });
    for await (const message of run) {
      if (message.type !== "result") continue;
      if (message.subtype !== "success" || message.is_error) {
        throw new Error(`Claude did not complete: ${message.subtype}`);
      }
      const { usage } = message;
      return {
        output: message.result,
        cost: message.total_cost_usd,
        tokenUsage: {
          prompt:
            usage.input_tokens +
            usage.cache_read_input_tokens +
            usage.cache_creation_input_tokens,
          completion: usage.output_tokens,
          cached: usage.cache_read_input_tokens,
        },
      };
    }
    throw new Error("Claude returned no result");
  });

const askCodex = ({ model, system, prompt, images }: Question): Promise<Answer> =>
  withStaged(images, async (screenshots, files) => {
    const judge = new CodexJudge({ config: { model, screenshots, system } });
    // Promptfoo's Codex provider reads a prompt of this form as the turn's input items.
    const items = [
      ...files.map((path) => ({ type: "local_image", path })),
      { type: "text", text: prompt },
    ];
    return answered(
      await judge.callApi(files.length === 0 ? prompt : JSON.stringify(items)),
    );
  });

const askAntigravity = ({ model, system, prompt, images }: Question): Promise<Answer> =>
  withStaged(images, async (screenshots, files) => {
    const judge = new AntigravityJudge({ config: { model, screenshots } });
    const look =
      files.length === 0
        ? []
        : [
            "Before answering, open and inspect " +
              `${files.length === 1 ? "this image" : "these images"} with ` +
              `\`read_file\`: ${files.map((file) => `\`${file}\``).join(", ")}.`,
          ];
    return answered(await judge.callApi([system, ...look, prompt].join("\n\n")));
  });

const ASK = {
  "claude-code": askClaude,
  codex: askCodex,
  antigravity: askAntigravity,
} satisfies Record<EvalHarness, (question: Question) => Promise<Answer>>;

/** Put one question to `harness`, and return its answer. */
export const ask = ({
  harness,
  images = [],
  ...question
}: Omit<Question, "images"> & {
  readonly harness: EvalHarness;
  readonly images?: ReadonlyArray<string>;
}): Promise<Answer> => ASK[harness]({ ...question, images });
