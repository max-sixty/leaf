/**
 * Package authoring, installation, discovery, static checks, and script execution.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import MarkdownIt from "markdown-it";
import { FileLock } from "../platform/file-lock";
import { runCommandCapture } from "../platform/detached";
import { fsyncDirectories, homeDir } from "../platform/fs-ops";
import {
  ExitStatusError,
  RefusedError,
  type SourceFinding,
  SourceFindingSchema,
  toSourceFinding,
} from "../platform/refusals";
import { readShipped } from "../platform/shipped-js";
import { stripTypeScript } from "../platform/render-host";
import { isShippedAssetPath, servedNames, tsToJsName } from "../platform/ts-names";
import { readEnv, shellQuote } from "../platform/util";
import { findOnPath } from "../platform/which";
import {
  markupFindings,
  questionErrors,
  suggestionErrors,
} from "../records/markup-checks";
import { extractLayoutClasses, motionVarsFromCss } from "../source/css-lint";
import { payloadError } from "../source/data";
import { parseSourceDocument } from "../source/html";
import {
  isShippedPackage,
  layerWidgets,
  namedPackage,
  packageLayer,
  parsePackageDeclarations,
  readLayerPackages,
  readLayerRecord,
  readPackage,
  requireLayerRecord,
  resolvePackages,
  selectablePackages,
  servedModules,
  utf8Text,
} from "../source/layer";
import {
  checkPackageLayer,
  composeLayerRegistry,
  type PackageBytes,
  readModuleJs,
  readPackageBytes,
} from "../source/layer-sheets";
import {
  type BrowserLintDefaults,
  lintPackage,
  unsetProperties,
} from "../source/package-lint";
import {
  composeRegistry,
  type ComposedRegistry,
  declarationWarnings,
  findingsToRefusedError,
  HTML_NAME,
  HTML_NAME_RE,
  isElementName,
  mergeLayerDeclarations,
  parseRegistryDeclarations,
  quoteSingle,
  type RegistryObject,
  type ScriptRun,
  WIDGET_NAME,
} from "../source/registry";
import { generatePackageTypes, pascalCase } from "../source/registry-types";
import { collectSetProperties, type PropertySet } from "../source/styles";
import { isVendorPath } from "../source/urls";
import {
  atomicReplaceFiles,
  canonicalPath,
  expandHome,
  isAbsentError,
  isWithinDir,
  launcher,
  lstatIfExists,
  pluginRoot,
  statIfExists,
  writeFileDurable,
} from "../storage/files";
import { StateHome } from "../storage/state-home";

const SCRIPTS_DIR = "scripts";

const WIDGET_NAME_RE = new RegExp(`^${WIDGET_NAME}$`);

const WIDGET_NAME_RULE =
  "an element name is `lf-` followed by hyphen-separated words of lowercase " +
  `letters and digits, such as \`lf-merge-film\` (${WIDGET_NAME})`;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// File-mode Markdown dialect for `instructions/author.md` summaries.
const authorMarkdown = new MarkdownIt({ html: true, linkify: true });

const PackageListEntrySchema = Schema.Struct({
  name: Schema.String.annotateKey({ description: "selectable package name" }),
  installed: Schema.Boolean.annotateKey({
    description: "true when resolved from the user's package store",
  }),
  always: Schema.Boolean.annotateKey({
    description: "true for the default package composed into every page",
  }),
  description: Schema.String.annotateKey({
    description: "first paragraph of instructions/author.md",
  }),
  entries: Schema.Array(Schema.String).annotateKey({
    description: "declared registry keys",
  }),
  contracts: Schema.Array(Schema.String).annotateKey({
    description: "declared $data.contracts ids",
  }),
}).annotate({ identifier: "PackageListEntry" });

export const PackageListResultSchema = Schema.Struct({
  packages: Schema.Array(PackageListEntrySchema).annotateKey({
    description: "bundled and installed packages selectable on this machine",
  }),
});
export type PackageListResult = typeof PackageListResultSchema.Type;

export const PackageInitResultSchema = Schema.Struct({
  package: Schema.String.annotateKey({
    description: "canonical path to the initialized package directory",
  }),
  widgets: Schema.optionalKey(
    Schema.Array(Schema.String).annotateKey({
      description: "starter widget tags added by --widget",
    }),
  ),
});
export type PackageInitResult = typeof PackageInitResultSchema.Type;

export const PackageTypesResultSchema = Schema.Struct({
  package: Schema.String.annotateKey({
    description: "canonical path to the package directory",
  }),
  types: Schema.String.annotateKey({
    description: "path to the generated registry.d.ts file",
  }),
  changed: Schema.Boolean.annotateKey({
    description: "true when registry.d.ts was created or updated",
  }),
});
export type PackageTypesResult = typeof PackageTypesResultSchema.Type;

export const PackageInstallResultSchema = Schema.Struct({
  package: Schema.String.annotateKey({
    description: "published immutable snapshot directory",
  }),
});
export type PackageInstallResult = typeof PackageInstallResultSchema.Type;

export const PackageCheckResultSchema = Schema.Struct({
  status: Schema.Int.annotateKey({
    description: "0 when valid, 1 when refused by an error finding",
  }),
  findings: Schema.Array(SourceFindingSchema).annotateKey({
    description: "error and warning findings for the package",
  }),
  browser: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)).annotateKey({
    description:
      "browser check summary when --render is passed, null for static checks",
  }),
});
export type PackageCheckResult = typeof PackageCheckResultSchema.Type;

export const PageLintPackagesResultSchema = Schema.Struct({
  findings: Schema.Array(SourceFindingSchema),
});
export type PageLintPackagesResult = typeof PageLintPackagesResultSchema.Type;

interface ShippedBrowserFacts extends BrowserLintDefaults {
  readonly runtimeProperties: PropertySet;
}

const PACKAGE_COMPOSES_KEEPS =
  "every page that selects the package composes into a layer Leaf serves";

const shippedBrowserFactsCache = new WeakMap<
  FileSystem.FileSystem,
  ShippedBrowserFacts
>();

/**
 * Derive runtime-set CSS custom properties, shipped motion variables, and
 * Layout class names solely from `browser/` CSS and JS assets.
 */
export const readShippedBrowserFacts = Effect.fn("packages.readShippedBrowserFacts")(
  function* (): Effect.fn.Return<
    ShippedBrowserFacts,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const cached = shippedBrowserFactsCache.get(fs);
    if (cached !== undefined) return cached;
    const pathService = yield* Path.Path;
    const assetsDir = pathService.join(yield* pluginRoot(), "browser");
    const rawRels = yield* fs.glob("**/*.{css,js,ts}", { root: assetsDir });
    const rels = servedNames(
      rawRels.filter((rel) => isShippedAssetPath(`browser/${rel}`)),
    ).sort();

    const entries = yield* Effect.forEach(
      rels,
      Effect.fnUntraced(function* (rel: string) {
        const fullPath = pathService.join(assetsDir, rel);
        return { rel, text: textDecoder.decode(yield* readShipped(fullPath)) };
      }),
      { concurrency: 16 },
    );

    const sources: Array<{ readonly kind: "css" | "js"; readonly text: string }> = [];
    const nonVendorCss: Array<string> = [];
    let layoutsCss = "";

    for (const entry of entries) {
      if (entry.rel.endsWith(".css")) {
        sources.push({ kind: "css", text: entry.text });
        if (!isVendorPath(entry.rel)) nonVendorCss.push(entry.text);
        if (entry.rel === "layouts.css") layoutsCss = entry.text;
      } else {
        sources.push({ kind: "js", text: entry.text });
      }
    }

    const facts: ShippedBrowserFacts = {
      runtimeProperties: collectSetProperties(sources, false),
      shippedMotionVars: motionVarsFromCss(nonVendorCss),
      layoutClasses: extractLayoutClasses(layoutsCss),
    };
    shippedBrowserFactsCache.set(fs, facts);
    return facts;
  },
);

const refusedFindings = (error: RefusedError): ReadonlyArray<SourceFinding> =>
  error.findings?.length
    ? error.findings
    : [
        {
          code: "package",
          severity: "error",
          values: { text: error.reason },
          text: `${error.reason} (refused so that ${PACKAGE_COMPOSES_KEEPS})`,
        },
      ];

/**
 * Starter declaration written by `package init --widget`: a question whose
 * `choose` verb is recorded as the `choice` attribute on an empty element.
 */
export const starterElementDeclaration = (tag: string): RegistryObject => {
  const id = tag.replace(/^lf-/, "");
  return {
    description: "A yes-or-no question. Put it in an `lf-group` whose heading asks it.",
    attributes: {
      properties: { choice: { enum: ["yes", "no"] } },
      required: ["id"],
    },
    content: "empty",
    question: "choose",
    verbs: { choose: { record: { attr: "choice" } } },
    example: `<lf-group id="${id}-question"><h2>Go ahead?</h2><${tag} id="${id}"></${tag}></lf-group>`,
  };
};

/** Starter Effect UI widget module written by `package init --widget`. */
export const starterWidgetModule = (tag: string): string => {
  const contract = pascalCase(tag);
  return `import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  renderHost,
  type WidgetComponent,
  widgetContract,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import type { ${contract} } from "../registry.js";

const { props, RecordAction } = widgetContract<${contract}>();

// A widget's module: references/extending-leaf.md in the Leaf skill.
const Message = UiSchema.TaggedEnum({
  Pressed: { value: Schema.Literals(["yes", "no"]), summary: Schema.String },
});

const Choice = Html.component({
  name: "Choice",
  props: Schema.Struct(props),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($, { value, summary }) =>
      $.run(RecordAction.make({ verb: "choose", detail: { value }, summary })),
  },
  view: (h) => {
    const choose = h.props.state?.choose;
    const delivered = Boolean(choose?.delivered);
    const button = (value: "yes" | "no", label: string) => {
      const pressed = choose?.value === value;
      return h.button
        .attrs(buttonAttributes("answer"))
        .attr("aria-pressed", pressed ? "true" : "false")
        .attr("aria-disabled", choose?.available ? "false" : "true")
        .attr("title", pressed && delivered ? "Delivered" : undefined)
        .on("click", Message.Pressed({ value, summary: label }))
        .children(
          pressed
            ? symbolSvg(h, delivered ? "delivered" : "check", "lf-picked")
            : null,
          label,
        );
    };
    return renderHost(h, (root) =>
      root.children(button("yes", "Yes"), button("no", "No")),
    );
  },
});

export default Choice satisfies WidgetComponent;
`;
};

/** Starter CSS rule written by `package init --widget`. */
export const starterWidgetStyles = (tag: string): string =>
  `${tag} {
  display: flex;
  flex-wrap: wrap;
  gap: var(--lf-sp-3);
}
`;

/** Whether Python source text carries a PEP 723 `# /// script` metadata block. */
export const hasInlineScriptMetadata = (source: string): boolean =>
  /^# \/\/\/ script\r?\n(?:(?!# \/\/\/\r?$)#(?: .*)?\r?\n)+# \/\/\/\r?$/m.test(source);

/** First top-level paragraph of `instructions/author.md`, on one line. */
export const extractAuthorDescription = (markdown: string): string => {
  const tokens = authorMarkdown.parse(markdown, {});
  const open = tokens.findIndex((t) => t.type === "paragraph_open" && t.level === 0);
  return open < 0 ? "" : tokens[open + 1]!.content.trim().replace(/\s+/g, " ");
};

// --- Scripts ---

interface ScriptFile {
  readonly relPath: string;
  readonly data: Uint8Array;
  readonly mode: number;
}

const readTree = Effect.fnUntraced(function* (
  root: string,
  relDir: string,
): Effect.fn.Return<
  Array<ScriptFile>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const found: Array<ScriptFile> = [];
  for (const name of (yield* fs.readDirectory(pathService.join(root, relDir))).sort()) {
    const relPath = `${relDir}/${name}`;
    const fullPath = pathService.join(root, relPath);
    const info = yield* statIfExists(fullPath);
    if (info?.type === "Directory") {
      found.push(...(yield* readTree(root, relPath)));
    } else if (info?.type === "File") {
      const data = yield* fs.readFile(fullPath);
      found.push({ relPath, data, mode: info.mode & 0o7777 });
    } else {
      return yield* new RefusedError({
        reason: `${fullPath} must be a file or directory`,
      });
    }
  }
  return found;
});

/**
 * Read a package's `scripts/` tree, refusing a script `package run` could not
 * run apart from the caller's project: uv builds an environment of its own only
 * for a Python file with an inline metadata block. A subdirectory holds helpers and
 * is not run.
 */
const readScripts = Effect.fn("packages.readScripts")(function* (
  root: string,
): Effect.fn.Return<
  ReadonlyArray<ScriptFile>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const scriptsDir = pathService.join(root, SCRIPTS_DIR);
  if ((yield* lstatIfExists(scriptsDir)) === undefined) return [];
  if ((yield* statIfExists(scriptsDir))?.type !== "Directory") {
    return yield* new RefusedError({ reason: `${scriptsDir} must be a directory` });
  }
  const scripts = yield* readTree(root, SCRIPTS_DIR);
  for (const { data, relPath } of scripts) {
    if (!/^scripts\/[^/]*\.py$/.test(relPath)) continue;
    const fullPath = pathService.join(root, relPath);
    if (!hasInlineScriptMetadata(yield* utf8Text(fullPath, data))) {
      return yield* new RefusedError({
        reason:
          `${fullPath} needs an inline \`# /// script\` metadata block (PEP 723) ` +
          "declaring its dependencies, so `leaf package run` runs it in an " +
          "environment of its own",
      });
    }
  }
  return scripts;
});

/** The host's `uv`, which runs the Python `script`: `$UV`, or else `uv` on `$PATH` or
 *  where uv's installer puts it. */
export const resolveUvBinary = Effect.fn("packages.resolveUvBinary")(function* (
  script: string,
) {
  const home = (yield* readEnv("HOME")) ?? homeDir();
  const path = (yield* readEnv("PATH")) ?? "";
  const uv = (yield* readEnv("UV")) ?? "";
  const found = yield* findOnPath(uv || "uv", `${path}:${home}/.local/bin`);
  if (found === undefined) {
    return yield* new RefusedError({
      reason:
        `the Python script ${quoteSingle(script)} needs uv, and ` +
        `${uv ? `UV=${quoteSingle(uv)}` : "`uv`"} is no executable on \`$PATH\` or in ` +
        "`~/.local/bin`; install uv with " +
        "`curl -LsSf https://astral.sh/uv/install.sh | sh`, or set `UV` to its path",
    });
  }
  return found;
});

/** Refuse a verb whose `runs` names no script the package has. */
const checkRuns = (
  root: string,
  declarations: RegistryObject,
  scripts: ReadonlyArray<ScriptFile>,
): Effect.Effect<void, RefusedError> => {
  const held = new Set(scripts.map(({ relPath }) => relPath));
  for (const [tag, entry] of Object.entries(declarations)) {
    const verbs = Predicate.isObject(entry) ? entry["verbs"] : undefined;
    for (const [verb, spec] of Object.entries(verbs ?? {})) {
      const script = Predicate.isObject(spec) ? spec["runs"] : undefined;
      if (script === undefined || held.has(`${SCRIPTS_DIR}/${script}`)) continue;
      return Effect.fail(
        new RefusedError({
          reason: `${root}/registry.json: <${tag}> verb \`${verb}\` runs ${script}, which is not in ${root}/${SCRIPTS_DIR}`,
        }),
      );
    }
  }
  return Effect.void;
};

// --- CLI command operations ---

/** List every selectable bundled and installed package (`leaf package list`). */
export const cmdPackageList = Effect.fn("packages.cmdPackageList")(
  function* (): Effect.fn.Return<
    PackageListResult,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const packages: Array<typeof PackageListEntrySchema.Type> = [];
    for (const { installed, name, root } of yield* selectablePackages()) {
      const pkg = yield* readPackage(root);
      const declarations = yield* packageDeclarations(pkg);
      const data = declarations["$data"];
      const contracts = Predicate.isObject(data) ? data["contracts"] : undefined;
      packages.push({
        name,
        installed,
        always: name === "default",
        description: extractAuthorDescription(
          new Map(pkg.instructions).get("author") ?? "",
        ),
        entries: Object.keys(declarations).filter((key) => !key.startsWith("$")),
        contracts: Object.keys(contracts ?? {}),
      });
    }
    return { packages };
  },
);

const packageDeclarations = (pkg: {
  readonly root: string;
  readonly registryText: string | undefined;
}) =>
  Effect.fromResult(
    parseRegistryDeclarations(pkg.registryText ?? "{}", `${pkg.root}/registry.json`),
  ).pipe(Effect.mapError(findingsToRefusedError));

/**
 * What `package init --widget` writes, the registry last so that an interrupted
 * write leaves no declaration without its module.
 */
const starterWidgets = Effect.fnUntraced(function* (
  pkg: PackageBytes,
  widgets: ReadonlyArray<string>,
) {
  const layer = yield* packageLayer(pkg);
  const composed = yield* composeLayerRegistry(layer);
  const modules = layerWidgets(layer);
  const registry: Record<string, unknown> = { ...(yield* packageDeclarations(pkg)) };
  const files = new Map<string, string>();
  const css = pkg.bytes.get("defaults.css") ?? new Uint8Array();
  const styles = [(yield* utf8Text(`${pkg.root}/defaults.css`, css)).trimEnd()];
  for (const widget of widgets) {
    if (!WIDGET_NAME_RE.test(widget)) {
      return yield* new RefusedError({
        reason: `invalid widget tag ${quoteSingle(widget)}: ${WIDGET_NAME_RULE}`,
      });
    }
    if (Object.hasOwn(composed, widget)) {
      return yield* new RefusedError({
        reason: `Leaf, the default package or this one already declares <${widget}>; give the widget another tag`,
      });
    }
    const served = `widgets/${widget}.js`;
    if (modules.includes(served)) {
      return yield* new RefusedError({
        reason: `Leaf, the default package or this one already has ${served}; give the widget another tag`,
      });
    }
    registry[widget] = starterElementDeclaration(widget);
    styles.push(starterWidgetStyles(widget).trimEnd());
    files.set(`widgets/${widget}.ts`, starterWidgetModule(widget));
  }
  const { generated } = yield* packageTypes(pkg.root, registry, composed);
  return files
    .set("defaults.css", `${styles.filter(Boolean).join("\n\n")}\n`)
    .set("registry.d.ts", generated)
    .set("registry.json", `${JSON.stringify(registry, null, 2)}\n`);
});

/**
 * Create or extend a package directory with starter files and optional starter
 * widgets (`leaf package init PACKAGE [--widget TAG ...]`), checking the whole
 * candidate before writing any of it.
 */
export const cmdPackageInit = Effect.fn("packages.cmdPackageInit")(function* (
  rawPath: string,
  rawWidgets: ReadonlyArray<string> = [],
): Effect.fn.Return<
  PackageInitResult,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(expandHome(rawPath, pathService));
  // A tag named twice means it once.
  const widgets = [...new Set(rawWidgets)];

  const init = Effect.gen(function* () {
    const pkg = yield* readPackageBytes(root);
    yield* readScripts(root);
    const files =
      widgets.length > 0
        ? yield* starterWidgets(pkg, widgets)
        : new Map(
            [["registry.json", "{}\n"] as const, ["defaults.css", ""] as const].filter(
              ([rel]) => !pkg.bytes.has(rel),
            ),
          );
    const writes = [...files].map(
      ([rel, text]) => [rel, textEncoder.encode(text)] as const,
    );
    const bytes = new Map(pkg.bytes);
    const sources = new Map(pkg.sources);
    for (const [rel, text] of files) {
      if (rel.endsWith(".d.ts")) continue;
      if (rel.endsWith(".ts")) {
        const served = tsToJsName(rel);
        if (served !== undefined) {
          bytes.set(served, textEncoder.encode(stripTypeScript(text)));
          sources.set(served, rel);
        }
      } else {
        bytes.set(rel, textEncoder.encode(text));
      }
    }
    if (bytes.size > writes.length || widgets.length > 0) {
      yield* checkPackageLayer({
        ...pkg,
        files: [...bytes.keys()],
        ...(sources.size > 0 ? { sources } : {}),
        registryText: files.get("registry.json") ?? pkg.registryText,
        bytes,
      });
    }
    yield* fs.makeDirectory(
      widgets.length > 0 ? pathService.join(root, "widgets") : root,
      { recursive: true },
    );
    yield* atomicReplaceFiles(
      yield* Effect.forEach(writes, ([rel, data]) =>
        Effect.map(canonicalPath(pathService.join(root, rel)), (path) => ({
          // The author's own files, which they may keep elsewhere and link to, and which
          // other accounts may read, unlike a page's.
          path,
          data,
          mode: pkg.bytes.has(rel) ? undefined : 0o644,
        })),
      ),
    );
    return { package: root, ...(widgets.length > 0 ? { widgets } : {}) };
  });

  yield* fs.makeDirectory(pathService.dirname(root), { recursive: true });
  return yield* withPackageLock(root, init);
});

/** A package's `registry.d.ts` as it stands and as `registry.json` generates it. */
const packageTypes = Effect.fnUntraced(function* (
  root: string,
  declarations: RegistryObject,
  registry: RegistryObject,
  supplied?: RegistryObject,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const typesPath = pathService.join(root, "registry.d.ts");
  const existing = yield* fs
    .readFileString(typesPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  return {
    typesPath,
    existing,
    generated: generatePackageTypes(declarations, registry, supplied, existing),
  };
});

/**
 * Generate `<package>/registry.d.ts` from the package's `registry.json` declarations,
 * its composed layer's data contracts and those of the packages that `suppliers` selects.
 */
export const cmdPackageTypes = Effect.fn("packages.cmdPackageTypes")(function* (
  rawPath: string,
  suppliers: ReadonlyArray<string> = [],
): Effect.fn.Return<
  PackageTypesResult,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(expandHome(rawPath, pathService));
  if ((yield* statIfExists(root))?.type !== "Directory") {
    return yield* new RefusedError({ reason: `${root} is not a package directory` });
  }
  const supplied: RegistryObject = {};
  for (const supplier of yield* resolvePackages(suppliers, process.cwd())) {
    const declared = yield* packageDeclarations(yield* readPackage(supplier));
    mergeLayerDeclarations(supplied, declared);
  }
  return yield* withPackageLock(
    root,
    Effect.gen(function* () {
      const pkg = yield* readPackage(root);
      const layer = yield* packageLayer(pkg);
      const declarations = yield* packageDeclarations(pkg);
      // Validate the package's registry declarations against the base layer without
      // requiring `widgets/<tag>.ts` to exist yet, so authors can generate types first.
      const parsedLayer = yield* Effect.fromResult(
        parsePackageDeclarations(layer),
      ).pipe(Effect.mapError(findingsToRefusedError));
      const declaredWidgets = Object.keys(declarations)
        .filter(isElementName)
        .map((tag) => `widgets/${tag}.js`);
      const composed = yield* Effect.fromResult(
        composeRegistry({
          layerDeclarations: parsedLayer,
          packageNames: [],
          widgetPaths: [...new Set([...layerWidgets(layer), ...declaredWidgets])],
          source: `${pkg.root}/registry.json`,
        }),
      ).pipe(Effect.mapError(findingsToRefusedError));
      const { existing, generated, typesPath } = yield* packageTypes(
        root,
        declarations,
        composed.registry,
        supplied,
      );
      const changed = existing !== generated;
      if (changed) {
        yield* atomicReplaceFiles([
          {
            path: yield* canonicalPath(typesPath),
            data: textEncoder.encode(generated),
            mode: existing === undefined ? 0o644 : undefined,
          },
        ]);
      }
      return { package: root, types: typesPath, changed };
    }),
  );
});

// The parent, since `init` may be about to create the package itself.
const withPackageLock = Effect.fnUntraced(function* <A, E, R>(
  root: string,
  use: Effect.Effect<A, E, R>,
): Effect.fn.Return<A, E | RefusedError, R | FileLock | Path.Path> {
  const lock = yield* FileLock;
  const pathService = yield* Path.Path;
  return yield* Effect.scoped(
    lock.acquire(pathService.dirname(root), { directory: true }).pipe(
      Effect.mapError(
        (error) => new RefusedError({ reason: error.message, cause: error }),
      ),
      Effect.andThen(use),
    ),
  );
});

/** The errors of a package that a browser can still draw. */
export const TYPE_FINDINGS: ReadonlySet<string> = new Set([
  "type-error",
  "stale-types",
]);

/** One error of `bun check --no-pretty`. The lines that explain it are indented. */
const TYPE_ERROR_RE = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*(?:\n .*)*)/gm;

/** TypeScript's "could not find a declaration file", for an import of plain JavaScript.
 *  A `.ts` widget may use an untyped helper or library, which is then `any`. No compiler
 *  option says so and nothing else: `allowJs` infers types that refuse ordinary
 *  JavaScript, and `noImplicitAny: false` refuses a `push` to `const rows = []`. */
const UNTYPED_IMPORT = "TS7016";

/**
 * Type-check a package's `.ts` widgets against the declarations Leaf ships, with the
 * checker in the Bun that runs Leaf. An out-of-date `registry.d.ts` is the one finding,
 * since checking against it can refuse a correct widget and pass a faulty one.
 */
const typeFindings = Effect.fnUntraced(function* (
  pkg: PackageBytes,
  declarations: RegistryObject,
  registry: RegistryObject,
) {
  const pathService = yield* Path.Path;
  // Leaf's own typecheck reads its packages with their libraries' types, which don't ship.
  if (pkg.sources === undefined || (yield* isShippedPackage(pkg.root))) return [];
  const { existing, generated, typesPath } = yield* packageTypes(
    pkg.root,
    declarations,
    registry,
  );
  if (existing !== undefined && existing !== generated) {
    return [
      {
        code: "stale-types",
        severity: "error",
        values: { file: typesPath },
        text:
          `${typesPath} isn't what registry.json generates, so the widgets can't be ` +
          `checked against it; run \`leaf package types ${shellQuote(pkg.root)}\``,
      },
    ] satisfies ReadonlyArray<SourceFinding>;
  }
  const leafRoot = yield* pluginRoot();
  const checked = yield* runCommandCapture(
    process.execPath,
    [
      "check",
      "--no-script",
      "--no-pretty",
      "--all",
      `--project=${pathService.join(leafRoot, "browser/types/tsconfig.package.json")}`,
      "widgets",
    ],
    // So that Leaf compiled into one executable runs as Bun here.
    { cwd: pkg.root, env: { BUN_BE_BUN: "1" } },
  );
  const errors = [...checked.stdout.matchAll(TYPE_ERROR_RE)];
  if (checked.exitCode !== 0 && errors.length === 0) {
    return yield* new RefusedError({
      reason: `\`bun check\` failed on ${pkg.root}: ${(checked.stderr || checked.stdout).trim()}`,
    });
  }
  return errors.flatMap(
    ([, rel, line, column, rule, message]): Array<SourceFinding> => {
      if (rule === UNTYPED_IMPORT) return [];
      const file = pathService.join(pkg.root, rel!);
      return [
        {
          code: "type-error",
          severity: "error",
          values: { file, line: Number(line), column: Number(column), rule, message },
          text: `${file}:${line}: ${rule}: ${message}`,
        },
      ];
    },
  );
});

/** The worked example a declaration gives, if any. */
export const exampleOf = (
  registry: RegistryObject,
  tag: string,
): string | undefined => {
  const entry = registry[tag];
  const example = Predicate.isObject(entry) ? entry["example"] : undefined;
  return Predicate.isString(example) ? example : undefined;
};

/** What `page check` says of each worked example as markup, for an author who copies it.
 *  An example may name by id an element of the page it goes in, so a missing one is no
 *  finding here. */
const exampleFindings = (
  declarations: RegistryObject,
  registry: ComposedRegistry,
  source: string,
): ReadonlyArray<SourceFinding> =>
  Object.keys(declarations)
    .filter(isElementName)
    .flatMap((tag) => {
      const example = exampleOf(declarations, tag);
      if (example === undefined) return [];
      const document = parseSourceDocument(example, { fragment: true });
      return markupFindings(document, registry, () => [
        ...questionErrors(document, registry),
        ...suggestionErrors(document.lfElements),
      ]).map((finding) => ({
        ...toSourceFinding(finding),
        text: `${source}: the example of <${tag}>: ${finding.text}`,
      }));
    });

/** Each contract's `example` that isn't a value of it. */
const contractExampleFindings = (
  declarations: RegistryObject,
  registry: ComposedRegistry,
  source: string,
): ReadonlyArray<SourceFinding> => {
  const data = declarations["$data"];
  const contracts = Predicate.isObject(data) ? data["contracts"] : undefined;
  return Object.entries(Predicate.isObject(contracts) ? contracts : {}).flatMap(
    ([contract, declared]) => {
      if (!Predicate.isObject(declared) || !("example" in declared)) return [];
      const error = payloadError("example", contract, declared["example"], registry);
      if (error === null) return [];
      const values = { contract, error };
      const text = `${source}: ${error}`;
      return [{ code: "contract-example", severity: "error", values, text }];
    },
  );
};

/**
 * Validate a package statically on the layer a page selecting it alone composes.
 *
 * Refusals become `status: 1` with structured findings, and so do the type errors of a
 * package whose modules parse. Valid packages return `status: 0` with declaration
 * advice, unset CSS custom property advice, CSS drops, and canonical CSS/JS lint
 * findings.
 */
export const cmdPackageCheck = Effect.fn("packages.cmdPackageCheck")(function* (
  rawPath: string,
): Effect.fn.Return<
  PackageCheckResult,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(expandHome(rawPath, pathService));

  return yield* Effect.gen(function* () {
    if ((yield* statIfExists(root))?.type !== "Directory") {
      return yield* new RefusedError({ reason: `${root} is not a package directory` });
    }
    const pkg = yield* readPackageBytes(root);
    const scripts = yield* readScripts(root);
    const composition = yield* checkPackageLayer(pkg);
    const declarations = yield* packageDeclarations(pkg);
    yield* checkRuns(root, declarations, scripts);
    const browserFacts = yield* readShippedBrowserFacts();
    const findings: Array<SourceFinding> = [
      ...declarationWarnings(
        declarations,
        composition.registry,
        `${pkg.root}/registry.json`,
      ),
      ...exampleFindings(
        declarations,
        composition.registry,
        `${pkg.root}/registry.json`,
      ),
      ...contractExampleFindings(
        declarations,
        composition.registry,
        `${pkg.root}/registry.json`,
      ),
      ...unsetProperties(pkg, composition.files, browserFacts.runtimeProperties),
      ...lintPackage(pkg, browserFacts, declarations),
      ...(yield* typeFindings(pkg, declarations, composition.registry)),
    ];
    const status = findings.some((f) => f.severity === "error") ? 1 : 0;
    return { status, findings, browser: null };
  }).pipe(
    Effect.catchTag("RefusedError", (error) =>
      Effect.succeed({
        status: 1,
        findings: refusedFindings(error),
        browser: null,
      }),
    ),
  );
});

/**
 * Lint local package copies selected by `pageDir` and page-local
 * `page/widgets/*.{js,ts}` modules, leaving ordinary authored page scripts and
 * styles outside `widgets/` untouched.
 */
export const cmdLintPagePackages = Effect.fn("packages.cmdLintPagePackages")(function* (
  rawPageDir: string,
): Effect.fn.Return<
  PageLintPackagesResult,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(expandHome(rawPageDir, pathService));
  const findings: Array<SourceFinding> = [];

  const record = yield* readLayerRecord(pageDir).pipe(
    Effect.catchTag("RefusedError", () => Effect.succeed(null)),
  );
  if (record !== null) {
    const packages = yield* readLayerPackages(record, pageDir).pipe(
      Effect.catchTag("RefusedError", () => Effect.succeed([] as const)),
    );
    for (const pkg of packages) {
      const pkgRoot = yield* canonicalPath(pkg.root);
      if (!isWithinDir(pkgRoot, pageDir)) continue;
      const pkgBytes = yield* readPackageBytes(pkgRoot).pipe(
        Effect.catchTag("RefusedError", () => Effect.undefined),
      );
      if (pkgBytes !== undefined) {
        findings.push(...lintPackage(pkgBytes, yield* readShippedBrowserFacts()));
      }
    }
  }

  const pageOwnRoot = pathService.join(pageDir, "page");
  const pageBytes = new Map<string, Uint8Array>();
  const regPath = pathService.join(pageOwnRoot, "registry.json");
  if ((yield* statIfExists(regPath))?.type === "File") {
    pageBytes.set("registry.json", yield* fs.readFile(regPath));
  }
  const widgetsDir = pathService.join(pageOwnRoot, "widgets");
  const widgetEntries = yield* fs
    .glob("**/*.{js,ts}", { root: widgetsDir })
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const widgetFiles: Array<string> = [];
  for (const rel of widgetEntries) {
    if ((yield* statIfExists(pathService.join(widgetsDir, rel)))?.type === "File") {
      widgetFiles.push(rel);
    }
  }
  const widgetModules = yield* servedModules(widgetsDir, widgetFiles).pipe(
    Effect.catchTag("RefusedError", (err) => {
      findings.push(...refusedFindings(err));
      return Effect.succeed(new Map<string, string>());
    }),
  );
  const pageSources = new Map<string, string>();
  for (const [served, disk] of widgetModules) {
    const full = pathService.join(widgetsDir, disk);
    const bytes = yield* readModuleJs(full).pipe(
      Effect.catchTag("RefusedError", (err) => {
        findings.push(...refusedFindings(err));
        return Effect.undefined;
      }),
    );
    if (bytes !== undefined) {
      pageBytes.set(`widgets/${served}`, bytes);
      if (disk !== served) pageSources.set(`widgets/${served}`, `widgets/${disk}`);
    }
  }
  if (pageBytes.size > 0) {
    findings.push(
      ...lintPackage(
        {
          root: pageOwnRoot,
          bytes: pageBytes,
          ...(pageSources.size > 0 ? { sources: pageSources } : {}),
        },
        yield* readShippedBrowserFacts(),
      ),
    );
  }

  return { findings };
});

/**
 * Validate a package and publish an immutable snapshot under its directory's
 * name (`leaf package install SOURCE`). The name is a symlink replaced in one
 * rename, so a reader keeps one complete package and a failed install changes
 * nothing selectable.
 */
export const cmdPackageInstall = Effect.fn("packages.cmdPackageInstall")(function* (
  rawSource: string,
): Effect.fn.Return<
  PackageInstallResult,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const source = yield* canonicalPath(expandHome(rawSource, pathService));
  if ((yield* statIfExists(source))?.type !== "Directory") {
    return yield* new RefusedError({ reason: `${source} is not a package directory` });
  }
  const [pkg, scripts] = yield* withPackageLock(
    source,
    Effect.all([readPackageBytes(source), readScripts(source)]),
  );
  yield* checkPackageLayer(pkg);
  yield* checkRuns(source, yield* packageDeclarations(pkg), scripts);
  if (!HTML_NAME_RE.test(pkg.name)) {
    return yield* new RefusedError({
      reason:
        `package directory ${quoteSingle(pkg.name)} cannot be selected by name; rename ` +
        `it to match ${HTML_NAME} before installing it`,
    });
  }

  const { packagesDir } = yield* StateHome;
  const names = pathService.join(packagesDir, "names");
  const snapshots = pathService.join(packagesDir, "snapshots");
  const stagingRoot = pathService.join(packagesDir, "tmp");
  yield* fs.makeDirectory(names, { recursive: true });
  yield* fs.makeDirectory(snapshots, { recursive: true });
  yield* fs.makeDirectory(stagingRoot, { recursive: true });

  // Stage and fsync outside `snapshots/` so an interrupted or failed install
  // never leaves a partial directory among published snapshots.
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const staging = yield* fs.makeTempDirectoryScoped({
        directory: stagingRoot,
        prefix: "leaf-install-",
      });
      const staged = pathService.join(staging, pkg.name);
      yield* fs.makeDirectory(staged);
      const dirsToSync = new Set<string>([staged]);
      const files = [...pkg.bytes].map(([relPath, data]) => ({ relPath, data }));
      for (const { data, relPath, ...options } of [...files, ...scripts]) {
        const target = pathService.join(staged, relPath);
        const parentDir = pathService.dirname(target);
        yield* fs.makeDirectory(parentDir, { recursive: true });
        for (
          let dir = parentDir;
          isWithinDir(dir, staged) && !dirsToSync.has(dir);
          dir = pathService.dirname(dir)
        ) {
          dirsToSync.add(dir);
        }
        yield* writeFileDurable(target, data, options);
      }
      yield* fsyncDirectories([...dirsToSync].sort((a, b) => b.length - a.length));

      const snapshot = yield* fs.makeTempDirectory({ directory: snapshots });
      const published = pathService.join(snapshot, pkg.name);
      return yield* Effect.gen(function* () {
        yield* fs.rename(staged, published);
        const pointer = pathService.join(staging, ".selection");
        yield* fs.symlink(pathService.relative(names, published), pointer);
        const destination = pathService.join(names, pkg.name);
        yield* fs.rename(pointer, destination);
        yield* fsyncDirectories([snapshots, snapshot, names]);
        return { package: published };
      }).pipe(
        Effect.onError(() => Effect.ignore(fs.remove(snapshot, { recursive: true }))),
      );
    }),
  );
});

/** The program and arguments that run a script of the package at `root`: a `.ts` one on
 *  the Bun running this Leaf, and a `.py` one through `uv run --script`. */
const scriptCommand = Effect.fnUntraced(function* (root: string, script: string) {
  const pathService = yield* Path.Path;
  const path = pathService.join(root, SCRIPTS_DIR, script);
  return script.endsWith(".ts")
    ? ([
        process.execPath,
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        "--tsconfig-override=/dev/null",
        path,
        // Bun takes the first `--` after a script for itself, so give it one of its own.
        "--",
      ] as const)
    : ([yield* resolveUvBinary(script), "run", "--quiet", "--script", path] as const);
});

/**
 * Run one script from a bundled or installed package, a `.ts` one on the Bun running
 * this Leaf and a `.py` one through `uv run --script`, inheriting stdio and exiting as it
 * does (`leaf package run PACKAGE SCRIPT [ARGS...]`).
 */
export const cmdPackageRun = Effect.fn("packages.cmdPackageRun")(function* (
  name: string,
  script: string,
  args: ReadonlyArray<string>,
): Effect.fn.Return<
  void,
  RefusedError | ExitStatusError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const root = HTML_NAME_RE.test(name) ? yield* namedPackage(name) : undefined;
  if (root === undefined) {
    return yield* new RefusedError({
      reason:
        `unknown package ${quoteSingle(name)}; \`leaf package list\` prints the names ` +
        "this machine can select",
    });
  }
  const scriptsDir = pathService.join(root, SCRIPTS_DIR);
  const available = [
    ...(yield* fs
      .glob("*.{py,ts}", { root: scriptsDir })
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)))),
  ].sort();
  if (!available.includes(script)) {
    return yield* new RefusedError({
      reason:
        `package ${quoteSingle(name)} has no script ${quoteSingle(script)}; ` +
        `available: ${available.join(", ") || "none"}`,
    });
  }

  const [program, ...command] = yield* scriptCommand(root, script);
  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(program, [...command, ...args], {
      env: { LEAF_BIN: yield* launcher() },
      extendEnv: true,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      detached: false,
    }),
  );
  if (exitCode !== 0) return yield* new ExitStatusError({ exitCode });
});

/** The program and arguments that run the script a press names (`$verbs.runs`), from the
 *  page's package that declares its widget, as `SCRIPT PAGE EVENT`. */
export const pressCommand = Effect.fn("packages.pressCommand")(function* (
  pageDir: string,
  { tag, script }: ScriptRun,
  event: string,
) {
  const pathService = yield* Path.Path;
  const packages = yield* readLayerPackages(
    yield* requireLayerRecord(pageDir),
    pageDir,
  );
  let root: string | undefined;
  for (const pkg of packages) {
    if (Object.hasOwn(yield* packageDeclarations(pkg), tag)) root = pkg.root;
  }
  const path = pathService.join(root ?? pageDir, SCRIPTS_DIR, script);
  if (root === undefined || (yield* statIfExists(path)) === undefined) {
    return yield* new RefusedError({
      reason:
        `the page has no ${path}: it keeps no scripts of a package it selects by path, ` +
        "so install the package and select it by name",
    });
  }
  const [program, ...command] = yield* scriptCommand(root, script);
  return { program, args: [...command, pageDir, event] };
});
