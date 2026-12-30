// https://github.com/sverweij/dependency-cruiser
//
// Whole-graph architecture rules for two graphs, selected by `LEAF_DEPCRUISE_GRAPH`:
//
// 1. Default (`browser/runtime`): the runtime's import graph, the physical annotation
//    overlay included. eslint reads one module at a time, so it sees the edges a module
//    declares (`architecture/import-layers`), while every rule here reads a route
//    through the whole graph. Everything outside `browser/runtime/` is excluded, the
//    boot entry and vendored bundles among them: no route between owners runs through
//    either. The boot entry imports the overlay only when the page asks for it, and
//    `core-independent-of-overlay` keeps every other owner from reaching it.
//    Site-absolute `/vendor/` and `/probes/` specifiers, which the browser resolves and
//    Node does not, are excluded by name; every other unresolvable specifier is a
//    missing module and an error. JSON, such as the kernel registry `state/kernel-facts.js`
//    imports, is excluded too: data holds no route between owners.
//
// 2. `LEAF_DEPCRUISE_GRAPH=ts` (`server`, `dev/ts`, `worker/src`, `worker/server`):
//    TypeScript layer boundaries for the server (`server/AGENTS.md`), developer tooling
//    (`dev/AGENTS.md`, including `leaf-dev setup`'s pre-`node_modules` launch path),
//    and the Cloudflare Worker (`worker/src/`).

import fs from "node:fs";

const escaped = (name) => name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------------------------------------------------------------------------
// 1. Browser runtime graph (`browser/runtime`)
// ---------------------------------------------------------------------------

const assets = "browser/";
const runtime = `${assets}runtime/`;
const overlay = `${runtime}annotations/annotation-overlay/`;
const owners = `^${runtime}`;

const isModule = (name) => `^${runtime}${escaped(name)}$`;
const isOneOf = (names) => `^${runtime}(?:${names.map(escaped).join("|")})$`;

// Each root reaches these modules and nothing else. The pure record folds take values
// and return values. If one of them reached a painter or an application service, every
// caller would acquire that owner's initialization graph. A module of the public library
// (`lib/`) or internal shared helpers (`shared/`) is no owner, and lint keeps each clear
// of every owner (`eslint.config.mjs`), so a root may reach one without naming it here.
const library = `^${runtime}(?:lib|shared)/`;
// A reader of the application state reaches the publisher and the record folds it
// composes.
const applicationState = [
  "state/semantic-state.js",
  "state/semantic-application.js",
  "base/snapshot.js",
  "base/presentation.js",
  "base/effect-runtime.js",
  "base/state-atom.js",
  "state/work/source.js",
  "state/pending/model.js",
  "state/projection/model.js",
  "state/thread/model.js",
  "state/thread/identity.js",
  "state/kernel-facts.js",
  "state/unclaimed.js",
  "state/registry-contract.js",
  "base/anchor-coordinate.js",
];
const exactClosures = {
  "base/ui-marks.js": [],
  "dom/control-selectors.js": ["base/page-paint.js"],
  "base/contribution-model.js": [],
  "features/margin-model.js": [
    "base/contribution-model.js",
    "records/thread/workflow.js",
    "base/sample-port.js",
    "base/voice.js",
  ],
  "features/margin-map-model.js": [
    "features/margin-model.js",
    "base/contribution-model.js",
    "records/thread/workflow.js",
    "base/sample-port.js",
    "base/voice.js",
  ],
  "state/projection/model.js": [],
  "records/projection/state.js": applicationState,
  "state/thread/model.js": ["base/anchor-coordinate.js", "state/thread/identity.js"],
  "records/thread/state.js": applicationState,
  "records/thread/workflow.js": ["base/sample-port.js", "base/voice.js"],
  "state/pending/model.js": ["state/thread/identity.js", "state/kernel-facts.js"],
};

const applicationOwners = [
  "application.js",
  "host/delivery.js",
  "panel/page-keys/go-to-sequence.js",
  "panel/page-keys/controller.js",
  "records/undo.js",
  "host/state-application.js",
  "host/state-feed.js",
];

// The renderers. Each receives the semantic commands it uses; one that reaches an
// application owner, through however many helpers, owns state instead of drawing it.
// A renderer in a layer below every module it must
// not reach needs no entry, since the import layers already keep it from them.
const forbiddenClosures = Object.fromEntries([
  ...[
    "records/thread/folding.js",
    "records/thread/inline.js",
    "records/thread/landing.js",
    "records/thread/messages.js",
    "records/thread/placement.js",
    "records/thread/reaction-strips.js",
    "records/thread/replies.js",
    "records/thread/surfaces.js",
    "records/thread/thread-card.js",
    "records/projection/data.js",
    "records/projection/presentation.js",
  ].map((root) => [root, applicationOwners]),
  ...[
    "annotations/comment-marks.js",
    "annotations/comment-notes.js",
    "annotations/visual-actions.js",
    "features/anchor-travel.js",
    "annotations/composing/drawing-ink.js",
    "annotations/annotation-overlay/margin-layout.js",
    "annotations/page-geometry.js",
  ].map((root) => [root, applicationOwners]),
]);

// A rule naming a module that no longer exists matches nothing and passes, so the
// declarations above are checked against the directory before they become rules.
for (const name of new Set(
  [exactClosures, forbiddenClosures].flatMap((closures) =>
    Object.entries(closures).flatMap(([root, names]) => [root, ...names]),
  ),
))
  if (!fs.existsSync(new URL(`../${runtime}${name}`, import.meta.url)))
    throw new Error(
      `.config/dependency-cruiser.mjs names a missing runtime module: ${name}`,
    );

const browserConfig = {
  forbidden: [
    {
      name: "application-from-boot-only",
      comment:
        "Only the boot entry may import the runtime application composition root; " +
        "runtime owners and the public widget boundary reach it through Effect services " +
        "(records/app-services.js, records/thread/actions.js's ThreadActions).",
      severity: "error",
      from: { path: owners },
      to: { path: isModule("application.js") },
    },
    {
      name: "one-application-publisher",
      comment:
        "Only state/semantic-state.js constructs the application publisher, so a page " +
        "holds one application state.",
      severity: "error",
      from: { path: owners, pathNot: isModule("state/semantic-state.js") },
      to: { path: isModule("state/semantic-application.js") },
    },
    {
      name: "core-independent-of-overlay",
      comment:
        "Core owners cannot load the physical annotation overlay; only leaf.js " +
        "imports it, for a page that presents annotations with it.",
      severity: "error",
      from: { path: owners, pathNot: `^${overlay}` },
      to: { reachable: true, path: `^${overlay}` },
    },
    {
      name: "not-to-unresolvable",
      comment: "A runtime module names a module that is not on disk.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    ...Object.entries(exactClosures).map(([root, allowed]) => ({
      name: `closure-of-${root}`,
      comment: `${root} reaches only: ${allowed.join(", ") || "itself"}.`,
      severity: "error",
      from: { path: isModule(root) },
      to: { reachable: true, pathNot: [isOneOf([root, ...allowed]), library] },
    })),
    ...Object.entries(forbiddenClosures).map(([root, forbidden]) => ({
      name: `no-reach-from-${root}`,
      comment: `${root} must not reach an application owner.`,
      severity: "error",
      from: { path: isModule(root) },
      to: { reachable: true, path: isOneOf(forbidden) },
    })),
  ],
  options: {
    moduleSystems: ["es6"],
    // /probes are supplied by the server, outside the runtime graph; .ts sources
    // sit beside their compiled .js outputs (build/typescript.mjs), which hold
    // the exact browser import graph.
    exclude: {
      path: [`^${assets}(?!runtime/)`, "^/vendor/", "^/probes/", "\\.json$", "\\.ts$"],
    },
    // Resolve as the browser does: a specifier names its file exactly. Without this,
    // `./arrivals` finds `dom/arrivals.js` and passes here while the browser 404s it.
    enhancedResolveOptions: { extensions: [] },
  },
};

// ---------------------------------------------------------------------------
// 2. TypeScript server / dev / worker graph (`LEAF_DEPCRUISE_GRAPH=ts`)
// ---------------------------------------------------------------------------

const tsRequiredPaths = [
  "server/platform",
  "server/storage",
  "server/source",
  "server/records",
  "server/agents",
  "server/serving",
  "server/render",
  "server/pages",
  "server/commands",
  "server/main.ts",
  "server/platform/start.js",
  "server/agents/inference/codex-model.ts",
  "dev/ts/main.ts",
  "dev/ts/lib",
  "dev/ts/commands/setup.ts",
  "worker/src",
  "worker/server",
];
for (const rel of tsRequiredPaths)
  if (!fs.existsSync(new URL(`../${rel}`, import.meta.url)))
    throw new Error(`.config/dependency-cruiser.mjs names a missing TS path: ${rel}`);

const serverRootEntries = "server/(?:live-layer|serving-layer|main)\\.ts$";
const serverUpperFolders = "server/(?:agents|serving|render|pages|commands)/";

const tsConfig = {
  forbidden: [
    // --- server/ layer boundaries (`server/AGENTS.md`) ---
    {
      name: "server-platform-bottom",
      comment:
        "server/platform/ imports no other server/ folder (start.js is bin/leaf's " +
        "boot trampoline).",
      severity: "error",
      from: { path: "^server/platform/", pathNot: "^server/platform/start\\.js$" },
      to: { path: "^server/", pathNot: "^server/platform/" },
    },
    {
      name: "server-storage-layer",
      comment: "server/storage/ imports only server/platform/ within server/.",
      severity: "error",
      from: { path: "^server/storage/" },
      to: { path: "^server/", pathNot: "^server/(?:platform|storage)/" },
    },
    {
      name: "server-source-records-below-upper",
      comment:
        "server/source/ and server/records/ import none of agents/, serving/, " +
        "render/, pages/, commands/, or root composition layers (server/AGENTS.md).",
      severity: "error",
      from: { path: "^server/(?:source|records)/" },
      to: { path: `^(?:${serverUpperFolders}|${serverRootEntries})` },
    },
    {
      name: "server-serving-below-pages",
      comment:
        "server/serving/ imports none of render/, pages/, commands/, or root " +
        "composition layers.",
      severity: "error",
      from: { path: "^server/serving/" },
      to: { path: `^(?:server/(?:render|pages|commands)/|${serverRootEntries})` },
    },
    {
      name: "server-render-below-pages",
      comment:
        "server/render/ imports neither pages/, commands/, nor root composition layers.",
      severity: "error",
      from: { path: "^server/render/" },
      to: { path: `^(?:server/(?:pages|commands)/|${serverRootEntries})` },
    },
    {
      name: "server-commands-entry-only",
      comment:
        "Inside server/, only server/main.ts and server/commands/ may import " +
        "server/commands/.",
      severity: "error",
      from: {
        path: "^server/",
        pathNot: "^server/(?:commands/|main\\.ts$)",
      },
      to: { path: "^server/commands/" },
    },
    // --- dev/ts/ boundaries (`dev/AGENTS.md`) ---
    {
      name: "dev-commands-entry-only",
      comment:
        "Only dev/ts/main.ts (and tests) may import a top-level dev/ts/commands/*.ts " +
        "command module (dev/AGENTS.md).",
      severity: "error",
      from: { path: "^dev/ts/", pathNot: "^dev/ts/main\\.ts$" },
      to: { path: "^dev/ts/commands/[^/]+\\.ts$" },
    },
    {
      name: "dev-command-groups-private",
      comment:
        "A dev/ts/commands/_<group>/ folder is private to its own group and " +
        "<group>.ts command; move code two tools share into dev/ts/lib/ (dev/AGENTS.md).",
      severity: "error",
      from: { path: ["^dev/ts/commands/_?([^/.]+)", "^dev/ts/(?:lib/|main\\.ts$)"] },
      to: {
        path: "^dev/ts/commands/_[^/]+/",
        pathNot: "^dev/ts/commands/_$1/",
      },
    },
    {
      name: "dev-setup-closure-server-layers",
      comment:
        "dev/ts/main.ts and dev/ts/commands/setup.ts run before node_modules exists " +
        "and reach only server/platform/ and server/storage/ within server/ " +
        "(exact vendored package specifiers are checked in build/repo-contracts.test.mjs).",
      severity: "error",
      from: { path: "^dev/ts/(?:main|commands/setup)\\.ts$" },
      to: {
        reachable: true,
        path: `^(?:server/(?:source|records|agents|serving|render|pages|commands)/|${serverRootEntries})`,
      },
    },
    // --- worker/src/ Cloudflare Worker isolation ---
    {
      name: "worker-no-bun-builtins",
      comment:
        "Cloudflare Worker code under worker/src/ runs in workerd and cannot reach " +
        "Bun built-in modules.",
      severity: "error",
      from: { path: "^worker/src/" },
      to: { reachable: true, path: "^bun:" },
    },
    {
      name: "worker-no-bun-server-modules",
      comment:
        "Cloudflare Worker code under worker/src/ cannot reach Bun/OS-only server/ " +
        "folders (codex-model.ts is a pure constant shared with worker/server/constants.ts).",
      severity: "error",
      from: { path: "^worker/src/" },
      to: {
        reachable: true,
        path: `^(?:server/(?:platform|storage|agents|render|pages|commands)/|${serverRootEntries})`,
        pathNot: "^server/agents/inference/codex-model\\.ts$",
      },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    moduleSystems: ["es6"],
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: ["(^|/)vendor/", "\\.test\\.ts$", "test-helpers\\.ts$", "\\.json$"],
    },
  },
};

export default process.env.LEAF_DEPCRUISE_GRAPH === "ts" ? tsConfig : browserConfig;
