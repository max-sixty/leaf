/**
 * `leaf page try`: an agent's script presses a page without the page recording it or
 * showing the user's drafts, and a script that fails or ends early says where.
 *
 * @module-tag integration
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { runMainProcess } from "../commands/cli-test-helpers";
import { writeFiles } from "../platform/fs-test-helpers";
import { makePageRunner } from "../records/contract-test-helpers";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { GIVER_REGISTRY, readWidgetFixture } from "../source/journey-test-helpers";
import { DRAFTS_FILE } from "../storage/files";

const PAGE = `<!doctype html><html lang="en"><head><title>Try</title></head><body><main class="layout-column"><h1 id="title">Try</h1>
<lf-group id="ask" label="Which one?"><h2 id="which">Which one?</h2>
<lf-options id="pick"><lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option></lf-options></lf-group>
<p><button id="broken">Break</button></p>
<script type="module">
document.getElementById("broken").addEventListener("click", async () => { throw new Error("the press broke"); });
</script></main></body></html>`;

const PICKS = `export default async (page) => {
  await page.locator("#two").click();
  await page.locator("#two[selected]").waitFor();
  await page.reload();
  await page.locator("#two[selected]").waitFor();
  console.log("kept", page.viewportSize());
  const held = await page.request.get(new URL("api/drafts", page.url()).href);
  console.log((await held.json()).drafts);
};`;

const FAILS = `export default async (page) => {
  console.log("before");
  await page.locator("#broken").click();
  throw new Error("the script gave up");
};`;

const CRASHES = `export default async (page) => {
  setTimeout(() => { throw new Error("a callback failed"); });
  await page.locator("#never").waitFor();
};`;

const EDITS = `export default async (page) => {
  const editor = page.locator("lf-file-editor");
  await editor.getByText("limit = 50").click();
  await page.keyboard.press("End");
  const saved = page.waitForResponse((answer) => answer.request().method() === "POST" && answer.url().includes("/api/files/"));
  await page.keyboard.type("0");
  await saved;
  await page.reload();
  await editor.getByText("limit = 500").waitFor();
  console.log(await page.locator("lf-text-document").getByText("limit = 500").innerText());
};`;

const GIVES = `export default async (page) => {
  await page.getByRole("button", { name: "Give" }).click();
};`;

describe("`leaf page try`", () => {
  it.live("presses a copy of the page, and says where a script or a press failed", () =>
    makePageRunner({ html: PAGE })("leaf-page-try-", (pageDir, dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        yield* writeFiles(dir, {
          "picks.mjs": PICKS,
          "fails.mjs": FAILS,
          "crashes.mjs": CRASHES,
          "gives.mjs": GIVES,
        });
        yield* DRAFTS_RECORD.write(pathService.join(pageDir, DRAFTS_FILE), {
          store: "s",
          version: 1,
          drafts: { general: { attempt: "a1", text: "Not sent yet", version: 1 } },
          cancelled: {},
        });
        const executable = yield* Effect.promise(() =>
          import("playwright-core").then((pw) => pw.chromium.executablePath()),
        );
        const tryScript = Effect.fnUntraced(function* (name: string) {
          const ran = yield* runMainProcess(
            ["page", "try", pageDir, pathService.join(dir, name)],
            {
              env: {
                XDG_STATE_HOME: pathService.join(dir, "state"),
                LEAF_RENDER_VIEWPORT: "fixed",
                LEAF_BROWSER_EXECUTABLE: executable,
              },
            },
          );
          assert.notStrictEqual(ran.stdout, "", ran.stderr);
          return { exitCode: ran.exitCode, ...JSON.parse(ran.stdout) };
        });

        assert.deepStrictEqual(yield* tryScript("picks.mjs"), {
          exitCode: 0,
          status: 0,
          findings: [],
          printed: "kept {\n  width: 1280,\n  height: 720,\n}\n{}\n",
        });
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(pageDir, "events.jsonl")),
          "",
        );

        const failed = yield* tryScript("fails.mjs");
        assert.deepStrictEqual([failed.exitCode, failed.printed], [1, "before\n"]);
        const [script, press] = failed.findings;
        assert.strictEqual(script.code, "script-failed");
        assert.include(script.text, "the script gave up");
        assert.include(script.text, "fails.mjs:4:");
        assert.strictEqual(press.code, "page-report");
        assert.include(press.text, "the press broke");

        const crashed = yield* tryScript("crashes.mjs");
        assert.strictEqual(crashed.exitCode, 1);
        assert.strictEqual(crashed.findings[0].code, "script-failed");
        assert.include(crashed.printed, "a callback failed");
        assert.include(crashed.printed, "crashes.mjs:2:");

        // The user's own file is theirs to change, whatever a script types into the editor.
        const config = pathService.join(dir, "config.toml");
        yield* writeFiles(dir, { "config.toml": "limit = 50\n", "edits.mjs": EDITS });
        const env = { XDG_STATE_HOME: pathService.join(dir, "state") };
        for (const args of [
          ["page", "init", "--package", "file-editor", pageDir],
          ["file", "bind", pageDir, "config", config],
        ]) {
          const ran = yield* runMainProcess(args, { env });
          assert.strictEqual(ran.exitCode, 0, ran.stderr);
        }
        yield* writeFiles(pageDir, {
          "index.html": PAGE.replace(
            "</main>",
            '<lf-file-editor id="edit" source="config"></lf-file-editor><lf-text-document id="read" source="config"></lf-text-document></main>',
          ),
        });
        const edited = yield* tryScript("edits.mjs");
        assert.deepStrictEqual(
          [edited.findings, edited.printed.trim()],
          [[], "limit = 500"],
        );
        assert.strictEqual(yield* fs.readFileString(config), "limit = 50\n");
        // What a press has a widget publish is held to the widget's declaration.
        yield* writeFiles(pageDir, {
          "page/registry.json": JSON.stringify(GIVER_REGISTRY),
          "page/widgets/lf-giver.js": yield* readWidgetFixture("output-on-press"),
          "index.html": PAGE.replace(
            "</main>",
            '<lf-giver id="giver"></lf-giver></main>',
          ),
        });
        const gave = yield* tryScript("gives.mjs");
        assert.strictEqual(gave.exitCode, 1);
        assert.deepStrictEqual(
          gave.findings.map((f: { code: string; values: { output: string } }) => [
            f.code,
            f.values.output,
          ]),
          [
            ["invalid-output", "pick"],
            ["invalid-output", "picked"],
          ],
        );
      }),
    ),
  );
});
