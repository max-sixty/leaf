/**
 * One question put to Claude Code or Antigravity, for an experiment's reader, subject
 * or judge (`dev/AGENTS.md`, "Experiments"). `system` is the caller's system
 * instructions, `prompt` is the user message, and `images` lists PNG file paths to
 * attach.
 *
 * `EVAL_HARNESS` picks the subject harness (`claude-code` by default, or `antigravity`).
 * `EVAL_JUDGE_HARNESS` picks the judge harness and defaults to `EVAL_HARNESS`, so
 * setting `EVAL_HARNESS=antigravity` spends no Claude tokens. Any other value throws.
 *
 * Both harnesses run on the host's signed-in login with ambient provider API keys
 * stripped and none of the host's settings, plugins, hooks, memory or project
 * instructions:
 *
 * - `claude-code` runs one turn through the installed Agent SDK, with no tools, no MCP
 *   servers and `system` as `systemPrompt`. Each call runs in an empty directory of its
 *   own, removed once the call finishes, because an `@` in the prompt makes Claude Code
 *   list every file under its working directory. Claude Code still adds a few lines of
 *   its own to the request, such as the working directory and the date, so `system` is
 *   not quite all the model reads. `cost` is Claude Code's estimate of the call in
 *   dollars at API prices.
 * - `antigravity` delegates to `AntigravityJudge` (`antigravity_judge.py`), which owns
 *   isolation, tool gating and prompt spillover. Because `agy` has no `--system-prompt`
 *   flag and its `.gemini/config/rules/` budget can exclude large instruction files such
 *   as `AGENTS.md` and `SOUL.md` from inline injection, `system` is prepended directly
 *   into the user message. When `images` is non-empty, each PNG is copied into a fresh
 *   temporary directory under `realpath(tmpdir())` with a generic name (`image.png`, or
 *   `image-1.png`, ...), so `read_file` never sees sibling files or the original
 *   filename; the directory is removed once the call finishes. `cost` is priced from
 *   `agy`'s reported token usage at the model's list rates (`MODEL_PRICES` in
 *   `arms.py`), or omitted when the model has no rates or usage is absent.
 */
import { copyFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import AntigravityJudge from "./antigravity_judge.mjs";
import { PYTHON } from "./arms.mjs";

const ASK = { "claude-code": askClaude, antigravity: askAntigravity };

function checkHarness(name, value) {
  if (!Object.hasOwn(ASK, value)) {
    throw new Error(
      `Unsupported ${name}=${JSON.stringify(value)}; expected ${Object.keys(ASK).join(" or ")}`,
    );
  }
  return value;
}

export function evalHarness() {
  return checkHarness("EVAL_HARNESS", process.env.EVAL_HARNESS ?? "claude-code");
}

export function evalJudgeHarness() {
  return process.env.EVAL_JUDGE_HARNESS === undefined
    ? evalHarness()
    : checkHarness("EVAL_JUDGE_HARNESS", process.env.EVAL_JUDGE_HARNESS);
}

async function askClaude({ model, system, prompt, images }) {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.CLAUDE_CONFIG_DIR;
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage["message"]["content"]} */
  const content = [
    ...(await Promise.all(
      images.map(async (file) => ({
        type: /** @type {const} */ ("image"),
        source: {
          type: /** @type {const} */ ("base64"),
          media_type: /** @type {const} */ ("image/png"),
          data: (await readFile(file)).toString("base64"),
        },
      })),
    )),
    { type: "text", text: prompt },
  ];
  async function* input() {
    /** @type {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} */
    const message = {
      type: "user",
      session_id: "",
      parent_tool_use_id: null,
      message: { role: "user", content },
    };
    yield message;
  }
  const cwd = await mkdtemp(join(tmpdir(), "leaf-ask-"));
  try {
    const run = query({
      prompt: input(),
      options: {
        model,
        cwd,
        env,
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
      if (message.subtype !== "success" || message.is_error)
        throw new Error(`Claude did not complete: ${message.subtype}`);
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
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function askAntigravity({ model, system, prompt, images }) {
  const staging =
    images.length > 0
      ? await mkdtemp(join(await realpath(tmpdir()), "leaf-ask-"))
      : null;
  try {
    const staged = [];
    for (const [index, source] of images.entries()) {
      const name = images.length === 1 ? "image.png" : `image-${index + 1}.png`;
      const target = join(staging, name);
      await copyFile(source, target);
      staged.push(target);
    }
    const imageNote =
      staged.length > 0
        ? `Before answering, open and inspect ${
            staged.length === 1 ? "this image" : "these images"
          } with \`read_file\`: ${staged.map((file) => `\`${file}\``).join(", ")}.`
        : "";
    const fullPrompt = [system, imageNote, prompt].filter(Boolean).join("\n\n");
    const judge = new AntigravityJudge({
      config: { model, screenshots: staging, pythonExecutable: PYTHON },
    });
    const response = await judge.callApi(fullPrompt);
    if (response.error) throw new Error(response.error);
    return response;
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}

/**
 * @returns {Promise<{
 *   output: string,
 *   tokenUsage?: { prompt: number, completion: number, cached: number, total?: number },
 *   cost?: number,
 * }>}
 */
export async function ask({ harness, model, system, prompt, images = [] }) {
  return ASK[harness]({ model, system, prompt, images });
}
