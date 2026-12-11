// What the suite's Python tests read out of JavaScript and TypeScript modules, from the
// parsed module rather than its text, so a statement wrapped across lines, quoted
// differently or commented out reads as the module means it. One command per reading:
//
//   node tests/js_facts.mjs keydown FILE...   `name:line` of every keydown listener
//   node tests/js_facts.mjs exports FILE...   {file: {names, default}} per module
//   node tests/js_facts.mjs literals FILE...  {file: {constants, calls}} literal values
//   node tests/js_facts.mjs dressings FILE... {file: [dressing]} each role's classes
//   node tests/js_facts.mjs marks FILE...     {file: [mark]} classes and data attributes written
//
// Every module is read with oxc, which parses JavaScript and TypeScript, the language
// chosen by the file's extension, into one ESTree, so a TypeScript module's exported
// types and interfaces are exports like its values.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseSync } from "oxc-parser";
import { Tokenizer } from "parse5";

const [command, ...files] = process.argv.slice(2);

function parse(file) {
  const parsed = parseSync(file, readFileSync(file, "utf8"), { sourceType: "module" });
  if (parsed.errors.length) throw new Error(`${file}: ${parsed.errors[0].message}`);
  return parsed;
}

const tree = (file) => parse(file).program;

// The 1-based line a node starts on; oxc gives offsets only.
const line = (file, node) =>
  readFileSync(file, "utf8").slice(0, node.start).split("\n").length;

// Every node below `node`, each with the `for (… of [...])` loop variables in scope and
// its parent.
function walk(node, visit, loops = new Map(), parent = null) {
  if (!node || typeof node.type !== "string") return;
  let inner = loops;
  if (
    node.type === "ForOfStatement" &&
    node.right.type === "ArrayExpression" &&
    node.left.type === "VariableDeclaration"
  ) {
    const name = node.left.declarations[0].id.name;
    const types = node.right.elements.map((element) => element?.value);
    inner = new Map(loops).set(name, types);
  }
  visit(node, inner, parent);
  for (const value of Object.values(node)) {
    if (Array.isArray(value))
      for (const child of value) walk(child, visit, inner, node);
    else if (value && typeof value.type === "string") walk(value, visit, inner, node);
  }
}

const method = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed
    ? node.callee.property.name
    : null;

// A string argument as the runtime would build it: a template's expressions become `_`,
// a name no selector, property or attribute is spelled with.
function text(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral")
    return node.quasis.map((quasi) => quasi.value.cooked).join("_");
  return null;
}

// The `keydown` listeners written as an `addEventListener` call or an `.on(…)`
// handler whose event type is the literal "keydown", or the variable of an enclosing
// `for (… of [...])` whose array lists "keydown" (tests/*/test_interact_layer.py). A
// listener added through a helper, or a subscription to document events, is not among
// them.
function keydown() {
  const found = [];
  for (const file of files)
    walk(tree(file), (node, loops) => {
      const listens =
        method(node) === "addEventListener" ||
        method(node) === "on" ||
        (node.type === "CallExpression" && node.callee.name === "addEventListener");
      if (!listens) return;
      const [type] = node.arguments;
      if (
        (type?.type === "Literal" && type.value === "keydown") ||
        (type?.type === "Identifier" && loops.get(type.name)?.includes("keydown"))
      )
        found.push(`${basename(file)}:${line(file, node)}`);
    });
  return found.join("\n");
}

// The names each module exports, and whether it has a default export. A re-export
// counts as the re-exporting module's own; `export *` names nothing.
function exports() {
  const read = {};
  const name = (node) => node.name ?? node.value;
  for (const file of files) {
    const names = new Set();
    let hasDefault = false;
    for (const statement of tree(file).body) {
      if (statement.type === "ExportDefaultDeclaration") hasDefault = true;
      if (statement.type === "ExportAllDeclaration" && statement.exported)
        names.add(name(statement.exported));
      if (statement.type !== "ExportNamedDeclaration") continue;
      for (const specifier of statement.specifiers) names.add(name(specifier.exported));
      const declaration = statement.declaration;
      if (declaration?.type === "VariableDeclaration")
        for (const { id } of declaration.declarations)
          if (id.type === "Identifier") names.add(id.name);
      if (declaration?.id) names.add(name(declaration.id));
    }
    if (names.delete("default")) hasDefault = true;
    read[file] = { names: [...names].sort(), default: hasDefault };
  }
  return JSON.stringify(read);
}

// Each module's string constants, top-level `const NAME = "…"` and the members of a
// top-level object literal (`NAME.key`, `Object.freeze` included), and the arguments
// of each method call whose first is a string, by method name: each argument's
// literal value, or null where it is not a literal.
function literals() {
  const read = {};
  for (const file of files) {
    const constants = {};
    const calls = {};
    for (let statement of tree(file).body) {
      if (statement.type === "ExportNamedDeclaration")
        statement = statement.declaration;
      if (statement?.type !== "VariableDeclaration") continue;
      for (const { id, init } of statement.declarations) {
        if (id.type !== "Identifier") continue;
        const object =
          init?.type === "CallExpression" && method(init) === "freeze"
            ? init.arguments[0]
            : init;
        if (text(object) !== null) constants[id.name] = text(object);
        if (object?.type !== "ObjectExpression") continue;
        for (const property of object.properties)
          if (property.type === "Property" && !property.computed)
            if (text(property.value) !== null)
              constants[`${id.name}.${property.key.name ?? property.key.value}`] = text(
                property.value,
              );
      }
    }
    const value = (node) => text(node) ?? (node.type === "Literal" ? node.value : null);
    walk(tree(file), (node) => {
      const name = method(node);
      if (name && text(node.arguments[0]) !== null)
        (calls[name] ??= []).push(node.arguments.map(value));
    });
    read[file] = { constants, calls };
  }
  return JSON.stringify(read);
}

const callee = (node) =>
  node?.type !== "CallExpression"
    ? null
    : node.callee.type === "Identifier"
      ? node.callee.name
      : method(node);

// The names a binding pattern declares.
function declared(pattern) {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((p) => declared(p.argument ?? p.value));
    case "ArrayPattern":
      return pattern.elements.flatMap(declared);
    case "RestElement":
      return declared(pattern.argument);
    case "AssignmentPattern":
      return declared(pattern.left);
    default:
      return [];
  }
}

// The node that declares `name` where `node` reads it, by the lexical scopes around
// `node`: a variable's declarator, or a function or class declaration. A parameter, an
// import, a destructured or loop binding, and a global declare nothing to follow.
function declaration(name, node, parents) {
  for (let at = parents.get(node); at; at = parents.get(at)) {
    if (/Function/.test(at.type) && at.params.some((p) => declared(p).includes(name)))
      return null;
    if (at.type === "CatchClause" && declared(at.param).includes(name)) return null;
    const head = at.type.startsWith("For") ? (at.init ?? at.left) : null;
    if (head?.declarations?.some((d) => declared(d.id).includes(name))) return null;
    const statements =
      at.type === "SwitchCase" ? at.consequent : Array.isArray(at.body) ? at.body : [];
    for (let statement of statements) {
      if (statement.type.startsWith("Export")) statement = statement.declaration;
      if (statement?.type === "ImportDeclaration")
        if (statement.specifiers.some((s) => s.local.name === name)) return null;
      if (/^(Function|Class)Declaration$/.test(statement?.type))
        if (statement.id?.name === name) return statement;
      for (const declarator of statement?.declarations ?? [])
        if (declared(declarator.id).includes(name))
          return declarator.id.type === "Identifier" ? declarator : null;
    }
  }
  return null;
}

// What a name read at `node` is bound to: a variable's initial value, a declared
// function or class, or, for `this.name`, the field or the assignment to it in the
// enclosing class.
function bound(node, parents) {
  if (node?.type === "Identifier") {
    const found = declaration(node.name, node, parents);
    return found?.type === "VariableDeclarator" ? found.init : found;
  }
  if (node?.type !== "MemberExpression" || node.object.type !== "ThisExpression")
    return null;
  const name = node.property.name;
  let body = parents.get(node);
  while (body && body.type !== "ClassBody") body = parents.get(body);
  if (!body) return null;
  const field = body.body.find(
    (member) => member.type === "PropertyDefinition" && member.key.name === name,
  );
  if (field?.value) return field.value;
  let assigned = null;
  walk(body, (n) => {
    if (
      n.type === "AssignmentExpression" &&
      n.left.type === "MemberExpression" &&
      n.left.object.type === "ThisExpression" &&
      n.left.property.name === name
    )
      assigned ??= n.right;
  });
  return assigned;
}

// The whole words an expression's string value can hold, through templates,
// conditions, concatenation and the constants it names. A word that touches a dynamic
// part or a join, as in `"lf-react" + "-icon"` or `lf-${kind}`, is unknown and left
// out.
function words(node, parents, seen = new Set()) {
  switch (node?.type) {
    case "Literal":
      return typeof node.value === "string" ? joined([node.value]) : [];
    case "TemplateLiteral":
      return joined(
        node.quasis.flatMap((quasi, i) => [
          quasi.value.cooked ?? quasi.value.raw,
          node.expressions[i],
        ]),
        parents,
        seen,
      );
    case "BinaryExpression": {
      const operands = (n) =>
        n.type === "BinaryExpression" && n.operator === "+"
          ? [...operands(n.left), ...operands(n.right)]
          : [n.type === "Literal" && typeof n.value === "string" ? n.value : n];
      return node.operator === "+" ? joined(operands(node), parents, seen) : [];
    }
    case "ConditionalExpression":
    case "LogicalExpression":
      return [node.consequent ?? node.left, node.alternate ?? node.right].flatMap((e) =>
        words(e, parents, seen),
      );
    case "Identifier":
      if (seen.has(node)) return [];
      seen.add(node);
      return words(bound(node, parents), parents, seen);
    // Trimming a string keeps its words.
    case "CallExpression":
      return method(node) === "trim" ? words(node.callee.object, parents, seen) : [];
    default:
      return [];
  }
}

// The whole words of text joined, in order, from static strings and the expressions
// between them. An expression counts only where whitespace or an end stands on both
// sides of it, and a string's edge word only where it ends the text or meets whitespace.
function joined(parts, parents, seen) {
  const run = parts.filter((part) => part !== undefined && part !== "");
  const open = (part, edge) =>
    part === undefined || (typeof part === "string" && edge.test(part));
  return run.flatMap((part, i) => {
    const [before, after] = [run[i - 1], run[i + 1]];
    if (typeof part !== "string")
      return open(before, /\s$/) && open(after, /^\s/)
        ? words(part, parents, seen)
        : [];
    const list = part.split(/\s+/);
    if (before !== undefined && !/^\s/.test(part)) list.shift();
    if (after !== undefined && !/\s$/.test(part)) list.pop();
    return list.filter(Boolean);
  });
}

// Where each builder finds the role it dresses an element in and the classes it writes
// beside the role's face: an argument's position, or a selectable offer's face, or
// the `role` of a copy control's options.
const DRESSERS = {
  offerAction: [0, 1],
  offerActionElement: [1, 2],
  offerContentElement: [1, 2],
  roleElement: [1, 2],
  actionClass: [0, 1],
  selectableOffer: [3, 1],
  selectableAttributes: [2, 1],
  copyControl: ["role", 0],
  // Presses as an Effect UI view builds them (lib/controls.js): worded (`pressAttributes`)
  // and symbol or mark (`actionPress`).
  pressAttributes: [0, 1],
  actionPress: [1, 2],
};

// Every call that dresses an element in a role's face: `{line, roles, classes}`, the
// roles it may name and the classes it may write beside the face, as `words` reads
// them. A call handed its role or classes as a parameter, such as a builder's own
// wrapper, names none.
function dressings() {
  const read = {};
  for (const file of files) {
    const program = tree(file);
    const parents = new Map();
    walk(program, (node, _loops, parent) => parents.set(node, parent));
    const found = [];
    walk(program, (node) => {
      const name = callee(node);
      if (!Object.hasOwn(DRESSERS, name)) return;
      const at = DRESSERS[name];
      const args = node.arguments;
      const [role, classes] = at.map((where) =>
        typeof where === "number"
          ? args[where]
          : args[1]?.properties?.find((p) => p.key?.name === where)?.value,
      );
      const roles = words(role, parents);
      if (roles.length)
        found.push({ line: line(file, node), roles, classes: words(classes, parents) });
    });
    read[file] = found;
  }
  return JSON.stringify(read);
}

// Every class and data attribute a module writes on an element it builds or holds:
// `{file: [{line, kind, name}]}`, `kind` being "class" or "attribute". Read from
// templates and HTML strings (a start tag's `class` words and `data-` attributes,
// Lit's `?`, `.` and `@` prefixes dropped), from `className` and `dataset`
// assignments, from `classList.add` and `toggle`, from `setAttribute`,
// `toggleAttribute`, `keeps` and `keepsAttribute`, from the class an element
// maker or a role's builder is handed (`el`, `offer`, `offerAction`), and from an
// Effect UI element's `class`, `attr` and `attrs`. Only
// words `words` can read count: a name built from a dynamic part is unknown and left
// out.
function marks() {
  const read = {};
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const program = tree(file);
    const parents = new Map();
    walk(program, (node, _loops, parent) => parents.set(node, parent));
    const found = [];
    const add = (offset, kind, name) =>
      found.push({ line: source.slice(0, offset).split("\n").length, kind, name });
    const attributes = (node, offset) => {
      for (const name of words(node, parents))
        if (name.startsWith("data-")) add(offset, "attribute", name);
    };
    const classes = (node, offset) => {
      for (const name of words(node, parents)) add(offset, "class", name);
    };
    walk(program, (node) => {
      if (
        node.type === "TemplateLiteral" ||
        (node.type === "Literal" && typeof node.value === "string")
      )
        templateMarks(node, parents, add);
      const name = callee(node);
      const args = node.arguments ?? [];
      if (["setAttribute", "toggleAttribute"].includes(name) && method(node))
        attributes(args[0], node.start);
      if (["keeps", "keepsAttribute"].includes(name)) attributes(args[1], node.start);
      if (
        ["add", "toggle"].includes(method(node)) &&
        node.callee.object.type === "MemberExpression" &&
        node.callee.object.property.name === "classList"
      )
        for (const arg of method(node) === "toggle" ? args.slice(0, 1) : args)
          classes(arg, node.start);
      if (["el", "offer", "offerAction"].includes(name)) classes(args[1], node.start);
      // An Effect UI view's element: `h.div.class(...)`, `.attr(name, …)` and
      // `.attrs({name: …})`.
      if (method(node) === "class") for (const arg of args) classes(arg, node.start);
      if (method(node) === "attr") attributes(args[0], node.start);
      if (method(node) === "attrs")
        for (const key of objectKeys(args[0]))
          if (key.startsWith("data-")) add(node.start, "attribute", key);
      if (
        node.type === "AssignmentExpression" &&
        node.left.type === "MemberExpression"
      ) {
        const { object, property, computed } = node.left;
        if (!computed && property.name === "className") classes(node.right, node.start);
        if (
          !computed &&
          object.type === "MemberExpression" &&
          !object.computed &&
          object.property.name === "dataset"
        )
          add(
            node.start,
            "attribute",
            `data-${property.name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
          );
      }
    });
    read[file] = found;
  }
  return JSON.stringify(read);
}

// The quoted keys an object literal can hold, as a data attribute's name is written,
// through the objects it spreads, conditionally or not.
function objectKeys(node) {
  switch (node?.type) {
    case "ObjectExpression":
      return node.properties.flatMap((property) =>
        property.type === "SpreadElement"
          ? objectKeys(property.argument)
          : !property.computed && typeof property.key.value === "string"
            ? [property.key.value]
            : [],
      );
    case "ConditionalExpression":
    case "LogicalExpression":
      return [node.consequent ?? node.left, node.alternate ?? node.right].flatMap(
        objectKeys,
      );
    default:
      return [];
  }
}

// The classes and data attributes a template literal or an HTML string writes
// (`marks`), read as `templatePresses` reads its markup.
function templateMarks(node, parents, add) {
  const expressions = node.expressions ?? [];
  let markup = "";
  if (node.type === "Literal") markup = node.value;
  else
    node.quasis.forEach((quasi, i) => {
      markup +=
        (quasi.value.cooked ?? quasi.value.raw) +
        (i < expressions.length ? `lfexpr${i}z` : "");
    });
  if (!/<[a-z]/i.test(markup)) return;
  const valueWords = (value) =>
    joined(
      value
        .split(/(lfexpr\d+z)/)
        .map((piece, i) => (i % 2 ? expressions[piece.slice(6, -1)] : piece)),
      parents,
      new Set(),
    );
  const onStartTag = ({ attrs }) => {
    for (const attr of attrs) {
      const name = attr.name.replace(/^[?.@]/, "");
      if (name.startsWith("data-") && !name.includes("lfexpr"))
        add(node.start, "attribute", name);
      if (name === "class")
        for (const word of valueWords(attr.value)) add(node.start, "class", word);
    }
  };
  const handler = new Proxy(
    { onStartTag },
    { get: (own, name) => own[name] ?? (() => {}) },
  );
  new Tokenizer({}, handler).write(markup, true);
}

const commands = {
  keydown,
  exports,
  literals,
  dressings,
  marks,
};
if (!commands[command])
  throw new Error(`usage: js_facts.mjs ${Object.keys(commands).join("|")} FILE...`);
process.stdout.write(commands[command]());
