import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import pins from "../../../arms.json" with { type: "json" };
import {
  chooseArms,
  HARNESSES,
  JUDGE_MODELS,
  MODEL_PRICES,
  MODELS,
  PAYLOAD,
  priceUsage,
  scrubApiKeys,
} from "../arms.ts";

const made: Array<string> = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("model pins and prices", () => {
  it("reads the pins of dev/arms.json, and prices every one of them", () => {
    expect(MODELS).toEqual(pins.models);
    expect(JUDGE_MODELS).toEqual(pins.judge_models);
    expect(MODEL_PRICES).toEqual(pins.model_prices);
    expect(HARNESSES).toEqual(["claude-code", "codex", "antigravity"]);
    const usage = { input_tokens: 1, output_tokens: 1 };
    for (const model of Object.values({ ...MODELS, ...JUDGE_MODELS })) {
      expect(priceUsage(usage, model), model).not.toBeNull();
    }
  });

  it("charges each kind of token at its own rate", () => {
    expect(
      priceUsage(
        {
          input_tokens: 1000,
          output_tokens: 100,
          cache_read_input_tokens: 10_000,
          cache_creation_input_tokens: 3000,
          cache_creation: { ephemeral_1h_input_tokens: 1000 },
        },
        "claude-opus-5-6[1m]",
      ),
    ).toBe((1000 * 4 + 2000 * 5 + 1000 * 8 + 10_000 * 0.2 + 100 * 20) / 1e6);
    // A family with no write rate of its own writes at its input rate.
    expect(
      priceUsage(
        { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 },
        "gemini-4-neon-high",
      ),
    ).toBe(3);
  });

  it("leaves an unknown cost unknown", () => {
    const usage = { input_tokens: 1, output_tokens: 1 };
    expect(priceUsage(usage, "some-other-model")).toBeNull();
    expect(priceUsage(usage, undefined)).toBeNull();
    expect(priceUsage({ input_tokens: 1 }, "claude-opus-5-6")).toBeNull();
    expect(priceUsage(null, "claude-opus-5-6")).toBeNull();
  });
});

it("scrubs every provider's API key and nothing else", () => {
  expect(
    scrubApiKeys({
      OPENAI_API_KEY: "a",
      CODEX_API_KEY: "b",
      ANTHROPIC_API_KEY: "c",
      GEMINI_API_KEY: "d",
      PATH: "/bin",
    }),
  ).toEqual({ PATH: "/bin" });
});

it("builds eval arms that hold the plugin payload and run, and nothing else", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-payload-arms-"));
  made.push(scratch);
  const arms = await Effect.runPromise(
    chooseArms("HEAD", scratch, { paths: PAYLOAD }).pipe(
      Effect.provide(BunServices.layer),
    ),
  );
  const top = new Set(PAYLOAD.map((entry) => entry.split("/")[0]));
  for (const { directory } of [arms.head, arms.base!]) {
    expect(fs.readdirSync(directory).filter((name) => !top.has(name))).toEqual([]);
    expect(fs.existsSync(path.join(directory, "bin", "leaf"))).toBe(true);
  }
});
