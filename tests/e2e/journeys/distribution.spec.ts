/** The website's prepared install needs no compiler, including for custom packages.
 *
 *  Exercises the copied launcher, compiled kernel, render probes, live server, and
 *  offline exported document with failing shims shadowing node/npm/npx/pnpm on PATH. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { expect, siteTest as test, startServerProcess } from "./site-helpers.ts";

const PAGE = leafPage(
  "Prepared install",
  `<lf-group id="plan" label="Which plan should lead?">
<h2>Which plan should lead?</h2>
<lf-options id="plan-options">
<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
</lf-options></lf-group>
<lf-group id="ask" label="Go ahead?"><lf-risk-note id="risk"></lf-risk-note></lf-group>
<lf-group id="prepared-q" label="Which label?">
<lf-playground id="prepared-playground" controls="top">
<form><label id="label">Label <input name="label" value="Prepared"></label><button>Use these settings</button></form>
<p>Native initial drawing works.</p>
<output name="summary">Use <output for="label"></output>.</output>
</lf-playground></lf-group>`,
);

function runCmd(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: SERVED_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout);
          return;
        }
        reject(
          new Error(`${command} ${args.join(" ")} failed:\n${stdout}\n${stderr}`, {
            cause: err,
          }),
        );
      },
    );
  });
}

test("prepared install authors custom packages, checks, serves, and exports without compilers", async ({
  browser,
  isolatedSession,
  websiteServers,
}) => {
  const workDir = path.join(isolatedSession.dir, "dist-journey");
  fs.mkdirSync(workDir, { recursive: true });
  const install = path.join(workDir, "install");

  await runCmd(
    path.join(REPO_ROOT, "dev", "leaf-dev"),
    ["site", "distribution", "--output", install],
    { cwd: REPO_ROOT, env: isolatedSession.env },
  );
  expect(fs.readFileSync(path.join(install, "LICENSE"))).toEqual(
    fs.readFileSync(path.join(REPO_ROOT, "LICENSE")),
  );

  const blocked = path.join(workDir, "blocked");
  fs.mkdirSync(blocked);
  for (const name of ["node", "npm", "npx", "pnpm"] as const) {
    const shim = path.join(blocked, name);
    fs.writeFileSync(
      shim,
      "#!/bin/sh\necho 'unexpected consumer compiler' >&2\nexit 91\n",
      "utf8",
    );
    fs.chmodSync(shim, 0o755);
  }

  const consumerState = path.join(workDir, "state");
  const consumerEnv = {
    ...isolatedSession.env,
    XDG_STATE_HOME: consumerState,
    PATH: `${blocked}${path.delimiter}${isolatedSession.env["PATH"] ?? ""}`,
  };

  const launcher = path.join(install, "bin", "leaf");
  const leaf = (...args: string[]) =>
    runCmd(launcher, args, { cwd: workDir, env: consumerEnv });

  await leaf("package", "init", "custom", "--widget", "lf-risk-note");
  const custom = path.join(workDir, "custom");
  const helpersDir = path.join(custom, "widgets", "helpers");
  fs.mkdirSync(helpersDir, { recursive: true });
  fs.writeFileSync(
    path.join(helpersDir, "État+v1.mjs"),
    'export * from "/runtime/widget-api.js";\n',
    "utf8",
  );
  const widgetPath = path.join(custom, "widgets", "lf-risk-note.js");
  fs.writeFileSync(
    widgetPath,
    `import "/widgets/helpers/État+v1.mjs";\n${fs.readFileSync(widgetPath, "utf8")}`,
    "utf8",
  );
  await leaf("package", "check", "custom");

  const pageDir = path.join(workDir, "page");
  await leaf(
    "page",
    "init",
    "--package",
    "reading",
    "--package",
    "./custom",
    "--package",
    "diagram",
    "--package",
    "playground",
    pageDir,
  );
  fs.writeFileSync(path.join(pageDir, "index.html"), PAGE, "utf8");
  await leaf("page", "check", pageDir, "--render");
  await leaf("page", "publish", pageDir, "--text", "Prepared installation verified");

  const exported = path.join(workDir, "export.html");
  const server = await startServerProcess(
    launcher,
    ["server", "run", "--lifetime", "temporary", pageDir],
    { cwd: workDir, env: consumerEnv },
    ({ url }) => String(url),
  );
  websiteServers.push(server);
  for (const target of [server.origin, pathToFileURL(exported).href]) {
    const isLive = target === server.origin;
    if (!isLive) {
      await leaf("page", "export", pageDir, "--out", exported, "--runtime");
    }
    const tab = await browser.newPage();
    await tab.goto(target);
    await expect(tab.locator("body")).toHaveAttribute("data-lf-presented", "1");
    await expect(
      tab.locator("lf-risk-note").getByRole("button", { name: "Yes" }),
    ).toBeVisible();
    const playground = tab.locator("#prepared-playground");
    await expect(playground.locator("input[name=label]")).toHaveValue("Prepared");
    await expect(playground.locator("output[name=summary]")).toContainText(
      "Use Prepared.",
    );
    const choice = tab.locator("#flag-first .lf-pick");
    if (isLive) {
      const [admitted] = await Promise.all([
        tab.waitForResponse(
          (response) =>
            response.url().split("?", 1)[0]!.endsWith("/api/event") &&
            response.request().method() === "POST",
        ),
        choice.click(),
      ]);
      expect(admitted.ok()).toBe(true);
    } else {
      await expect(choice).toHaveAttribute("aria-disabled", "true");
    }
    await expect(choice).toHaveAttribute("aria-checked", "true");
  }
});
