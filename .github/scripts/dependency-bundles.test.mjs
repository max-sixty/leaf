import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  isDependencyBundleOutput,
  PAGE_CONTROLS,
} from "../../build/dependency-outputs.mjs";
import { capture, publish } from "./dependency-bundles.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const path = "browser/vendor/test.js";
const serverVendor = "server/vendor/effect.js";
const serverAlias = "server/vendor/effect-Schema.cjs";
const serverLicenses = "server/vendor/effect.LICENSES.txt";
const serverTsconfig = "server/vendor/tsconfig.json";
const sheet = "browser/styles/vendor/page-controls.css";
const syntaxLanguages = "browser/runtime/shared/syntax-languages.js";
const compilerPaths = "browser/types/tsconfig.paths.json";
const publicType = "browser/types/public/vendor/effect-ui.d.ts";
const head = "original-head";
const repo = "owner/leaf";
const run = {
  event: "pull_request",
  head_sha: head,
  head_repository: { full_name: repo },
};
const artifact = {
  head,
  files: [
    { path, content: "new bundle" },
    { path: serverVendor, content: "new server bundle" },
    { path: serverAlias, content: 'module.exports = require("./effect.js").Schema;\n' },
    { path: serverLicenses, content: "new server licenses" },
    { path: serverTsconfig, content: '{"compilerOptions":{"paths":{}}}\n' },
    { path: sheet, content: "new sheet" },
    { path: syntaxLanguages, content: "export const syntaxLanguages = {};\n" },
    { path: compilerPaths, content: '{"compilerOptions":{"paths":{}}}\n' },
    { path: publicType, content: "export {};\n" },
  ],
};

test("the trusted publisher loads its build declaration without installed dependencies", () => {
  const directory = mkdtempSync(join(tmpdir(), "dependency-publisher-"));
  try {
    for (const name of [".github/scripts", "build"])
      mkdirSync(join(directory, name), { recursive: true });
    for (const name of [
      ".github/scripts/dependency-bundles.mjs",
      "build/dependency-outputs.mjs",
    ])
      copyFileSync(new URL(`../../${name}`, import.meta.url), join(directory, name));
    execFileSync(process.execPath, [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(pathToFileURL(join(directory, ".github/scripts/dependency-bundles.mjs")).href)})`,
    ]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("every tracked dependency bundle output is accepted and source files are rejected", () => {
  const tracked = execFileSync(
    "git",
    [
      "ls-files",
      "browser/vendor",
      ":(glob)packages/*/vendor/**",
      "server/vendor",
      "browser/styles/vendor",
      "browser/types/public",
      syntaxLanguages,
      compilerPaths,
    ],
    { cwd: repoRoot, encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  assert.ok(tracked.some((file) => file.startsWith("browser/vendor/")));
  assert.ok(tracked.some((file) => /^packages\/[^/]+\/vendor\/.*\.js$/.test(file)));
  assert.ok(tracked.some((file) => /^packages\/[^/]+\/vendor\/.*\.css$/.test(file)));
  assert.ok(tracked.some((file) => file.endsWith(".LICENSES.txt")));
  for (const required of [
    serverVendor,
    serverAlias,
    serverTsconfig,
    syntaxLanguages,
    compilerPaths,
    PAGE_CONTROLS,
  ])
    assert.ok(tracked.includes(required), `missing tracked output ${required}`);
  assert.deepEqual(
    tracked.filter((file) => !isDependencyBundleOutput(file)),
    [],
  );
  for (const source of [
    "server/main.ts",
    "browser/leaf.js",
    ".github/workflows/ci.yaml",
    "browser/types/tsconfig.json",
    "browser/types/tsconfig.package.json",
    "browser/types/public-globals.ts",
    "browser/types/kernel.ts",
    "browser/types/contract.ts",
    "browser/types/public/../tsconfig.json",
    "browser/types/public/.hidden.d.ts",
    "packages/default/vendor/evil.d.ts",
    "server/vendor/evil.d.ts",
    "build/browser/protocol-baseline.json",
  ])
    assert.equal(isDependencyBundleOutput(source), false, source);
});

test("capture includes changed, new and deleted generated files, but rejects source edits", () => {
  const directory = mkdtempSync(join(tmpdir(), "dependency-bundles-"));
  const previous = process.cwd();
  try {
    process.chdir(directory);
    const git = (...args) => execFileSync("git", args, { stdio: "ignore" });
    git("init", "-q");
    mkdirSync("browser/vendor", { recursive: true });
    mkdirSync("browser/styles/vendor", { recursive: true });
    mkdirSync("browser/runtime/shared", { recursive: true });
    mkdirSync("browser/types", { recursive: true });
    mkdirSync("server/vendor", { recursive: true });
    writeFileSync(path, "old");
    writeFileSync(sheet, "old sheet");
    writeFileSync(syntaxLanguages, "old syntax");
    writeFileSync(compilerPaths, "{}\n");
    writeFileSync(serverVendor, "old server");
    writeFileSync("package.json", "{}");
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "baseline",
    );
    rmSync(path);
    writeFileSync(sheet, "new sheet");
    writeFileSync(syntaxLanguages, "new syntax");
    writeFileSync(compilerPaths, '{"compilerOptions":{"paths":{}}}\n');
    writeFileSync(serverVendor, "new server");
    writeFileSync(serverAlias, 'module.exports = require("./effect.js").Schema;\n');
    writeFileSync(serverLicenses, "licenses");
    writeFileSync(serverTsconfig, "{}\n");
    writeFileSync("browser/vendor/chunk.js", "chunk");
    assert.deepEqual(capture().files, [
      { path: syntaxLanguages, content: "new syntax" },
      { path: sheet, content: "new sheet" },
      { path: compilerPaths, content: '{"compilerOptions":{"paths":{}}}\n' },
      { path, content: null },
      { path: serverVendor, content: "new server" },
      { path: "browser/vendor/chunk.js", content: "chunk" },
      {
        path: serverAlias,
        content: 'module.exports = require("./effect.js").Schema;\n',
      },
      { path: serverLicenses, content: "licenses" },
      { path: serverTsconfig, content: "{}\n" },
    ]);
    symlinkSync("missing.js", path);
    assert.throws(capture, /not a regular file/);
    rmSync(path);
    writeFileSync("package.json", '{"tampered":true}');
    assert.throws(capture, /non-bundle path/);
  } finally {
    process.chdir(previous);
    rmSync(directory, { recursive: true });
  }
});

function endpoint({
  current = head,
  author = "dependabot[bot]",
  extra = [],
  race = false,
  lock = "pnpm-lock.yaml",
} = {}) {
  const calls = [];
  const api = async (method, route, data) => {
    calls.push({ method, route, data });
    if (route.endsWith("/pulls"))
      return [
        {
          number: 42,
          state: "open",
          user: { login: author },
          head: {
            sha: current,
            ref: "dependabot/npm/group",
            repo: { full_name: repo },
          },
        },
      ];
    if (route.includes("/files?")) {
      const page = Number(
        new URL(`https://api.test${route}`).searchParams.get("page") ?? 1,
      );
      const all = [
        ...(lock ? [{ filename: lock }] : []),
        ...extra.map((filename) => ({ filename })),
      ];
      return all.slice((page - 1) * 100, page * 100);
    }
    if (method === "GET") return { tree: { sha: "old-tree" } };
    if (route.endsWith("/trees")) return { sha: "new-tree" };
    if (route.endsWith("/commits")) return { sha: "generated-commit" };
    assert.equal(data.force, false);
    if (race) throw new Error("ref is not a fast forward");
    return {};
  };
  return { api, calls };
}

test("publisher changes only bundles on the exact Dependabot branch and preserves parent custody", async () => {
  const { api, calls } = endpoint({
    extra: ["package.json", "pnpm-workspace.yaml", sheet],
  });
  assert.equal(await publish(api, repo, run, artifact), "generated-commit");
  assert.deepEqual(calls.find((c) => c.route.endsWith("/trees")).data.tree, [
    { path, mode: "100644", type: "blob", content: "new bundle" },
    { path: serverVendor, mode: "100644", type: "blob", content: "new server bundle" },
    {
      path: serverAlias,
      mode: "100644",
      type: "blob",
      content: 'module.exports = require("./effect.js").Schema;\n',
    },
    {
      path: serverLicenses,
      mode: "100644",
      type: "blob",
      content: "new server licenses",
    },
    {
      path: serverTsconfig,
      mode: "100644",
      type: "blob",
      content: '{"compilerOptions":{"paths":{}}}\n',
    },
    { path: sheet, mode: "100644", type: "blob", content: "new sheet" },
    {
      path: syntaxLanguages,
      mode: "100644",
      type: "blob",
      content: "export const syntaxLanguages = {};\n",
    },
    {
      path: compilerPaths,
      mode: "100644",
      type: "blob",
      content: '{"compilerOptions":{"paths":{}}}\n',
    },
    {
      path: publicType,
      mode: "100644",
      type: "blob",
      content: "export {};\n",
    },
  ]);
  assert.deepEqual(
    calls.find((c) => c.route.endsWith("/commits") && c.method === "POST").data.parents,
    [head],
  );
  assert.equal(
    calls.at(-1).route,
    "/repos/owner/leaf/git/refs/heads/dependabot%2Fnpm%2Fgroup",
  );
});

test("publisher refuses untrusted paths, foreign builds and non-dependency source changes before writing", async () => {
  for (const bad of [
    ".github/workflows/ci.yaml",
    "browser/leaf.js",
    "server/main.ts",
    "browser/vendor/../runtime/evil.js",
    "browser/vendor/.hidden.js",
    "browser/vendor/.LICENSES.txt",
    "server/vendor/../main.ts",
    "server/vendor/.hidden.js",
    "server/vendor/other.json",
    "server/vendor/sub/tsconfig.json",
    "server/tsconfig.json",
    "browser/base.css",
    "browser/styles/theme.css",
    "browser/styles/vendor/evil.js",
    "browser/types/tsconfig.json",
    "packages/default/defaults.css",
    "browser/runtime/authored.css",
    "packages/playground/defaults.css",
  ]) {
    const { api, calls } = endpoint();
    await assert.rejects(
      publish(api, repo, run, { head, files: [{ path: bad, content: "bad" }] }),
      /Invalid/,
    );
    assert.equal(calls.length, 0);
  }
  for (const badRun of [
    { ...run, event: "push" },
    { ...run, head_repository: { full_name: "attacker/fork" } },
    { ...run, head_sha: "other-head" },
  ]) {
    const { api, calls } = endpoint();
    await assert.rejects(publish(api, repo, badRun, artifact));
    assert.equal(calls.length, 0);
  }
  for (const options of [
    { extra: ["build/vendor.ts"] },
    { lock: "package-lock.json" },
    { lock: null, extra: ["package.json", "pnpm-workspace.yaml"] },
  ]) {
    const { api, calls } = endpoint(options);
    await assert.rejects(publish(api, repo, run, artifact), /non-bundle source/);
    assert.ok(calls.every((c) => c.method === "GET"));
  }
});

test("publisher paginates PR files past 100 entries when checking dependency outputs", async () => {
  const extra = Array.from(
    { length: 120 },
    (_, i) => `browser/types/public/node_modules/effect/dist/mod-${i}.d.ts`,
  );
  const { api, calls } = endpoint({ extra });
  assert.equal(await publish(api, repo, run, artifact), "generated-commit");
  const filePages = calls.filter((c) => c.route.includes("/files?"));
  assert.equal(filePages.length, 2);

  const { api: badApi } = endpoint({ extra: [...extra, "build/vendor.ts"] });
  await assert.rejects(publish(badApi, repo, run, artifact), /non-bundle source/);
});

test("superseded heads and other authors cannot publish; a race refuses the final write", async () => {
  for (const options of [{ current: "new-head" }, { author: "human" }]) {
    const { api, calls } = endpoint(options);
    assert.equal(await publish(api, repo, run, artifact), "superseded");
    assert.ok(calls.every((c) => c.method === "GET"));
  }
  const { api } = endpoint({ race: true });
  await assert.rejects(publish(api, repo, run, artifact), /not a fast forward/);
});
