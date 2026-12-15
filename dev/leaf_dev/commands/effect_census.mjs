// The sites of the old imperative architecture in the browser runtime's and the widget
// modules' TypeScript, for `leaf-dev effect-census` (effect_census.py, whose header says
// what each class is and how the census is kept). Prints a JSON array of
// `{kind, file, declaration}`, one per site, for every `.ts` module under ROOT's
// `browser/` and `packages/*/widgets/`, and one for each `[file, name]` pair of the
// JSON array on stdin whose name the file still declares:
//
//   node dev/leaf_dev/commands/effect_census.mjs ROOT < NAMED.json
//
// Each module is parsed once, by the Babel TypeScript parser eslint.config.mjs lints
// `.ts` with, so a call wrapped across lines, made under an import's alias or written
// in a comment reads as the module means it, and with ESLint's scope analysis, which
// says which binding each name stands for. A module's top level is its statements, or,
// in a classic script that runs its body in a function it calls at once, that
// function's. A site's declaration is the top-level statement that holds it: a
// function, class or variable by its name, or `<module>` for a statement that runs at
// import. A named pair's name is a top-level declaration, or `outer.inner` for an
// `inner` (a binding, function, class member or object key) declared inside the
// top-level `outer`.
import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.argv[2];
const named = JSON.parse(readFileSync(0, "utf8"));
// Loaded after stdin is read: with ESLint's parser loaded first, the read found the
// pipe empty (EAGAIN).
const { default: parser } = await import("@babel/eslint-parser");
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

// Leaf's event names heard or sent outside the runtime: the package interface's
// (`lib/widget-events.ts`, and those bundled packages hear) and the page's. A bus is an
// event under any other `lf-` name; the platform's own events carry no such prefix.
const OPEN_EVENTS = new Set([
  "lf-hold",
  "lf-layout",
  "lf-inspect",
  "lf-page-interface",
  "lf-sample-return",
  "lf-command-invoked",
  "lf-presentation",
  "lf-startup-failed",
  // The words a page's own script gives Leaf's live region (`lib/widget-events.ts`).
  "lf-announce",
  // The events a bundled package's instructions document for page scripts, which the
  // widget dispatches from its own element (packages/diagram/registry.json).
  "lf-node-click",
]);

// The calls that open an Effect UI owner: what runs inside one has the lifetime Effect UI
// gives it, whatever it does there. A Command's own layer (`X.toLayer`) is one, as
// Effect's guides implement a `Command.Service`.
const EFFECT_OWNERS =
  /^(Html\.component|Component\.\w+|Mount\.\w+|Command\.\w+|Subscription\.\w+|Layer\.\w+|\w+\.toLayer)$/;
const DRAW_WAITS = new Set(["afterDraw", "keepAcross", "holdFocus", "holdRendering"]);
const STAGES = new Set([
  "documentStage",
  "presentDocument",
  "attachApplicationPresentation",
]);
const RUNS = /^Effect\.run(Sync|Fork|Promise|Callback)(Exit)?(With)?$/;
// The functions that hand a caller what the document's published context holds
// (`base/document-context.ts`): a service, the context or the entry that holds it.
const CONTEXT_LOOKUPS = new Set([
  "getService",
  "documentContextFor",
  "captureDocumentEntry",
]);
// The document runtime's atom registry, as a callee or receiver reads after imports.
const REGISTRY = /^(documentRuntime|documentRuntimeFor\(.*\))\.registry$/s;
const SELECTIONS = /^(applicationState\.select|selectPart)$/;
const COLLECTIONS = /^(Set|Map|WeakMap|WeakSet)$/;
// The methods that hand each member of a collection, or of an array copied from one, to
// a callback.
const ITERATIONS = new Set([
  "forEach",
  "map",
  "flatMap",
  "some",
  "every",
  "filter",
  "find",
]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression"]);
// The array methods that call the callback they're given before they return.
const RUNS_NOW = new Set([...ITERATIONS, "reduce"]);
const ANY_FUNCTION = new Set([...FUNCTIONS, "FunctionDeclaration"]);

// The platform's DOM by name, for the widget classes. A receiver named with a capital,
// such as Effect's `Array`, is a module, not a node.
const DOM_WRITES = new Set([
  "setAttribute",
  "setAttributeNS",
  "removeAttribute",
  "toggleAttribute",
  "append",
  "prepend",
  "before",
  "after",
  "appendChild",
  "insertBefore",
  "removeChild",
  "replaceChild",
  "replaceChildren",
  "replaceWith",
  "insertAdjacentElement",
  "insertAdjacentHTML",
  "insertAdjacentText",
  "attachShadow",
  "createElement",
  "createElementNS",
  "createTextNode",
]);
// Leaf's functions that write an element's attributes or children.
const LEAF_DOM_WRITES = new Set(["keeps", "setChildLists", "setRenderedChildren"]);
const WRITTEN_PROPERTIES = new Set([
  "textContent",
  "innerHTML",
  "outerHTML",
  "innerText",
  "className",
  "hidden",
  "inert",
]);
const DOM_READS = new Set([
  "querySelector",
  "querySelectorAll",
  "closest",
  "getElementById",
  "getElementsByClassName",
  "getElementsByTagName",
  "getAttribute",
  "getAttributeNS",
  "hasAttribute",
  "matches",
  "contains",
]);
const TREE_READS = new Set([
  "activeElement",
  "parentElement",
  "parentNode",
  "childNodes",
  "firstChild",
  "lastChild",
  "firstElementChild",
  "lastElementChild",
  "nextSibling",
  "previousSibling",
  "nextElementSibling",
  "previousElementSibling",
  "shadowRoot",
  "textContent",
]);
const BROWSER_GLOBALS = new Set([
  "document",
  "window",
  "globalThis",
  "navigator",
  "location",
  "history",
  "performance",
  "localStorage",
  "sessionStorage",
  "matchMedia",
  "getComputedStyle",
]);
// The methods that change the collection or array they're called on, and the functions
// that change the object they take first.
const MUTATIONS = new Set([
  "set",
  "add",
  "delete",
  "clear",
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
]);
const TARGET_WRITES = new Set([
  "Object.assign",
  "Object.defineProperty",
  "Object.defineProperties",
  "Reflect.set",
  "Reflect.defineProperty",
  "Reflect.deleteProperty",
]);
// The registry's methods that change what an atom holds.
const REGISTRY_WRITES = new Set(["set", "update", "modify", "refresh"]);
const COMPONENT_PARTS = new Set(["init", "update", "view"]);
const MOUNTS = /^Mount\.make(Stream)?$/;

// For the end-state forms the census lists apart. The reads that stay inside a node:
// the nodes down from it, its text, and whether it holds one.
const INWARD = new Set([
  "querySelector",
  "querySelectorAll",
  "getElementsByClassName",
  "getElementsByTagName",
  "childNodes",
  "children",
  "firstChild",
  "lastChild",
  "firstElementChild",
  "lastElementChild",
  "content",
  "textContent",
  "contains",
]);
// The reads of a node's own attributes.
const OWN_READS = new Set([
  "getAttribute",
  "getAttributeNS",
  "hasAttribute",
  "classList",
]);
// A node's own parts, which belong to it as its attributes do.
const OWN_PARTS = new Set(["style", "dataset", "classList"]);
// The writes that move a node or take it out, changing its parent's children.
const WRITES_OUT = new Set(["before", "after", "replaceWith", "remove", "outerHTML"]);
// The calls that put the nodes they're handed into a node or beside it.
const INSERTS = new Set([
  "append",
  "prepend",
  "before",
  "after",
  "appendChild",
  "insertBefore",
  "replaceChild",
  "replaceChildren",
  "replaceWith",
  "insertAdjacentElement",
]);
// The calls that hand back the platform's parse of markup, besides a `<template>`'s.
const PARSES = new Set([
  "parseFromString",
  "createContextualFragment",
  "parseHTMLUnsafe",
]);
// A WeakMap keyed by a node, or a union with one, holds state for the node, not a memo
// of data.
const NODE_TYPE =
  /^(Node|ChildNode|ParentNode|Element|(HTML|SVG|MathML)\w*Element|EventTarget|Document|DocumentFragment|ShadowRoot|Text|Comment|CharacterData|Attr)$/;
// The writes that set a node's whole content.
const CONTENT = new Set(["innerHTML", "textContent", "innerText"]);
const FILLED = "filled";
const PARSED = "parsed";

// The modules the census reads: the runtime's with its entry, and the widget modules,
// Leaf's own elements' and the bundled packages'.
const scanned = (patterns) =>
  globSync(patterns, { cwd: root })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !file.endsWith(".d.ts"));
const widgetModules = new Set(
  scanned(["browser/widgets/**/*.ts", "packages/*/widgets/**/*.ts"]),
);
const modules = scanned(["browser/**/*.ts", "packages/*/widgets/**/*.ts"]).sort();
function parse(file) {
  const source = readFileSync(path.join(root, file), "utf8");
  const { ast: program, scopeManager } = parser.parseForESLint(source, {
    ...options,
    filePath: file,
  });
  walk(program, (node, above) => (node.parent = above.at(-1)));
  return { source, program, scopeManager };
}

// Whether a name stands in a type, where the scope analysis records a type's member
// named alike as a reference to it.
const inType = (identifier) =>
  /^TS/.test(identifier.parent.type) &&
  !/(Expression|TypeAssertion)$/.test(identifier.parent.type);

const children = function* (node) {
  for (const key of visitorKeys[node.type] ?? []) {
    const child = node[key];
    if (Array.isArray(child)) yield* child.filter(Boolean);
    else if (child) yield child;
  }
};
// Every node below `node`, with the nodes above it, outermost first.
const walk = (node, visit, above = []) => {
  visit(node, above);
  const inner = [...above, node];
  for (const child of children(node)) walk(child, visit, inner);
};
const contains = (node, test) =>
  !!node && (test(node) || [...children(node)].some((child) => contains(child, test)));

// The identifiers a binding pattern binds, and their names.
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

// The names `node` declares: a binding, function, class, class member or object key.
function declares(node) {
  switch (node.type) {
    case "VariableDeclarator":
      return names(node.id);
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
      return node.id ? [node.id.name] : [];
    case "MethodDefinition":
    case "PropertyDefinition":
    case "AccessorProperty":
    case "Property":
      return node.computed
        ? []
        : node.key.type === "PrivateIdentifier"
          ? [`#${node.key.name}`]
          : node.key.type === "Identifier"
            ? [node.key.name]
            : [];
    default:
      return [];
  }
}

// Whether `scope` declares the path of names `[name, ...rest]`, each inside the one
// before.
function declaresWithin(scope, path) {
  const [name, ...rest] = path;
  let found = false;
  walk(scope, (node) => {
    if (!found && node !== scope && declares(node).includes(name))
      found = !rest.length || declaresWithin(node, rest);
  });
  return found;
}

// The function a classic script calls at once to run its body, `(() => { … })()`, where
// `statement` is that call.
function runsBody(statement) {
  const call = statement.type === "ExpressionStatement" ? statement.expression : null;
  return call?.type === "CallExpression" &&
    FUNCTIONS.has(call.callee.type) &&
    call.callee.body.type === "BlockStatement"
    ? call.callee
    : null;
}
const bodyFunctions = (program) => program.body.map(runsBody).filter(Boolean);
// A module's top-level statements, a classic script's body in place of the call that
// runs it.
const topLevel = (program) =>
  program.body.flatMap((statement) => runsBody(statement)?.body.body ?? [statement]);

// Whether a module declares the qualified name `outer.inner…`, its first part at the
// top level, as module state is.
const declaresName = (program, [outer, ...rest]) =>
  topLevel(program).some((statement) => {
    const declared = statement.declaration ?? statement;
    const nodes =
      declared.type === "VariableDeclaration" ? declared.declarations : [declared];
    return nodes.some(
      (node) =>
        declares(node).includes(outer) && (!rest.length || declaresWithin(node, rest)),
    );
  });

// The name of the top-level statement `statement` that holds `node`.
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

// A string an event's name argument gives: a literal, or a constant the module declares
// or imports. Null where the name is computed.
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
          // A widget module imports the runtime by the path Leaf serves it at.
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

// The types a module declares, by name.
function localTypes(program) {
  const types = new Map();
  for (const statement of topLevel(program)) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "TSTypeAliasDeclaration")
      types.set(declared.id.name, declared.typeAnnotation);
    if (declared.type === "TSInterfaceDeclaration")
      types.set(declared.id.name, declared.body);
  }
  return types;
}

// Whether a type holds a function, as a service does, through the module's own types.
function holdsFunction(type, types, seen = new Set()) {
  return contains(type, (inner) => {
    if (inner.type === "TSFunctionType" || inner.type === "TSMethodSignature")
      return true;
    const name = inner.type === "TSTypeReference" ? inner.typeName.name : null;
    if (!types.has(name) || seen.has(name)) return false;
    seen.add(name);
    return holdsFunction(types.get(name), types, seen);
  });
}

// The module-level `let` bindings that hold a service: a function, or an object of them.
function serviceLets(program, types) {
  const lets = new Set();
  for (const statement of topLevel(program)) {
    const declared = statement.declaration ?? statement;
    if (declared.type !== "VariableDeclaration" || declared.kind !== "let") continue;
    for (const { id, init } of declared.declarations)
      if (holdsFunction(id.typeAnnotation, types) || FUNCTIONS.has(init?.type))
        for (const name of names(id)) lets.add(name);
  }
  return lets;
}

// Each function a module exports from a top-level statement, with its name.
function* exportedFunctions(program) {
  for (const statement of program.body) {
    const declared = statement.declaration;
    if (statement.type !== "ExportNamedDeclaration" || !declared) continue;
    if (declared.type === "FunctionDeclaration") yield [declared.id.name, declared];
    if (declared.type === "VariableDeclaration")
      for (const { id, init } of declared.declarations)
        if (FUNCTIONS.has(init?.type)) yield [id.name, init];
  }
}

// The type a collection holds callbacks in: a set's members, a map's values.
const heldType = (collection, typeArguments) =>
  typeArguments?.params[/Map$/.test(collection) ? 1 : 0];

// Whether code changes what `root`, a name or a field, holds: assigns, updates or
// deletes it or a member of it, calls a mutating method on it or a member, or hands it or
// a member to a function that changes the object it takes first.
function changesThrough(root) {
  let at = root;
  while (at.parent?.type === "MemberExpression" && at.parent.object === at)
    at = at.parent;
  const { parent } = at;
  const callee = parent?.type === "CallExpression" ? parent.callee : null;
  return (
    (parent?.type === "AssignmentExpression" && parent.left === at) ||
    (parent?.type === "UpdateExpression" && parent.argument === at) ||
    (parent?.type === "UnaryExpression" && parent.operator === "delete") ||
    (callee === at && at !== root && MUTATIONS.has(at.property.name)) ||
    (parent?.arguments?.[0] === at &&
      callee?.type === "MemberExpression" &&
      TARGET_WRITES.has(`${callee.object.name}.${callee.property.name}`))
  );
}
// Whether a reference changes its variable.
const changes = (reference) =>
  reference.isWrite() ? !reference.init : changesThrough(reference.identifier);

// The fields a class changes after it's made, by name: each one changed on `this` by a
// method, or by an arrow function the constructor makes for later, such as a handler it
// registers. The constructor's own statements and the callbacks it runs at once (an
// array iteration's, or a function it calls where it makes it) initialize, and a
// non-arrow function or a nested class has a `this` of its own.
function changedFields(node) {
  const fields = new Set();
  const step = (inner, later) => {
    if (
      inner.type === "MemberExpression" &&
      inner.object.type === "ThisExpression" &&
      later &&
      changesThrough(inner)
    )
      fields.add(
        inner.computed
          ? "[]"
          : `${inner.property.type === "PrivateIdentifier" ? "#" : ""}${inner.property.name}`,
      );
    for (const child of children(inner)) {
      if (/^(Class|Function)/.test(child.type)) continue;
      const runsNow =
        inner.type === "CallExpression" &&
        (inner.callee === child ||
          (RUNS_NOW.has(inner.callee.property?.name) &&
            inner.arguments.includes(child)));
      step(child, later || (child.type === "ArrowFunctionExpression" && !runsNow));
    }
  };
  for (const member of node.body.body)
    if (member.value && member.value.type !== "ClassExpression")
      step(member.value, member.kind !== "constructor");
  return fields;
}

// A comment that says a paragraph of code is Effect's own form for its job, citing the
// file of Effect's that does the same: `Effect's own form: effect/src/ui/kit/Menu.ts:1532`.
// Its paragraph is the statement the comment heads and the statements after it in the
// same block up to a blank line, and their sites are listed apart (`effect-form`). A
// citation of a file or line Effect doesn't hold fails the census, so each stays
// checkable.
// Effect as this checkout installs it, which a census of a base revision reads too.
const EFFECT = path.join(import.meta.dirname, "../../../node_modules/effect");
const EFFECT_FORM = /Effect's own form: effect\/((?:src|ai-docs)\/[\w/.-]+\.ts):(\d+)/;
const effectLines = new Map();
// How many lines the file of Effect's at `cited` holds, none where Effect holds no such
// file.
const effectFile = (cited) => {
  if (!effectLines.has(cited)) {
    const at = path.join(EFFECT, cited);
    effectLines.set(
      cited,
      existsSync(at) ? readFileSync(at, "utf8").split("\n").length : 0,
    );
  }
  return effectLines.get(cited);
};
// The ranges of the statements each such comment's paragraph holds in `file`.
function effectForms(file, source, program) {
  const lines = source.split("\n");
  const commented = new Set(
    (program.comments ?? [])
      .filter((comment) => comment.type === "Line")
      .map((comment) => comment.loc.start.line),
  );
  const heads = new Set();
  for (const comment of program.comments ?? []) {
    const cited = EFFECT_FORM.exec(comment.value);
    if (!cited) continue;
    if (effectFile(cited[1]) < Number(cited[2]))
      throw new Error(
        `${file}:${comment.loc.start.line}: Effect's own form cites effect/${cited[1]}:${cited[2]}, which Effect doesn't hold`,
      );
    let first = comment.loc.end.line + 1;
    while (commented.has(first)) first += 1;
    heads.add(first);
  }
  const ranges = [];
  if (!heads.size) return ranges;
  const blankBetween = (from, to) =>
    lines.slice(from, to - 1).some((line) => line.trim() === "");
  walk(program, (node) => {
    const list = node.body ?? node.consequent;
    if (!Array.isArray(list)) return;
    list.forEach((head, at) => {
      if (!heads.has(head.loc.start.line)) return;
      let last = head;
      ranges.push(head.range);
      for (const next of list.slice(at + 1)) {
        if (blankBetween(last.loc.end.line, next.loc.start.line)) break;
        ranges.push(next.range);
        last = next;
      }
    });
  });
  return ranges;
}

const sites = [];
for (const file of modules) {
  const { source, program, scopeManager } = parse(file);
  for (const [holder, name] of named)
    if (holder === file && declaresName(program, name.split(".")))
      sites.push({ kind: "named", file, declaration: name });
  const text = (node) => source.slice(node.start, node.end);
  const tops = new Set([program, ...bodyFunctions(program).map((fn) => fn.body)]);
  const forms = effectForms(file, source, program);
  const add = (kind, node) => {
    let statement = node;
    while (!tops.has(statement.parent)) statement = statement.parent;
    const [start, end] = node.range;
    const form = forms.some(([from, to]) => from <= start && end <= to);
    sites.push({
      kind: form ? "effect-form" : kind,
      file,
      declaration: declaration(statement, node),
    });
  };

  // The variable each reference resolves to.
  const references = new WeakMap(
    scopeManager.scopes.flatMap((scope) =>
      scope.references.map((ref) => [ref.identifier, ref]),
    ),
  );
  const referenceOf = (identifier) => references.get(identifier);
  const moduleScope = scopeManager.acquire(program, true);

  // The name an identifier stands for: an import's name where it is declared, so a call
  // under an alias reads as the call it is, or its own name. A name a function binds for
  // itself that shadows an import, as a parameter can, is marked local, so it never
  // reads as the import.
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
  const isEffectOwner = (node) =>
    node.type === "CallExpression" && EFFECT_OWNERS.test(canonical(node.callee));
  // The module's top-level scopes: the module's, a classic script's body, and the
  // blocks in them.
  const topScopes = new Set([
    moduleScope,
    ...bodyFunctions(program).map((fn) => scopeManager.acquire(fn, true)),
  ]);
  for (const scope of scopeManager.scopes)
    if (["block", "switch"].includes(scope.type) && topScopes.has(scope.variableScope))
      topScopes.add(scope);

  // A selection of the application's state (`applicationState.select`, `selectPart`),
  // whose `subscribe` is the registry's.
  const isSelection = (node) =>
    node.type === "CallExpression" && SELECTIONS.test(canonical(node.callee));
  // The bindings of an atom registry or a selection: a variable, one destructured from
  // the document runtime, or a parameter by its default or its `AtomRegistry` type.
  const isRegistrySource = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "CallExpression" &&
      canonical(node.callee) === "AtomRegistry.make") ||
    (node.type === "YieldExpression" &&
      node.delegate &&
      canonical(node.argument) === "AtomRegistry.AtomRegistry");
  const registries = new Set();
  walk(program, (node) => {
    const [bound, source] =
      node.type === "VariableDeclarator"
        ? [node.id, node.init]
        : node.type === "AssignmentPattern"
          ? [node.left, node.right]
          : [];
    if (bound?.type === "Identifier" && source && isRegistrySource(source))
      registries.add(bound);
    // `const { registry } = documentRuntimeFor(doc)`.
    if (bound?.type === "ObjectPattern" && source)
      for (const property of bound.properties)
        if (
          property.key?.name === "registry" &&
          REGISTRY.test(`${canonical(source)}.registry`)
        )
          for (const identifier of bindings(property.value)) registries.add(identifier);
    const annotated = node.type === "Identifier" && node.typeAnnotation?.typeAnnotation;
    if (annotated && text(annotated) === "AtomRegistry.AtomRegistry")
      registries.add(node);
  });
  const isRegistry = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "Identifier" &&
      !!referenceOf(node)?.resolved?.identifiers.some((id) => registries.has(id)));

  const insideEffectOwner = (above) => above.some(isEffectOwner);
  const types = localTypes(program);

  // The callback collections the module declares, with what each name is asked to do:
  // add to, delete from, and call the members of.
  const collections = new Map();
  const uses = new Map();
  const use = (name, what) =>
    uses.set(name, new Set([...(uses.get(name) ?? []), what]));
  // Whether `body` calls one of the `held` names, or a method of one.
  const calledIn = (body, held) =>
    contains(body, (inner) => {
      if (inner.type !== "CallExpression") return false;
      const target =
        inner.callee.type === "MemberExpression" ? inner.callee.object : inner.callee;
      return target.type === "Identifier" && held.has(target.name);
    });
  // Copies of a collection (`[...set]`, `Array.from(set)`), by name, so a loop over the
  // copy calls the collection's members.
  const copies = new Map();
  walk(program, (node) => {
    const init = node.type === "VariableDeclarator" ? node.init : null;
    if (
      node.id?.type === "Identifier" &&
      (init?.type === "ArrayExpression" ||
        (init?.type === "CallExpression" && text(init.callee) === "Array.from"))
    )
      copies.set(node.id.name, init);
  });
  const useAll = (node, what, copied = true) =>
    walk(node, (inner) => {
      if (inner.type !== "Identifier") return;
      use(inner.name, what);
      if (copied && copies.has(inner.name)) useAll(copies.get(inner.name), what, false);
    });
  walk(program, (node, above) => {
    if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      node.init?.type === "NewExpression" &&
      !insideEffectOwner(above)
    ) {
      const collection = text(node.init.callee);
      const annotated = node.id.typeAnnotation?.typeAnnotation;
      if (
        COLLECTIONS.test(collection) &&
        (holdsFunction(heldType(collection, node.init.typeArguments), types) ||
          holdsFunction(heldType(collection, annotated?.typeArguments), types))
      )
        collections.set(node.id.name, node);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      const { object, property } = node.callee;
      if (object.type === "Identifier" && ["add", "set"].includes(property.name))
        use(object.name, "add");
      if (object.type === "Identifier" && property.name === "delete")
        use(object.name, "delete");
      const [each] = node.arguments;
      if (
        ITERATIONS.has(property.name) &&
        FUNCTIONS.has(each?.type) &&
        calledIn(each.body, new Set(names(each.params[0])))
      )
        useAll(object, "call");
    }
    // A loop that calls the members it takes, a map's values rather than its keys.
    if (node.type === "ForOfStatement" && !/\.keys\(\)$/.test(text(node.right))) {
      const left =
        node.left.type === "VariableDeclaration"
          ? node.left.declarations[0].id
          : node.left;
      const held = left.type === "ArrayPattern" ? left.elements.slice(1) : [left];
      if (calledIn(node.body, new Set(held.flatMap(names)))) useAll(node.right, "call");
    }
  });
  for (const [name, node] of collections) {
    const asked = uses.get(name) ?? new Set();
    if (["add", "delete", "call"].every((what) => asked.has(what)))
      add("listener-set", node);
  }

  // Exported functions that wire a service into a module-level `let`: they replace it
  // with one of their parameters, or a function made from one.
  const lets = serviceLets(program, types);
  for (const [name, fn] of exportedFunctions(program)) {
    const params = new Set(fn.params.flatMap(names));
    walk(fn.body, (node) => {
      if (
        node.type === "AssignmentExpression" &&
        node.operator === "=" &&
        node.left.type === "Identifier" &&
        lets.has(node.left.name) &&
        contains(
          node.right,
          (inner) => inner.type === "Identifier" && params.has(inner.name),
        )
      )
        sites.push({ kind: "setter", file, declaration: name });
    });
  }

  walk(program, (node, above) => {
    // `module-state`'s fields: each field a class declared anywhere in the module
    // changes after it's made.
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression")
      changedFields(node).forEach(() => add("module-state", node));
    // A registry read is the reading function the module imports or declares, wherever
    // the code takes it: called, or handed to code that reads with it, as an argument or
    // a parameter's default. A type that names it, or its declaration, reads nothing.
    const reference = node.type === "Identifier" ? referenceOf(node) : null;
    if (
      reference?.isRead() &&
      reference.resolved?.scope === moduleScope &&
      canonical(node) === "readAtom" &&
      node.parent.type !== "TSTypeQuery"
    ) {
      if (!insideEffectOwner(above)) add("atom-read", node);
      return;
    }
    const registryUse =
      node.type === "MemberExpression" &&
      !node.computed &&
      isRegistry(node.object) &&
      (node.property.name === "get"
        ? "atom-read"
        : node.property.name === "subscribe"
          ? "atom-pump"
          : REGISTRY_WRITES.has(node.property.name)
            ? "atom-write"
            : null);
    if (registryUse) {
      if (!insideEffectOwner(above)) add(registryUse, node);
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
    const name = member
      ? node.callee.property.name
      : node.callee.type === "Identifier"
        ? canonical(node.callee)
        : null;
    const receiver = member ? node.callee.object : null;
    if (name === "mountChrome") add("chrome-root", node);
    else if (
      DRAW_WAITS.has(name) ||
      /^when\w*Presented$/.test(name ?? "") ||
      (name === "committed" && member && !node.arguments.length)
    )
      add("draw-wait", node);
    else if (
      canonical(node.callee) === "Scope.makeUnsafe" ||
      RUNS.test(canonical(node.callee))
    )
      add("hand-runtime", node);
    else if (
      STAGES.has(name) ||
      (name === "stage" && receiver && canonical(receiver) === "documentPass")
    )
      add("stage", node);
    else if (CONTEXT_LOOKUPS.has(name) && !member) add("service-bridge", node);
  });

  // `module-state`: each binding the module's top level declares, or a block in it, as a
  // `let`, or as a `const` other than a function that the module changes, as a table, a
  // cache or a queue (the walk above counts a class's fields), and a state cell
  // (`createStateAtom`), whichever module sets it. Effect UI's shared state
  // (`UiAtom.share`, `UiAtom.family`) is no such binding: its `set` returns an Effect for
  // an owner to run.
  const sharedState = (init) =>
    init?.type === "CallExpression" && /^UiAtom\./.test(canonical(init.callee));
  const stateCell = (init) =>
    init?.type === "CallExpression" && canonical(init.callee) === "createStateAtom";

  // `memo`, in a widget module: a top-level `const` WeakMap keyed by data rather than a
  // node, which the module only reads, and fills where a lookup missed.
  const unwrap = (node) => {
    while (
      ["ChainExpression", "TSNonNullExpression", "MemberExpression"].includes(
        node?.type,
      )
    )
      node = node.expression ?? node.object;
    return node;
  };
  // Whether `set`, a call of the map `variable`'s `set`, fills a missed lookup: the
  // function holding it binds the map's `get` of the same key to a name first, and the
  // `set` stands inside an `if (!name)`, or after an `if` on the name that returns.
  const fillsMiss = (variable, set) => {
    const key = set.arguments[0] && text(set.arguments[0]);
    let fn = set.parent;
    while (fn && !ANY_FUNCTION.has(fn.type)) fn = fn.parent;
    const found = new Set();
    walk(fn ?? program, (node) => {
      const lookup = node.type === "VariableDeclarator" ? unwrap(node.init) : null;
      if (
        lookup?.type === "CallExpression" &&
        lookup.callee.type === "MemberExpression" &&
        lookup.callee.property.name === "get" &&
        referenceOf(lookup.callee.object)?.resolved === variable &&
        lookup.arguments[0] &&
        text(lookup.arguments[0]) === key &&
        node.id.type === "Identifier" &&
        node.end <= set.start
      )
        found.add(node.id.name);
    });
    const mentions = (node, held = found) =>
      contains(node, (inner) => inner.type === "Identifier" && held.has(inner.name));
    const empty = (test) =>
      test.type === "UnaryExpression" &&
      test.operator === "!" &&
      found.has(test.argument.name);
    // Whether `block` returns the hit, or a value it binds from the hit.
    const returnsHit = (block) => {
      const held = new Set(found);
      walk(block, (inner) => {
        if (inner.type === "VariableDeclarator" && mentions(inner.init, held))
          for (const name of names(inner.id)) held.add(name);
      });
      return contains(
        block,
        (inner) => inner.type === "ReturnStatement" && mentions(inner.argument, held),
      );
    };
    for (let at = set; at && at !== fn; at = at.parent) {
      const { parent } = at;
      if (
        parent?.type === "IfStatement" &&
        parent.consequent === at &&
        empty(parent.test)
      )
        return true;
      if (
        parent?.type === "BlockStatement" &&
        parent.body
          .slice(0, parent.body.indexOf(at))
          .some(
            (before) =>
              before.type === "IfStatement" &&
              mentions(before.test) &&
              returnsHit(before.consequent),
          )
      )
        return true;
    }
    return false;
  };
  const isMemo = (variable) => {
    const def = variable.defs[0];
    const init =
      def?.type === "Variable" && def.parent.kind === "const" && def.node.init;
    const key = init?.typeArguments?.params[0];
    return (
      init?.type === "NewExpression" &&
      canonical(init.callee) === "WeakMap" &&
      !!key &&
      !text(key)
        .split(/\W+/)
        .some((word) => NODE_TYPE.test(word)) &&
      variable.references.every(({ init: declared, identifier }) => {
        if (declared || inType(identifier)) return true;
        const member = identifier.parent;
        const call = member.parent;
        if (
          member.type !== "MemberExpression" ||
          member.object !== identifier ||
          call?.type !== "CallExpression" ||
          call.callee !== member
        )
          return false;
        const method = member.property.name;
        return (
          method === "get" ||
          method === "has" ||
          (method === "set" && fillsMiss(variable, call))
        );
      })
    );
  };
  const memos = new Set(
    widgetModules.has(file)
      ? [...topScopes].flatMap((scope) => scope.variables.filter(isMemo))
      : [],
  );
  for (const scope of topScopes)
    for (const variable of scope.variables) {
      const def = variable.defs[0];
      if (
        def?.type === "Variable" &&
        (def.parent.kind !== "const" ||
          (!FUNCTIONS.has(def.node.init?.type) &&
            !sharedState(def.node.init) &&
            (stateCell(def.node.init) || variable.references.some(changes))))
      )
        add(memos.has(variable) ? "memo" : "module-state", def.node);
    }

  // `counter`: a value raised by one that a component's view carries, as a field of its
  // Model or a field inside one, into a child's props or a Mount's args, so the child
  // acts each time it changes (effect_census.py's header). The raise is written into
  // the field anywhere in the module, by `update`, a helper it calls or a reducer, in
  // place, as an updater's result or bound to a name first.
  const parents = new Map();
  walk(program, (node, above) => parents.set(node, above));
  const isMount = (callee) => {
    const def =
      callee.type === "Identifier" ? referenceOf(callee)?.resolved?.defs[0] : null;
    const init = def?.type === "Variable" ? def.node.init : null;
    return init?.type === "CallExpression" && MOUNTS.test(canonical(init.callee) ?? "");
  };
  // The Model fields the module hands on: those an object of a child's props
  // (`props: { … }`, or a function returning one) or of a Mount's args reads, directly
  // or through a const bound to an object, as `model.F`, `$.model.F` or a name bound
  // from the Model, as a view's parameter or a destructuring of it.
  const carried = new Set();
  const models = new Set(["model"]);
  const fields = new Map();
  const bindModel = (pattern) => {
    if (pattern?.type === "Identifier") models.add(pattern.name);
    else if (pattern?.type === "ObjectPattern")
      for (const property of pattern.properties)
        if (property.type === "Property" && property.key.type === "Identifier") {
          const local =
            property.value.type === "AssignmentPattern"
              ? property.value.left
              : property.value;
          if (local.type === "Identifier") fields.set(local.name, property.key.name);
        }
  };
  walk(program, (node) => {
    if (
      node.type === "Property" &&
      node.key?.name === "view" &&
      ANY_FUNCTION.has(node.value.type)
    )
      bindModel(node.value.params[1]);
  });
  const isModel = (node) =>
    (node.type === "Identifier" && models.has(node.name)) || text(node) === "$.model";
  walk(program, (node) => {
    if (node.type === "VariableDeclarator" && node.init && isModel(node.init))
      bindModel(node.id);
  });
  // The objects `node` stands for: itself, what a function returns, or what a const
  // holds.
  const objectsOf = (node) => {
    if (node?.type === "ObjectExpression") return [node];
    if (ANY_FUNCTION.has(node?.type)) {
      if (node.body.type !== "BlockStatement") return objectsOf(node.body);
      const returned = [];
      walk(node.body, (inner) => {
        if (inner.type === "ReturnStatement")
          returned.push(...objectsOf(inner.argument));
      });
      return returned;
    }
    const def =
      node?.type === "Identifier" ? referenceOf(node)?.resolved?.defs[0] : null;
    return def?.type === "Variable" && def.node.init?.type === "ObjectExpression"
      ? [def.node.init]
      : [];
  };
  const readFrom = (object) =>
    walk(object, (inner) => {
      if (inner.type === "MemberExpression" && !inner.computed && isModel(inner.object))
        carried.add(inner.property.name);
      else if (inner.type === "Identifier" && fields.has(inner.name))
        carried.add(fields.get(inner.name));
      // An object a const holds, handed on as a field's value.
      if (inner.type === "Identifier")
        for (const held of objectsOf(inner))
          if (held !== object && !carriers.has(held)) {
            carriers.add(held);
            readFrom(held);
          }
    });
  const carriers = new Set();
  walk(program, (node, above) => {
    const [parent] = [...above].reverse();
    const mountCall =
      node.type === "CallExpression" &&
      (isMount(node.callee) ||
        (parent?.type === "CallExpression" &&
          parent.arguments.includes(node) &&
          parent.callee.property?.name === "onMount"));
    const objects = mountCall
      ? node.arguments.flatMap(objectsOf)
      : node.type === "Property" && node.key?.name === "props"
        ? objectsOf(node.value)
        : [];
    for (const object of objects)
      if (!carriers.has(object)) {
        carriers.add(object);
        readFrom(object);
      }
  });
  // The fields a raise is written into: the one holding it, and the one whose object
  // holds that (`walk: { …, step }`, `asked: (was) => ({ … })`).
  const fieldsOf = (value, above) => {
    const [field, object, holder, outer] = [...above].reverse();
    if (field?.type !== "Property" || field.value !== value) return [];
    const names = [field.key.name];
    if (object?.type === "ObjectExpression") {
      const parent =
        holder?.type === "ArrowFunctionExpression" && holder.body === object
          ? outer
          : holder;
      if (parent?.type === "Property") names.push(parent.key.name);
    }
    return names;
  };
  walk(program, (node, above) => {
    const raised =
      (node.type === "BinaryExpression" &&
        node.operator === "+" &&
        node.right.type === "Literal" &&
        node.right.value === 1) ||
      (node.type === "UpdateExpression" && node.operator === "++");
    if (!raised) return;
    const [declarator] = [...above].reverse();
    const named =
      declarator?.type === "VariableDeclarator" &&
      declarator.init === node &&
      declarator.id.type === "Identifier"
        ? scopeManager
            .getDeclaredVariables(declarator)
            .flatMap(({ references }) => references)
            .filter(({ init }) => !init)
            .map(({ identifier }) => identifier)
        : [];
    const written = [
      ...fieldsOf(node, above),
      ...named.flatMap((identifier) =>
        fieldsOf(identifier, parents.get(identifier) ?? []),
      ),
    ];
    if (written.some((name) => carried.has(name))) add("counter", node);
  });

  // The widget classes, in a widget module (effect_census.py's header says what each
  // is). A component's `init`, `update` and `view` are the properties of the object an
  // `Html.component(…).make` call takes.
  if (!widgetModules.has(file)) continue;
  // What a function does as it runs: its body and the callbacks it hands an array's
  // iteration, but not a function it makes for later, such as a handler, a predicate
  // or a Command's reply.
  const visitNow = (fn, each) => {
    const step = (node) => {
      each(node);
      for (const child of children(node))
        if (
          !ANY_FUNCTION.has(child.type) ||
          (node.type === "CallExpression" &&
            RUNS_NOW.has(node.callee.property?.name) &&
            node.arguments.includes(child))
        )
          step(child);
    };
    step(fn.body);
  };

  const isNode = (receiver) =>
    !(receiver.type === "Identifier" && /^[A-Z]/.test(receiver.name));

  // The identifier a member chain or a non-null assertion starts from.
  const rootOf = (node) => {
    while (node?.type === "MemberExpression" || node?.type === "TSNonNullExpression")
      node = node.object ?? node.expression;
    return node?.type === "Identifier" ? node : null;
  };

  // Whether `node` writes the module's state or reaches for the browser's globals as it
  // runs, or calls a module function that does, followed through the calls it makes
  // and those not yet seen.
  const isImpure = (node, seen = new Set()) => {
    if (node.type !== "Identifier") return false;
    const reference = referenceOf(node);
    if (!reference) return false;
    const variable = reference.resolved;
    if (!variable) return BROWSER_GLOBALS.has(node.name);
    const def = variable.defs[0];
    if (!topScopes.has(variable.scope) || !def || def.type === "ImportBinding")
      return false;
    if (changes(reference)) return !memos.has(variable);
    if (node.parent?.type !== "CallExpression" || node.parent.callee !== node)
      return false;
    const fn =
      def.type === "FunctionName"
        ? def.node
        : def.node.type === "VariableDeclarator"
          ? def.node.init
          : null;
    if (!fn || !ANY_FUNCTION.has(fn.type) || seen.has(fn)) return false;
    seen.add(fn);
    let found = false;
    visitNow(fn, (inner) => {
      found ||= isImpure(inner, seen);
    });
    return found;
  };

  // Whether `name` there is bound to an object literal, whose fields are no element's.
  const recordAt = (identifier) => {
    const node = identifier && referenceOf(identifier)?.resolved?.defs[0]?.node;
    return (
      node?.type === "VariableDeclarator" && node.init?.type === "ObjectExpression"
    );
  };

  // The callbacks Mounts run, each on the element its Mount stands on.
  const mountCallbacks = new Set();
  walk(program, (node) => {
    const callback =
      node.type === "CallExpression" && MOUNTS.test(canonical(node.callee))
        ? node.arguments.at(-1)
        : null;
    if (ANY_FUNCTION.has(callback?.type)) mountCallbacks.add(callback);
  });
  // The calls of a function bound to a name, or of the class a constructor builds,
  // under its own name too, or null where anything else reads a name, as an export
  // does: then a caller may be out of sight.
  // The call or construction whose callee `identifier` is, or null.
  const calledBy = (identifier) => {
    const { parent } = identifier;
    return /^(Call|New)Expression$/.test(parent.type) && parent.callee === identifier
      ? parent
      : null;
  };
  const callsOf = (fn) => {
    if (fn.parent.type === "MethodDefinition" && fn.parent.kind === "constructor")
      return callsOf(fn.parent.parent.parent);
    const holder = fn.parent.type === "VariableDeclarator" ? fn.parent : fn;
    const statement = holder === fn ? fn : holder.parent;
    if (
      !(holder === fn
        ? fn.id
        : holder.init === fn && holder.id.type === "Identifier") ||
      /^Export/.test(statement.parent?.type)
    )
      return null;
    const calls = [];
    for (const variable of new Set(
      [holder, fn].flatMap((node) => scopeManager.getDeclaredVariables(node)),
    )) {
      if (variable.defs[0].type === "Parameter") continue;
      for (const { identifier, init } of variable.references) {
        if (init || inType(identifier)) continue;
        const call = calledBy(identifier);
        if (!call) return null;
        calls.push(call);
      }
    }
    return calls;
  };

  // Where a DOM site's receiver comes from: the element a Mount stands on (`box@` and
  // the Mount's place), a node inside a box whose whole content its Mount writes, or in
  // the stage `shadowStage` gives the box, where the view can't draw too (FILLED), the
  // platform's parse of markup or a node down from it (PARSED), or null where syntax
  // can't tell, as for a node the view drew. A value is followed through a function's
  // own bindings, each assigned whole, and a parameter every call fills alike.
  const owned = new Set();
  const same = (origins) =>
    origins.length && origins.every((origin) => origin && origin === origins[0])
      ? origins[0]
      : null;
  // What a read named `name` from a node of `origin` finds: the node's own parts, and
  // the nodes down from its Mount's drawing or a parse, a list's members among them.
  const reached = (origin, name) =>
    origin?.startsWith("box@")
      ? OWN_PARTS.has(name)
        ? origin
        : owned.has(origin) && INWARD.has(name)
          ? FILLED
          : null
      : (origin === FILLED || origin === PARSED) &&
          (OWN_PARTS.has(name) || INWARD.has(name) || name === "[]")
        ? origin
        : null;
  const inside = (origin) =>
    origin === FILLED || origin === PARSED || !!origin?.startsWith("box@");
  const traced = new Map();
  const originOf = (node) => {
    switch (node?.type) {
      case "ChainExpression":
      case "TSNonNullExpression":
      case "TSAsExpression":
        return originOf(node.expression);
      case "Identifier": {
        const variable = referenceOf(node)?.resolved;
        if (!variable) return null;
        if (!traced.has(variable)) {
          traced.set(variable, null);
          traced.set(variable, bindingOrigin(variable));
        }
        return traced.get(variable);
      }
      case "AssignmentExpression":
        return node.operator === "=" ? originOf(node.right) : null;
      // Either branch's node, where both come from one place, or the one branch that
      // gives a node where the other gives none.
      case "ConditionalExpression":
        return same(
          [node.consequent, node.alternate]
            .filter((branch) => !(branch.type === "Literal" && branch.value === null))
            .map(originOf),
        );
      // A list spread from one place's lists holds that place's nodes.
      case "ArrayExpression":
        return node.elements.length &&
          node.elements.every((element) => element?.type === "SpreadElement")
          ? same(node.elements.map((element) => originOf(element.argument)))
          : null;
      case "MemberExpression":
        return reached(
          originOf(node.object),
          !node.computed
            ? node.property.name
            : typeof node.property.value === "number"
              ? "[]"
              : null,
        );
      case "CallExpression": {
        // The stage Leaf builds on a box for a library to draw in (`shadowStage`).
        if (node.callee.type === "Identifier" && nameOf(node.callee) === "shadowStage")
          return originOf(node.arguments[0])?.startsWith("box@") ? FILLED : null;
        const callee = node.callee.type === "MemberExpression" ? node.callee : null;
        const name = callee?.computed ? null : callee?.property.name;
        if (
          PARSES.has(name) ||
          (name === "createElement" && node.arguments[0]?.value === "template")
        )
          return PARSED;
        return callee && INWARD.has(name)
          ? reached(originOf(callee.object), name)
          : null;
      }
      default:
        return null;
    }
  };
  // A binding's origin: what every call hands a parameter, or what a variable is
  // declared or assigned, each whole, unless the module holds it at its top, as
  // module state. A node of a parse or a Mount's drawing that the code inserts into a
  // node outside them no longer counts as theirs.
  const memberOf = (identifier) =>
    identifier.parent.type === "ArrayPattern" &&
    identifier.parent.parent.type === "VariableDeclarator" &&
    identifier.parent.parent.id === identifier.parent;
  const bindingOrigin = (variable) => {
    const def = variable.defs[0];
    const writes = variable.references.filter((reference) => reference.isWrite());
    if (
      writes.some(({ identifier }) => {
        const { parent } = identifier;
        return !(
          (parent.type === "VariableDeclarator" && parent.id === identifier) ||
          memberOf(identifier) ||
          (parent.type === "AssignmentExpression" &&
            parent.left === identifier &&
            parent.operator === "=")
        );
      })
    )
      return null;
    // A member a declaration takes out of a list, as `const [first] = nodes` does.
    const assigned = writes.map((reference) =>
      memberOf(reference.identifier)
        ? reached(originOf(reference.writeExpr), "[]")
        : originOf(reference.writeExpr),
    );
    let origin = null;
    if (def?.type === "Parameter") {
      const fn = def.node;
      const offset = fn.params[0]?.name === "this" ? 1 : 0;
      const index = fn.params.findIndex(
        (param) => param === def.name || param.left === def.name,
      );
      const calls = mountCallbacks.has(fn) ? null : callsOf(fn);
      // A callback an iteration over a list runs at once takes the list's members.
      const iterated =
        index === 0 &&
        fn.parent.type === "CallExpression" &&
        fn.parent.arguments[0] === fn &&
        ITERATIONS.has(fn.parent.callee.property?.name);
      origin =
        index < offset
          ? null
          : iterated
            ? reached(originOf(fn.parent.callee.object), "[]")
            : mountCallbacks.has(fn)
              ? index
                ? null
                : `box@${fn.start}`
              : calls &&
                same(
                  calls.map(({ arguments: given }) =>
                    given
                      .slice(0, index - offset + 1)
                      .some((arg) => arg.type === "SpreadElement")
                      ? null
                      : originOf(given[index - offset]),
                  ),
                );
      if (writes.length) origin = same([origin, ...assigned]);
    } else if (def?.type === "Variable" && !topScopes.has(variable.scope))
      origin = same(assigned);
    const moved = variable.references.some(({ identifier }) => {
      const call = identifier.parent;
      return (
        call.type === "CallExpression" &&
        call.arguments.includes(identifier) &&
        INSERTS.has(call.callee.property?.name) &&
        !inside(originOf(call.callee.object))
      );
    });
    return moved && (origin === FILLED || origin === PARSED) ? null : origin;
  };
  // The boxes whose whole content their Mounts write.
  walk(program, (node) => {
    const receiver =
      node.type === "AssignmentExpression" &&
      node.left.type === "MemberExpression" &&
      !node.left.computed &&
      CONTENT.has(node.left.property.name)
        ? node.left.object
        : node.type === "CallExpression" &&
            node.callee.property?.name === "replaceChildren"
          ? node.callee.object
          : null;
    const origin = receiver && originOf(receiver);
    if (origin?.startsWith("box@")) owned.add(origin);
  });
  traced.clear();
  // A DOM site, listed apart where it is an end-state form: a write to a Mount's box,
  // unless it moves the box, or to a node inside the Mount's drawing or a parse; a read
  // of such a node's own attributes or states, or of the nodes inside it, unless they
  // are inside a box whose Mount doesn't fill it, where the view may have drawn. `name`
  // names the DOM call or property, and is null for a write to a node's own parts.
  const dom = (kind, node, receiver, name = null) => {
    const origin = originOf(receiver);
    const box = origin?.startsWith("box@");
    const [first] = node.arguments ?? [];
    // `matches` reads the node's ancestors too, which a parse has none of outside it.
    const own =
      kind === "dom-read"
        ? OWN_READS.has(name) || (name === "matches" && origin === PARSED)
        : !box ||
          !(
            WRITES_OUT.has(name) ||
            (/^insertAdjacent/.test(name) &&
              !/^(afterbegin|beforeend)$/.test(first?.value))
          );
    const apart =
      own || (kind === "dom-read" && INWARD.has(name) && (!box || owned.has(origin)));
    add(
      !inside(origin) || !apart
        ? kind
        : origin === PARSED
          ? "detached-parse"
          : "mount-box",
      node,
    );
  };

  walk(program, (node) => {
    // `impure-component`: a write to module state or a reach for the browser's globals,
    // directly or through a module function, in a component's `init`, `update` or
    // `view` as it runs.
    if (
      node.type === "CallExpression" &&
      node.callee.type === "MemberExpression" &&
      node.callee.property.name === "make" &&
      node.callee.object.type === "CallExpression" &&
      canonical(node.callee.object.callee) === "Html.component"
    )
      for (const part of node.arguments[0]?.properties ?? [])
        if (COMPONENT_PARTS.has(part.key?.name))
          for (const fn of part.value.type === "ObjectExpression"
            ? part.value.properties.map((handler) => handler.value)
            : [part.value])
            if (ANY_FUNCTION.has(fn?.type))
              visitNow(fn, (inner) => {
                if (isImpure(inner)) add("impure-component", inner);
              });

    // `stateful-mount`: each variable a Mount declares as a `let`, a record, an array or
    // a collection that a function inside it changes, so the Mount holds state from one
    // call of that function to the next, and each instance it makes of a class the
    // module declares that changes its own fields. A library's object the Mount drives,
    // as an editor whose `value` it sets, holds the library's state, not the Mount's.
    if (node.type === "CallExpression" && MOUNTS.test(canonical(node.callee))) {
      const [start, end] = node.range;
      for (const scope of scopeManager.scopes) {
        const [from, to] = scope.block.range;
        if (scope.block === node || from < start || to > end) continue;
        for (const variable of scope.variables) {
          const def = variable.defs[0];
          if (def?.type !== "Variable") continue;
          const { init } = def.node;
          const made = init?.type === "NewExpression" ? init.callee : null;
          const holds =
            def.parent.kind === "let" ||
            init?.type === "ObjectExpression" ||
            init?.type === "ArrayExpression" ||
            (made && COLLECTIONS.test(text(made)));
          // The class `made` names, declared as a class or bound to a class expression.
          const madeFrom =
            made?.type === "Identifier" ? referenceOf(made)?.resolved?.defs[0] : null;
          const madeClass =
            madeFrom?.type === "ClassName"
              ? madeFrom.node
              : madeFrom?.type === "Variable" &&
                  madeFrom.node.init?.type === "ClassExpression"
                ? madeFrom.node.init
                : null;
          if (
            (holds &&
              variable.references.some(
                (reference) =>
                  changes(reference) &&
                  reference.from.variableScope !== variable.scope.variableScope,
              )) ||
            (madeClass && changedFields(madeClass).size)
          )
            add("stateful-mount", def.node);
        }
      }
    }

    // `dom-write`, `dom-read` and `element-channel`.
    if (node.type === "CallExpression") {
      const member =
        node.callee.type === "MemberExpression" && !node.callee.computed
          ? node.callee
          : null;
      if (!member) {
        const called = canonical(node.callee);
        if (LEAF_DOM_WRITES.has(called))
          dom("dom-write", node, node.arguments[0], called);
        else if (called === "declare") add("element-channel", node);
        return;
      }
      const name = member.property.name;
      const on = text(member.object);
      const [first] = node.arguments;
      if (
        name === "prop" &&
        typeof first?.value === "string" &&
        /^lf/.test(first.value)
      )
        add("element-channel", node);
      else if (!isNode(member.object)) return;
      else if (/(^|\.)classList$/.test(on))
        name === "contains"
          ? dom("dom-read", node, member.object, "classList")
          : dom("dom-write", node, member.object);
      else if (/(^|\.)style$/.test(on) && /^(set|remove)Property$/.test(name))
        dom("dom-write", node, member.object);
      else if (name === "createElement") dom("dom-write", node, node, name);
      else if (DOM_WRITES.has(name) || (name === "remove" && !node.arguments.length))
        dom("dom-write", node, member.object, name);
      else if (DOM_READS.has(name)) dom("dom-read", node, member.object, name);
    } else if (
      node.type === "AssignmentExpression" &&
      node.left.type === "MemberExpression" &&
      !node.left.computed
    ) {
      if (/(^|\.)(style|dataset)$/.test(text(node.left.object)))
        dom("dom-write", node, node.left.object);
      else if (/^lf[A-Z]/.test(node.left.property.name)) add("element-channel", node);
      else if (
        WRITTEN_PROPERTIES.has(node.left.property.name) &&
        !recordAt(rootOf(node.left))
      )
        dom("dom-write", node, node.left.object, node.left.property.name);
    } else if (
      node.type === "MemberExpression" &&
      !node.computed &&
      TREE_READS.has(node.property.name) &&
      !(node.parent?.type === "AssignmentExpression" && node.parent.left === node) &&
      isNode(node.object)
    )
      dom("dom-read", node, node.object, node.property.name);
  });
}

process.stdout.write(JSON.stringify(sites));
