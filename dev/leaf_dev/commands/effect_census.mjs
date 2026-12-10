// The sites of the old imperative architecture in the browser runtime's TypeScript
// modules, for `leaf-dev effect-census` (effect_census.py, whose header says what each
// class is and how the census is kept). Prints a JSON array of
// `{kind, file, declaration}`, one per site, for every `.ts` module under ROOT's
// `browser/runtime/`, and one for each `[file, name]` pair of the JSON array on stdin
// whose name the file still declares:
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
import { readFileSync, readdirSync } from "node:fs";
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

// The calls that open an Effect UI owner: what runs inside one, or in a function of the
// module only owners reach, has the lifetime Effect UI gives it, whatever it does there.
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

const modules = readdirSync(path.join(root, "browser/runtime"), { recursive: true })
  .map((entry) => `browser/runtime/${entry.split(path.sep).join("/")}`)
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
  .sort();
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
function declaresWithin(scope, [name, ...rest]) {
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
          const from = path.posix
            .join(path.posix.dirname(file), statement.source.value)
            .replace(/\.js$/, ".ts");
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
          registries.add(...names(property.value));
    const annotated = node.type === "Identifier" && node.typeAnnotation?.typeAnnotation;
    if (annotated && text(annotated) === "AtomRegistry.AtomRegistry")
      registries.add(node.name);
  });
  const isRegistry = (node) =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "Identifier" && registries.has(node.name));

  // The functions an Effect UI owner runs: those the module neither exports nor refers to
  // anywhere but inside an owner's arguments or inside another such function, so a
  // helper an imperative caller can also reach stays outside.
  const functions = new Map();
  walk(program, (node) => {
    if (
      (node.type === "FunctionDeclaration" ||
        (node.type === "VariableDeclarator" && FUNCTIONS.has(node.init?.type))) &&
      node.id?.type === "Identifier"
    )
      functions.set(node.id.name, node);
  });
  const exported = new Set();
  for (const statement of program.body)
    if (statement.type === "ExportNamedDeclaration" && statement.declaration)
      for (const node of [
        statement.declaration,
        ...(statement.declaration.declarations ?? []),
      ])
        if (node.id?.type === "Identifier") exported.add(node.id.name);
  const references = new Map();
  walk(program, (node, above) => {
    const parent = above.at(-1);
    if (
      node.type !== "Identifier" ||
      !functions.has(node.name) ||
      functions.get(node.name).id === node ||
      (parent?.type === "MemberExpression" &&
        parent.property === node &&
        !parent.computed) ||
      (parent?.key === node && !parent.computed && !parent.shorthand)
    )
      return;
    references.set(node.name, [...(references.get(node.name) ?? []), above]);
  });
  const runsOwned = (node, owned) =>
    isEffectOwner(node) ||
    (owned.has(node.id?.name) && functions.get(node.id.name) === node);
  const owned = new Set([...references.keys()].filter((name) => !exported.has(name)));
  for (let changed = true; changed;) {
    changed = false;
    for (const name of owned)
      if (
        references.get(name).some((above) => !above.some((n) => runsOwned(n, owned)))
      ) {
        owned.delete(name);
        changed = true;
      }
  }
  const insideEffectOwner = (above) => above.some((node) => runsOwned(node, owned));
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
}

process.stdout.write(JSON.stringify(sites));
