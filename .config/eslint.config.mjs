import babelParser from "@babel/eslint-parser";
import css from "@eslint/css";
import js from "@eslint/js";
import globals from "globals";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssLanguageOptions, cssRules } from "./eslint-css-rules.mjs";
import { extraArchitectureRules } from "./eslint-js-rules.mjs";
import { publicRuntimeEntries } from "../server/platform/runtime-entries.ts";
import { compiledModules } from "../build/typescript.mjs";
import { PAGE_PAINT_ATTRIBUTE } from "../browser/runtime/base/page-paint.js";

const repoRoot = path.dirname(import.meta.dirname);
const compiledJs = await compiledModules();
const sourcePattern = (name) => name.replace(/\.js$/, ".ts");

/** Unwrap TypeScript type assertions (`as`, `!`, `satisfies`) around an expression. */
const unwrap = (node) => {
  let current = node;
  while (
    current?.type === "TSAsExpression" ||
    current?.type === "TSNonNullExpression" ||
    current?.type === "TSSatisfiesExpression"
  )
    current = current.expression;
  return current;
};

const publicRuntimeModules = publicRuntimeEntries
  .map((entry) => entry.slice("runtime/".length).replaceAll(".", "\\."))
  .join("|");

// The runtime's primitives, by path under `runtime/`: modules that may use the browser
// but import no owner, which the rule naming them below holds.
const runtimePrimitives = [
  "base/anchor-coordinate.js",
  "base/effect-runtime.js",
  "base/state-atom.js",
  "dom/dom-children.js",
  "dom/dom-move.js",
  "dom/focus.js",
  "dom/focus-holds.js",
  "dom/focus-layers.js",
  "dom/focus-box.js",
  "dom/focus-targets.js",
  "dom/press.js",
  "dom/user-inputs.js",
  "dom/control-selectors.js",
  "base/page-paint.js",
  "base/pointer.js",
  "base/rendering.js",
  "base/frame-visibility.js",
  "base/sample-port.js",
  "base/embed-host.js",
  "dom/arrivals.js",
  "dom/layer-stack.js",
  "state/root-state.js",
  "state/thread/identity.js",
  "base/ui-marks.js",
];

// The browser's names the layer uses, for `no-undef`: a moved function that lost an
// import must fail the hook rather than bind to `window.*` on the first page that
// reaches it. Only names in use are listed — `open`, `top`, `parent`, `origin`, `escape`
// are locals here, and declaring the browser's copies would hide exactly the lost import
// this rule is for. A new global is added when the hook refuses it, except `fetch`: the
// runtime asks the page's server through `pageFetch` (browser/runtime/transport/http.ts),
// which names the page.
const browserGlobals = Object.fromEntries(
  [
    "AbortController",
    "AbortSignal",
    "Animation",
    "CSS",
    "CSSAnimation",
    "CSSImportRule",
    "CSSKeyframesRule",
    "CSSLayerBlockRule",
    "CSSScopeRule",
    "CSSStyleRule",
    "CSSStyleSheet",
    "CSSTransition",
    "CharacterData",
    "CommandEvent",
    "CustomEvent",
    "DOMException",
    "DOMParser",
    "DOMPoint",
    "DOMRect",
    "Document",
    "DocumentTimeline",
    "Element",
    "ErrorEvent",
    "Event",
    "File",
    "FileReader",
    "FocusEvent",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLCanvasElement",
    "HTMLDetailsElement",
    "HTMLDialogElement",
    "HTMLDivElement",
    "HTMLElement",
    "HTMLFieldSetElement",
    "HTMLIFrameElement",
    "HTMLImageElement",
    "HTMLInputElement",
    "HTMLLabelElement",
    "HTMLLinkElement",
    "HTMLScriptElement",
    "HTMLSelectElement",
    "HTMLSpanElement",
    "HTMLTemplateElement",
    "HTMLTextAreaElement",
    "HTMLVideoElement",
    "Headers",
    "Highlight",
    "ImageData",
    "InputEvent",
    "IntersectionObserver",
    "KeyboardEvent",
    "KeyframeEffect",
    "MessageChannel",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "NodeFilter",
    "NodeList",
    "OffscreenCanvas",
    "PerformanceNavigationTiming",
    "PerformanceObserver",
    "PerformanceResourceTiming",
    "PointerEvent",
    "Range",
    "ResizeObserver",
    "Response",
    "SVGAnimatedLength",
    "SVGElement",
    "SVGGeometryElement",
    "SVGGraphicsElement",
    "SVGImageElement",
    "SVGSVGElement",
    "SVGTextElement",
    "SVGUseElement",
    "ScrollTimeline",
    "ShadowRoot",
    "StaticRange",
    "Text",
    "TextEncoder",
    "ToggleEvent",
    "URL",
    "URLSearchParams",
    "WheelEvent",
    "XMLSerializer",
    "addEventListener",
    "cancelAnimationFrame",
    "clearTimeout",
    "console",
    "crypto",
    "customElements",
    "document",
    "getComputedStyle",
    "getSelection",
    "history",
    "innerHeight",
    "innerWidth",
    "localStorage",
    "location",
    "matchMedia",
    "navigator",
    "performance",
    "queueMicrotask",
    "reportError",
    "requestAnimationFrame",
    "scrollX",
    "scrollY",
    "sessionStorage",
    "setInterval",
    "setTimeout",
    "structuredClone",
    "window",
  ].map((name) => [name, "readonly"]),
);
// Browser globals intentionally omitted from `browserGlobals` (`open`, `top`, `parent`,
// `origin`, `name`, `status`, etc.): on `.ts` files, `tsc`'s DOM lib declares them, so
// `architecture/browser-globals` keeps the guard that `no-undef` holds on `.js` files
// while skipping TypeScript type-only positions (such as `{ open: boolean }`).
const DISALLOWED_BROWSER_GLOBALS = new Set(
  Object.keys(globals.browser).filter((name) => !(name in browserGlobals)),
);
const inTypeNode = (node) => {
  for (let current = node.parent; current; current = current.parent)
    if (
      current.type.startsWith("TS") &&
      current.type !== "TSAsExpression" &&
      current.type !== "TSNonNullExpression" &&
      current.type !== "TSSatisfiesExpression"
    )
      return true;
  return false;
};
const browserGlobalsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      "Program:exit"(node) {
        const globalScope = context.sourceCode.getScope(node);
        for (const ref of globalScope.through) {
          const { identifier } = ref;
          if (
            DISALLOWED_BROWSER_GLOBALS.has(identifier.name) &&
            !inTypeNode(identifier)
          )
            context.report({
              node: identifier,
              message:
                identifier.name === "fetch"
                  ? "Ask the page's server through `pageFetch` (browser/runtime/transport/http.ts), which names the page."
                  : `\`${identifier.name}\` is not in \`browserGlobals\` (eslint.config.mjs): import it or read \`window.${identifier.name}\`.`,
            });
        }
      },
    };
  },
};

const entryBoundary = {
  "no-restricted-imports": [
    "error",
    {
      paths: [
        {
          name: "/leaf.js",
          message: "Import Leaf capabilities from /runtime/widget-api.js.",
        },
      ],
      patterns: [
        {
          regex: "^\\.{1,2}/(?:.*/)?(?:leaf|widget-api)\\.js$",
          message: "Do not create a relative edge to the entry or public facade.",
        },
      ],
    },
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector: 'ImportExpression[source.value="/leaf.js"]',
      message: "Import Leaf capabilities statically from /runtime/widget-api.js.",
    },
    {
      selector:
        "ImportExpression[source.value=/^\\.{1,2}\\/(?:.*\\/)?(?:leaf|widget-api)\\.js$/]",
      message: "Do not create a relative edge to the entry or public facade.",
    },
  ],
};

const entryMessage =
  "A fold test imports the owner it is about, never the page's entry.";

const publicRuntimeImports = {
  paths: [
    {
      name: "/leaf.js",
      message: "Import Leaf capabilities from /runtime/widget-api.js.",
    },
  ],
  patterns: [
    {
      regex: `^/runtime/(?!(?:${publicRuntimeModules})$)`,
      message: "Use the public package API described in extending-leaf.md.",
    },
    {
      regex: "^\\.{1,2}/(?:.*/)?runtime/",
      message: "Behavior and probe modules use /runtime/widget-api.js.",
    },
    {
      regex: "^\\.{1,2}/(?:.*/)?(?:leaf|widget-api)\\.js$",
      message: "Do not create a relative edge to the entry or public facade.",
    },
  ],
};

const publicRuntimeSyntax = [
  {
    selector: 'ImportExpression[source.value="/leaf.js"]',
    message: "Import Leaf capabilities statically from /runtime/widget-api.js.",
  },
  {
    selector: `ImportExpression[source.value=/^\\/runtime\\//]:not(${publicRuntimeEntries.map((entry) => `[source.value="/${entry}"]`).join(", ")})`,
    message: "Use the public package API described in extending-leaf.md.",
  },
  {
    selector: "ImportExpression[source.value=/^\\.{1,2}\\/(?:.*\\/)?runtime\\//]",
    message: "Behavior and probe modules use /runtime/widget-api.js.",
  },
  {
    selector:
      "ImportExpression[source.value=/^\\.{1,2}\\/(?:.*\\/)?(?:leaf|widget-api)\\.js$/]",
    message: "Do not create a relative edge to the entry or public facade.",
  },
  {
    selector: 'ImportExpression:not([source.type="Literal"])',
    message:
      "Dynamic module paths hide dependency edges; declare a literal public import.",
  },
];

/** A pattern refusing every runtime import but `entries` and the shared library, for
 * page-side diagnostics: render probes, and a test's page code, which also reads the
 * effect services and the overlay's adapter. */
const diagnosticEntries = ["widget-api.js", "threads.js", "check-api.js"];
const runtimeImportsBesides = (entries) =>
  `^/runtime/(?!${entries.map((entry) => `${entry.replaceAll(".", "\\.")}$|`).join("")}lib/[^/\\\\%]+$)`;
// What a test's page code imports of the runtime, statically or by a literal
// `import()`: the public entries, the library, the overlay's diagnostic adapter and the
// client that speaks to the page's server; every other owner stays private.
const inPageEntries = [
  ...diagnosticEntries,
  "effect-widget.js",
  "annotations/annotation-overlay/check-api.js",
  "transport/server-client.js",
];
const inPageRuntime = runtimeImportsBesides(inPageEntries);
const inPageRelativeRuntime = "^\\.{1,2}/(?:.*/)?runtime/";
const inPageImports = (runtime) => ({
  paths: [
    {
      name: "/leaf.js",
      message: "Import Leaf capabilities from /runtime/widget-api.js.",
    },
  ],
  patterns: [
    {
      regex: runtime,
      message:
        "A test's page code uses the public API, the library or a diagnostic adapter.",
    },
    {
      regex: inPageRelativeRuntime,
      message: "A test's page code imports the runtime by its served path.",
    },
  ],
});
// The one dynamic import in-page code makes: a module by its full address,
// `new URL(path, base).href`, with the path spelled out, as the body of a
// loader whose return type names the module (`(): Promise<typeof Checks> => …`), which
// is what holds the reads of what it loads to the module's declarations.
const pageAddressed =
  "ArrowFunctionExpression[returnType] > ImportExpression.body" +
  '[source.type="MemberExpression"][source.property.name="href"]' +
  '[source.object.type="NewExpression"][source.object.callee.name="URL"]' +
  '[source.object.arguments.0.type="Literal"]' +
  "[source.object.arguments.1]";
// esquery's regex takes no `/`, which `\x2F` spells.
const esqueryRegex = (regex) => `/${regex.replaceAll("/", "\\x2F")}/`;

const publicRuntimeBoundary = {
  "no-restricted-imports": ["error", publicRuntimeImports],
  "no-restricted-syntax": ["error", ...publicRuntimeSyntax],
};

const ownerRuntimeSyntax = [
  {
    selector: 'ImportExpression:not([source.type="Literal"])',
    message:
      "Runtime dependencies must be literal imports; computed paths belong to content loaders.",
  },
  {
    selector:
      "ImportExpression[source.value=/^\\/(?:leaf|runtime\\/widget-api)\\.js$/]",
    message: "Private runtime owners never import the entry or public facade.",
  },
  {
    selector:
      "ImportExpression[source.value=/^\\.{1,2}\\/(?:.*\\/)?(?:leaf|widget-api)\\.js$/]",
    message: "Private runtime owners never import the entry or public facade.",
  },
  {
    selector:
      ":matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(?:^|\\/)lib\\/[^\\/]+$/]",
    message:
      "Nothing re-exports the library: each module that uses a library module imports it by its own path (browser/runtime/AGENTS.md, “The library of shared web code”).",
  },
];

const ownerBoundary = {
  "no-restricted-imports": [
    "error",
    {
      paths: [
        {
          name: "/leaf.js",
          message: "Private runtime owners never import the boot entry.",
        },
        {
          name: "/runtime/widget-api.js",
          message:
            "Private runtime owners import one another directly, not the facade.",
        },
      ],
      patterns: [
        {
          regex: "^\\.{1,2}/(?:.*/)?(?:leaf|widget-api)\\.js$",
          message: "Private runtime owners never import the entry or public facade.",
        },
      ],
    },
  ],
  "no-restricted-syntax": ["error", ...ownerRuntimeSyntax],
};

// What a module of the public library (browser/runtime/lib/) may import: a /vendor/
// bundle, a module beside it in `lib/`, or an internal pure module in `shared/`, with
// no traversal out of those directories.
const librarySpecifier =
  "(?:/vendor/(?!.*(?:\\.\\.|%))|(?:\\.|\\.\\./shared)/[^/\\\\%]+$)";
const LIBRARY_MESSAGE =
  "The library imports only /vendor/ bundles, its own modules, and internal shared helpers (browser/runtime/AGENTS.md, “The library of shared web code”): code that needs the runtime is not library code.";
// What an internal shared module (browser/runtime/shared/) may import: a /vendor/
// bundle, a module beside it in `shared/`, or a public library module in `lib/`.
const sharedSpecifier = "(?:/vendor/(?!.*(?:\\.\\.|%))|(?:\\.|\\.\\./lib)/[^/\\\\%]+$)";
const SHARED_MESSAGE =
  "Internal shared modules import only /vendor/ bundles, sibling shared modules, or library modules (browser/runtime/AGENTS.md, “The library of shared web code”): code that needs a runtime owner does not belong in shared/.";

const runtimeRoot = fileURLToPath(new URL("../browser/runtime/", import.meta.url));
const runtimeName = (file) =>
  path.relative(runtimeRoot, file).split(path.sep).join("/").replace(/\.ts$/, ".js");

// The runtime's import layers, top first (`architecture/import-layers`). A module names
// only modules of its own layer and of the layers listed after it, whether it imports
// them or names their types in its JSDoc. The entry points and the private composition
// root (`application.js`) form the top layer at the runtime's top level, since pages,
// packages, the server and the render probes load entries by served path and
// `application.js` constructs owners across all layers. Each other layer is a directory
// of the runtime. The library
// of shared web code (`lib/`) keeps its served path and belongs to the bottom layer.
// A module anywhere else fails too: move it into a layer no higher than any module that
// names it and no lower than any module it names.
//
// When a module names one above it, make the name point down, by passing the value or
// callback in or by moving what it needs to a layer below both. Where a module types a
// collaborator it is handed by its provider's type, it declares the members it calls
// instead, as a typedef beside it; the provider meets that typedef, and the type check
// checks it where the provider is passed in. Where the module itself stands in the
// wrong layer, move the module instead.
const runtimeLayers = [
  {
    name: "Entry points, composition root, and diagnostics",
    paths: [
      "application.js",
      "bootstrap.js",
      "prepaint.js",
      "check-api.js",
      "validation.js",
      "widget-api.js",
      "effect-widget.js",
      "threads.js",
      "shadow-root.js",
      "age.js",
      "document-root.js",
      "page-startup.js",
    ],
  },
  { name: "Floating panel, page dialogs and page keys", paths: ["panel/"] },
  { name: "Annotation presentation and composing", paths: ["annotations/"] },
  { name: "Application and widget host", paths: ["host/"] },
  {
    name: "Page features: annotation inventory, contributions, version travel",
    paths: ["features/"],
  },
  { name: "Records, history and undo", paths: ["records/"] },
  { name: "Page readings, places and paint", paths: ["readings/"] },
  { name: "Transport, errors and notices", paths: ["transport/"] },
  { name: "DOM owners", paths: ["dom/"] },
  { name: "Keyboard reading, listener and reports", paths: ["dom/keyboard/"] },
  {
    name: "DOM primitives",
    paths: runtimePrimitives.filter((name) => name.startsWith("dom/")),
  },
  { name: "State and registry", paths: ["state/"] },
  { name: "Primitives and the library", paths: ["base/", "lib/", "shared/"] },
];
// A layer naming a module that no longer exists would place a later file of that name,
// so each name is checked against the directory as the config loads.
for (const { paths } of runtimeLayers)
  for (const name of paths)
    if (!fs.existsSync(path.join(runtimeRoot, name)))
      throw new Error(`eslint.config.mjs places a missing runtime module: ${name}`);
// The layer a module stands in, by its path under `runtime/`: exact file paths win
// over directory prefixes, and more specific directory prefixes win over broader ones.
const layerOf = (name) => {
  let bestLayer = -1;
  let bestWeight = -1;
  for (let i = 0; i < runtimeLayers.length; i++) {
    for (const place of runtimeLayers[i].paths) {
      if (place.endsWith("/")) {
        if (name.startsWith(place) && place.length > bestWeight) {
          bestLayer = i;
          bestWeight = place.length;
        }
      } else if (name === place) {
        return i;
      }
    }
  }
  return bestLayer;
};
// The runtime module a specifier names, by its path under `runtime/`, resolved as the
// browser resolves it from the module's served URL (`/runtime/…`); null where it names
// none. A bare specifier is an import map's to resolve, one that doesn't parse as a URL
// is the browser's and the type check's to refuse, and a path outside `/runtime/`, such
// as a `/vendor/` bundle, a `/probes/` probe or browser/types/, holds no runtime module.
// JSON is data.
const SERVED = new URL("https://page.invalid/runtime/");
const servedName = (file, specifier) => {
  if (!/^\.{0,2}\//u.test(specifier) || !URL.canParse(specifier, new URL(file, SERVED)))
    return null;
  const url = new URL(specifier, new URL(file, SERVED));
  if (url.origin !== SERVED.origin || !url.pathname.startsWith(SERVED.pathname))
    return null;
  const name = url.pathname.slice(SERVED.pathname.length);
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // A malformed escape is served as written.
  }
  return decoded.endsWith(".json") ? null : decoded;
};
export const importLayersRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = runtimeName(context.filename);
    const here = layerOf(file);
    const placed = (name) => runtimeLayers[name].name;
    /** @param {{node?: unknown, loc?: unknown}} at @param {string} specifier */
    const check = (at, specifier) => {
      const served = here < 0 ? null : servedName(file, specifier);
      if (served === null) return;
      const there = layerOf(served);
      if (there < 0 || there >= here) return;
      context.report({
        ...at,
        message: `${placed(here)} names only its own layer and the layers below it (\`runtimeLayers\`, eslint.config.mjs); ${specifier} stands in ${placed(there)}.`,
      });
    };
    /** @param {any} node */
    const source = (node) =>
      node?.type === "Literal"
        ? node.value
        : node?.type === "TemplateLiteral" && node.expressions.length === 0
          ? node.quasis[0].value.cooked
          : null;
    /** @param {any} node */
    const named = (node) => {
      const specifier = source(node.source);
      if (typeof specifier === "string") check({ node }, specifier);
    };
    return {
      Program(node) {
        if (here < 0)
          context.report({
            node,
            message: `${file} stands in no layer: it is an entry point or stands in a layer's directory (\`runtimeLayers\`, eslint.config.mjs).`,
          });
      },
      ImportDeclaration: named,
      ImportExpression: named,
      ExportNamedDeclaration: (node) => node.source && named(node),
      ExportAllDeclaration: named,
      TSImportType: (node) => {
        const specifier = source(node.source);
        if (typeof specifier === "string") check({ node }, specifier);
      },
    };
  },
};

const pagePaintAttributeValues = new Map(Object.entries(PAGE_PAINT_ATTRIBUTE));

const repoName = (context) =>
  path
    .relative(repoRoot, context.filename ?? context.getFilename())
    .split(path.sep)
    .join("/")
    .replace(/\.ts$/, ".js");

// The runtime opens and closes its native layers through `showNativeLayer` and
// `closeNativeLayer` (dom/layer-stack.js, readings/let-go.js), which inside a live
// sample keep the browser's focusing steps from taking focus from the page around it or
// scrolling that page. The option names the owners.
const nativeLayersRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if ((context.options[0] ?? []).includes(file)) return {};
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          ["showModal", "showPopover", "hidePopover"].includes(callee.property.name)
        )
          context.report({
            node,
            message:
              "Use showNativeLayer(layer, options) or closeNativeLayer(layer): native focus must respect the document holding input.",
          });
      },
    };
  },
};

// Where the user stands is read through `focused(get)` in dom/focus.js, or
// `focused(get, tree)` for the node representing it in one tree, as `tree.activeElement` retargets focus. A raw
// `activeElement`, of the document or of a shadow root, is nothing during a press that has
// focused nothing yet, which leaves the user where they were, and the document's stops at the host of the
// shadow tree they stand in, so a copy of that reading answers differently from every
// other at exactly those edges. A frame's `contentDocument.activeElement` is the frame
// page's own question. The option names the files that may still read it.
const CURRENT_LOCATION_READ_MESSAGE =
  "Read the user’s current location with focused(get) (runtime/dom/focus.js), or focused(get, tree) for the node representing it in one document or shadow root: a raw activeElement misses focus inside shadow trees, and where they stay during a press.";
export const currentLocationReadsRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if ((context.options[0] ?? []).includes(file)) return {};
    return {
      MemberExpression(node) {
        const object = unwrap(node.object);
        if (
          !node.computed &&
          node.property.name === "activeElement" &&
          !(
            object?.type === "MemberExpression" &&
            !object.computed &&
            object.property.name === "contentDocument"
          )
        )
          context.report({ node, message: CURRENT_LOCATION_READ_MESSAGE });
      },
      // `scope.contains(focused(get))`, in either reading, stops at a shadow root and misses
      // a node slotted into the scope, where `isLocationWithin(get, scope)` climbs as
      // rendered.
      CallExpression(node) {
        const { callee, arguments: args } = node;
        const first = unwrap(args[0]);
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.name === "contains" &&
          args.length === 1 &&
          first?.type === "CallExpression" &&
          first.callee.type === "Identifier" &&
          first.callee.name === "focused"
        )
          context.report({
            node,
            message:
              "Ask whether the user’s current location is in a scope with isLocationWithin(get, scope) (runtime/dom/focus.js): contains() stops at a shadow root.",
          });
      },
    };
  },
};

// Whether a node is an open native layer, or stands in one, is asked of lib/shadow-tree.js
// (`nativeLayerKind`, `isNativeLayer`, `nativeLayerHolding`), and which are open of dom/layer-stack.js
// (`nativeLayers`). A selector naming the open state answers it again, and the copies
// drift: a `dialog[open]` read once counted the auxiliary envelope, a nonmodal dialog
// that is always open, as a layer. A reader that also wants a nonmodal dialog asks the
// dialog's own `open`. The rule reads the selector a `matches`, `closest` or
// `querySelector(All)` call is given; the option names the owner.
const OPEN_LAYER_SELECTOR = /:popover-open|:modal\b|dialog\[open\]/u;
const SELECTOR_METHODS = new Set([
  "matches",
  "closest",
  "querySelector",
  "querySelectorAll",
]);
export const openLayersRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if ((context.options[0] ?? []).includes(file)) return {};
    return {
      CallExpression(node) {
        const { callee } = node;
        const [selector] = node.arguments;
        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          !SELECTOR_METHODS.has(callee.property.name) ||
          !selector
        )
          return;
        const text =
          selector.type === "Literal"
            ? selector.value
            : selector.type === "TemplateLiteral"
              ? selector.quasis.map((quasi) => quasi.value.cooked).join("")
              : null;
        if (typeof text === "string" && OPEN_LAYER_SELECTOR.test(text))
          context.report({
            node,
            message:
              "Ask lib/shadow-tree.js whether a node is an open layer or stands in one (nativeLayerKind, isNativeLayer, nativeLayerHolding) rather than selecting the open state.",
          });
      },
    };
  },
};

// The runtime hears a scroll's end through `watchScrollEnds` (runtime/dom/arrivals.js),
// which ends each box's scroll once however many frames a script writes it in; a
// listener of its own hears every frame of a glide as a scroll that ended. The option
// names the runtime files that may listen.
const scrollEndsRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if (
      !file.startsWith("browser/runtime/") ||
      (context.options[0] ?? []).includes(file)
    )
      return {};
    return {
      CallExpression(node) {
        const [type] = node.arguments;
        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.name === "addEventListener" &&
          type?.type === "Literal" &&
          type.value === "scrollend"
        )
          context.report({
            node,
            message:
              "Hear a scroll's end with watchScrollEnds (runtime/dom/arrivals.js), which ends a glide once rather than on each of its frames.",
          });
      },
    };
  },
};

// A node that already stands somewhere moves through `move(parent, node, before)`
// (runtime/dom/dom-move.js), or `setChildren` beside it, which keeps the user's focus, caret
// and native state in it; a plain insertion takes the node out first, which blurs it.
// Which nodes stand somewhere is not visible in source, so the rule refuses what it can
// read. `insertBefore` and `moveBefore` are the mover's own calls, refused unless the
// node is made in the same expression. `append`, `prepend`, `before`, `after`,
// `appendChild`, `replaceChildren` and `replaceWith` mostly place new nodes, so they are
// refused only where a condition around them asks where the node stands (its parent or
// a sibling, or whether something contains it): a node that may stand elsewhere already.
// The option names the files that may still call the platform's movers.
const MOVE_MESSAGE =
  "Place a node that may already stand somewhere with move(parent, node, before), setChildren or setChildLists (runtime/dom/dom-move.js, dom/dom-children.js), or in a package draw it as a bound child (`Component.childMany`), which Effect UI moves: a plain insertion blurs it and drops its caret.";
const MADE = new Set([
  "createElement",
  "createElementNS",
  "createTextNode",
  "createComment",
  "createDocumentFragment",
  "cloneNode",
  "importNode",
]);
const INSERTS = new Set([
  "append",
  "prepend",
  "before",
  "after",
  "appendChild",
  "replaceChildren",
  "replaceWith",
]);
const PLACEMENT = new Set([
  "parentNode",
  "parentElement",
  "nextSibling",
  "previousSibling",
  "nextElementSibling",
  "previousElementSibling",
]);
export const movesRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if ((context.options[0] ?? []).includes(file)) return {};
    const text = (node) => context.sourceCode.getText(node);
    const method = (node) =>
      node.callee.type === "MemberExpression" && !node.callee.computed
        ? node.callee.property.name
        : null;
    const placementOf = (node) =>
      node.type === "MemberExpression" &&
      !node.computed &&
      PLACEMENT.has(node.property.name);
    // Whether `test` asks where one of `names` stands.
    const asksWhere = (test, names) => {
      if (!test || typeof test.type !== "string") return false;
      if (placementOf(test) && names.has(text(test.object))) return true;
      if (
        test.type === "BinaryExpression" &&
        [test.left, test.right].some((side) => names.has(text(side))) &&
        [test.left, test.right].some(placementOf)
      )
        return true;
      if (
        test.type === "CallExpression" &&
        method(test) === "contains" &&
        test.arguments.some((argument) => names.has(text(argument)))
      )
        return true;
      return Object.entries(test).some(
        ([key, value]) =>
          key !== "parent" &&
          (Array.isArray(value)
            ? value.some((each) => asksWhere(each, names))
            : asksWhere(value, names)),
      );
    };
    // The conditions the call runs under, within its own function.
    const conditions = function* (node) {
      for (let at = node; at.parent && !isFunction(at.parent); at = at.parent) {
        const { parent } = at;
        if (
          (parent.type === "IfStatement" || parent.type === "ConditionalExpression") &&
          parent.test !== at
        )
          yield parent.test;
        else if (parent.type === "LogicalExpression" && parent.right === at)
          yield parent.left;
      }
    };
    return {
      CallExpression(node) {
        const name = method(node);
        if (name === "insertBefore" || name === "moveBefore") {
          const inserted = unwrap(node.arguments[0]);
          if (!(inserted?.type === "CallExpression" && MADE.has(method(inserted))))
            context.report({ node, message: MOVE_MESSAGE });
          return;
        }
        if (!INSERTS.has(name)) return;
        const names = new Set(
          node.arguments
            .filter((argument) => argument.type !== "SpreadElement")
            .map(text),
        );
        for (const test of conditions(node))
          if (asksWhere(test, names)) {
            context.report({ node, message: MOVE_MESSAGE });
            return;
          }
      },
    };
  },
};

// A layer hands the user back as it closes in one act, so the platform's own hand-back
// and the owner's reach readers once, as where the user ends up. A return made anywhere
// else is a layer return beside it, which readers hear as a second move and holds read
// as a newer word. The rule admits `handBack(...)` only in a landing's own body: the
// function a view passes as `handOn`'s `land` (records/dialog-opening.js), which runs
// once the draw that closed the layer has committed. Lint can't tell a Command issued
// for the user's gesture from one issued for a reading or a mount, so the frame is
// `handOn` by name rather than any Command's body. A landing is synchronous, since what
// it does after an await or in a callback happens beside the close. A
// `focusDestination(..., "return")` outside a landing is refused too where a statement
// before it in its function hides something by the platform's means: a layer return
// spelled out by hand. A hide through an owner's own function, as `showBox(null)`, is
// out of the rule's sight. `letGo` lands the user on the page by a route, as `g p`
// does, so it is no layer return of itself. The option names the files that may still
// return the user directly.
const LAYER_RETURN_MESSAGE =
  "Hand the user back as the layer closes, in the body of handOn's land (runtime/records/dialog-opening.js): a return beside it reaches readers as a second move.";
const HIDING_CALLS = new Set(["hide", "hidePopover", "close"]);
// Whether `node` hides something by the platform's own means: a dialog's or popover's
// close, `hidden = true`, or a style that takes the box out of view. A function it
// defines runs later, so what that does is not this statement's.
function hidesSomething(node) {
  if (!node || typeof node.type !== "string" || /Function/u.test(node.type))
    return false;
  if (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    HIDING_CALLS.has(node.callee.property.name)
  )
    return true;
  if (
    node.type === "AssignmentExpression" &&
    node.left.type === "MemberExpression" &&
    !node.left.computed &&
    ((node.left.property.name === "hidden" && node.right.value === true) ||
      (node.left.property.name === "visibility" && node.right.value === "hidden") ||
      (node.left.property.name === "display" && node.right.value === "none"))
  )
    return true;
  return Object.entries(node).some(
    ([key, value]) =>
      key !== "parent" &&
      (Array.isArray(value) ? value.some(hidesSomething) : hidesSomething(value)),
  );
}
const isCall = (node, name) =>
  node?.type === "CallExpression" &&
  ((node.callee.type === "Identifier" && node.callee.name === name) ||
    (node.callee.type === "MemberExpression" &&
      !node.callee.computed &&
      node.callee.property.name === name));
const isFunction = (node) => /Function/u.test(node.type);
// The function `node` runs in, if any.
const enclosingFunction = (node) => {
  for (let at = node.parent; at; at = at.parent) if (isFunction(at)) return at;
  return null;
};
export const layerReturnsRule = {
  meta: { type: "problem", schema: [{ type: "array", items: { type: "string" } }] },
  create(context) {
    const file = repoName(context);
    if ((context.options[0] ?? []).includes(file)) return {};
    // Whether the function `node` runs in is `handOn`'s `land`, and synchronous.
    const landing = (node) => {
      const fn = enclosingFunction(node);
      return Boolean(
        fn && !fn.async && isCall(fn.parent, "handOn") && fn.parent.arguments[2] === fn,
      );
    };
    // Whether a statement before `node` in its own function hides something.
    const afterHide = (node) => {
      for (let at = node; at.parent; at = at.parent) {
        const { parent } = at;
        if (isFunction(parent)) return false;
        const run =
          parent.type === "SequenceExpression"
            ? parent.expressions
            : parent.type === "SwitchCase"
              ? parent.consequent
              : Array.isArray(parent.body)
                ? parent.body
                : null;
        if (run?.slice(0, run.indexOf(at)).some(hidesSomething)) return true;
      }
      return false;
    };
    // The local names each placement goes by in this file, an alias included.
    const names = {
      handBack: new Set(["handBack"]),
      focusDestination: new Set(["focusDestination"]),
    };
    const calls = (node, which) =>
      (node.callee.type === "Identifier" && names[which].has(node.callee.name)) ||
      (node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.name === which);
    return {
      ImportSpecifier(node) {
        names[node.imported.name]?.add(node.local.name);
      },
      CallExpression(node) {
        const handsBack = calls(node, "handBack");
        const returnsAfterHide =
          calls(node, "focusDestination") &&
          node.arguments[1]?.value === "return" &&
          afterHide(node);
        if ((handsBack || returnsAfterHide) && !landing(node))
          context.report({ node, message: LAYER_RETURN_MESSAGE });
      },
      // Handed on as a value, it is called where no landing frames it.
      Identifier(node) {
        if (!names.handBack.has(node.name)) return;
        const { parent } = node;
        if (
          (parent.type === "CallExpression" && parent.callee === node) ||
          parent.type === "ImportSpecifier" ||
          parent.type === "ExportSpecifier" ||
          (parent.type === "MemberExpression" && parent.property === node) ||
          (parent.type === "FunctionDeclaration" && parent.id === node)
        )
          return;
        context.report({ node, message: LAYER_RETURN_MESSAGE });
      },
    };
  },
};

// `eslint --cache` keeps a file's result until the file, its configuration or a plugin's
// version changes, so the version is a hash of the modules holding the rules. A result
// that rests on another file, such as a token `tokens.css` declares, can go stale until
// CI lints without a cache.
const rulesVersion = createHash("sha256")
  .update(
    ["eslint.config.mjs", "eslint-css-rules.mjs", "eslint-js-rules.mjs"]
      .map((name) => fs.readFileSync(path.join(import.meta.dirname, name), "utf8"))
      .join(""),
  )
  .digest("hex");
const cssPlugin = {
  meta: { name: "leaf-css", version: rulesVersion },
  rules: cssRules,
};
const architecturePlugin = {
  meta: { name: "leaf-architecture", version: rulesVersion },
  rules: {
    ...extraArchitectureRules,
    "native-layers": nativeLayersRule,
    "scroll-ends": scrollEndsRule,
    "current-location-reads": currentLocationReadsRule,
    "open-layers": openLayersRule,
    moves: movesRule,
    "layer-returns": layerReturnsRule,
    "import-layers": importLayersRule,
    "browser-globals": browserGlobalsRule,
    "root-state-ownership": {
      meta: { type: "problem", schema: [] },
      create(context) {
        const file = runtimeName(context.filename ?? context.getFilename());
        // The bootstrap and the prepaint run before the module graph and write only
        // what the first paint needs, before any authored revision has replaced the
        // root's attributes. state/root-state.js is the sole mutation boundary after that.
        if (["bootstrap.js", "prepaint.js", "state/root-state.js"].includes(file))
          return {};
        const source = context.sourceCode ?? context.getSourceCode();
        const pagePaintAttributes = pagePaintAttributeValues;
        const propertyName = (node) =>
          node?.type === "MemberExpression"
            ? node.computed
              ? node.property.type === "Literal"
                ? node.property.value
                : null
              : node.property.name
            : null;
        const variable = (node) => {
          if (node?.type !== "Identifier") return null;
          for (let scope = source.getScope(node); scope; scope = scope.upper) {
            const found = scope.set.get(node.name);
            if (found) return found;
          }
          return null;
        };
        const initialValue = (node, seen) => {
          const found = variable(node);
          if (!found || seen.has(found)) return null;
          seen.add(found);
          const definition = found.defs.find(({ type }) => type === "Variable");
          if (!definition?.node.init) return null;
          if (
            found.references.some((reference) => reference.isWrite() && !reference.init)
          )
            return null;
          if (definition.node.id.type === "Identifier") return definition.node.init;
          if (definition.node.id.type !== "ObjectPattern") return null;
          const property = definition.node.id.properties.find(
            (candidate) =>
              candidate.type === "Property" &&
              candidate.value.type === "Identifier" &&
              candidate.value.name === node.name,
          );
          if (!property) return null;
          const literalKey =
            property.key.type === "Literal" && typeof property.key.value === "string";
          if (property.computed && !literalKey) return null;
          return {
            type: "MemberExpression",
            object: definition.node.init,
            property: property.key,
            computed: property.computed || literalKey,
          };
        };
        const staticString = (node, seen = new Set()) => {
          if (node?.type === "Literal" && typeof node.value === "string")
            return node.value;
          if (node?.type === "TemplateLiteral" && node.expressions.length === 0)
            return node.quasis[0].value.cooked;
          if (node?.type === "Identifier") {
            const initial = initialValue(node, seen);
            return initial ? staticString(initial, seen) : null;
          }
          return null;
        };
        const memberName = (node) =>
          node?.type === "MemberExpression"
            ? node.computed
              ? staticString(node.property)
              : node.property.name
            : null;
        const importsPagePaintAttributes = (node) => {
          const found = variable(node);
          return Boolean(
            found?.defs.some(
              (definition) =>
                definition.type === "ImportBinding" &&
                definition.node.type === "ImportSpecifier" &&
                definition.node.imported.name === "PAGE_PAINT_ATTRIBUTE" &&
                /(?:^|\/)page-paint\.js$/u.test(definition.parent.source.value),
            ),
          );
        };
        const isPagePaintAttributeRegistry = (node, seen = new Set()) => {
          if (node?.type === "ChainExpression")
            return isPagePaintAttributeRegistry(node.expression, seen);
          if (node?.type !== "Identifier") return false;
          if (importsPagePaintAttributes(node)) return true;
          const initial = initialValue(node, seen);
          return initial ? isPagePaintAttributeRegistry(initial, seen) : false;
        };
        const pagePaintAttributeValue = (node, seen = new Set()) => {
          node = unwrap(node);
          if (node?.type === "ChainExpression")
            return pagePaintAttributeValue(node.expression, seen);
          if (node?.type === "Identifier") {
            const initial = initialValue(node, seen);
            return initial ? pagePaintAttributeValue(initial, seen) : null;
          }
          const name = memberName(node);
          return name !== null && isPagePaintAttributeRegistry(node.object, seen)
            ? (pagePaintAttributes.get(name) ?? null)
            : null;
        };
        const isDocument = (node, seen = new Set()) => {
          node = unwrap(node);
          if (node?.type === "ChainExpression")
            return isDocument(node.expression, seen);
          if (node?.type === "Identifier") {
            if (node.name === "document" && !variable(node)?.defs.length) return true;
            const initial = initialValue(node, seen);
            return initial ? isDocument(initial, seen) : false;
          }
          const object = unwrap(node?.object);
          return (
            node?.type === "MemberExpression" &&
            propertyName(node) === "document" &&
            object?.type === "Identifier" &&
            object.name === "window"
          );
        };
        const isDocumentRoot = (node, seen = new Set()) => {
          node = unwrap(node);
          if (node?.type === "ChainExpression")
            return isDocumentRoot(node.expression, seen);
          if (node?.type === "Identifier") {
            const initial = initialValue(node, seen);
            return initial ? isDocumentRoot(initial, seen) : false;
          }
          return (
            node?.type === "MemberExpression" &&
            ["documentElement", "body"].includes(propertyName(node)) &&
            isDocument(node.object, seen)
          );
        };
        const isRootStyle = (node, seen = new Set()) => {
          node = unwrap(node);
          if (node?.type === "ChainExpression")
            return isRootStyle(node.expression, seen);
          if (node?.type === "Identifier") {
            const initial = initialValue(node, seen);
            return initial ? isRootStyle(initial, seen) : false;
          }
          return (
            node?.type === "MemberExpression" &&
            propertyName(node) === "style" &&
            isDocumentRoot(node.object, seen)
          );
        };
        const isRootFacade = (node, name, seen = new Set()) => {
          node = unwrap(node);
          if (node?.type === "ChainExpression")
            return isRootFacade(node.expression, name, seen);
          if (node?.type === "Identifier") {
            const initial = initialValue(node, seen);
            return initial ? isRootFacade(initial, name, seen) : false;
          }
          return (
            node?.type === "MemberExpression" &&
            memberName(node) === name &&
            isDocumentRoot(node.object, seen)
          );
        };
        const isRootDataset = (node) => isRootFacade(node, "dataset");
        const isRootClassList = (node) => isRootFacade(node, "classList");
        const ownsDatasetKey = (key) =>
          typeof key === "string" && /^lf[A-Z]/u.test(key);
        const ownsDatasetMember = (node) => ownsDatasetKey(memberName(node));
        const ownsDatasetObject = (node) =>
          node?.type === "ObjectExpression" &&
          node.properties.every(
            (property) =>
              property.type === "Property" &&
              property.kind === "init" &&
              ownsDatasetKey(
                !property.computed && property.key.type === "Identifier"
                  ? property.key.name
                  : staticString(property.key),
              ),
          );
        const ownsClassTokens = (operation, nodes) => {
          const tokens =
            operation === "toggle"
              ? nodes.slice(0, 1)
              : operation === "replace"
                ? nodes.slice(0, 2)
                : nodes;
          return tokens.every((argument) => staticString(argument)?.startsWith("lf-"));
        };
        const reportsRootStyleTarget = (node) =>
          isRootStyle(node) ||
          (node?.type === "MemberExpression" && isRootStyle(node.object));
        const report = (node, kind) =>
          context.report({
            node,
            message: `Mutate document-root ${kind} through state/root-state.js so authored revision replacement preserves ownership.`,
          });
        return {
          AssignmentExpression(node) {
            if (reportsRootStyleTarget(node.left)) report(node, "inline styles");
            else if (
              node.left.type === "MemberExpression" &&
              isRootDataset(node.left.object) &&
              !ownsDatasetMember(node.left)
            )
              report(node, "attributes");
            else if (
              node.left.type === "MemberExpression" &&
              isRootClassList(node.left.object)
            )
              report(node, "attributes");
            else if (
              node.left.type === "MemberExpression" &&
              isDocumentRoot(node.left.object)
            )
              report(node, "attributes");
          },
          UpdateExpression(node) {
            if (reportsRootStyleTarget(node.argument)) report(node, "inline styles");
            else if (
              node.argument.type === "MemberExpression" &&
              isRootDataset(node.argument.object) &&
              !ownsDatasetMember(node.argument)
            )
              report(node, "attributes");
            else if (
              node.argument.type === "MemberExpression" &&
              isRootClassList(node.argument.object)
            )
              report(node, "attributes");
            else if (
              node.argument.type === "MemberExpression" &&
              isDocumentRoot(node.argument.object)
            )
              report(node, "attributes");
          },
          UnaryExpression(node) {
            if (
              node.operator === "delete" &&
              node.argument.type === "MemberExpression" &&
              ((isRootDataset(node.argument.object) &&
                !ownsDatasetMember(node.argument)) ||
                isRootClassList(node.argument.object) ||
                isDocumentRoot(node.argument.object))
            )
              report(node, "attributes");
          },
          CallExpression(node) {
            if (
              node.callee.type === "MemberExpression" &&
              ["setProperty", "removeProperty"].includes(propertyName(node.callee)) &&
              isRootStyle(node.callee.object)
            )
              report(node, "inline styles");
            if (
              node.callee.type === "MemberExpression" &&
              ["setAttribute", "removeAttribute", "toggleAttribute"].includes(
                propertyName(node.callee),
              ) &&
              isDocumentRoot(node.callee.object)
            ) {
              const attribute =
                staticString(node.arguments[0]) ??
                pagePaintAttributeValue(node.arguments[0]);
              if (!attribute?.startsWith("data-lf-"))
                report(node, attribute === "style" ? "inline styles" : "attributes");
            }
            if (
              node.callee.type === "MemberExpression" &&
              ["add", "remove", "toggle", "replace"].includes(
                propertyName(node.callee),
              ) &&
              isRootClassList(node.callee.object) &&
              !ownsClassTokens(propertyName(node.callee), node.arguments)
            )
              report(node, "attributes");
            if (
              node.callee.type === "MemberExpression" &&
              node.callee.object.type === "Identifier" &&
              ["Object", "Reflect"].includes(node.callee.object.name) &&
              ["assign", "set"].includes(propertyName(node.callee))
            ) {
              if (isRootStyle(node.arguments[0])) report(node, "inline styles");
              else if (isDocumentRoot(node.arguments[0])) report(node, "attributes");
              else if (isRootClassList(node.arguments[0])) report(node, "attributes");
              else if (isRootDataset(node.arguments[0])) {
                const operation = propertyName(node.callee);
                const owned =
                  operation === "assign"
                    ? node.arguments.slice(1).every(ownsDatasetObject)
                    : ownsDatasetKey(staticString(node.arguments[1]));
                if (!owned) report(node, "attributes");
              }
            }
          },
        };
      },
    },
  },
};

export default [
  // Generated, vendored, and installed files, ignored everywhere. An `ignores` list
  // is global only in a config object that carries nothing else, so this one stands
  // alone; beside another key it would ignore those paths for that config alone and
  // leave every later one linting them. `.venv` is uv's, and holds packages'
  // bundled JavaScript: the pre-commit hook passes staged files and never reaches it,
  // but `eslint .` walks it.
  {
    ignores: [
      ".tmp/**",
      ".venv/**",
      "browser/vendor/**",
      "packages/*/vendor/**",
      "server/vendor/**",
      "examples/*.page/vendor/**",
      "**/*.d.ts",
      // Ambient browser/module declarations and generated contract/kernel types (`tsc` checks them).
      "browser/types/*.ts",
      ...compiledJs,
    ],
  },
  { linterOptions: { noInlineConfig: true } },
  {
    files: ["**/*.{js,mjs,cjs,ts}"],
    ...js.configs.recommended,
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: ["@babel/preset-typescript"],
        },
      },
    },
    plugins: { architecture: architecturePlugin },
    // Core ESLint scope analysis cannot see TypeScript type bindings or type-only
    // imports; `tsc` (`strict`, `noUnusedLocals`, `noUnusedParameters`) enforces both
    // on `.ts` sources. Every `.ts` file defaults to forbidding `@ts-*` suppressions,
    // `as any`, and `as unknown as`; explicit blocks below allow double assertions only
    // for listed bridges or non-browser TypeScript.
    rules: {
      "no-undef": "off",
      "no-unused-vars": "off",
      "architecture/no-ts-suppression": "error",
      "architecture/no-unsafe-cast": "error",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs,ts}"],
    rules: {
      "array-callback-return": ["error", { allowImplicit: true }],
      "no-constructor-return": "error",
      "no-new-wrappers": "error",
      "no-unreachable-loop": "error",
      "no-unsafe-negation": ["error", { enforceForOrderingRelations: true }],
      // A `let` declared ahead of the closures that read it, and assigned once after
      // them, stays a `let`: as a `const` it would move below its readers.
      "prefer-const": ["error", { ignoreReadBeforeAssign: true }],
    },
  },
  {
    // Non-browser TypeScript outside browser/, packages/*/widgets/, and in_page/:
    // keeps `as any` banned while allowing existing `as unknown as` casts, and disables
    // JS rules that false-positive on Effect pipelines, oxfmt formatting, and
    // intentional control-character parsing.
    files: [
      "server/**/*.ts",
      "dev/ts/**/*.ts",
      "tests/e2e/**/*.ts",
      "tests/served-records.ts",
      "worker/**/*.ts",
      "hooks/**/*.ts",
      "packages/*/scripts/**/*.ts",
      "evals/**/*.ts",
      "oxfmt.config.ts",
      ".config/*.ts",
      ".claude/skills/developing-leaf/scripts/*.ts",
    ],
    rules: {
      "architecture/no-unsafe-cast": ["error", { allowDoubleCast: true }],
      // `Effect.map` callbacks returning void in Effect pipelines and test assertions.
      "array-callback-return": "off",
      // Effect `Effect.fn` traced generators may omit `yield`; `@effect/tsgo` owns `unnecessaryEffectGen`.
      "require-yield": "off",
      // `oxfmt` owns wrapped bracket access across multiline expressions.
      "no-unexpected-multiline": "off",
      // Intentional ANSI escape and ASCII control-character parsing (`\x1b`, `\x1c`, `\x1f`, `\x00`).
      "no-control-regex": "off",
    },
  },
  {
    // Playwright fixture callbacks require `async ({}, use) =>`. E2E tests and harness
    // helpers use suite deadline constants rather than nonzero literal timeouts.
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "no-empty-pattern": "off",
      "architecture/no-literal-timeouts": "error",
    },
  },
  {
    // No assertion or returned value rests on a sleep in TypeScript tests (`tests/AGENTS.md`).
    files: ["**/*.test.ts", "**/*.spec.ts"],
    rules: { "architecture/no-sleep-assertions": "error" },
  },
  {
    // Page scripts held as strings in TypeScript, or hand-written in JS, name nothing of
    // the runtime (`dev/in_page/AGENTS.md`).
    files: ["tests/e2e/**/*.ts", "dev/ts/**/*.ts", "tests/*.js", "dev/scripts/*.js"],
    plugins: { architecture: architecturePlugin },
    rules: { "architecture/no-untyped-runtime-reach": "error" },
  },
  {
    // Intentional DOM write-watch self-assignment probes (`el.id = el.id`, `scrollTop = scrollTop`).
    files: [
      "tests/e2e/browser/render-swap-watch.spec.ts",
      "tests/e2e/browser/render-write-watch.spec.ts",
    ],
    rules: {
      "no-self-assign": "off",
    },
  },
  {
    files: [
      ".config/*.mjs",
      ".github/scripts/*.mjs",
      "build/**/*.mjs",
      "worker/*.mjs",
      "dev/**/*.mjs",
      "sidecars/**/*.mjs",
      "tests/*.mjs",
    ],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      "examples/**/*.js",
      "docs/**/*.js",
      "evals/**/fixtures/**/*.js",
      "sidecars/**/*.js",
      "tests/fixtures/**/*.js",
      "tests/*_watch.js",
      "tests/watch_platform.js",
      "tests/motion_frames.js",
      "dev/scripts/main_thread.js",
      "dev/scripts/frames.js",
      "dev/scripts/animations.js",
      "dev/scripts/person.js",
    ],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["**/*.{js,mjs,cjs}", "browser/**/*.ts", "packages/*/**/*.ts"],
    ignores: ["packages/*/scripts/**/*.ts"],
    languageOptions: { ecmaVersion: "latest" },
    rules: publicRuntimeBoundary,
  },
  {
    // Build tools share private runtime declarations with the browser rather than
    // duplicating them. The public facade boundary applies to page consumers.
    files: ["build/**/*.mjs", "worker/*.mjs", ".config/eslint.config.mjs"],
    rules: entryBoundary,
  },
  {
    // Compiler tests load their newly generated temporary output. Those paths
    // are build results, not authored browser imports hiding dependency edges.
    files: ["build/**/*.test.mjs"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...publicRuntimeSyntax.filter(
          (rule) => rule.selector !== 'ImportExpression:not([source.type="Literal"])',
        ),
      ],
    },
  },
  {
    // The browser framework's and runtime's own fold tests exercise private owners,
    // which the facade rule would forbid; the entry stays out of reach, because a
    // test is not a page and booting one would import the whole layer to read one fold.
    files: ["tests/runtime/**/*.mjs", "build/browser/**/*.test.mjs"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "/leaf.js", message: entryMessage }],
          patterns: [{ regex: "^\\.{1,2}/(?:.*/)?leaf\\.js$", message: entryMessage }],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: 'ImportExpression[source.value="/leaf.js"]',
          message: entryMessage,
        },
        {
          selector: "ImportExpression[source.value=/^\\.{1,2}\\/(?:.*\\/)?leaf\\.js$/]",
          message: entryMessage,
        },
      ],
    },
  },
  {
    // Runtime tests exercise browser owners; compiler tests run in Node.
    files: ["tests/runtime/**/*.mjs"],
    languageOptions: { globals: browserGlobals },
  },
  {
    files: ["dev/scripts/startup.js"],
    languageOptions: { globals: browserGlobals, sourceType: "script" },
  },
  {
    files: ["server/render/render-probes/*.ts"],
    languageOptions: { globals: browserGlobals },
    rules: {
      ...publicRuntimeBoundary,
      "architecture/browser-globals": "error",
      "architecture/no-unsafe-cast": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "Render probes declare every dependency with a static import.",
        },
      ],
    },
  },
  {
    // The Playwright driver imports the probe route its caller selects at runtime. It is
    // the loader being tested; every probe behind that route keeps static imports.
    files: ["server/render/render-probes/driver.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...publicRuntimeSyntax.filter(
          (rule) => rule.selector !== 'ImportExpression:not([source.type="Literal"])',
        ),
      ],
    },
  },
  {
    files: ["server/render/render-probes/*.ts"],
    rules: {
      // Render probes use their diagnostic adapter alongside the public widget API.
      // Every other runtime owner remains private to the kernel.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "/leaf.js",
              message: "Import Leaf capabilities from /runtime/widget-api.js.",
            },
          ],
          patterns: [
            {
              regex: runtimeImportsBesides(diagnosticEntries),
              message:
                "Render probes use the public API, the library or the diagnostic adapter.",
            },
            {
              regex: "^\\.{1,2}/(?:.*/)?runtime/",
              message: "Render probes use absolute runtime boundaries.",
            },
            {
              regex: "^\\.{1,2}/(?:.*/)?(?:leaf|widget-api)\\.js$",
              message: "Do not create a relative edge to the entry or public facade.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "tests/in_page/*.ts",
      "dev/in_page/*.ts",
      "tests/fixtures/widgets/*.ts",
      "tests/fixtures/packages/*/widgets/*.ts",
    ],
    plugins: { architecture: architecturePlugin },
    rules: {
      // What the type check holds a test's page code to stays held: no suppression,
      // no `any`, and no cast through `unknown` (dev/in_page/AGENTS.md).
      "architecture/no-ts-suppression": "error",
      "architecture/no-unsafe-cast": "error",
      "no-restricted-syntax": [
        "error",
        { selector: "TSAnyKeyword", message: "Name the type the page code reads." },
        {
          // A script a page runs before its modules can't import a module by its
          // rooted path, which WebKit resolves against the script's own address, so it
          // imports the full address of a path it spells out (`pageAddressed`).
          selector: `ImportExpression:not(${pageAddressed})`,
          message:
            "Import statically, or before the page's modules through a typed loader of new URL(path, base).href (dev/in_page/AGENTS.md).",
        },
        {
          selector: `ImportExpression[source.object.arguments.0.value=${esqueryRegex(inPageRuntime)}]`,
          message:
            "A test's page code uses the public API, the library or a diagnostic adapter.",
        },
        {
          selector: `ImportExpression[source.object.arguments.0.value=${esqueryRegex(inPageRelativeRuntime)}]`,
          message: "A test's page code imports the runtime by its served path.",
        },
        {
          selector: 'ImportExpression[source.object.arguments.0.value="/leaf.js"]',
          message: "Import Leaf capabilities from /runtime/widget-api.js.",
        },
      ],
      // A test's page code reads the page through Leaf's public entries, as a probe
      // does; every other owner stays private.
      "no-restricted-imports": ["error", inPageImports(inPageRuntime)],
    },
  },
  {
    // The health watches run before the page's modules, so they carry a copy of each
    // rule of the runtime's they apply, from its owner: an entry would carry the whole
    // runtime.
    files: ["tests/in_page/watch_runtime.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        inPageImports(
          runtimeImportsBesides([
            ...inPageEntries,
            "dom/control-selectors.js",
            "dom/element-axes.js",
          ]),
        ),
      ],
    },
  },
  {
    files: ["browser/leaf.ts"],
    plugins: { architecture: architecturePlugin },
    rules: {
      ...entryBoundary,
      "architecture/root-state-ownership": "error",
      "no-restricted-syntax": [
        "error",
        ...entryBoundary["no-restricted-syntax"].slice(1),
        {
          selector:
            "ExportNamedDeclaration, ExportDefaultDeclaration, ExportAllDeclaration",
          message: "leaf.js only boots the runtime; domain owners export APIs.",
        },
      ],
    },
  },
  {
    files: [
      "browser/**/*.ts",
      "browser/runtime/shared/syntax-languages.js",
      "packages/*/**/*.ts",
    ],
    ignores: ["packages/*/scripts/**/*.ts"],
    languageOptions: { globals: browserGlobals },
    plugins: { architecture: architecturePlugin },
    rules: {
      "architecture/browser-globals": "error",
      "architecture/press-role": "error",
      "architecture/no-get-animations-mutation": "error",
    },
  },
  {
    // The bootstrap runs before the module graph, where the roles' faces live, and draws
    // its Reload on a page whose graph failed to load.
    files: ["browser/runtime/bootstrap.ts"],
    rules: { "architecture/press-role": "off" },
  },
  {
    // Elm-level hardening for browser and package TypeScript modules: no `@ts-*`
    // suppressions, no `as any` or undocumented `as unknown as` double assertions, and
    // pure Effect UI callbacks with I/O only at explicit effect boundaries (Commands,
    // Subscriptions, Mounts, Queries, Layers).
    files: ["browser/**/*.ts", "packages/*/**/*.ts"],
    ignores: ["packages/*/scripts/**/*.ts"],
    plugins: { architecture: architecturePlugin },
    rules: {
      "architecture/no-ts-suppression": "error",
      "architecture/no-unsafe-cast": [
        "error",
        {
          allowDoubleCast: [
            // Generic `Contribute<Msg>` wrapper and dynamic custom-element member installs.
            "browser/runtime/effect-widget.js",
            // Bridges Observable Plot's undocumented internal mark/tip renderer shape.
            "packages/default/widgets/chart-points.js",
          ],
        },
      ],
      "architecture/effect-component-hardening": "error",
      "architecture/effect-purity": "error",
    },
  },
  {
    files: ["browser/runtime/**/*.ts", "browser/runtime/shared/syntax-languages.js"],
    plugins: { architecture: architecturePlugin },
    rules: {
      "architecture/motion-plays": "error",
    },
  },
  {
    files: ["browser/**/*.ts", "browser/runtime/shared/syntax-languages.js"],
    plugins: { architecture: architecturePlugin },
    rules: {
      "architecture/kernel-selector-boundaries": "error",
    },
  },
  {
    files: [
      "browser/**/*.ts",
      "browser/runtime/shared/syntax-languages.js",
      "packages/*/**/*.ts",
    ],
    ignores: ["packages/*/scripts/**/*.ts"],
    plugins: { architecture: architecturePlugin },
    rules: {
      "architecture/native-layers": [
        "error",
        [
          // The owner, and its close, which hands the user back.
          "browser/runtime/dom/layer-stack.js",
          "browser/runtime/readings/let-go.js",
        ],
      ],
      "architecture/open-layers": [
        "error",
        [
          // The owner.
          "browser/runtime/lib/shadow-tree.js",
        ],
      ],
      "architecture/scroll-ends": [
        "error",
        [
          // The one owner of a scroll's end.
          "browser/runtime/dom/arrivals.js",
        ],
      ],
      "architecture/layer-returns": [
        "error",
        [
          // The owner of the hand-back and the let-go, and of the native close, whose
          // hand-back inside a live sample stands in for the platform's return the
          // sample withholds, so it is the close's only one.
          "browser/runtime/readings/let-go.js",
        ],
      ],
      "architecture/current-location-reads": [
        "error",
        [
          // The one low-level reading of native `activeElement` (`deepFocus`, `activeIn`).
          "browser/runtime/dom/focus-targets.js",
          // The editor asks whether its own content holds focus inside the closed
          // root it renders in, which dom/focus-targets.js, reading through open roots, cannot see.
          "browser/runtime/annotations/editor-view.js",
          "browser/runtime/annotations/composing/text-field.js",
        ],
      ],
      "architecture/moves": [
        "error",
        [
          // The one mover.
          "browser/runtime/dom/dom-move.js",
          // Its parser-time hook inserts the first drawing before modules run.
          "browser/runtime/prepaint.js",
        ],
      ],
    },
  },
  {
    // Kernel widgets use their private owners; package widgets use the public API.
    files: ["browser/widgets/**/*.ts"],
    rules: entryBoundary,
  },
  {
    files: ["browser/runtime/**/*.{js,mjs,ts}"],
    plugins: { architecture: architecturePlugin },
    rules: {
      ...ownerBoundary,
      "architecture/root-state-ownership": "error",
      "architecture/import-layers": "error",
    },
  },
  {
    // This is the boundary that loads authored/package modules, whose paths are
    // data rather than runtime dependencies. Literal imports still enter the graph.
    files: ["browser/runtime/records/widget-loader.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...ownerRuntimeSyntax.filter(
          (rule) => rule.selector !== 'ImportExpression:not([source.type="Literal"])',
        ),
      ],
    },
  },
  // These primitives may use the browser, but importing an application owner
  // would make every caller acquire that owner's initialization and paint graph.
  // A vendored algorithm is not an application owner, so a primitive may reuse
  // one rather than write a second copy of it beside the layer's, with its imports
  // subject to the same boundary. Nor is another primitive,
  // whose own imports this same rule holds: `base/rendering.js`, which every rendering
  // callback is counted through, or `dom/focus.js`, which a primitive that moves the
  // user's node asks to keep their current location on it. Nor is a module of the
  // library (lib/), which its own block below keeps clear of every owner.
  // Type-only imports erase at compile time and add no runtime edge; `import-layers`
  // still holds them to their layer. Each primitive names the others by its own path to them.
  ...runtimePrimitives.map((name) => {
    const relative = (to) => {
      const specifier = path.posix.relative(path.posix.dirname(name), to);
      return (specifier.startsWith(".") ? specifier : `./${specifier}`).replaceAll(
        ".",
        "\\.",
      );
    };
    const allowed =
      `^(?:/vendor/|(?:${relative("lib")}|${relative("shared")})/[^/\\\\%]+$|(?:${runtimePrimitives
        .map(relative)
        .join("|")})$)`.replaceAll("/", "\\/");
    return {
      files: [`browser/runtime/${sourcePattern(name)}`],
      rules: {
        "no-restricted-syntax": [
          "error",
          {
            selector:
              "ImportExpression, ExportAllDeclaration, ExportNamedDeclaration[source]",
            message: "Runtime primitives import statically and re-export nothing.",
          },
          {
            selector: `ImportDeclaration[importKind!="type"]:not([source.value=/${allowed}/])`,
            message:
              "Runtime primitives must remain independent of other owners; only a /vendor/ bundle, a library module (lib/), a shared helper (shared/), or another primitive may be imported.",
          },
        ],
      },
    };
  }),
  {
    // The public library of shared web code holds none of the page's state and reaches
    // no runtime owner (browser/runtime/AGENTS.md, "The library of shared web code"),
    // so a module of it names only a /vendor/ bundle, a sibling module in `lib/`, or an
    // internal pure helper in `shared/`, whether imported statically or lazily. That
    // keeps out the runtime, and with it the kernel registry, which is not in the graph
    // the import graph's check reads. A module holds one concern, so none gathers the
    // others' exports. Type-only imports erase at compile time and load nothing in the browser.
    files: ["browser/runtime/lib/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...ownerRuntimeSyntax,
        {
          selector: `ImportDeclaration[importKind!="type"]:not([source.value=/^${librarySpecifier.replaceAll("/", "\\/")}/])`,
          message: LIBRARY_MESSAGE,
        },
        {
          selector: `ImportExpression[source.type="Literal"]:not([source.value=/^${librarySpecifier.replaceAll("/", "\\/")}/])`,
          message: LIBRARY_MESSAGE,
        },
        {
          selector: "ExportAllDeclaration, ExportNamedDeclaration[source]",
          message:
            "A library module re-exports nothing: its importer names the module that holds what it needs.",
        },
      ],
    },
  },
  {
    // Internal shared modules (browser↔server pure rules and runtime-internal stateless
    // helpers) sit outside `$public-modules` and likewise reach no runtime owner.
    files: [
      "browser/runtime/shared/**/*.ts",
      "browser/runtime/shared/syntax-languages.js",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...ownerRuntimeSyntax,
        {
          selector: `ImportDeclaration[importKind!="type"]:not([source.value=/^${sharedSpecifier.replaceAll("/", "\\/")}/])`,
          message: SHARED_MESSAGE,
        },
        {
          selector: `ImportExpression[source.type="Literal"]:not([source.value=/^${sharedSpecifier.replaceAll("/", "\\/")}/])`,
          message: SHARED_MESSAGE,
        },
        {
          selector: "ExportAllDeclaration, ExportNamedDeclaration[source]",
          message:
            "An internal shared module re-exports nothing: its importer names the module that holds what it needs.",
        },
      ],
    },
  },
  {
    // Thread folding accepts values; it must not obtain them from browser
    // stores or painters. The current derived reading has the same dependency floor.
    // Outside `state/` and `base/`, a fold reaches only pure cross-runtime modules,
    // which take values too. Type-only imports erase at compile time and add no runtime edge.
    files: [
      "browser/runtime/state/projection/model.ts",
      "browser/runtime/records/projection/state.ts",
      "browser/runtime/state/pending/model.ts",
      "browser/runtime/state/thread/model.ts",
      "browser/runtime/records/thread/state.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'ImportDeclaration[importKind!="type"]:not([source.value=/^(?:\\.\\.\\/\\.\\.\\/(?:base\\/anchor-coordinate|state\\/semantic-state|lib\\/rank|shared\\/(?:question|thread-readings))\\.js$|\\.\\.\\/(?:kernel-facts|thread\\/identity)\\.js$|\\.\\/identity\\.js$)/]), ExportNamedDeclaration[source][exportKind!="type"]:not([source.value=/^(?:\\.\\.\\/\\.\\.\\/(?:base\\/anchor-coordinate|state\\/semantic-state|lib\\/rank|shared\\/(?:question|thread-readings))\\.js$|\\.\\.\\/(?:kernel-facts|thread\\/identity)\\.js$|\\.\\/identity\\.js$)/]), ExportAllDeclaration[exportKind!="type"]:not([source.value=/^(?:\\.\\.\\/\\.\\.\\/(?:base\\/anchor-coordinate|state\\/semantic-state|lib\\/rank|shared\\/(?:question|thread-readings))\\.js$|\\.\\.\\/(?:kernel-facts|thread\\/identity)\\.js$|\\.\\/identity\\.js$)/])',
          message: "Thread readings depend only on pure record operations.",
        },
        {
          selector: "ImportExpression",
          message: "Thread readings declare their record dependencies statically.",
        },
      ],
      "no-restricted-globals": [
        "error",
        ...Object.keys(browserGlobals).filter((name) => name !== "structuredClone"),
      ],
    },
  },
  {
    files: ["server/render/render-probes/init.ts"],
    languageOptions: { sourceType: "script" },
  },
  {
    // The script an export draws its page with (`exporting.static_document`).
    files: ["server/pages/static-export.js"],
    languageOptions: { globals: browserGlobals, sourceType: "script" },
  },
  {
    // Where a package writes the browser's own call, because the runtime's function
    // adds nothing to it. The open-layers and current-location-reads rules hold
    // the runtime to one reading of every node and of where the user is, and a package
    // asks its own popover or dialog whether it is open, and its own tree's
    // `activeElement` what is focused there, so both rules are off here whole. A package
    // opens and closes its popover or dialog with the browser's own methods, whose focus
    // return Leaf reads as a return, so the native-layers and layer-returns rules are
    // off here too. A package sets a box's scroll offset with the browser's own
    // `scrollTo`, which the runtime hears by its scroll events (runtime/dom/arrivals.js),
    // under the scroll-write rule `server/source/js-lint.ts` keeps (`js-scroll-write`).
    files: ["packages/*/**/*.ts"],
    ignores: ["packages/*/scripts/**/*.ts"],
    rules: {
      "architecture/open-layers": "off",
      "architecture/current-location-reads": "off",
      "architecture/native-layers": "off",
      "architecture/layer-returns": "off",
    },
  },
  {
    // An import or binding nothing reads is a dependency edge the graph still carries
    // and a name the next reader has to account for. Arguments are the type checks'
    // (`noUnusedParameters`), which count a use in a JSDoc type where this rule
    // doesn't. A callback keeps an argument it must take to reach a later one behind a
    // `_`, so its signature still says what it is handed. Caught errors are left alone.
    // On `.ts` files, `tsc` (`noUnusedLocals`, `noUnusedParameters`) enforces unused
    // imports and bindings with full TypeScript scope awareness.
    files: ["**/*.{js,mjs,cjs}"],
    rules: {
      "no-unused-vars": [
        "error",
        { args: "none", caughtErrors: "none", ignoreRestSiblings: true },
      ],
    },
  },
  // Shipped stylesheets (`browser/` and `packages/*/` excluding vendored copies):
  // Leaf-internal theme-token and kernel-boundary rules enforced via `@eslint/css`
  // (`.config/eslint-css-rules.mjs`). Shared CSS convention and selector-cost rules
  // live once in `server/source/css-lint.ts` (`leaf package check`, `leaf-dev lint`).
  {
    files: ["browser/**/*.css", "packages/*/**/*.css"],
    ignores: ["browser/styles/vendor/**"],
    plugins: { css, "leaf-css": cssPlugin },
    language: "css/css",
    languageOptions: cssLanguageOptions,
    rules: {
      "leaf-css/property-prefix": "error",
      "leaf-css/theme-colours": "error",
      "leaf-css/theme-radii": "error",
      "leaf-css/theme-motion": "error",
      "leaf-css/theme-lifts": "error",
      "leaf-css/interface-font": "error",
      "leaf-css/font-size-token": "error",
      "leaf-css/ring-placement": "error",
      "leaf-css/no-rounded-side-edge": "error",
      "leaf-css/reduced-motion-owner": "error",
      "leaf-css/prefer-dvh": "error",
    },
  },
  {
    // Sheets that own theme colour definitions and raw palette tokens.
    files: [
      "browser/styles/tokens.css",
      "packages/reading/theme.css",
      "packages/ui/theme.css",
    ],
    rules: { "leaf-css/theme-colours": "off" },
  },
  {
    // Sheets that own corner-radius token definitions.
    files: ["browser/styles/tokens.css"],
    rules: { "leaf-css/theme-radii": "off" },
  },
  {
    // Sheets that may declare `--lf-motion-*` timings: the theme for the document, and
    // each runtime surface's own sheet for that surface.
    files: [
      "browser/styles/tokens.css",
      "browser/runtime/chrome.css",
      "browser/styles/floating-panel.css",
      "browser/runtime/annotations/annotation-overlay/annotation-chrome.css",
    ],
    rules: { "leaf-css/theme-motion": ["error", { allowTokens: true }] },
  },
  {
    // Reduced-motion reset sheet (`browser/state.css`) writes `0.01ms` / `1ms` resets.
    files: ["browser/state.css"],
    rules: { "leaf-css/theme-motion": "off" },
  },
  {
    // Sheets that define elevation heights (`--lf-raise-*`) or focus/visual mark halos.
    files: ["browser/styles/tokens.css", "browser/styles/components/element-marks.css"],
    rules: { "leaf-css/theme-lifts": "off" },
  },
  {
    // Light-DOM package stylesheets delegate focus rings to core via `data-lf-focus-face`
    // rather than painting `outline` directly. Shadow stylesheets (`widget-shadow.css`)
    // and vendor bundles stay outside this rule; the few non-delegable light-DOM selectors
    // are listed explicitly.
    files: ["packages/*/**/*.css"],
    ignores: ["packages/*/vendor/**", "packages/*/widget-shadow.css"],
    rules: {
      "leaf-css/package-no-focus-outline": [
        "error",
        {
          allowSelectors: [
            // Sandboxed iframe cannot match :focus-visible on its host (sample.css).
            ".lf-sample-frame[data-lf-shows-focus]",
            // Horizontal tab label carries focus while its button keeps the aim floor (tabs.css).
            ".lf-tabstrip .lf-tab-btn:focus-visible > .lf-tab-name",
            // Speculative fold preview uses a dashed accent outline (detail/defaults.css).
            'details:not([open])[data-lf-dial-ghost="comes"] > summary',
            '.lf-dial-more[data-lf-dial-ghost="comes"]',
            // A field changed since it was sent, whose own box shadow may be in use
            // (playground/defaults.css).
            '[data-lf-playground-changed]:not( [type="hidden"], [type="radio"]:not(:checked), :focus-visible )',
            'fieldset > label:has( > [type="radio"][data-lf-playground-changed]:checked:not(:focus-visible) )',
          ],
        },
      ],
    },
  },
  {
    // The layered sheets that dress what Leaf draws, under `chrome-guard.css`.
    files: ["browser/styles/components/*.css"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'Declaration[property=/^(?:padding|margin|inset|border)-(?:inline|block)$|^border-(?:inline|block)-(?:start|end|color|style|width)$/]:has(Function[name="var"])',
          message:
            "Safari 26 loses a logical shorthand holding a `var()` where the chrome's guard rolls back to it (browser/browser-support.md, “Style rules Safari 26 loses”). Write the longhands, such as `padding-inline-start` and `-end`.",
        },
      ],
    },
  },
  {
    // Kernel stylesheets name no bundled package tag and no coined page class.
    files: ["browser/**/*.css"],
    ignores: ["browser/styles/vendor/**"],
    rules: {
      "leaf-css/kernel-no-package-tag": "error",
      "leaf-css/kernel-no-coined-class": "error",
    },
  },
  {
    // Authored example and documentation stylesheets keep the side-edge rule too.
    files: ["docs/**/*.css", "examples/**/*.css"],
    plugins: { css, "leaf-css": cssPlugin },
    language: "css/css",
    languageOptions: cssLanguageOptions,
    rules: {
      "leaf-css/no-rounded-side-edge": "error",
    },
  },
];
