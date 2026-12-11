// The sites of the old imperative architecture in the browser runtime's and the widget
// modules' TypeScript, for `leaf-dev effect-census` (effect_census.py, whose header says
// what each class is and how the census is kept). Prints a JSON array of
// `{kind, file, declaration}`, one per site, for every `.ts` module under ROOT's
// `browser/runtime/`, `browser/widgets/` and `packages/*/widgets/`, and one for each
// `[file, name]` pair of the JSON array on stdin whose name the file still declares:
//
//   node dev/leaf_dev/commands/effect_census.mjs ROOT < NAMED.json
//
// Each module is read with oxc (as tests/js_facts.mjs reads modules), so a call wrapped
// across lines, made under an import's alias or written in a comment reads as the
// module means it. A site's declaration is the top-level statement that holds it: a
// function, class or variable by its name, or `<module>` for a statement that runs at
// import. A named pair's name is a top-level declaration, or `outer.inner` for an
// `inner` (a binding, function, class member or object key) declared inside the
// top-level `outer`.
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "oxc-parser";

const root = process.argv[2];
const named = JSON.parse(readFileSync(0, "utf8"));

// Leaf's event names heard or sent outside the runtime: the package interface's
// (`lib/widget-events.ts`, and those bundled packages hear) and the page's (the public
// DOM CustomEvents `notes/effect-ui-transition.md` keeps). A bus is an event under any
// other `lf-` name; the platform's own events carry no such prefix.
const OPEN_EVENTS = new Set([
  "lf-hold",
  "lf-layout",
  "lf-preview",
  "lf-preview-ended",
  "lf-walk",
  "lf-inspect",
  "lf-page-interface",
  "lf-sample-return",
  "lf-command-invoked",
  "lf-presentation",
  "lf-startup-failed",
]);

// The calls that open an Effect UI owner: what runs inside one has the lifetime Effect UI
// gives it, whatever it does there.
const EFFECT_OWNERS =
  /^(Html\.component|Component\.\w+|Mount\.\w+|Command\.\w+|Subscription\.\w+|Layer\.\w+)$/;
const DRAW_WAITS = new Set(["afterDraw", "keepAcross", "holdFocus", "holdRendering"]);
const STAGES = new Set([
  "documentStage",
  "presentDocument",
  "presentDocumentReaders",
  "attachApplicationPresentation",
  "attachWidgetPresentation",
]);
const RUNS = /^Effect\.run(Sync|Fork|Promise|Callback)(Exit)?$/;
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
]);
const COMPONENT_PARTS = new Set(["init", "update", "view"]);

// The modules the census reads: the runtime's, and the widget modules, Leaf's own
// elements' and the bundled packages'.
const scanned = (patterns) =>
  globSync(patterns, { cwd: root })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !file.endsWith(".d.ts"));
const widgetModules = new Set(
  scanned(["browser/widgets/*.ts", "packages/*/widgets/*.ts"]),
);
const modules = [...scanned(["browser/runtime/**/*.ts"]), ...widgetModules].sort();
const parsed = new Map();
const parse = (file) => {
  if (!parsed.has(file)) {
    const source = readFileSync(path.join(root, file), "utf8");
    const { program, errors } = parseSync(file, source, { sourceType: "module" });
    if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
    parsed.set(file, { source, program });
  }
  return parsed.get(file);
};

const children = function* (node) {
  for (const value of Object.values(node))
    if (Array.isArray(value))
      yield* value.filter((child) => typeof child?.type === "string");
    else if (typeof value?.type === "string") yield value;
};
// Every node below `node`, with the nodes above it, outermost first.
const walk = (node, visit, above = []) => {
  visit(node, above);
  const inner = [...above, node];
  for (const child of children(node)) walk(child, visit, inner);
};
const contains = (node, test) =>
  !!node && (test(node) || [...children(node)].some((child) => contains(child, test)));

// The names a binding pattern binds.
function names(pattern) {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        names(property.value ?? property.argument),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap(names);
    case "AssignmentPattern":
      return names(pattern.left);
    case "RestElement":
      return names(pattern.argument);
    default:
      return [];
  }
}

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

// Whether a module declares the qualified name `outer.inner…`, its first part at the
// top level, as module state is.
const declaresName = (program, [outer, ...rest]) =>
  program.body.some((statement) => {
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
function eventName(file, node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && !node.expressions.length)
    return node.quasis[0].value.cooked;
  if (node?.type !== "Identifier") return null;
  for (const statement of parse(file).program.body) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "VariableDeclaration" && declared.kind === "const")
      for (const { id, init } of declared.declarations)
        if (id.name === node.name) return eventName(file, init);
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
            ? eventName(from, { type: "Identifier", name: specifier.imported.name })
            : null;
        }
  }
  return null;
}

// The types a module declares, by name.
function localTypes(program) {
  const types = new Map();
  for (const statement of program.body) {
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
  for (const statement of program.body) {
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

const sites = [];
for (const [file, name] of named)
  if (modules.includes(file) && declaresName(parse(file).program, name.split(".")))
    sites.push({ kind: "named", file, declaration: name });

for (const file of modules) {
  const { source, program } = parse(file);
  const text = (node) => source.slice(node.start, node.end);
  const add = (kind, node, above) =>
    sites.push({ kind, file, declaration: declaration(above[1] ?? node, node) });

  // The name each import of the module has where it is declared, so a call under an
  // alias reads as the call it is, and the name a callee or receiver stands for.
  const imported = new Map();
  for (const statement of program.body)
    if (statement.type === "ImportDeclaration")
      for (const { local, imported: name } of statement.specifiers)
        if (name) imported.set(local.name, name.name ?? name.value);
  const canonical = (node) =>
    node.type === "Identifier"
      ? (imported.get(node.name) ?? node.name)
      : node.type === "MemberExpression" &&
          !node.computed &&
          node.property.type === "Identifier"
        ? `${canonical(node.object)}.${node.property.name}`
        : node.type === "CallExpression"
          ? `${canonical(node.callee)}(${node.arguments.map(text).join(", ")})`
          : text(node);
  const isEffectOwner = (node) =>
    node.type === "CallExpression" && EFFECT_OWNERS.test(canonical(node.callee));

  // A selection of the application's state (`applicationState.select`, `selectPart`),
  // whose `subscribe` is the registry's.
  const isSelection = (node) =>
    node.type === "CallExpression" && SELECTIONS.test(canonical(node.callee));
  // The names the module binds to an atom registry or a selection: a variable, one
  // destructured from the document runtime, or a parameter by its default or its
  // `AtomRegistry` type.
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
      registries.add(bound.name);
    // `const { registry } = documentRuntimeFor(doc)`.
    if (bound?.type === "ObjectPattern" && source)
      for (const property of bound.properties)
        if (
          property.key?.name === "registry" &&
          REGISTRY.test(`${canonical(source)}.registry`)
        )
          for (const name of names(property.value)) registries.add(name);
    const annotated = node.type === "Identifier" && node.typeAnnotation?.typeAnnotation;
    if (annotated && text(annotated) === "AtomRegistry.AtomRegistry")
      registries.add(node.name);
  });
  const isRegistry = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "Identifier" && registries.has(node.name));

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
        collections.set(node.id.name, { node, above });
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
  for (const [name, { node, above }] of collections) {
    const asked = uses.get(name) ?? new Set();
    if (["add", "delete", "call"].every((what) => asked.has(what)))
      add("listener-set", node, above);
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
    if (node.type === "NewExpression") {
      const made = canonical(node.callee).replace(/^window\./, "");
      const name =
        made === "CustomEvent" || made === "Event"
          ? eventName(file, node.arguments[0])
          : null;
      if (name?.startsWith("lf-") && !OPEN_EVENTS.has(name)) add("bus", node, above);
      return;
    }
    if (node.type === "MemberExpression" && canonical(node.object) === "ManagedRuntime")
      return add("hand-runtime", node, above);
    if (node.type !== "CallExpression") return;
    const member = node.callee.type === "MemberExpression" && !node.callee.computed;
    const name = member
      ? node.callee.property.name
      : node.callee.type === "Identifier"
        ? canonical(node.callee)
        : null;
    const receiver = member ? node.callee.object : null;
    const runtime =
      receiver &&
      (canonical(receiver) === "documentRuntime" ||
        (receiver.type === "CallExpression" &&
          canonical(receiver.callee) === "documentRuntimeFor"));
    if (name === "mountChrome") add("chrome-root", node, above);
    else if (name === "subscribe" && receiver && isRegistry(receiver)) {
      if (!insideEffectOwner(above)) add("atom-pump", node, above);
    } else if (
      (name === "readAtom" && !member) ||
      (name === "get" && receiver && isRegistry(receiver))
    ) {
      if (!insideEffectOwner(above)) add("atom-read", node, above);
    } else if (
      DRAW_WAITS.has(name) ||
      /^when\w*Presented$/.test(name ?? "") ||
      (name === "committed" && member && !node.arguments.length)
    )
      add("draw-wait", node, above);
    else if (
      canonical(node.callee) === "Scope.makeUnsafe" ||
      RUNS.test(canonical(node.callee)) ||
      (runtime && (name === "fork" || name === "makeHandle"))
    )
      add("hand-runtime", node, above);
    else if (
      STAGES.has(name) ||
      (name === "stage" && receiver && canonical(receiver) === "documentPass")
    )
      add("stage", node, above);
  });

  if (widgetModules.has(file)) widgetSites(program, text, canonical, add);
}

// The sites of the widget classes in a widget module (effect_census.py's header says
// what each is). A component's `init`, `update` and `view` are the properties of the
// object an `Html.component(…).make` call takes.
function widgetSites(program, text, canonical, add) {
  const isNode = (receiver) =>
    !(receiver.type === "Identifier" && /^[A-Z]/.test(receiver.name));
  const isName = (node, parent) =>
    (parent?.type === "MemberExpression" &&
      !parent.computed &&
      parent.property === node) ||
    (parent?.type === "Property" && !parent.computed && parent.key === node);
  // The binding a write or a member chain reaches, by name.
  const rootName = (node) => {
    while (node?.type === "MemberExpression" || node?.type === "TSNonNullExpression")
      node = node.object ?? node.expression;
    return node?.type === "Identifier" ? node.name : null;
  };
  // What `node` writes to: an assignment's or update's target, or the collection a call
  // mutates.
  const written = (node) =>
    node.type === "AssignmentExpression"
      ? node.left
      : node.type === "UpdateExpression"
        ? node.argument
        : node.type === "CallExpression" &&
            node.callee.type === "MemberExpression" &&
            MUTATIONS.has(node.callee.property?.name)
          ? node.callee.object
          : null;

  // The module's own top-level bindings, its imports apart, and the top-level functions
  // that write to one of them or reach for the browser's globals, directly or through
  // another.
  const top = new Set();
  const functions = new Map();
  for (const statement of program.body) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "VariableDeclaration")
      for (const { id, init } of declared.declarations) {
        for (const name of names(id)) top.add(name);
        if (id.type === "Identifier" && FUNCTIONS.has(init?.type))
          functions.set(id.name, init);
      }
    else if (declared.type === "FunctionDeclaration" && declared.id) {
      top.add(declared.id.name);
      functions.set(declared.id.name, declared);
    } else for (const name of declares(declared)) top.add(name);
  }
  // A browser global the module binds a name of its own to, such as a `history`
  // parameter, is the module's.
  const bound = new Set();
  walk(program, (node) => {
    if (node.type === "ImportDeclaration")
      for (const { local } of node.specifiers) bound.add(local.name);
    else if (node.type === "CatchClause")
      for (const name of names(node.param)) bound.add(name);
    else if (ANY_FUNCTION.has(node.type))
      for (const param of node.params) for (const name of names(param)) bound.add(name);
    for (const name of declares(node)) if (node.type !== "Property") bound.add(name);
  });
  const impure = new Set();
  const isImpure = (node, parent) =>
    top.has(rootName(written(node))) ||
    (node.type === "Identifier" &&
      BROWSER_GLOBALS.has(node.name) &&
      !bound.has(node.name) &&
      !isName(node, parent)) ||
    (node.type === "CallExpression" &&
      node.callee.type === "Identifier" &&
      impure.has(node.callee.name));
  // What a function does as it runs: its body and the callbacks it hands an array's
  // iteration, but not a function it makes for later, such as a handler, a predicate or
  // a Command's reply.
  const walkNow = (fn, visit) => {
    const step = (node, above) => {
      visit(node, above);
      for (const child of children(node))
        if (
          !ANY_FUNCTION.has(child.type) ||
          (node.type === "CallExpression" &&
            RUNS_NOW.has(node.callee.property?.name) &&
            node.arguments.includes(child))
        )
          step(child, [...above, node]);
    };
    step(fn.body, [fn]);
  };
  const reaches = (fn) => {
    let found = false;
    walkNow(fn, (node, above) => {
      found ||= isImpure(node, above.at(-1));
    });
    return found;
  };
  for (let grown = true; grown;) {
    grown = false;
    for (const [name, fn] of functions)
      if (!impure.has(name) && reaches(fn)) {
        impure.add(name);
        grown = true;
      }
  }

  // The declaration `name` stands for where `above` reaches it: the innermost scope
  // that binds it, and the value a variable declaration starts it with.
  const bindingOf = (name, above) => {
    for (const scope of above.toReversed()) {
      if (ANY_FUNCTION.has(scope.type) || scope.type === "CatchClause")
        for (const param of scope.params ?? [scope.param])
          if (names(param).includes(name)) return { scope };
      const heads = [scope.init, scope.left].filter(
        (head) => head?.type === "VariableDeclaration",
      );
      const statements = Array.isArray(scope.body) ? scope.body : [];
      for (const statement of [...heads, ...statements]) {
        const declared = statement.declaration ?? statement;
        if (declared.type === "VariableDeclaration")
          for (const { id, init } of declared.declarations)
            if (names(id).includes(name)) return { scope, init };
        if (declared.id?.name === name) return { scope };
      }
    }
    return null;
  };
  // Whether `name` there is bound to an object literal, whose fields are no element's.
  const recordAt = (name, above) =>
    bindingOf(name, above)?.init?.type === "ObjectExpression";

  // `module-state`: each top-level `let`, and each top-level `const` the module changes,
  // as a table, a queue or a record.
  const changes = new Set();
  walk(program, (node, above) => {
    const name = rootName(written(node));
    if (name && bindingOf(name, above)?.scope === program) changes.add(name);
  });
  for (const statement of program.body) {
    const declared = statement.declaration ?? statement;
    if (declared.type !== "VariableDeclaration") continue;
    for (const node of declared.declarations)
      for (const name of names(node.id))
        if (
          declared.kind !== "const" ||
          (changes.has(name) && !FUNCTIONS.has(node.init?.type))
        )
          add("module-state", node, [program, statement]);
  }

  walk(program, (node, above) => {
    const parent = above.at(-1);
    // `impure-component`: a write to module state or a reach for the browser's globals,
    // directly or through a module function, in a component's `init`, `update` or
    // `view`.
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
              walkNow(fn, (inner, within) => {
                if (isImpure(inner, within.at(-1)))
                  add("impure-component", inner, above);
              });

    // `stateful-mount`: each variable a Mount declares and a function inside it changes,
    // which so holds state from one call of that function to the next.
    if (
      node.type === "CallExpression" &&
      /^Mount\.make(Stream)?$/.test(canonical(node.callee))
    ) {
      const held = new Map();
      walk(node, (inner, within) => {
        const head = within.at(-1);
        if (
          inner.type !== "VariableDeclaration" ||
          head?.init === inner ||
          head?.left === inner
        )
          return;
        const fn = within.findLast((each) => ANY_FUNCTION.has(each.type));
        for (const { id, init } of inner.declarations)
          if (
            inner.kind === "let" ||
            (init?.type === "NewExpression" && COLLECTIONS.test(text(init.callee)))
          )
            for (const name of names(id))
              held.set(fn, new Set([...(held.get(fn) ?? []), name]));
      });
      const changed = new Set();
      walk(node, (inner, within) => {
        const target = written(inner);
        if (target?.type !== "Identifier") return;
        const around = within.filter((each) => ANY_FUNCTION.has(each.type));
        const declaring = around.findLast((fn) => held.get(fn)?.has(target.name));
        if (declaring && declaring !== around.at(-1))
          changed.add(`${declaring.start}:${target.name}`);
      });
      changed.forEach(() => add("stateful-mount", node, above));
    }

    // `dom-write`, `dom-read` and `element-channel`.
    if (node.type === "CallExpression") {
      const member =
        node.callee.type === "MemberExpression" && !node.callee.computed
          ? node.callee
          : null;
      if (!member) {
        const called = canonical(node.callee);
        if (LEAF_DOM_WRITES.has(called)) add("dom-write", node, above);
        else if (called === "declare") add("element-channel", node, above);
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
        add("element-channel", node, above);
      else if (!isNode(member.object)) return;
      else if (/(^|\.)classList$/.test(on))
        add(name === "contains" ? "dom-read" : "dom-write", node, above);
      else if (/(^|\.)style$/.test(on) && /^(set|remove)Property$/.test(name))
        add("dom-write", node, above);
      else if (DOM_WRITES.has(name) || (name === "remove" && !node.arguments.length))
        add("dom-write", node, above);
      else if (DOM_READS.has(name)) add("dom-read", node, above);
    } else if (
      node.type === "AssignmentExpression" &&
      node.left.type === "MemberExpression" &&
      !node.left.computed
    ) {
      if (/(^|\.)(style|dataset)$/.test(text(node.left.object)))
        add("dom-write", node, above);
      else if (/^lf[A-Z]/.test(node.left.property.name))
        add("element-channel", node, above);
      else if (
        WRITTEN_PROPERTIES.has(node.left.property.name) &&
        !recordAt(rootName(node.left), above)
      )
        add("dom-write", node, above);
    } else if (
      node.type === "MemberExpression" &&
      !node.computed &&
      TREE_READS.has(node.property.name) &&
      !(parent?.type === "AssignmentExpression" && parent.left === node) &&
      isNode(node.object)
    )
      add("dom-read", node, above);
  });
}

process.stdout.write(JSON.stringify(sites));
