/* JS/TS design-system rules moved into ESLint from `tests/model/test_interact_layer.py`.
 *
 * - `architecture/press-role`: every button or `role="button"` built by a bundled module
 *   wears a role's face (`control-faces.js`, `ACTION_FACES`).
 * - `architecture/controls-by-role`: face classes in `ACTION_FACES` are spelled only in
 *   `control-faces.{js,ts}`, whose header lists each role in order.
 * - `architecture/kernel-selector-boundaries`: kernel DOM queries name no bundled
 *   package tag and no coined page class.
 * - `architecture/layout-style-isolation`: JS/TS modules read no Layout or theme density
 *   class outside its owner.
 * - `architecture/motion-plays`: runtime motion gates on `motionPlays()`.
 * - `architecture/no-ts-suppression`: no `@ts-ignore`, `@ts-nocheck`, or `@ts-expect-error`.
 * - `architecture/no-unsafe-cast`: no `as any`, and no `as unknown as` outside documented
 *   low-level bridges.
 * - `architecture/effect-component-hardening`: Effect UI components use tag-map `update`
 *   handlers and neither `throw` nor cast inside pure callbacks.
 * - `architecture/effect-purity`: keep host I/O and `Effect.run*` escapes out of pure
 *   Effect UI callbacks and eager boundary arguments.
 * - `architecture/no-get-animations-mutation`: forbid playback mutations on animations
 *   retrieved from `.getAnimations()`. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Tokenizer } from "parse5";
import { LAYOUT_CLASSES, coinedClasses, leaksPackageTag } from "./eslint-css-rules.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const relPosix = (file) =>
  path.relative(REPO_ROOT, file).split(path.sep).join("/").replace(/\.ts$/, ".js");

const unwrap = (node) => {
  let current = node;
  while (
    current?.type === "ChainExpression" ||
    current?.type === "TSAsExpression" ||
    current?.type === "TSNonNullExpression" ||
    current?.type === "TSSatisfiesExpression"
  ) {
    current = current.expression;
  }
  return current;
};

function resolveVariable(name, node, sourceCode) {
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(name);
    if (variable && variable.defs.length > 0) return variable;
  }
  return null;
}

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
  "Build every press by role with offerAction, offerActionElement, pressAttributes, actionPress, or a selectable offer's face (control-faces.js, `ACTION_FACES`).";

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

// --- 6. architecture/no-ts-suppression ---

const TS_SUPPRESSION_RE = /(?:^|\n)\s*\*?\s*@ts-(ignore|nocheck|expect-error)\b/u;

export const noTsSuppressionRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const match = TS_SUPPRESSION_RE.exec(comment.value);
          if (match) {
            context.report({
              loc: comment.loc,
              message: `Do not suppress TypeScript with \`@ts-${match[1]}\`; fix the type instead.`,
            });
          }
        }
      },
    };
  },
};

// --- 7. architecture/no-unsafe-cast ---

const isAsConst = (node) =>
  node.typeAnnotation?.type === "TSTypeReference" &&
  node.typeAnnotation.typeName?.type === "Identifier" &&
  node.typeAnnotation.typeName.name === "const";

export const noUnsafeCastRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          allowDoubleCast: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const file = relPosix(context.filename);
    const allowDoubleCast = (context.options[0]?.allowDoubleCast ?? []).includes(file);
    return {
      TSAsExpression(node) {
        if (node.typeAnnotation?.type === "TSAnyKeyword") {
          context.report({
            node,
            message:
              "Do not cast with `as any`; narrow with a type guard or declare the exact type.",
          });
          return;
        }
        if (
          !allowDoubleCast &&
          node.expression?.type === "TSAsExpression" &&
          node.expression.typeAnnotation?.type === "TSUnknownKeyword"
        ) {
          context.report({
            node,
            message:
              "Avoid double assertions (`as unknown as T`); fix the underlying type or allowlist a documented low-level bridge in eslint.config.mjs.",
          });
        }
      },
    };
  },
};

// --- 8. architecture/effect-component-hardening & 9. architecture/effect-purity ---

const isHtmlComponentMake = (node) =>
  node?.type === "CallExpression" &&
  node.callee?.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.property?.name === "make" &&
  node.callee.object?.type === "CallExpression" &&
  node.callee.object.callee?.type === "MemberExpression" &&
  !node.callee.object.callee.computed &&
  node.callee.object.callee.object?.type === "Identifier" &&
  node.callee.object.callee.object.name === "Html" &&
  node.callee.object.callee.property?.name === "component";

const isEmitPassthrough = (node) => {
  if (node?.type !== "ArrowFunctionExpression" || node.params.length !== 2)
    return false;
  const [stepParam, msgParam] = node.params;
  if (stepParam?.type !== "Identifier" || msgParam?.type !== "Identifier") return false;
  const body = unwrap(node.body);
  return (
    body?.type === "CallExpression" &&
    body.callee?.type === "MemberExpression" &&
    !body.callee.computed &&
    body.callee.object?.type === "Identifier" &&
    body.callee.object.name === stepParam.name &&
    body.callee.property?.name === "emit" &&
    body.arguments.length === 1 &&
    body.arguments[0]?.type === "Identifier" &&
    body.arguments[0].name === msgParam.name
  );
};

const PURE_COMPONENT_PHASES = new Set(["init", "update", "view", "subscriptions"]);

function walkScoped(node, visitorKeys, visit, skip) {
  if (!node || typeof node.type !== "string" || skip?.(node)) return;
  visit(node);
  const keys = visitorKeys[node.type] ?? Object.keys(node);
  for (const key of keys) {
    if (key === "parent" || key === "loc" || key === "range" || key === "tokens")
      continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walkScoped(child, visitorKeys, visit, skip);
    } else if (value && typeof value.type === "string") {
      walkScoped(value, visitorKeys, visit, skip);
    }
  }
}

const isFunctionNode = (node) =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration";

const isEffectBoundaryCall = (node) => {
  if (node?.type !== "CallExpression") return null;
  const { callee } = node;
  if (callee?.type !== "MemberExpression" || callee.computed) return null;
  const obj = callee.object?.type === "Identifier" ? callee.object.name : null;
  const prop = callee.property?.name;
  if (obj === "Command" && prop === "make") return "Command.make";
  if (obj === "UiCommand" && prop === "make") return "Command.make";
  if (obj === "Mount" && (prop === "make" || prop === "makeStream"))
    return `Mount.${prop}`;
  if (obj === "Subscription" && prop === "make") return "Subscription.make";
  if (obj === "Layer" && ["succeed", "effect", "scoped"].includes(prop))
    return `Layer.${prop}`;
  return null;
};

export const effectComponentHardeningRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { visitorKeys } = context.sourceCode;
    return {
      CallExpression(node) {
        if (!isHtmlComponentMake(node)) return;
        const impl = unwrap(node.arguments[0]);
        if (impl?.type !== "ObjectExpression") return;
        for (const prop of impl.properties) {
          if (prop.type !== "Property" || prop.computed || !prop.key?.name) continue;
          const phase = prop.key.name;
          if (phase === "update") {
            const val = unwrap(prop.value);
            if (val?.type === "ObjectExpression") {
              for (const entry of val.properties) {
                if (entry.type === "SpreadElement") {
                  context.report({
                    node: entry,
                    message:
                      "List one explicit handler per message tag in `update` without spread fallbacks.",
                  });
                }
              }
            } else if (!isEmitPassthrough(val)) {
              context.report({
                node: prop.value,
                message:
                  "Write `update` as an object map with one handler per message tag (no fallbacks or manual `_tag` dispatch).",
              });
            }
          }
          if (!PURE_COMPONENT_PHASES.has(phase)) continue;
          // Stop before Subscription.make's 3rd-argument stream builder and lazy `.prop(...)`
          // browser callbacks (such as `lfPreview`), which run outside pure component evaluation.
          const skipDeferred = (n) => {
            const parent = n.parent;
            if (
              parent?.type === "CallExpression" &&
              isEffectBoundaryCall(parent) === "Subscription.make" &&
              parent.arguments[2] === n
            ) {
              return true;
            }
            if (
              parent?.type === "CallExpression" &&
              methodOf(parent) === "prop" &&
              parent.arguments[1] === n &&
              isFunctionNode(n)
            ) {
              return true;
            }
            return false;
          };
          walkScoped(
            prop.value,
            visitorKeys,
            (inner) => {
              if (inner.type === "ThrowStatement") {
                context.report({
                  node: inner,
                  message: `Do not \`throw\` inside Effect UI \`${phase}\`; model failures as messages or handle them at effect boundaries.`,
                });
              }
              if (inner.type === "TSAsExpression" && !isAsConst(inner)) {
                context.report({
                  node: inner,
                  message: `Avoid \`as\` casts inside Effect UI \`${phase}\`; type the Schema prop or model field instead.`,
                });
              }
            },
            skipDeferred,
          );
        }
      },
    };
  },
};

const HOST_IO_GLOBALS = new Set([
  "document",
  "window",
  "fetch",
  "localStorage",
  "sessionStorage",
  "navigator",
  "setTimeout",
  "setInterval",
  "console",
]);

const EFFECT_RUN_ESCAPES = new Set([
  "runSync",
  "runSyncExit",
  "runSyncWith",
  "runPromise",
  "runPromiseExit",
  "runFork",
  "runCallback",
]);

function isHostIoNode(node, sourceCode) {
  if (node.type === "Identifier" && HOST_IO_GLOBALS.has(node.name)) {
    const parent = node.parent;
    // Ignore property names (`foo.window`), object keys (`{ document: x }`),
    // declarations, and type-only positions.
    if (
      (parent?.type === "MemberExpression" &&
        !parent.computed &&
        parent.property === node) ||
      (parent?.type === "Property" && !parent.computed && parent.key === node) ||
      (parent?.type === "VariableDeclarator" && parent.id === node) ||
      parent?.type?.startsWith("TS")
    ) {
      return null;
    }
    // Only flag unresolved or configured globals (not shadowed locals or parameters).
    if (resolveVariable(node.name, node, sourceCode)) return null;
    return node.name;
  }
  if (
    node.type === "CallExpression" &&
    node.callee?.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.object?.type === "Identifier"
  ) {
    const obj = node.callee.object.name;
    const prop = node.callee.property?.name;
    if (
      (obj === "Date" && prop === "now") ||
      (obj === "performance" && prop === "now") ||
      (obj === "Math" && prop === "random")
    ) {
      return `${obj}.${prop}()`;
    }
  }
  if (
    node.type === "NewExpression" &&
    node.callee?.type === "Identifier" &&
    node.callee.name === "Date" &&
    node.arguments.length === 0
  ) {
    return "new Date()";
  }
  return null;
}

const isEffectRunCall = (node) =>
  node?.type === "CallExpression" &&
  node.callee?.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.object?.type === "Identifier" &&
  node.callee.object.name === "Effect" &&
  EFFECT_RUN_ESCAPES.has(node.callee.property?.name)
    ? `Effect.${node.callee.property.name}`
    : null;

export const effectPurityRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          allowRunEscape: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const file = relPosix(context.filename);
    const allowRunEscape = (context.options[0]?.allowRunEscape ?? []).includes(file);
    const { sourceCode } = context;
    const { visitorKeys } = sourceCode;
    return {
      CallExpression(node) {
        if (isHtmlComponentMake(node)) {
          const impl = unwrap(node.arguments[0]);
          if (impl?.type !== "ObjectExpression") return;
          for (const prop of impl.properties) {
            if (
              prop.type !== "Property" ||
              prop.computed ||
              !PURE_COMPONENT_PHASES.has(prop.key?.name)
            ) {
              continue;
            }
            const phase = prop.key.name;
            const skipDeferred = (n) => {
              const parent = n.parent;
              if (
                parent?.type === "CallExpression" &&
                isEffectBoundaryCall(parent) === "Subscription.make" &&
                parent.arguments[2] === n
              ) {
                return true;
              }
              if (
                parent?.type === "CallExpression" &&
                methodOf(parent) === "prop" &&
                parent.arguments[1] === n &&
                isFunctionNode(n)
              ) {
                return true;
              }
              return false;
            };
            walkScoped(
              prop.value,
              visitorKeys,
              (inner) => {
                const io = isHostIoNode(inner, sourceCode);
                if (io) {
                  context.report({
                    node: inner,
                    message: `Keep host I/O (\`${io}\`) out of Effect UI \`${phase}\`; move it into a Command, Mount, Subscription, Query, or Layer.`,
                  });
                }
                const escape = !allowRunEscape && isEffectRunCall(inner);
                if (escape) {
                  context.report({
                    node: inner,
                    message: `Do not call \`${escape}\` inside Effect UI \`${phase}\`; return a Command, Subscription, or Mount instead.`,
                  });
                }
              },
              skipDeferred,
            );
          }
          return;
        }

        const boundary = isEffectBoundaryCall(node);
        if (!boundary) return;

        // 1. No eager host I/O evaluated synchronously while constructing a boundary.
        for (const arg of node.arguments) {
          walkScoped(
            arg,
            visitorKeys,
            (inner) => {
              const io = isHostIoNode(inner, sourceCode);
              if (io) {
                context.report({
                  node: inner,
                  message: `Do not evaluate host I/O (\`${io}\`) eagerly when constructing \`${boundary}\`; defer it inside the effect callback.`,
                });
              }
            },
            (inner) => isFunctionNode(inner),
          );
        }

        // 2. No Effect.run* escapes inside Command/Mount/Subscription callbacks.
        if (!allowRunEscape && !boundary.startsWith("Layer.")) {
          for (const arg of node.arguments) {
            if (!isFunctionNode(arg)) continue;
            walkScoped(arg, visitorKeys, (inner) => {
              const escape = isEffectRunCall(inner);
              if (escape) {
                context.report({
                  node: inner,
                  message: `Do not escape the Effect runtime with \`${escape}\` inside \`${boundary}\`; compose with Effect directly.`,
                });
              }
            });
          }
        }
      },
    };
  },
};

// --- 10. architecture/no-get-animations-mutation ---
// Mutating animations returned by `.getAnimations()` interrupts unrelated CSS
// transitions and author animations on the element or subtree. Keep the `Animation`
// handle your code started and mutate that instead.

const ANIMATION_MUTATORS = new Set([
  "cancel",
  "finish",
  "pause",
  "play",
  "reverse",
  "updatePlaybackRate",
]);
const LIST_PRESERVING_METHODS = new Set([
  "filter",
  "slice",
  "concat",
  "reverse",
  "toReversed",
  "sort",
  "toSorted",
  "flat",
]);
const LIST_ELEMENT_METHODS = new Set(["find", "findLast", "at", "pop", "shift"]);
const LIST_ITERATION_METHODS = new Set([
  "forEach",
  "map",
  "filter",
  "some",
  "every",
  "find",
  "findLast",
  "flatMap",
]);

export const noGetAnimationsMutationRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;

    const isGetAnimationsList = (node, seen) => {
      const expr = unwrap(node);
      if (!expr) return false;
      if (expr.type === "CallExpression") {
        const method = methodOf(expr);
        return (
          method === "getAnimations" ||
          (LIST_PRESERVING_METHODS.has(method) &&
            isGetAnimationsList(expr.callee.object, seen))
        );
      }
      if (expr.type === "ConditionalExpression") {
        return (
          isGetAnimationsList(expr.consequent, seen) ||
          isGetAnimationsList(expr.alternate, seen)
        );
      }
      if (expr.type === "LogicalExpression") {
        return (
          isGetAnimationsList(expr.left, seen) || isGetAnimationsList(expr.right, seen)
        );
      }
      if (expr.type === "Identifier") {
        const variable = resolveVariable(expr.name, expr, sourceCode);
        if (!variable || seen.has(variable)) return false;
        const nextSeen = new Set(seen);
        nextSeen.add(variable);
        return variable.defs.some(
          (def) =>
            def.type === "Variable" &&
            def.node.id === def.name &&
            isGetAnimationsList(def.node.init, nextSeen),
        );
      }
      return false;
    };

    const isAnimationFromGetAnimations = (node, seen) => {
      const expr = unwrap(node);
      if (!expr) return false;
      if (expr.type === "CallExpression") {
        return (
          LIST_ELEMENT_METHODS.has(methodOf(expr)) &&
          isGetAnimationsList(expr.callee.object, seen)
        );
      }
      if (expr.type === "MemberExpression" && expr.computed) {
        return isGetAnimationsList(expr.object, seen);
      }
      if (expr.type === "ConditionalExpression") {
        return (
          isAnimationFromGetAnimations(expr.consequent, seen) ||
          isAnimationFromGetAnimations(expr.alternate, seen)
        );
      }
      if (expr.type === "LogicalExpression") {
        return (
          isAnimationFromGetAnimations(expr.left, seen) ||
          isAnimationFromGetAnimations(expr.right, seen)
        );
      }
      if (expr.type === "Identifier") {
        const variable = resolveVariable(expr.name, expr, sourceCode);
        if (!variable || seen.has(variable)) return false;
        const nextSeen = new Set(seen);
        nextSeen.add(variable);
        return variable.defs.some((def) => {
          if (def.type === "Parameter") {
            const fn = def.node;
            if (fn.params[0] !== def.name) return false;
            const call = fn.parent;
            return (
              call?.type === "CallExpression" &&
              call.arguments[0] === fn &&
              LIST_ITERATION_METHODS.has(methodOf(call)) &&
              isGetAnimationsList(call.callee.object, nextSeen)
            );
          }
          if (def.type !== "Variable") return false;
          const decl = def.node;
          const forOf = decl.parent?.parent;
          if (forOf?.type === "ForOfStatement" && forOf.left === decl.parent) {
            return decl.id === def.name && isGetAnimationsList(forOf.right, nextSeen);
          }
          if (!decl.init) return false;
          if (decl.id === def.name) {
            return isAnimationFromGetAnimations(decl.init, nextSeen);
          }
          return (
            decl.id.type === "ArrayPattern" &&
            def.name.parent === decl.id &&
            isGetAnimationsList(decl.init, nextSeen)
          );
        });
      }
      return false;
    };

    return {
      CallExpression(node) {
        const method = methodOf(node);
        if (!ANIMATION_MUTATORS.has(method)) return;
        if (isAnimationFromGetAnimations(node.callee.object, new Set())) {
          context.report({
            node,
            message: `Do not call \`${method}()\` on animations from \`getAnimations()\`: they include transitions and animations other code started. Keep the \`Animation\` handle your code started (for example in a \`WeakMap\` keyed by element) and call \`${method}()\` on that.`,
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
  "no-ts-suppression": noTsSuppressionRule,
  "no-unsafe-cast": noUnsafeCastRule,
  "effect-component-hardening": effectComponentHardeningRule,
  "effect-purity": effectPurityRule,
  "no-get-animations-mutation": noGetAnimationsMutationRule,
};
