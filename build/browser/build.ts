#!/usr/bin/env bun
/**
 * Build Leaf's committed browser outputs from locked contributor dependencies.
 * Invoke through pnpm run build:browser or check:browser; pnpm verifies that the
 * installed dependencies match the manifest and lock before either script runs.
 *
 * Run with --check to compare a fresh build with committed bytes without writing them
 * (pre-commit's `typecheck` hook checks `browser/types/tsconfig.json`, while a write
 * build type-checks before emitting). This module builds the framework's third-party packages, and writes and checks every other committed built output
 * beside them: Leaf's generated page-control and face sheets (`build/styles.ts`), the
 * page protocol's types, the event records and the served state (`contract-types.ts`),
 * and the baseline its schemas are held to (`protocol.ts`), Leaf's mark
 * (`browser/icon.svg`, from the panel icon's shapes in
 * `browser/runtime/shared/svg-shapes.ts`), the shipped package
 * interface declarations under `browser/types/public/` (`public-types.ts`), the
 * `registry.d.ts` of the layer and of each bundled package (`server/source/registry-types.ts`), and the
 * third-party bundles and the runtime's table of their grammars (`build/vendor.ts`).
 * The layer's `vendor/`, each package's, `server/vendor/`, and `browser/types/public/`
 * hold nothing else, so a file there that no build writes is stale. Leaf installation,
 * vendoring, activation, and export never invoke this tool.
 * The compiler's layer paths are generated into `tsconfig.paths.json` from the
 * package directories, so its CLI and editors resolve the same installed modules.
 *
 * Third-party packages are minified builds from the lock and the adaptations in
 * `build/vendor.ts`. `shipped.ts` decides whether each output's imports resolve on
 * every page and writes notices for the packages that reached them, as it does for
 * every vendored bundle.
 */
import { readFile, readdir, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { RegistryObject } from "../../server/source/registry.ts";
import { generatePackageTypes } from "../../server/source/registry-types.ts";
import { contractTypes, kernelTypes, protocolSchemas } from "./contract-types.ts";
import { baselineSchemas, protocolBreaks, type BaselineSchemas } from "./protocol.ts";
import {
  COMPILER_PATHS,
  PUBLIC_TYPES_DIR,
  SERVER_VENDOR_DIR,
  isDependencyBundleOutput,
} from "../dependency-outputs.mjs";
import { styleOutputs } from "../styles.ts";
import { serverVendorOutputs, vendorOutputs, vendorTypePaths } from "../vendor.ts";
import { publicTypeOutputs } from "./public-types.ts";
import { leafIconSvg } from "../../browser/runtime/shared/svg-shapes.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** The type check's configurations and the declarations of the bundles it reads. */
const typeRoot = "browser/types";

const isEnoent = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "ENOENT";

/** The layer's directory, then each package's in name order. */
const sourceRoots = async (directory: string): Promise<string[]> => [
  "browser",
  ...(await readdir(path.join(directory, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => `packages/${name}`)
    .sort(),
];

const readOutput = (file: string): Promise<Buffer | null> =>
  readFile(file).catch((error: unknown) => {
    if (!isEnoent(error)) throw error;
    return null;
  });

/** Throw with missing or outdated outputs and `orphaned` files under `message`. */
async function checkGeneratedFiles(
  outputs: ReadonlyMap<string, Buffer>,
  directory: string,
  message: string,
  orphaned: readonly string[] = [],
): Promise<void> {
  const stale = [...orphaned];
  for (const [name, expected] of outputs) {
    const actual = await readOutput(path.join(directory, name));
    if (!actual?.equals(expected)) stale.push(name);
  }
  if (stale.length) throw new Error(`${message}:\n${stale.join("\n")}`);
}

/** Compiler paths for the rooted URLs the layer serves, with the framework's bundles
 * typed from the packages they bundle. */
export async function compilerPaths(directory = root): Promise<Buffer> {
  const roots = await sourceRoots(directory);
  const paths = {
    ...Object.fromEntries(
      Object.entries(vendorTypePaths()).map(([name, entries]) => [
        name,
        entries.map((entry) => path.relative(path.join(root, typeRoot), entry)),
      ]),
    ),
    ...Object.fromEntries(
      ["vendor", "widgets"].map((kind) => [
        `/${kind}/*`,
        roots.map((base) => path.posix.relative(typeRoot, `${base}/${kind}/*`)),
      ]),
    ),
    "/runtime/*": [path.posix.relative(typeRoot, "browser/runtime/*")],
    // The name an export's import map gives each runtime module
    // (server/pages/exporting.ts), which the script that draws the export imports by
    // (static-export.js).
    "leaf:/runtime/*": [path.posix.relative(typeRoot, "browser/runtime/*")],
    "/probes/*": ["../../server/render/render-probes/*"],
  };
  return Buffer.from(`${JSON.stringify({ compilerOptions: { paths } }, null, 2)}\n`);
}

// Every schema a page's log, `layer.json`, and `drafts.json` at the current protocol
// rely on, as it last stood (`protocol.ts`). It is an output, so a build that passes
// moves it forward. A build refuses a change to it at the same protocol.
const baselineName = "build/browser/protocol-baseline.json";

// JSON with a key per line to `depth` levels and each value below on one line, so the
// baseline's diff names the event kinds and records a change moved.
function layout(value: unknown, depth: number, indent = ""): string {
  if (!depth || value === null || typeof value !== "object" || Array.isArray(value))
    return JSON.stringify(value);
  const inner = `${indent}  `;
  const entries = Object.entries(value).map(
    ([key, item]) =>
      `${inner}${JSON.stringify(key)}: ${layout(item, depth - 1, inner)}`,
  );
  return `{\n${entries.join(",\n")}\n${indent}}`;
}

async function protocolOutputs(): Promise<{
  readonly kernel: string;
  readonly contract: string;
  readonly baseline: string;
}> {
  const schemas = await protocolSchemas();
  const baseline = JSON.parse(
    await readFile(path.join(root, baselineName), "utf8"),
  ) as BaselineSchemas;
  const held = baselineSchemas(schemas);
  const refused = protocolBreaks(baseline, held);
  if (refused.length)
    throw new Error(
      `Schemas changed at page protocol ${baseline.protocol}:\n${refused.join("\n")}\nBump $events.protocol in browser/runtime/kernel-registry.json (or undo an unintended schema change), then run pnpm run build:browser.`,
    );
  return {
    kernel: kernelTypes(schemas),
    contract: contractTypes(schemas),
    baseline: `${layout(held, 3)}\n`,
  };
}

/** Generate fresh `registry.d.ts` bytes for the layer and each bundled package that keeps one. */
async function packageTypeOutputs(): Promise<Map<string, Buffer>> {
  const outputs = new Map<string, Buffer>();
  const defaultRaw = await readOutput(
    path.join(root, "packages/default/registry.json"),
  );
  const sharedLayer = defaultRaw
    ? (JSON.parse(defaultRaw.toString("utf8")) as RegistryObject)
    : undefined;
  for (const base of await sourceRoots(root)) {
    const dts = `${base}/registry.d.ts`;
    if (!(await readOutput(path.join(root, dts)))) continue;
    const raw = await readOutput(path.join(root, `${base}/registry.json`));
    if (!raw) continue;
    const pkgRegistry = JSON.parse(raw.toString("utf8")) as RegistryObject;
    outputs.set(dts, Buffer.from(generatePackageTypes(pkgRegistry, sharedLayer)));
  }
  return outputs;
}

// One strict program checks all maintained browser modules, including modules no
// entry point imports yet. Public bundle paths resolve through their source entries
// to the installed dependencies' declarations.
function typecheck(): void {
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules/@effect/tsgo/dist/effect-tsgo.cjs"),
      "tsrs",
      "--project",
      `${typeRoot}/tsconfig.json`,
      "--pretty",
      "false",
    ],
    { cwd: root, stdio: "inherit" },
  );
}

const staleMessage =
  "Stale browser output; rebuild it with `pnpm install --frozen-lockfile && pnpm run build:browser`";

const missing = (error: unknown): never[] => {
  if (!isEnoent(error)) throw error;
  return [];
};

/**
 * The directories this build owns whole: the layer's `vendor/`, each package's,
 * `server/vendor/`, and `browser/types/public/`. Every file in them is an output, so one
 * the build no longer writes is stale.
 */
async function ownedDirectories(directory: string): Promise<string[]> {
  return [
    ...(await sourceRoots(directory)).map((base) => `${base}/vendor`),
    SERVER_VENDOR_DIR,
    PUBLIC_TYPES_DIR,
  ];
}

export async function checkOutputs(
  outputs: ReadonlyMap<string, Buffer>,
  directory = root,
): Promise<void> {
  const stale: string[] = [];
  for (const owned of await ownedDirectories(directory))
    for (const file of await readdir(path.join(directory, owned), {
      recursive: true,
      withFileTypes: true,
    }).catch(missing))
      if (file.isFile()) {
        const name = path
          .relative(directory, path.join(file.parentPath, file.name))
          .split(path.sep)
          .join("/");
        if (!outputs.has(name)) stale.push(name);
      }
  await checkGeneratedFiles(outputs, directory, staleMessage, stale);
}

async function writeOutputs(outputs: ReadonlyMap<string, Buffer>): Promise<void> {
  for (const [name, bytes] of outputs) {
    const destination = path.join(root, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
}

async function main(args: readonly string[]): Promise<void> {
  const usage = "Usage: bun build/browser/build.ts [--check]";
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      `${usage}\n\nBuild committed browser ESM, or check it without writing. Run pnpm install --frozen-lockfile first.`,
    );
    return;
  }
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error(usage);
  const check = args[0] === "--check";

  // The type checker reads these outputs from disk before we build the rest.
  const { kernel, contract, baseline } = await protocolOutputs();
  const inputs = new Map<string, Buffer>([
    [COMPILER_PATHS, await compilerPaths()],
    [`${typeRoot}/kernel.ts`, Buffer.from(kernel)],
    [`${typeRoot}/contract.ts`, Buffer.from(contract)],
    ...(await packageTypeOutputs()),
  ]);
  if (check) await checkGeneratedFiles(inputs, root, staleMessage);
  else {
    await writeOutputs(inputs);
    typecheck();
  }

  const outputs = new Map<string, Buffer>([
    [baselineName, Buffer.from(baseline)],
    ["browser/icon.svg", Buffer.from(leafIconSvg())],
  ]);
  for (const producer of [
    styleOutputs,
    vendorOutputs,
    publicTypeOutputs,
    serverVendorOutputs,
  ])
    for (const [name, bytes] of await producer()) {
      if (!isDependencyBundleOutput(name))
        throw new Error(
          `Dependency build output "${name}" is not accepted by isDependencyBundleOutput`,
        );
      outputs.set(name, bytes);
    }

  if (check) await checkOutputs(outputs);
  else {
    for (const owned of await ownedDirectories(root))
      await rm(path.join(root, owned), { force: true, recursive: true });
    await writeOutputs(outputs);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
