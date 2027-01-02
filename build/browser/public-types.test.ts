/** End-to-end verification of Leaf's shipped public package `.d.ts` declarations
 * (`build/browser/public-types.ts` and `browser/types/tsconfig.package.json`). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { API } from "typescript/async";
import kernel from "../../browser/runtime/kernel-registry.json" with { type: "json" };
import { publicRuntimeEntries } from "../../server/platform/runtime-entries.ts";
import { PUBLIC_TYPES_DIR } from "../dependency-outputs.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tscBin = path.join(root, "node_modules/typescript/bin/tsc");
const leafBin = path.join(root, "bin/leaf");

function createIsolatedLeafCheckout(scratch: string): string {
  const leafDir = path.join(scratch, "installed-leaf");
  mkdirSync(path.join(leafDir, "browser/types"), { recursive: true });
  // Copy only the shipped package config, the declarations it names and
  // `browser/types/public/` into an isolated Leaf checkout with no `node_modules` of its
  // own and no `build/`.
  for (const file of ["tsconfig.package.json", "package-imports.d.ts"]) {
    cpSync(
      path.join(root, "browser/types", file),
      path.join(leafDir, "browser/types", file),
    );
  }
  cpSync(path.join(root, PUBLIC_TYPES_DIR), path.join(leafDir, PUBLIC_TYPES_DIR), {
    recursive: true,
  });
  return leafDir;
}

function createExternalPackageFixture() {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "leaf-pkg-tsc-")));
  const leafDir = createIsolatedLeafCheckout(scratch);
  const pkgDir = path.join(scratch, "my-package");
  mkdirSync(path.join(pkgDir, "widgets"), { recursive: true });
  mkdirSync(path.join(pkgDir, "vendor"), { recursive: true });

  // Exercise `leaf package init --widget`, which writes erasable `.ts` + `registry.d.ts` directly.
  const initRun = spawnSync(
    leafBin,
    ["package", "init", pkgDir, "--widget", "lf-signoff"],
    {
      cwd: scratch,
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: path.join(scratch, "state") },
    },
  );
  assert.equal(
    initRun.status,
    0,
    `leaf package init failed:\n${initRun.stdout}${initRun.stderr}`,
  );

  // Package's own local helper and vendored library beside `vendor/local.d.ts`.
  writeFileSync(
    path.join(pkgDir, "widgets/helper.ts"),
    "export function formatCount(n: number): string { return `${n} items`; }\n",
  );
  writeFileSync(
    path.join(pkgDir, "vendor/local.d.ts"),
    "export declare function localFormat(value: string): string;\n",
  );

  // Bundled packages' real widgets verbatim beside their `registry.d.ts`, exercising
  // `/vendor/effect-ui.js` (`View`), `LivePages`, `PageHistory`, and `widgetContract`.
  for (const name of ["monitoring", "fleet", "inbox", "work"]) {
    cpSync(path.join(root, "packages", name), path.join(pkgDir, "widgets", name), {
      recursive: true,
      filter: (src) => path.basename(src) !== "scripts",
    });
  }
  cpSync(
    path.join(root, "packages/default/widgets/lf-activity.ts"),
    path.join(pkgDir, "widgets/lf-activity.ts"),
  );

  // Import every public runtime and vendor module declared in `$public-modules`,
  // exercise Effect UI augmentations (`Html.Host`), recursive `readWork` plan types,
  // CodeMirror statics, globals, and negative type checks against internal/unprovided/malformed APIs.
  const publicVendorUrls = kernel["$public-modules"].paths.filter((url) =>
    url.startsWith("/vendor/"),
  );
  const vendorImports = publicVendorUrls.map(
    (url, index) => `import * as pubVendor${index} from ${JSON.stringify(url)};`,
  );
  const vendorRefs = publicVendorUrls.map((_, index) => `pubVendor${index}`).join(", ");
  const runtimeImports = publicRuntimeEntries.map(
    (entry, index) => `import * as pub${index} from "/${entry}";`,
  );
  const runtimeRefs = publicRuntimeEntries.map((_, index) => `pub${index}`).join(", ");
  writeFileSync(
    path.join(pkgDir, "widgets/lf-all-public.ts"),
    [
      ...vendorImports,
      ...runtimeImports,
      'import { Command, Component, Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";',
      'import { computePosition, flip, offset } from "/vendor/floating-ui.esm.js";',
      'import { leafEditorView, readAtom, readThreads, readWork, RecordAction, renderHost, scrollIntoView, ThreadCards, Threads, type WidgetComponent, widgetProps, type WidgetState, Work } from "/runtime/leaf.js";',
      'import { buttonAttributes } from "/runtime/lib/controls.js";',
      'import { syntax } from "/runtime/lib/syntax-tokens.js";',
      'import { formatCount } from "./helper.js";',
      'import { localFormat } from "../vendor/local.js";',
      "",
      "// Negative: internal runtime module and extensionless lib imports are not exposed.",
      "// @ts-expect-error private runtime path must not resolve",
      'import { runtimeAtoms } from "/runtime/state/context.js";',
      "// @ts-expect-error public library imports must carry the browser's .js extension",
      'import { buttonView as missingExt } from "/runtime/lib/controls";',
      "",
      `export const allPublic = [${vendorRefs}, ${runtimeRefs}, computePosition, flip, offset, scrollIntoView, ThreadCards, missingExt];`,
      "",
      "// Positive: modern Set methods (`ESNext`) work alongside strict lib checks.",
      "export const mergedSet: Set<number> = new Set([1]).union(new Set([2]));",
      "",
      "// Positive: Effect UI module augmentation (`Html.Host`) remains intact.",
      'export type HtmlHostService = Command.FrameworkServices["HtmlHost"];',
      'export const readHost = Command.make("ReadHost", {}, () =>',
      "  Effect.gen(function* () {",
      "    yield* Html.Host;",
      "    return Component.noop;",
      "  }),",
      ");",
      "",
      "// Positive: recursive `readWork(get).work.plan` and `Work` UiAtom keep typed `PlanStep` (not `any`).",
      "const plan = readWork(readAtom).work.plan;",
      "const nestedStep = plan[0]?.steps[0];",
      "export const nestedStepId: string | undefined = nestedStep?.record.id;",
      "// @ts-expect-error nested PlanStep record must not collapse to `any`",
      "export const badNestedStep: number | undefined = nestedStep?.record;",
      "export const workFromAtom = readAtom(Work.atom);",
      "export const workPlanStepId: string | undefined = workFromAtom.work.plan[0]?.steps[0]?.record.id;",
      "export const threadsFromAtom = readAtom(Threads.atom);",
      "export const threadPhase: string = threadsFromAtom.phase;",
      "",
      "// Positive: `leafEditorView` preserves CodeMirror statics and prototype typing.",
      "export function readEditorStatics(cm: Parameters<typeof leafEditorView>[0]) {",
      "  const View = leafEditorView(cm);",
      "  return [View.updateListener, View.theme, View.caretAt, View.prototype.placeSelection] as const;",
      "}",
      "",
      "// Positive & negative: `syntax` continuation state rejects arbitrary objects.",
      "export async function runSyntax() {",
      '  const first = await syntax("const x = 1;", "javascript");',
      '  await syntax("const y = 2;", "javascript", first.state);',
      "  // @ts-expect-error arbitrary object is not a valid tokenizer continuation state",
      '  await syntax("const z = 3;", "javascript", {});',
      "}",
      "",
      "// Positive & negative: global `LeafActionRole` and `Element` properties.",
      'const role: LeafActionRole = "answer";',
      "// @ts-expect-error invalid action role must fail",
      'const badRole: LeafActionRole = "not-a-role";',
      "export function readGlobals(el: Element) {",
      "  return [buttonAttributes(role), el.lfDrawn?.source.tag, el.lfParts, badRole, runtimeAtoms] as const;",
      "}",
      "",
      "// Negative: unprovided external service and colliding internal service key both fail.",
      'class UnprovidedService extends Command.Service<UnprovidedService>()("pkg/Unprovided") {}',
      'class CollidingInternalService extends Command.Service<CollidingInternalService>()("leaf/ThreadActions") {}',
      'const badUnprovidedMount = Mount.make("BadUnprovided", {}, () =>',
      "  Effect.gen(function* () {",
      "    yield* UnprovidedService;",
      "    return Component.noop;",
      "  }),",
      ");",
      'const badCollidingMount = Mount.make("BadColliding", {}, () =>',
      "  Effect.gen(function* () {",
      "    yield* CollidingInternalService;",
      "    return Component.noop;",
      "  }),",
      ");",
      "const BadUnprovided = Html.component({",
      '  name: "BadUnprovided",',
      "  props: Schema.Struct(widgetProps),",
      "  model: Schema.Struct({}),",
      "  message: UiSchema.TaggedEnum({}),",
      "}).make({",
      "  init: () => ({}),",
      "  update: {},",
      "  view: (h) => renderHost(h, (root) => root.children(h.div.onMount(badUnprovidedMount({})))),",
      "});",
      "const BadColliding = Html.component({",
      '  name: "BadColliding",',
      "  props: Schema.Struct(widgetProps),",
      "  model: Schema.Struct({}),",
      "  message: UiSchema.TaggedEnum({}),",
      "}).make({",
      "  init: () => ({}),",
      "  update: {},",
      "  view: (h) => renderHost(h, (root) => root.children(h.div.onMount(badCollidingMount({})))),",
      "});",
      "// @ts-expect-error unprovided Effect service must not satisfy WidgetComponent",
      "export const badUnprovidedWidget = BadUnprovided satisfies WidgetComponent;",
      "// @ts-expect-error colliding internal service key with incompatible shape must fail",
      "export const badCollidingWidget = BadColliding satisfies WidgetComponent;",
      "",
      "// Positive: complete Effect UI widget reading threads, state, local helper, and local vendor.",
      "const Msg = UiSchema.TaggedEnum({ Pick: { value: Schema.String } });",
      "const Demo = Html.component({",
      '  name: "Demo",',
      "  props: Schema.Struct(widgetProps),",
      "  model: Schema.Struct({}),",
      "  message: Msg,",
      "  reads: { threads: Threads, work: Work },",
      "}).make({",
      "  init: () => ({}),",
      "  update: {",
      "    Pick: ($, { value }) =>",
      '      $.run(RecordAction.make({ verb: "pick", detail: { value } }).pipe(Command.asNoop)),',
      "  },",
      "  view: (h) => {",
      "    const state: WidgetState | undefined = h.props.state;",
      "    const threads = readThreads(readAtom);",
      "    const count = localFormat(formatCount(h.reads.threads.threads.length + h.reads.work.all.length + threads.threads.length + (state ? 1 : 0)));",
      "    return renderHost(h, (root) =>",
      '      root.children(h.button.attrs(buttonAttributes("answer")).on("click", Msg.Pick({ value: count })).children(count)),',
      "    );",
      "  },",
      "});",
      "export default Demo satisfies WidgetComponent;",
      "",
    ].join("\n"),
  );

  return { scratch, leafDir, pkgDir };
}

test("external TypeScript packages type-check cleanly against shipped declarations with nothing installed", () => {
  const { scratch, leafDir, pkgDir } = createExternalPackageFixture();
  try {
    // Documented zero-setup CLI check: `bun check --no-script -p <leaf>/browser/types/tsconfig.package.json widgets`
    // runs without a package `tsconfig.json` or `.leaf` symlink.
    const bunCheck = spawnSync(
      process.execPath,
      [
        "check",
        "--no-script",
        "--no-pretty",
        "-p",
        path.join(leafDir, "browser/types/tsconfig.package.json"),
        "widgets",
      ],
      { cwd: pkgDir, encoding: "utf8" },
    );
    assert.equal(
      bunCheck.status,
      0,
      `External package bun check failed:\n${bunCheck.stdout}${bunCheck.stderr}`,
    );

    // Follow the documented `.leaf` symlink workflow so `extends` stays portable across
    // updates, from the package's own directory and from the one that holds it.
    const directories = [pkgDir, scratch];
    for (const dir of directories) symlinkSync(leafDir, path.join(dir, ".leaf"));

    const baseConfig = {
      extends: "./.leaf/browser/types/tsconfig.package.json",
      compilerOptions: {
        skipLibCheck: false,
      },
    };
    const configs: readonly [string, Record<string, unknown>][] = [
      ["default strict", baseConfig],
      [
        "exactOptionalPropertyTypes",
        {
          ...baseConfig,
          compilerOptions: { skipLibCheck: false, exactOptionalPropertyTypes: true },
        },
      ],
    ];
    for (const [name, config] of configs) {
      for (const dir of directories) {
        const label = `${name}, from ${dir}`;
        const project = path.join(dir, "tsconfig.json");
        writeFileSync(project, JSON.stringify(config, null, 2));
        const run = spawnSync(
          process.execPath,
          [tscBin, "--project", project, "--pretty", "false", "--listFiles"],
          { cwd: dir, encoding: "utf8" },
        );
        assert.equal(
          run.status,
          0,
          `External package tsc failed (${label}):\n${run.stdout}${run.stderr}`,
        );
        assert.ok(
          run.stdout.includes(path.join(pkgDir, "widgets/lf-signoff.ts")),
          label,
        );
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("generated package types type-check lf-table verbatim and enforce state, RecordAction, and data contracts", () => {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "leaf-pkg-contract-")));
  try {
    const leafDir = createIsolatedLeafCheckout(scratch);
    const env = { ...process.env, XDG_STATE_HOME: path.join(scratch, "state") };

    // 1. Copy bundled `packages/table` (`registry.json` + `lf-table.ts` verbatim), generate
    //    `registry.d.ts` via `leaf package types`, and verify it compiles as an external package.
    const tableDir = path.join(scratch, "table-pkg");
    mkdirSync(path.join(tableDir, "widgets"), { recursive: true });
    symlinkSync(leafDir, path.join(tableDir, ".leaf"));
    cpSync(
      path.join(root, "packages/table/registry.json"),
      path.join(tableDir, "registry.json"),
    );
    cpSync(
      path.join(root, "packages/table/widgets/lf-table.ts"),
      path.join(tableDir, "widgets/lf-table.ts"),
    );
    const tableTypes = spawnSync(leafBin, ["package", "types", tableDir], {
      cwd: scratch,
      encoding: "utf8",
      env,
    });
    assert.equal(
      tableTypes.status,
      0,
      `leaf package types table-pkg failed:\n${tableTypes.stdout}${tableTypes.stderr}`,
    );

    // 2. Package with `$data.contracts` (`$defs`), `inputs`, unit verb, and question verb.
    const feedDir = path.join(scratch, "feed-pkg");
    mkdirSync(path.join(feedDir, "widgets"), { recursive: true });
    symlinkSync(leafDir, path.join(feedDir, ".leaf"));
    writeFileSync(
      path.join(feedDir, "registry.json"),
      JSON.stringify(
        {
          $data: {
            contracts: {
              "feed-items": {
                description: "Feed items.",
                schema: {
                  type: "object",
                  $defs: {
                    entry: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                        title: { type: "string" },
                      },
                      required: ["id", "title"],
                      additionalProperties: false,
                    },
                  },
                  properties: {
                    items: { type: "array", items: { $ref: "#/$defs/entry" } },
                  },
                  required: ["items"],
                  additionalProperties: false,
                },
              },
            },
          },
          "lf-feed": {
            description: "Review feed items.",
            attributes: {
              properties: { mode: { enum: ["compact", "full"] } },
              required: ["id"],
            },
            inputs: {
              items: {
                contract: "feed-items",
                source: "source",
                property: "feed",
              },
            },
            question: "finish",
            verbs: {
              mark: {
                unit: "item",
                detail: {
                  properties: {
                    item: { type: "string" },
                    verdict: { enum: ["keep", "drop"] },
                  },
                  required: ["item", "verdict"],
                },
              },
              finish: {
                record: { attr: "mode" },
              },
            },
          },
        },
        null,
        2,
      ),
    );
    const feedTypes = spawnSync(leafBin, ["package", "types", feedDir], {
      cwd: scratch,
      encoding: "utf8",
      env,
    });
    assert.equal(
      feedTypes.status,
      0,
      `leaf package types feed-pkg failed:\n${feedTypes.stdout}${feedTypes.stderr}`,
    );
    writeFileSync(
      path.join(feedDir, "widgets/lf-feed.ts"),
      [
        'import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";',
        'import { InputReading, renderHost, type WidgetComponent, widgetContract } from "/runtime/leaf.js";',
        'import type { DataFeedItems, LfFeed } from "../registry.js";',
        "",
        "const { props, RecordAction } = widgetContract<LfFeed>();",
        "const FeedProps = Schema.Struct({",
        "  ...props,",
        "  feed: Schema.optional(InputReading<DataFeedItems>()),",
        "});",
        "",
        "const Msg = UiSchema.TaggedEnum({ Mark: { item: Schema.String }, Clear: {} });",
        "const Feed = Html.component({",
        '  name: "Feed",',
        "  props: FeedProps,",
        "  model: Schema.Null,",
        "  message: Msg,",
        "}).make({",
        "  init: () => null,",
        "  update: {",
        "    Mark: ($, { item }) =>",
        '      $.run(RecordAction.make({ verb: "mark", detail: { item, verdict: "keep" } })),',
        "    Clear: ($) =>",
        '      $.run(RecordAction.make({ verb: "finish", detail: { value: null } })),',
        "  },",
        "  view: (h) => {",
        "    const firstTitle: string | undefined = h.props.feed?.value?.items[0]?.title;",
        "    const delivered: boolean | undefined = h.props.state?.finish?.delivered;",
        "    const finishVal: 'compact' | 'full' | null | undefined = h.props.state?.finish?.value;",
        "    const unitVerdict: 'keep' | 'drop' | undefined = h.props.state?.mark?.units['a']?.detail.verdict;",
        "    // @ts-expect-error nonexistent property on generated data contract",
        "    const badField = h.props.feed?.value?.items[0]?.missing;",
        "    // @ts-expect-error nonexistent verb on generated state",
        "    const badState = h.props.state?.unknownVerb;",
        "    // @ts-expect-error nonexistent verb on RecordAction",
        '    const badVerb = RecordAction.make({ verb: "typo", detail: {} });',
        "    // @ts-expect-error wrong enum value in RecordAction detail",
        '    const badDetail = RecordAction.make({ verb: "mark", detail: { item: "a", verdict: "maybe" } });',
        "    // @ts-expect-error clearing with { value: null } is rejected on a verb with a detail schema",
        '    const badClear = RecordAction.make({ verb: "mark", detail: { value: null } });',
        "    void [firstTitle, delivered, finishVal, unitVerdict, badField, badState, badVerb, badDetail, badClear];",
        "    return renderHost(h, (root) => root.children(h.span.children(firstTitle ?? '')));",
        "  },",
        "});",
        "export default Feed satisfies WidgetComponent;",
        "",
      ].join("\n"),
    );

    for (const dir of [tableDir, feedDir]) {
      for (const [label, extra] of [
        ["default strict", {}],
        ["exactOptionalPropertyTypes", { exactOptionalPropertyTypes: true }],
      ] as const) {
        writeFileSync(
          path.join(dir, "tsconfig.json"),
          JSON.stringify(
            {
              extends: "./.leaf/browser/types/tsconfig.package.json",
              compilerOptions: { skipLibCheck: false, ...extra },
              include: ["widgets/**/*.ts"],
            },
            null,
            2,
          ),
        );
        const run = spawnSync(
          process.execPath,
          [tscBin, "--project", path.join(dir, "tsconfig.json"), "--pretty", "false"],
          { cwd: dir, encoding: "utf8" },
        );
        assert.equal(
          run.status,
          0,
          `tsc failed for ${path.basename(dir)} (${label}):\n${run.stdout}${run.stderr}`,
        );
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("editor auto-imports suggest Leaf browser URLs with .js extensions rather than private declaration paths", async () => {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "leaf-pkg-ls-")));
  try {
    const leafDir = createIsolatedLeafCheckout(scratch);
    const pkgDir = path.join(scratch, "my-package");
    mkdirSync(path.join(pkgDir, "widgets"), { recursive: true });
    symlinkSync(leafDir, path.join(pkgDir, ".leaf"));

    const tsconfigPath = path.join(pkgDir, "tsconfig.json");
    writeFileSync(
      tsconfigPath,
      JSON.stringify(
        {
          extends: "./.leaf/browser/types/tsconfig.package.json",
          compilerOptions: { skipLibCheck: false },
          include: ["widgets/**/*.ts"],
        },
        null,
        2,
      ),
    );
    // A small realistic package: one existing widget importing a few public modules,
    // plus a second widget being authored that triggers auto-import completions.
    writeFileSync(
      path.join(pkgDir, "widgets/lf-existing.ts"),
      [
        'import { offset } from "/vendor/floating-ui.esm.js";',
        'import { Html } from "/vendor/effect-ui.js";',
        'import { readWork, renderHost, ThreadCards } from "/runtime/leaf.js";',
        'import { buttonAttributes } from "/runtime/lib/controls.js";',
        "export const used = [offset, Html, renderHost, ThreadCards, readWork, buttonAttributes];",
        "",
      ].join("\n"),
    );
    const probePath = path.join(pkgDir, "widgets/lf-autoimport-probe.ts");
    const probeSource = [
      'import { renderHost } from "/runtime/leaf.js";',
      "export const probe = [renderHost, buttonView, readThreads, ThreadPart, computePosition, Mount, Context, Feature, HttpClient, Schedule, Scope, Popover];",
      "",
    ].join("\n");
    writeFileSync(probePath, probeSource);

    const api = new API();
    try {
      const snapshot = await api.createSnapshot({
        openProjects: [tsconfigPath],
        prepareAutoImports: probePath,
      });
      const project = snapshot.getConfiguredProject(tsconfigPath);
      assert.ok(project, "Expected configured project for external package tsconfig");
      const ls = project.languageService;

      const checkAutoImport = async (symbol: string, expectedModule: string) => {
        const index = probeSource.indexOf(symbol);
        assert.ok(index >= 0, `Probe source must contain ${symbol}`);
        const offset = index + symbol.length;
        const info = await ls.getCompletionsAtPosition(probePath, offset, {
          includeSymbol: true,
        });
        const matches = (info?.entries ?? []).filter((entry) => entry.name === symbol);
        assert.ok(matches.length > 0, `Expected auto-import completion for ${symbol}`);
        const specs = matches.map((m) => m.labelDetails?.description ?? "");
        assert.ok(
          specs.includes(expectedModule),
          `Expected ${symbol} to suggest ${expectedModule}, got: ${JSON.stringify(
            matches.map((m) => ({
              name: m.name,
              detail: m.detail,
              labelDetails: m.labelDetails,
            })),
          )}`,
        );
        for (const spec of specs) {
          assert.ok(
            !spec.includes("__leaf_") && !spec.startsWith("@floating-ui/"),
            `Auto-import for ${symbol} leaked unresolvable specifier ${JSON.stringify(spec)}`,
          );
        }
      };

      await checkAutoImport("buttonView", "/runtime/lib/controls.js");
      await checkAutoImport("readThreads", "/runtime/leaf.js");
      await checkAutoImport("ThreadPart", "/runtime/leaf.js");
      await checkAutoImport("computePosition", "/vendor/floating-ui.esm.js");
      await checkAutoImport("Mount", "/vendor/effect-ui.js");

      // The private part of Effect, which a public declaration may mention.
      for (const symbol of [
        "Context",
        "Feature",
        "HttpClient",
        "Schedule",
        "Scope",
        "Popover",
      ]) {
        const info = await ls.getCompletionsAtPosition(
          probePath,
          probeSource.indexOf(symbol) + symbol.length,
          { includeSymbol: true },
        );
        assert.deepEqual(
          (info?.entries ?? [])
            .filter((entry) => entry.name === symbol)
            .map((entry) => entry.labelDetails?.description),
          [],
          `${symbol} is offered`,
        );
      }
    } finally {
      await api.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
