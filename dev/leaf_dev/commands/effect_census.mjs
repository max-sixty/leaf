// Dual-world Effect UI bridges and anti-idiom sites in browser runtime and widget
// TypeScript, for `leaf-dev effect-census` (effect_census.py defines each class).
// Prints a JSON array of `{kind, file, declaration}`, one per site, for every `.ts`
// module under ROOT's `browser/` and `packages/*/widgets/`:
//
//   node dev/leaf_dev/commands/effect_census.mjs ROOT
//
// Each module is parsed once with the Babel TypeScript parser eslint.config.mjs uses,
// plus ESLint's scope analysis so calls under import aliases resolve to their imported
// names. A classic script's top level is the body of the IIFE it runs immediately.
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import parser from "@babel/eslint-parser";

const root = process.argv[2];
const options = {
  requireConfigFile: false,
  sourceType: "module",
  ecmaVersion: 2024,
  babelOptions: {
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript"] },
  },
};
const { visitorKeys } = parser.parseForESLint("", { ...options, filePath: "empty.ts" });

// Leaf events that cross the runtime boundary: the package interface (`lib/widget-events.ts`),
// page-script contracts, and pre-entry startup fault handoff (`prepaint.ts` -> `bootstrap.ts`).
// Any other `lf-` event is an internal runtime bus.
const OPEN_EVENTS = new Set([
  "lf-hold",
  "lf-layout",
  "lf-inspect",
  "lf-page-interface",
  "lf-sample-return",
  "lf-command-invoked",
  "lf-startup-failed",
  "lf-startup-fault",
  "lf-announce",
  "lf-error",
  "lf-node-click",
]);

// Calls that establish an Effect or Effect UI owner lifetime. Atom subscriptions
// inside these calls belong to that owner rather than imperative code.
const EFFECT_OWNERS =
  /^(Html\.component|Component\.\w+|Mount\.\w+|Command\.\w+|Subscription\.\w+|Layer\.\w+|\w+\.toLayer)$/;
// Owners whose bodies may yield `AtomRegistry.AtomRegistry` directly (excluding
// `Command.make`, which accepts only Effect UI framework services).
const REGISTRY_OWNERS =
  /^(Html\.component|Component\.\w+|Mount\.\w+|Subscription\.\w+|Layer\.\w+|\w+\.toLayer|Effect\.(gen|fn|map|flatMap|andThen|tap))$/;
const DRAW_WAITS = new Set(["afterDraw", "keepAcross", "holdFocus", "holdRendering"]);
const RUNS = /^Effect\.run(Sync|Fork|Promise|Callback)(Exit)?(With)?$/;
const REF_ESCAPES = new Set(["strictRef", "elementRef", "callbackRef"]);
const MOUNTS = /^Mount\.make(Stream)?$/;
const REGISTRY = /^(documentRuntime|documentRuntimeFor\(.*\))\.registry$/s;
const SELECTIONS = /^(applicationState\.select|selectPart)$/;
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression"]);

const modules = globSync(["browser/**/*.ts", "packages/*/widgets/**/*.ts"], {
  cwd: root,
})
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => !file.endsWith(".d.ts"))
  .sort();

const parsed = new Map();
function parse(file) {
  let entry = parsed.get(file);
  if (entry) return entry;
  const source = readFileSync(path.join(root, file), "utf8");
  const { ast: program, scopeManager } = parser.parseForESLint(source, {
    ...options,
    filePath: file,
  });
  walk(program, (node, above) => (node.parent = above.at(-1)));
  entry = { source, program, scopeManager };
  parsed.set(file, entry);
  return entry;
}

const children = function* (node) {
  for (const key of visitorKeys[node.type] ?? []) {
    const child = node[key];
    if (Array.isArray(child)) yield* child.filter(Boolean);
    else if (child) yield child;
  }
};
const walk = (node, visit, above = []) => {
  visit(node, above);
  const inner = [...above, node];
  for (const child of children(node)) walk(child, visit, inner);
};

function bindings(pattern) {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        bindings(property.value ?? property.argument),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap(bindings);
    case "AssignmentPattern":
      return bindings(pattern.left);
    case "RestElement":
      return bindings(pattern.argument);
    default:
      return [];
  }
}
const names = (pattern) => bindings(pattern).map((identifier) => identifier.name);

function runsBody(statement) {
  const call = statement.type === "ExpressionStatement" ? statement.expression : null;
  return call?.type === "CallExpression" &&
    FUNCTIONS.has(call.callee.type) &&
    call.callee.body.type === "BlockStatement"
    ? call.callee
    : null;
}
const bodyFunctions = (program) => program.body.map(runsBody).filter(Boolean);
const topLevel = (program) =>
  program.body.flatMap((statement) => runsBody(statement)?.body.body ?? [statement]);

function declaration(statement, node) {
  const declared = statement.declaration ?? statement;
  if (declared.id?.name) return declared.id.name;
  if (declared.type === "VariableDeclaration") {
    const holder = declared.declarations.find(
      ({ start, end }) => start <= node.start && node.end <= end,
    );
    return names(holder?.id).join(",") || "<module>";
  }
  return statement.type === "ExportDefaultDeclaration" ? "default" : "<module>";
}

// Resolve an event name argument from a string literal or a local/imported constant.
function eventName(file, node, program) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && !node.expressions.length)
    return node.quasis[0].value.cooked;
  if (node?.type !== "Identifier") return null;
  for (const statement of topLevel(program)) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "VariableDeclaration" && declared.kind === "const")
      for (const { id, init } of declared.declarations)
        if (id.name === node.name) return eventName(file, init, program);
    if (statement.type === "ImportDeclaration")
      for (const specifier of statement.specifiers)
        if (specifier.local.name === node.name && specifier.imported) {
          const source = statement.source.value.replace(
            /^\/runtime\//,
            "/browser/runtime/",
          );
          const from = (
            source.startsWith("/")
              ? source.slice(1)
              : path.posix.join(path.posix.dirname(file), source)
          ).replace(/\.js$/, ".ts");
          return modules.includes(from)
            ? eventName(
                from,
                { type: "Identifier", name: specifier.imported.name },
                parse(from).program,
              )
            : null;
        }
  }
  return null;
}

const sites = [];
// Names a module binds to a state's `peek` method itself, such as `readApplication =
// applicationState.peek`, whose every reference reads the state as a `peek()` does.
const peekNames = new Set(
  modules.flatMap((file) =>
    [
      ...readFileSync(path.join(root, file), "utf8").matchAll(
        /\bconst\s+([\w$]+)\s*=\s*[\w$.]+\.peek\s*;/g,
      ),
    ].map(([, name]) => name),
  ),
);

for (const file of modules) {
  const { source, program, scopeManager } = parse(file);
  const text = (node) => source.slice(node.start, node.end);
  const tops = new Set([program, ...bodyFunctions(program).map((fn) => fn.body)]);
  const add = (kind, node) => {
    let statement = node;
    while (!tops.has(statement.parent)) statement = statement.parent;
    sites.push({ kind, file, declaration: declaration(statement, node) });
  };

  const references = new WeakMap(
    scopeManager.scopes.flatMap((scope) =>
      scope.references.map((ref) => [ref.identifier, ref]),
    ),
  );
  const referenceOf = (identifier) => references.get(identifier);
  const moduleScope = scopeManager.acquire(program, true);

  const nameOf = (identifier) => {
    const resolved = referenceOf(identifier)?.resolved;
    const def = resolved?.defs[0];
    if (def?.type === "ImportBinding" && def.node.type === "ImportSpecifier") {
      const { imported } = def.node;
      return imported.type === "Identifier" ? imported.name : imported.value;
    }
    const outer = moduleScope.set.get(identifier.name);
    return resolved && resolved !== outer && outer?.defs[0]?.type === "ImportBinding"
      ? `local ${identifier.name}`
      : identifier.name;
  };
  const canonical = (node) =>
    node.type === "Identifier"
      ? nameOf(node)
      : node.type === "MemberExpression" &&
          !node.computed &&
          node.property.type === "Identifier"
        ? `${canonical(node.object)}.${node.property.name}`
        : node.type === "CallExpression"
          ? `${canonical(node.callee)}(${node.arguments.map(text).join(", ")})`
          : text(node);

  // The maintainer exempts reads in Mount.make; those in Mount.makeStream count.
  const MOUNT_MAKE = /^Mount\.make$/;
  const inside = (above, pattern) =>
    above.some(
      (node) => node.type === "CallExpression" && pattern.test(canonical(node.callee)),
    );

  const isSelection = (node) =>
    node.type === "CallExpression" && SELECTIONS.test(canonical(node.callee));
  // Registries taken from imperative runtime singletons or selections. A registry
  // obtained from `yield* AtomRegistry.AtomRegistry` only exists inside an Effect
  // (such as a named helper passed to `Layer.effect`), so it is excluded here.
  const isRegistrySource = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "CallExpression" && canonical(node.callee) === "AtomRegistry.make");

  const registries = new Set();
  walk(program, (node, above) => {
    const [bound, sourceNode] =
      node.type === "VariableDeclarator"
        ? [node.id, node.init]
        : node.type === "AssignmentPattern"
          ? [node.left, node.right]
          : [];
    if (bound?.type === "Identifier" && sourceNode && isRegistrySource(sourceNode))
      registries.add(bound);
    if (bound?.type === "ObjectPattern" && sourceNode)
      for (const property of bound.properties)
        if (
          property.key?.name === "registry" &&
          REGISTRY.test(`${canonical(sourceNode)}.registry`)
        )
          for (const identifier of bindings(property.value)) registries.add(identifier);
    const annotated = node.type === "Identifier" && node.typeAnnotation?.typeAnnotation;
    if (
      annotated &&
      text(annotated) === "AtomRegistry.AtomRegistry" &&
      !(
        node.parent.type === "VariableDeclarator" &&
        node.parent.id === node &&
        node.parent.init
      ) &&
      !inside(above, REGISTRY_OWNERS)
    )
      registries.add(node);
  });
  const isRegistry = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "Identifier" &&
      !!referenceOf(node)?.resolved?.identifiers.some((id) => registries.has(id)));

  // Whether a Mount callback ignores the element it stands on (no parameter or unused
  // first identifier parameter): a Mount parked on an unrelated node for its lifecycle.
  const ignoresMountElement = (cb) => {
    if (!cb || !FUNCTIONS.has(cb.type)) return false;
    const first = cb.params[0];
    if (!first) return true;
    const firstId =
      first.type === "Identifier"
        ? first
        : first.type === "AssignmentPattern" && first.left.type === "Identifier"
          ? first.left
          : null;
    if (!firstId) return false;
    const fnScope = scopeManager.acquire(cb, true);
    const variable = fnScope?.variables.find((v) => v.name === firstId.name);
    return !variable?.references.some((ref) => !ref.init);
  };

  const lets = new Set();
  for (const statement of topLevel(program)) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "VariableDeclaration" && declared.kind === "let")
      for (const declarator of declared.declarations) {
        add("module-state", declarator);
        for (const variable of scopeManager.getDeclaredVariables(declarator))
          lets.add(variable);
      }
  }

  walk(program, (node, above) => {
    const reference = node.type === "Identifier" ? referenceOf(node) : null;
    if (reference?.isRead() && lets.has(reference.resolved)) {
      if (!inside(above, MOUNT_MAKE)) add("module-read", node);
      return;
    }
    if (
      reference?.isRead() &&
      reference.resolved?.scope === moduleScope &&
      node.parent.type !== "TSTypeQuery"
    ) {
      const refName = canonical(node);
      if (refName === "readAtom" || peekNames.has(refName)) {
        if (!inside(above, MOUNT_MAKE)) add("atom-read", node);
        return;
      }
      if (refName === "getService") {
        add("service-lookup", node);
        return;
      }
    }
    const registryUse =
      node.type === "MemberExpression" &&
      !node.computed &&
      // A `peek()` call reads a state's value from the document's registry as
      // `readAtom` does: in the runtime every `peek` is a state handle's or reading's
      // (base/state-atom.js), the application's state or a store over an atom.
      ((node.property.name === "peek" &&
        node.parent.type === "CallExpression" &&
        node.parent.callee === node &&
        "atom-read") ||
        (isRegistry(node.object) &&
          (node.property.name === "get"
            ? "atom-read"
            : node.property.name === "subscribe"
              ? "atom-pump"
              : null)));
    if (registryUse) {
      const exempt = inside(
        above,
        registryUse === "atom-read" ? MOUNT_MAKE : EFFECT_OWNERS,
      );
      if (!exempt) add(registryUse, node);
      return;
    }
    if (node.type === "NewExpression") {
      const made = canonical(node.callee).replace(/^window\./, "");
      const name =
        made === "CustomEvent" || made === "Event"
          ? eventName(file, node.arguments[0], program)
          : null;
      if (name?.startsWith("lf-") && !OPEN_EVENTS.has(name)) add("bus", node);
      return;
    }
    if (node.type === "MemberExpression" && canonical(node.object) === "ManagedRuntime")
      return add("hand-runtime", node);
    if (node.type !== "CallExpression") return;
    const member = node.callee.type === "MemberExpression" && !node.callee.computed;
    const calleeName = canonical(node.callee);
    const name = member
      ? node.callee.property.name
      : node.callee.type === "Identifier"
        ? calleeName
        : null;
    if (name === "mountChrome" && !member) add("chrome-root", node);
    else if (
      DRAW_WAITS.has(name) ||
      /^when\w*Presented$/.test(name ?? "") ||
      (name === "committed" && member && !node.arguments.length) ||
      (name === "askWidget" &&
        node.arguments[1]?.type === "Literal" &&
        node.arguments[1].value === null)
    )
      add("draw-wait", node);
    else if (calleeName === "Scope.makeUnsafe" || RUNS.test(calleeName))
      add("hand-runtime", node);
    else if (name === "attachApplicationPresentation") add("stage", node);
    else if (
      !member &&
      REF_ESCAPES.has(name) &&
      file !== "browser/runtime/lib/effect-helpers.ts"
    )
      add("ref-escape", node);
    else if (MOUNTS.test(calleeName) && ignoresMountElement(node.arguments.at(-1)))
      add("headless-mount", node);
  });
}

process.stdout.write(JSON.stringify(sites));
