/** End-to-end verification of Leaf's shipped public package `.d.ts` declarations
 * (`build/browser/public-types.ts` and `browser/types/tsconfig.package.json`). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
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
  // Copy only the shipped `browser/types/tsconfig.package.json` and `browser/types/public/`
  // into an isolated Leaf checkout with no `node_modules` and no `build/`.
  cpSync(
    path.join(root, "browser/types/tsconfig.package.json"),
    path.join(leafDir, "browser/types/tsconfig.package.json"),
  );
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

  // Follow the documented `.leaf` symlink workflow so `extends` stays portable across updates.
  symlinkSync(leafDir, path.join(pkgDir, ".leaf"));

  // Exercise the documented `leaf package init --widget` -> rename `.ts` -> annotate path.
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
  const starterJs = path.join(pkgDir, "widgets/lf-signoff.js");
  const starterTsPath = path.join(pkgDir, "widgets/lf-signoff.ts");
  renameSync(starterJs, starterTsPath);
  const originalStarter = readFileSync(starterTsPath, "utf8");
  const starterTs = originalStarter.replace(
    "const button = (value, label) => {",
    "const button = (value: string, label: string) => {",
  );
  assert.notEqual(
    starterTs,
    originalStarter,
    "starterWidgetModule button signature changed; update test fixture",
  );
  writeFileSync(starterTsPath, starterTs);

  // Package's own local helper and vendored library beside `vendor/local.d.ts`.
  writeFileSync(
    path.join(pkgDir, "widgets/helper.ts"),
    "export function formatCount(n: number): string { return `${n} items`; }\n",
  );
  writeFileSync(
    path.join(pkgDir, "vendor/local.d.ts"),
    "export declare function localFormat(value: string): string;\n",
  );

  // Copy a real bundled widget verbatim (`lf-metric.ts`).
  cpSync(
    path.join(root, "packages/monitoring/widgets/lf-metric.ts"),
    path.join(pkgDir, "widgets/lf-metric.ts"),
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
      'import { Command, Component, Context, Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";',
      'import { computePosition, flip, offset } from "/vendor/floating-ui.esm.js";',
      'import { defineWidget, renderHost, RecordAction, scrollIntoView, widgetProps, type WidgetState } from "/runtime/effect-widget.js";',
      'import { leafEditorView, readAtom, readWork, Work } from "/runtime/widget-api.js";',
      'import { readThreads, ThreadCards, Threads } from "/runtime/threads.js";',
      'import { buttonAttributes } from "/runtime/lib/controls.js";',
      'import { syntax } from "/runtime/lib/syntax-tokens.js";',
      'import { formatCount } from "./helper.js";',
      'import { localFormat } from "../vendor/local.js";',
      "",
      "// Negative: internal runtime module and extensionless lib imports are not exposed.",
      "// @ts-expect-error private runtime path must not resolve",
      'import { runtimeAtoms } from "/runtime/state/context.js";',
      "// @ts-expect-error public library imports must carry the browser's .js extension",
      'import { actionPress as missingExt } from "/runtime/lib/controls";',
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
      'class UnprovidedService extends Context.Service<UnprovidedService, { readonly x: number }>()("pkg/Unprovided") {}',
      'class CollidingInternalService extends Context.Service<CollidingInternalService, { readonly x: number }>()("leaf/ThreadActions") {}',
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
      "// @ts-expect-error unprovided Effect service must not satisfy defineWidget",
      'export const badUnprovidedWidget = defineWidget("lf-bad-unprovided", BadUnprovided);',
      "// @ts-expect-error colliding internal service key with incompatible shape must fail",
      'export const badCollidingWidget = defineWidget("lf-bad-colliding", BadColliding);',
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
      'export default defineWidget("lf-demo", Demo);',
      "",
    ].join("\n"),
  );

  return { scratch, pkgDir };
}

test("external TypeScript packages type-check cleanly against shipped declarations with no node_modules", () => {
  const { scratch, pkgDir } = createExternalPackageFixture();
  try {
    const baseConfig = {
      extends: "./.leaf/browser/types/tsconfig.package.json",
      compilerOptions: {
        skipLibCheck: false,
      },
      include: ["widgets/**/*.ts"],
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
    for (const [label, config] of configs) {
      writeFileSync(
        path.join(pkgDir, "tsconfig.json"),
        JSON.stringify(config, null, 2),
      );
      const run = spawnSync(
        process.execPath,
        [tscBin, "--project", path.join(pkgDir, "tsconfig.json"), "--pretty", "false"],
        { cwd: pkgDir, encoding: "utf8" },
      );
      assert.equal(
        run.status,
        0,
        `External package tsc failed (${label}):\n${run.stdout}${run.stderr}`,
      );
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
        'import { defineWidget } from "/runtime/effect-widget.js";',
        'import { ThreadCards } from "/runtime/threads.js";',
        'import { readWork } from "/runtime/widget-api.js";',
        'import { buttonAttributes } from "/runtime/lib/controls.js";',
        "export const used = [offset, defineWidget, ThreadCards, readWork, buttonAttributes];",
        "",
      ].join("\n"),
    );
    const probePath = path.join(pkgDir, "widgets/lf-autoimport-probe.ts");
    const probeSource = [
      'import { defineWidget } from "/runtime/effect-widget.js";',
      "export const probe = [defineWidget, actionPress, readThreads, ThreadPart, computePosition];",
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

      await checkAutoImport("actionPress", "/runtime/lib/controls.js");
      await checkAutoImport("readThreads", "/runtime/threads.js");
      await checkAutoImport("ThreadPart", "/runtime/threads.js");
      await checkAutoImport("computePosition", "/vendor/floating-ui.esm.js");
    } finally {
      await api.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
