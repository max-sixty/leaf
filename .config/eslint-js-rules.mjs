/* JS/TS design-system rules moved into ESLint from `tests/model/test_interact_layer.py`.
 *
 * - `architecture/press-role`: every button or `role="button"` built by a bundled module
 *   wears a role's face (`control-faces.js`, `ACTION_FACES`).
 * - `architecture/controls-by-role`: face classes in `ACTION_FACES` are spelled only in
 *   `control-faces.{js,ts}`, whose header lists each role in order.
 * - `architecture/kernel-selector-boundaries`: kernel DOM queries name no bundled
 *   package tag and no coined page class.
 * - `architecture/layout-style-isolation`: JS/TS modules read no Layout or theme density
 *   class outside its owner. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Tokenizer } from "parse5";
import {
  LAYOUT_CLASSES,
  STYLE_CLASSES,
  coinedClasses,
  leaksPackageTag,
} from "./eslint-css-rules.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const relPosix = (file) =>
  path.relative(REPO_ROOT, file).split(path.sep).join("/").replace(/\.ts$/, ".js");

const unwrap = (node) => {
  let current = node;
  while (
    current?.type === "TSAsExpression" ||
    current?.type === "TSNonNullExpression" ||
    current?.type === "TSSatisfiesExpression"
  ) {
    current = current.expression;
  }
  return current;
};

function walkAst(node, visitorKeys, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  const keys = visitorKeys[node.type] ?? Object.keys(node);
  for (const key of keys) {
    if (key === "parent" || key === "loc" || key === "range" || key === "tokens")
      continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walkAst(child, visitorKeys, visit);
    } else if (value && typeof value.type === "string") {
      walkAst(value, visitorKeys, visit);
    }
  }
}

const methodOf = (node) =>
  node?.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed
    ? node.callee.property.name
    : null;

const calleeOf = (node) =>
  node?.type !== "CallExpression"
    ? null
    : node.callee.type === "Identifier"
      ? node.callee.name
      : methodOf(node);

function textOf(node) {
  const n = unwrap(node);
  if (n?.type === "Literal" && typeof n.value === "string") return n.value;
  if (n?.type === "TemplateLiteral")
    return n.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join("_");
  return null;
}

function declaredNames(pattern) {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((p) => declaredNames(p.argument ?? p.value));
    case "ArrayPattern":
      return pattern.elements.flatMap(declaredNames);
    case "RestElement":
      return declaredNames(pattern.argument);
    case "AssignmentPattern":
      return declaredNames(pattern.left);
    default:
      return [];
  }
}

function findDeclaration(name, node) {
  for (let at = node?.parent; at; at = at.parent) {
    if (
      /Function/.test(at.type) &&
      at.params.some((p) => declaredNames(p).includes(name))
    )
      return null;
    if (at.type === "CatchClause" && declaredNames(at.param).includes(name))
      return null;
    const head = at.type.startsWith("For") ? (at.init ?? at.left) : null;
    if (head?.declarations?.some((d) => declaredNames(d.id).includes(name)))
      return null;
    const statements =
      at.type === "SwitchCase" ? at.consequent : Array.isArray(at.body) ? at.body : [];
    for (let statement of statements) {
      if (statement.type.startsWith("Export")) statement = statement.declaration;
      if (statement?.type === "ImportDeclaration") {
        if (statement.specifiers.some((s) => s.local.name === name)) return null;
      }
      if (/^(Function|Class)Declaration$/.test(statement?.type)) {
        if (statement.id?.name === name) return statement;
      }
      for (const declarator of statement?.declarations ?? []) {
        if (declaredNames(declarator.id).includes(name)) {
          return declarator.id.type === "Identifier" ? declarator : null;
        }
      }
    }
  }
  return null;
}

function boundExpr(node, visitorKeys) {
  const n = unwrap(node);
  if (n?.type === "Identifier") {
    const found = findDeclaration(n.name, n);
    return found?.type === "VariableDeclarator" ? unwrap(found.init) : found;
  }
  if (n?.type !== "MemberExpression" || n.object.type !== "ThisExpression") return null;
  const name = n.property.name;
  let body = n.parent;
  while (body && body.type !== "ClassBody") body = body.parent;
  if (!body) return null;
  const field = body.body.find(
    (member) => member.type === "PropertyDefinition" && member.key.name === name,
  );
  if (field?.value) return unwrap(field.value);
  let assigned = null;
  walkAst(body, visitorKeys, (inner) => {
    if (
      inner.type === "AssignmentExpression" &&
      inner.left.type === "MemberExpression" &&
      inner.left.object.type === "ThisExpression" &&
      inner.left.property.name === name
    ) {
      assigned ??= unwrap(inner.right);
    }
  });
  return assigned;
}

function wordsOf(node, visitorKeys, seen = new Set()) {
  const n = unwrap(node);
  switch (n?.type) {
    case "Literal":
      return typeof n.value === "string"
        ? joinedWords([n.value], visitorKeys, seen)
        : [];
    case "TemplateLiteral":
      return joinedWords(
        n.quasis.flatMap((quasi, i) => [
          quasi.value.cooked ?? quasi.value.raw,
          n.expressions[i],
        ]),
        visitorKeys,
        seen,
      );
    case "BinaryExpression": {
      const operands = (expr) => {
        const u = unwrap(expr);
        return u.type === "BinaryExpression" && u.operator === "+"
          ? [...operands(u.left), ...operands(u.right)]
          : [u.type === "Literal" && typeof u.value === "string" ? u.value : u];
      };
      return n.operator === "+" ? joinedWords(operands(n), visitorKeys, seen) : [];
    }
    case "ConditionalExpression":
    case "LogicalExpression":
      return [n.consequent ?? n.left, n.alternate ?? n.right].flatMap((e) =>
        wordsOf(e, visitorKeys, seen),
      );
    case "Identifier":
      if (seen.has(n)) return [];
      seen.add(n);
      return wordsOf(boundExpr(n, visitorKeys), visitorKeys, seen);
    case "CallExpression":
      return methodOf(n) === "trim" ? wordsOf(n.callee.object, visitorKeys, seen) : [];
    default:
      return [];
  }
}

function joinedWords(parts, visitorKeys, seen) {
  const run = parts.filter((part) => part !== undefined && part !== "");
  const open = (part, edge) =>
    part === undefined || (typeof part === "string" && edge.test(part));
  return run.flatMap((part, i) => {
    const [before, after] = [run[i - 1], run[i + 1]];
    if (typeof part !== "string") {
      return open(before, /\s$/) && open(after, /^\s/)
        ? wordsOf(part, visitorKeys, seen)
        : [];
    }
    const list = part.split(/\s+/);
    if (before !== undefined && !/^\s/.test(part)) list.shift();
    if (after !== undefined && !/\s$/.test(part)) list.pop();
    return list.filter(Boolean);
  });
}

// --- 1. architecture/press-role ---

const ROLE_BUILDERS = new Set([
  "offerAction",
  "offerActionElement",
  "offerContentElement",
  "roleElement",
  "roleAttributes",
  "pressAttributes",
  "actionClass",
]);
const MAKERS = new Set(["offer", "el", "createElement"]);
const EFFECT_UI_METHODS = new Set([
  "attrs",
  "attr",
  "class",
  "key",
  "ref",
  "on",
  "onMount",
  "prop",
  "style",
  "children",
]);
const SELECTABLE_FACE = new Map([
  ["selectableOffer", 3],
  ["selectableAttributes", 2],
]);

const PRESS_MESSAGE =
  "Build every press by role with offerAction, offerActionElement, pressAttributes, actionPress, copyControl's `role`, or a selectable offer's face (control-faces.js, `ACTION_FACES`).";

export const pressRoleRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const { visitorKeys } = sourceCode;
    return {
      Program(program) {
        const dressed = [];
        const rebinding = [];
        walkAst(program, visitorKeys, (node) => {
          if (
            ROLE_BUILDERS.has(calleeOf(node)) &&
            unwrap(node.arguments[0])?.type === "Identifier"
          ) {
            dressed.push(node);
          }
          if (node.type === "AssignmentExpression" && node.left.type === "Identifier") {
            rebinding.push(node);
          }
        });

        const holdsOne = (binding) =>
          binding?.parent?.kind === "const" ||
          !rebinding.some((a) => findDeclaration(a.left.name, a) === binding);

        const dressedLater = (binding) =>
          !binding || !holdsOne(binding)
            ? []
            : dressed.filter(
                (call) =>
                  findDeclaration(unwrap(call.arguments[0]).name, call) === binding,
              );

        const bindingOf = (made) => {
          let at = made;
          while (
            at.parent?.type === "TSAsExpression" ||
            at.parent?.type === "TSNonNullExpression" ||
            at.parent?.type === "TSSatisfiesExpression"
          ) {
            at = at.parent;
          }
          const parent = at.parent;
          if (parent?.type === "VariableDeclarator" && parent.init === at)
            return parent;
          if (
            parent?.type === "AssignmentExpression" &&
            parent.left.type === "Identifier"
          ) {
            return findDeclaration(parent.left.name, parent);
          }
          return null;
        };

        const hasDressing = (node) => {
          let found = false;
          walkAst(node, visitorKeys, (n) => {
            if (ROLE_BUILDERS.has(calleeOf(n))) found = true;
          });
          return found;
        };

        const carriesRequest = (made) => {
          let at = made;
          while (
            at.parent?.type === "TSAsExpression" ||
            at.parent?.type === "TSNonNullExpression" ||
            at.parent?.type === "TSSatisfiesExpression"
          ) {
            at = at.parent;
          }
          const assigned = at.parent;
          const value =
            assigned && methodOf(assigned) === "assign" && assigned.arguments[0] === at
              ? assigned
              : at;
          const property = value.parent;
          const event = property?.parent?.parent;
          return (
            property?.type === "Property" &&
            property.key?.name === "source" &&
            event?.type === "NewExpression" &&
            event.callee.name === "CommandEvent"
          );
        };

        const viewChainCalls = (start) => {
          const calls = [];
          let at = start;
          while (at) {
            const parent = at.parent;
            if (!parent) break;
            if (
              parent.type === "MemberExpression" &&
              parent.object === at &&
              !parent.computed &&
              EFFECT_UI_METHODS.has(parent.property.name)
            ) {
              const call = parent.parent;
              if (call?.type === "CallExpression" && call.callee === parent) {
                calls.push(call);
                at = call;
                continue;
              }
            }
            if (
              (parent.type === "ConditionalExpression" && parent.test !== at) ||
              (parent.type === "LogicalExpression" && parent.right === at) ||
              parent.type === "ParenthesizedExpression" ||
              parent.type === "TSAsExpression" ||
              parent.type === "TSNonNullExpression" ||
              parent.type === "TSSatisfiesExpression"
            ) {
              at = parent;
              continue;
            }
            break;
          }
          return calls;
        };

        const mountDressesNode = (expr) => {
          let mountCall = unwrap(expr);
          while (
            mountCall?.type === "CallExpression" &&
            methodOf(mountCall) === "pipe" &&
            mountCall.callee.object
          ) {
            mountCall = unwrap(mountCall.callee.object);
          }
          const target =
            mountCall?.type === "CallExpression" &&
            mountCall.callee.type === "Identifier"
              ? boundExpr(mountCall.callee, visitorKeys)
              : null;
          if (
            target?.type !== "CallExpression" ||
            !["make", "makeStream"].includes(methodOf(target))
          ) {
            return false;
          }
          const fn = target.arguments
            .map(unwrap)
            .find((arg) => /Function/.test(arg?.type));
          const firstParam = fn?.params?.[0];
          const param =
            firstParam?.type === "Identifier"
              ? firstParam.name
              : firstParam?.type === "AssignmentPattern" &&
                  firstParam.left?.type === "Identifier"
                ? firstParam.left.name
                : null;
          if (!param) return false;
          let isDressed = false;
          walkAst(fn.body, visitorKeys, (n) => {
            if (
              ["offerActionElement", "offerContentElement"].includes(calleeOf(n)) &&
              unwrap(n.arguments[0])?.type === "Identifier" &&
              unwrap(n.arguments[0]).name === param
            ) {
              isDressed = true;
            }
          });
          return isDressed;
        };

        const viewDressed = (calls) =>
          calls.some((call) => {
            const name = methodOf(call);
            const arg = unwrap(call.arguments[0]);
            if (name === "attrs" || name === "class") {
              if (hasDressing(arg)) return true;
              if (
                arg?.type === "CallExpression" &&
                calleeOf(arg) === "selectableAttributes" &&
                wordsOf(arg.arguments[2], visitorKeys).length > 0
              ) {
                return true;
              }
            }
            if (name === "onMount" && mountDressesNode(arg)) return true;
            return false;
          });

        const reportAtOffset = (node, startOffset, endOffset) => {
          if (typeof startOffset === "number" && typeof endOffset === "number") {
            const start = sourceCode.getLocFromIndex(startOffset);
            const end = sourceCode.getLocFromIndex(
              Math.min(endOffset, sourceCode.text.length),
            );
            context.report({ loc: { start, end }, message: PRESS_MESSAGE });
          } else {
            context.report({ node, message: PRESS_MESSAGE });
          }
        };

        const checkTemplate = (node) => {
          const expressions = node.expressions ?? [];
          const runs = [];
          let markup = "";
          if (node.type === "Literal") {
            runs.push([0, node.range[0] + 1]);
            markup = node.value;
          } else {
            node.quasis.forEach((quasi, i) => {
              runs.push([markup.length, quasi.range[0]]);
              markup +=
                (quasi.value.cooked ?? quasi.value.raw) +
                (i < expressions.length ? `lfexpr${i}z` : "");
            });
          }
          if (!/<[a-z]/i.test(markup)) return;
          const inSource = (offset) => {
            const [start, from] = runs.findLast(([at]) => at <= offset);
            return from + offset - start;
          };
          const marked = (value) =>
            [...value.matchAll(/lfexpr(\d+)z/g)].map((m) => expressions[Number(m[1])]);
          const valueWords = (value) =>
            joinedWords(
              value
                .split(/(lfexpr\d+z)/)
                .map((piece, i) => (i % 2 ? marked(piece)[0] : piece)),
              visitorKeys,
              new Set(),
            );
          const onStartTag = ({ tagName, attrs, location }) => {
            const role = attrs.find((attr) => attr.name === "role");
            const parts = attrs.flatMap((attr) => marked(attr.name));
            const asButton = valueWords(role?.value ?? "").includes("button");
            if (tagName !== "button" && !asButton) return;
            const classValue = attrs.find((attr) => attr.name === "class")?.value ?? "";
            const facedClass = marked(classValue).some((part) => hasDressing(part));
            if (parts.some((part) => hasDressing(part)) || facedClass) return;
            reportAtOffset(
              node,
              inSource(location.startOffset),
              inSource(location.endOffset - 1) + 1,
            );
          };
          const noop = () => {};
          const handler = {
            onStartTag,
            onComment: noop,
            onDoctype: noop,
            onEndTag: noop,
            onEof: noop,
            onCharacter: noop,
            onNullCharacter: noop,
            onWhitespaceCharacter: noop,
          };
          new Tokenizer({ sourceCodeLocationInfo: true }, handler).write(markup, true);
        };

        const seenViewRoots = new Set();
        walkAst(program, visitorKeys, (node) => {
          if (
            node.type === "TemplateLiteral" ||
            (node.type === "Literal" && typeof node.value === "string")
          ) {
            checkTemplate(node);
          }

          if (
            node.type === "MemberExpression" &&
            !node.computed &&
            node.property.name === "button"
          ) {
            const calls = viewChainCalls(node);
            const builder =
              node.object.type === "Identifier" &&
              (node.object.name === "h" || node.object.name === "Html");
            if (calls.length > 0 || builder) {
              const top = calls.at(-1) ?? node;
              seenViewRoots.add(top);
              if (!viewDressed(calls)) {
                context.report({ node: top, message: PRESS_MESSAGE });
              }
            }
          }

          const name = calleeOf(node);
          const args = node.arguments ?? [];
          if (
            (methodOf(node) === "attr" &&
              textOf(args[0]) === "role" &&
              wordsOf(args[1], visitorKeys).includes("button")) ||
            (methodOf(node) === "attrs" &&
              unwrap(args[0])?.type === "ObjectExpression" &&
              unwrap(args[0]).properties.some(
                (p) =>
                  p.type === "Property" &&
                  !p.computed &&
                  (p.key.name ?? p.key.value) === "role" &&
                  wordsOf(p.value, visitorKeys).includes("button"),
              ))
          ) {
            let root = node;
            while (
              root.type === "CallExpression" &&
              EFFECT_UI_METHODS.has(methodOf(root))
            ) {
              root = root.callee.object;
            }
            const calls = viewChainCalls(root);
            const top = calls.at(-1) ?? node;
            if (!seenViewRoots.has(top)) {
              seenViewRoots.add(top);
              if (!viewDressed(calls)) {
                context.report({ node: top, message: PRESS_MESSAGE });
              }
            }
          }

          if (
            MAKERS.has(name) &&
            wordsOf(args[0], visitorKeys).includes("button") &&
            !carriesRequest(node)
          ) {
            let at = node;
            while (
              at.parent?.type === "TSAsExpression" ||
              at.parent?.type === "TSNonNullExpression" ||
              at.parent?.type === "TSSatisfiesExpression"
            ) {
              at = at.parent;
            }
            const parent = at.parent;
            const binding = bindingOf(node);
            const later = dressedLater(binding);
            const asMade =
              (ROLE_BUILDERS.has(calleeOf(parent)) && parent.arguments[0] === at) ||
              later.length > 0;
            if (!asMade) context.report({ node, message: PRESS_MESSAGE });
          }

          const faceAt = SELECTABLE_FACE.get(name);
          if (faceAt && wordsOf(args[0], visitorKeys).includes("button")) {
            if (wordsOf(args[faceAt], visitorKeys).length === 0) {
              context.report({ node, message: PRESS_MESSAGE });
            }
          }

          if (name === "copyControl" && node.callee.type === "Identifier") {
            const opts = unwrap(args[1]);
            const option = (key) =>
              opts?.properties?.find(
                (p) => p.type === "Property" && p.key?.name === key,
              );
            const role =
              option("role") && wordsOf(option("role").value, visitorKeys).length > 0;
            if (!role && !option("trigger")) {
              context.report({ node, message: PRESS_MESSAGE });
            }
          }

          const receiver =
            name === "setAttribute" &&
            textOf(args[0]) === "role" &&
            textOf(args[1]) === "button"
              ? unwrap(node.callee.object)
              : ["keeps", "keepsAttribute"].includes(name) &&
                  textOf(args[1]) === "role" &&
                  textOf(args[2]) === "button"
                ? unwrap(args[0])
                : null;
          const binding =
            receiver?.type === "Identifier"
              ? findDeclaration(receiver.name, receiver)
              : null;
          const made = unwrap(binding?.init);
          if (MAKERS.has(calleeOf(made))) {
            context.report({ node, message: PRESS_MESSAGE });
          }
        });
      },
    };
  },
};

// --- 2. architecture/controls-by-role ---

const controlFacesPath = path.join(REPO_ROOT, "browser/runtime/lib/control-faces.js");
const controlFacesSource = fs.readFileSync(controlFacesPath, "utf8");
const actionFacesMatch = /const ACTION_FACES = \{([\s\S]*?)\};/.exec(
  controlFacesSource,
);
const ACTION_FACE_ENTRIES = actionFacesMatch
  ? [...actionFacesMatch[1].matchAll(/(\w+):\s*"([^"]+)"/g)].map(
      ([, role, classes]) => [role, classes],
    )
  : [];
const ACTION_FACE_CLASSES = [
  ...new Set(ACTION_FACE_ENTRIES.flatMap(([, classes]) => classes.split(/\s+/))),
].sort();
const ACTION_FACE_RE = new RegExp(
  `(?<![\\w-])(${ACTION_FACE_CLASSES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`,
  "g",
);

export const controlsByRoleRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = relPosix(context.filename);
    const { sourceCode } = context;
    return {
      Program(node) {
        if (file === "browser/runtime/lib/control-faces.js") {
          const text = sourceCode.text;
          const match = /const ACTION_FACES\b[^=]*=\s*\{([\s\S]*?)\};/.exec(text);
          const roles = match
            ? [...match[1].matchAll(/(\w+):\s*"([^"]+)"/g)].map(([, r]) => r)
            : [];
          const described = [...text.matchAll(/^ {3}- `(\w+)`: /gm)].map(([, r]) => r);
          if (
            roles.length !== described.length ||
            roles.some((r, i) => r !== described[i])
          ) {
            context.report({
              node,
              message:
                "control-faces header must describe every role in `ACTION_FACES` in the table's exact order.",
            });
          }
          return;
        }
        for (const match of sourceCode.text.matchAll(ACTION_FACE_RE)) {
          const start = sourceCode.getLocFromIndex(match.index);
          const end = sourceCode.getLocFromIndex(match.index + match[0].length);
          context.report({
            loc: { start, end },
            message: `Control face class \`${match[1]}\` belongs only in control-faces.js; build the control by role with offerAction, pressAttributes, or actionPress.`,
          });
        }
      },
    };
  },
};

// --- 3. architecture/kernel-selector-boundaries ---

const DOM_QUERIES = new Set([
  "querySelector",
  "querySelectorAll",
  "closest",
  "matches",
]);

export const kernelSelectorBoundariesJsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      CallExpression(node) {
        if (!DOM_QUERIES.has(methodOf(node))) return;
        const selector = textOf(node.arguments[0]);
        if (selector === null) return;
        const tags = leaksPackageTag(selector);
        if (tags.length > 0) {
          context.report({
            node: node.arguments[0],
            message: `Kernel DOM query names bundled package tag(s) ${tags.join(", ")} in \`${selector}\`; select widgets by registry marks instead.`,
          });
        }
        const coined = coinedClasses(selector);
        if (coined.length > 0) {
          context.report({
            node: node.arguments[0],
            message: `Kernel DOM query names non-Leaf class(es) ${coined.join(", ")} in \`${selector}\`; use \`lf-\` classes (browser/AGENTS.md).`,
          });
        }
      },
    };
  },
};

// --- 4. architecture/layout-style-isolation ---

const LAYOUT_CLASS_RE = new RegExp(`\\b(${[...LAYOUT_CLASSES].sort().join("|")})\\b`);
const STYLE_CLASS_RE = new RegExp(`\\b(${[...STYLE_CLASSES].sort().join("|")})\\b`);

export const layoutStyleIsolationJsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = relPosix(context.filename);
    const allowLayouts =
      file === "browser/runtime/annotations/annotation-overlay/margin-layout.js";
    const checkString = (node, value) => {
      if (!allowLayouts && LAYOUT_CLASS_RE.test(value)) {
        context.report({
          node,
          message: `Layout class \`${LAYOUT_CLASS_RE.exec(value)[1]}\` read outside its owner.`,
        });
      }
      if (STYLE_CLASS_RE.test(value)) {
        context.report({
          node,
          message: `Theme density class \`${STYLE_CLASS_RE.exec(value)[1]}\` read outside its owner.`,
        });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") checkString(node, node.value);
      },
      TemplateElement(node) {
        checkString(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

// --- 5. architecture/motion-plays ---

export const motionPlaysRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = relPosix(context.filename);
    if (
      file === "browser/runtime/dom/motion.ts" ||
      file === "browser/runtime/dom/motion.js"
    ) {
      return {};
    }
    const allowRawPreference =
      file === "browser/runtime/panel/user-view.ts" ||
      file === "browser/runtime/panel/user-view.js";
    const checkMedia = (node, value) => {
      if (value.includes("prefers-reduced-motion")) {
        context.report({
          node,
          message:
            "Query `prefers-reduced-motion` only in `browser/runtime/dom/motion.ts`; gate runtime motion on `motionPlays()`.",
        });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") checkMedia(node, node.value);
      },
      TemplateElement(node) {
        checkMedia(node, node.value.cooked ?? node.value.raw);
      },
      CallExpression(node) {
        if (
          !allowRawPreference &&
          node.callee.type === "Identifier" &&
          node.callee.name === "reducedMotion"
        ) {
          context.report({
            node,
            message:
              "Call `motionPlays()` rather than `reducedMotion()` so pre-presentation first paint stays still.",
          });
        }
      },
    };
  },
};

export const extraArchitectureRules = {
  "press-role": pressRoleRule,
  "controls-by-role": controlsByRoleRule,
  "kernel-selector-boundaries": kernelSelectorBoundariesJsRule,
  "layout-style-isolation": layoutStyleIsolationJsRule,
  "motion-plays": motionPlaysRule,
};
