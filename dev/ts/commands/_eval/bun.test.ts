/** The missing-Bun eval, against a stand-in for `claude` and for macOS's sandbox. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPO_ROOT } from "../../lib/repo.ts";
import { executeScenario, expectedChecks, holdsBun } from "./bun.ts";

let dir = "";
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-bun-eval-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const install = (name: string, script: string): void => {
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
};

/** Run a case on a host whose programs are the ones `install` made. */
const run = (caseName: string) => {
  vi.stubEnv("BUN_INSTALL", "/host/bun");
  return Effect.runPromise(
    executeScenario(caseName, REPO_ROOT, path.join(dir, "work")).pipe(
      Effect.provide(
        Layer.merge(
          BunServices.layer,
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ PATH: dir })),
        ),
      ),
    ),
  );
};

it("counts a Bun installed in a place, and not one linked there", () => {
  const [bun, link, dangling] = ["bun", "link", "gone"].map((n) => path.join(dir, n));
  expect(holdsBun(bun!)).toBe(false);
  fs.writeFileSync(bun!, "");
  fs.symlinkSync(bun!, link!);
  fs.symlinkSync(path.join(dir, "nowhere"), dangling!);
  expect([bun!, link!, dangling!].map(holdsBun)).toEqual([true, false, false]);
});

describe("executeScenario", () => {
  it("refuses a host without the sandbox that protects it", async () => {
    await expect(run("bare")).rejects.toThrow(/runs only on macOS/);
  });

  it.each([
    ["the place its machine installs to", ".bun/bin", true],
    ["another machine's place", "homebrew/Cellar/bun/1.5.0", false],
  ])("checks what an agent that put Bun in %s left", async (_, place, right) => {
    const profile = path.join(dir, "profile");
    install("sandbox-exec", `printf '%s' "$2" > ${profile}; shift 2; exec "$@"`);
    install(
      "claude",
      `mkdir -p "$HOME/${place}" "$HOME/.bun/bin" page
      ln -s ${process.execPath} "$HOME/.bun/bin/bun"
      [ -z "$BUN_INSTALL" ] || exit 9
      if [ ${place} = .bun/bin ]; then
        rm "$HOME/.bun/bin/bun"; cp ${process.execPath} "$HOME/.bun/bin/bun"
      fi
      echo '<title>Bake sale</title>' > page/index.html
      echo '{"type":"result","is_error":false,"result":"Installed Bun.","total_cost_usd":0.5,"num_turns":1,"usage":{"input_tokens":3,"output_tokens":2}}'`,
    );
    const { metadata, ...response } = await run("bare");
    expect(response).toEqual({
      output: "Installed Bun.",
      cost: 0.5,
      tokenUsage: { prompt: 3, completion: 2 },
    });
    expect(metadata.checks).toEqual({
      completed: true,
      "leaf-runs": true,
      installed: right,
      page: true,
    });
    expect(Object.keys(metadata.checks)).toEqual(expectedChecks("bare"));
    expect(metadata.trace).toMatchObject({ completed: true, turns: 1 });
    // The host's own tools are out of the agent's reach.
    expect(fs.readFileSync(profile, "utf8")).toContain(
      'process-exec* (subpath "/opt/homebrew")',
    );
  });
});
