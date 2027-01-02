/* Leaf-internal JS/TS architecture and test-hygiene rules enforced by ESLint.
 *
 * Shared JS convention rules (placements, scroll writes, focus listeners, rendering
 * globals, top-level await, children arrays, `randomUUID`, and widget conventions)
 * live once in `server/source/js-lint.ts` so bundled and author packages pass the exact
 * same gate (`leaf package check`, `leaf-dev lint`).
 *
 * - `architecture/press-role`: every button or `role="button"` built by a bundled module
 *   wears a role's face (`control-faces.js`, `ACTION_FACES`).
 * - `architecture/kernel-selector-boundaries`: kernel DOM queries name no bundled
 *   package tag and no coined page class.
 * - `architecture/motion-plays`: runtime motion gates on `motionPlays()`.
 * - `architecture/no-ts-suppression`: no `@ts-ignore`, `@ts-nocheck`, or `@ts-expect-error`.
 * - `architecture/no-unsafe-cast`: no `as any`, and no `as unknown as` outside documented
 *   low-level bridges.
 * - `architecture/effect-component-hardening`: an Effect UI component's pure callbacks
 *   neither `throw` nor cast.
 * - `architecture/effect-purity`: keep host I/O and `Effect.run*` escapes out of pure
 *   Effect UI callbacks and eager boundary arguments.
 * - `architecture/no-get-animations-mutation`: forbid playback mutations on animations
 *   retrieved from `.getAnimations()`.
 * - `architecture/no-sleep-assertions`: no assertion or returned value rests on a sleep
 *   in TS tests (`tests/AGENTS.md`, "Absences").
 * - `architecture/no-literal-timeouts`: no nonzero literal timeouts in E2E tests
 *   (`tests/AGENTS.md`, "Results do not depend on execution speed").
 * - `architecture/no-untyped-runtime-reach`: untyped page scripts name nothing of the
 *   runtime (`dev/in_page/AGENTS.md`).
 * - `architecture/quoted-commands`: a command Leaf gives somebody to run is written with
 *   each value in it quoted for the shell (`shellQuote`, `server/platform/util.ts`). */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "oxc-parser";
import { Tokenizer } from "parse5";
import { coinedClasses, leaksPackageTag } from "./eslint-css-rules.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const relPosix = (file) =>
  path.relative(REPO_ROOT, file).split(path.sep).join("/").replace(/\.ts$/, ".js");

const unwrap = (node) => {
  let current = node;
  while (
    current?.type === "ParenthesizedExpression" ||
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
  "offerActionElement",
  "offerContentElement",
  "buttonAttributes",
  "buttonFace",
  "actionClass",
]);
const MAKERS = new Set(["offer", "el", "createElement"]);
// Methods only an Effect UI element builder has, which mark `x.button.…` as a view
// where `x` is not `h` or `Html`.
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
const SELECTABLE_FACE = new Map([["selectableAttributes", 2]]);

const PRESS_MESSAGE =
  "Build every press by role with buttonAttributes, buttonFace, actionPress, offerActionElement, or a selectable offer's face (shared/control-faces.js, `ACTION_FACES`).";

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

        // Every method on an element builder returns the builder, in any order, so a
        // chain reads on through typed attribute methods such as `.disabled(…)`.
        const viewChainCalls = (start) => {
          const calls = [];
          let at = start;
          while (at) {
            const parent = at.parent;
            if (!parent) break;
            if (
              parent.type === "MemberExpression" &&
              parent.object === at &&
              !parent.computed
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

        // A bare builder, with nothing chained on it, handed to a call that isn't a
        // child list, as a kit part takes `dialog.trigger(h.button)`, is that call's to
        // finish, as the part's wrapper dresses it (`p.part(dialog.trigger, (b) =>
        // b.class(…))`). A child list is `.children(…)` or a call of a builder itself,
        // such as `h.div(…)`.
        const builderRooted = (expr) => {
          let at = expr;
          while (at) {
            if (at.type === "MemberExpression") at = at.object;
            else if (at.type === "CallExpression") at = at.callee;
            else if (at.expression && at.type.startsWith("TS")) at = at.expression;
            else break;
          }
          return at?.type === "Identifier" && (at.name === "h" || at.name === "Html");
        };
        const handedToPart = (builder) => {
          let at = builder;
          while (
            at.parent?.type === "ParenthesizedExpression" ||
            at.parent?.type === "TSAsExpression" ||
            at.parent?.type === "TSNonNullExpression" ||
            at.parent?.type === "TSSatisfiesExpression"
          ) {
            at = at.parent;
          }
          const call = at.parent;
          return (
            call?.type === "CallExpression" &&
            call.arguments.includes(at) &&
            methodOf(call) !== "children" &&
            !builderRooted(call.callee)
          );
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
            if (
              builder ||
              calls.some((call) => EFFECT_UI_METHODS.has(methodOf(call)))
            ) {
              const top = calls.at(-1) ?? node;
              seenViewRoots.add(top);
              if (!viewDressed(calls) && !(calls.length === 0 && handedToPart(node))) {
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
            while (root.type === "CallExpression" && methodOf(root)) {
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
              : name === "setAttrIfChanged" &&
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

// --- 2. architecture/kernel-selector-boundaries ---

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

// --- 3. architecture/motion-plays ---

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
          allowDoubleCast: {
            oneOf: [{ type: "boolean" }, { type: "array", items: { type: "string" } }],
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const file = relPosix(context.filename);
    const option = context.options[0]?.allowDoubleCast;
    const allowDoubleCast =
      option === true || (Array.isArray(option) && option.includes(file));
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

// Code a pure phase holds that runs later, outside the phase: a function inside an Effect
// boundary's arguments (a Command's, a Mount's, a Subscription's stream and its builder, a
// Layer's). Only a
// boundary inside `root`, the phase or helper being read, defers: one around the whole
// component, as a Layer built from it, runs the phase all the same. What a boundary's
// arguments evaluate eagerly is the rule's own check of eager arguments.
const deferredWithin = (root) => (n) => {
  if (n === root || !isFunctionNode(n)) return false;
  for (let child = n, at = n.parent; at && at !== root; child = at, at = at.parent)
    if (isEffectBoundaryCall(at) && at.arguments.includes(child)) return true;
  return false;
};

// The array methods that call the function they are given before they return, so a
// module function passed to one from a pure phase runs in the phase.
const CALLS_NOW = new Set([
  "map",
  "flatMap",
  "filter",
  "forEach",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "reduce",
  "toSorted",
  "sort",
]);

// The function of this module `ref` names, with its name; null for anything else, an
// import included.
function moduleFunction(ref, sourceCode) {
  if (ref?.type !== "Identifier") return null;
  const def = resolveVariable(ref.name, ref, sourceCode)?.defs[0];
  if (def?.type === "FunctionName" && isFunctionNode(def.node))
    return { name: ref.name, fn: def.node };
  if (def?.type === "Variable" && isFunctionNode(def.node.init))
    return { name: ref.name, fn: def.node.init };
  return null;
}

// The function of this module that `node` calls, or passes to an array method that calls
// it at once.
function calledHelper(node, sourceCode) {
  if (node.type === "CallExpression") return moduleFunction(node.callee, sourceCode);
  if (
    node.type === "Identifier" &&
    node.parent?.type === "CallExpression" &&
    node.parent.arguments.includes(node) &&
    CALLS_NOW.has(methodOf(node.parent))
  )
    return moduleFunction(node, sourceCode);
  return null;
}

// Where a phase's code starts: its value, or the module function it names (`view:
// draw`), and for `update`'s map each handler, named or inline.
function phaseRoots(value, sourceCode) {
  const named = moduleFunction(value, sourceCode);
  if (named) return [{ node: named.fn, via: [named.name] }];
  if (value?.type !== "ObjectExpression") return [{ node: value, via: [] }];
  return value.properties.map((property) => {
    const handler = property.type === "Property" ? property.value : property;
    const named = moduleFunction(handler, sourceCode);
    return named ? { node: named.fn, via: [named.name] } : { node: handler, via: [] };
  });
}

/** Calls `visit` on every node a pure phase runs, from its `roots` (`phaseRoots`), and
 *  every function of the module they call, followed transitively, each once, with the
 *  names of the helpers the phase reached it through. Deferred code (`deferredWithin`)
 *  is no part of the phase. */
function walkPhase(roots, sourceCode, visit) {
  const { visitorKeys } = sourceCode;
  const walked = roots.map(({ node }) => node);
  const inWalked = (fn) =>
    walked.some((w) => w.range[0] <= fn.range[0] && fn.range[1] <= w.range[1]);
  const queue = [...roots];
  while (queue.length) {
    const { node, via } = queue.shift();
    walkScoped(
      node,
      visitorKeys,
      (inner) => {
        visit(inner, via);
        const helper = calledHelper(inner, sourceCode);
        if (!helper || inWalked(helper.fn)) return;
        walked.push(helper.fn);
        queue.push({ node: helper.fn, via: [...via, helper.name] });
      },
      deferredWithin(node),
    );
  }
}
const through = (via) => (via.length ? `, through \`${via.join("` → `")}\`` : "");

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
          if (!PURE_COMPONENT_PHASES.has(phase)) continue;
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
            deferredWithin(prop.value),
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

// `document.createElement("input")`: a built-in element, detached, reads nothing the page
// holds and writes nothing until something attaches it, so a phase may build one to ask
// the platform a question, as a value's sanitization, the way it calls `CSS.supports`.
// Most built-ins also load nothing while detached, but `img`, `audio` and `video` fetch
// their source as soon as it is set, so those stay host I/O, as does a custom element's
// tag (one with a hyphen) or a computed one, which runs a constructor that can do
// anything. An `input` fetches too once a later attribute makes it an image button with
// a source, which this check, reading only the tag, doesn't see.
const LOADS_DETACHED = new Set(["img", "audio", "video"]);
const createsBuiltIn = (node) => {
  const member = node.parent;
  const call = member?.parent;
  const [tag] = call?.arguments ?? [];
  return (
    node.name === "document" &&
    member.type === "MemberExpression" &&
    member.object === node &&
    !member.computed &&
    member.property.name === "createElement" &&
    call.type === "CallExpression" &&
    call.callee === member &&
    call.arguments.length === 1 &&
    tag.type === "Literal" &&
    typeof tag.value === "string" &&
    !tag.value.includes("-") &&
    !LOADS_DETACHED.has(tag.value.toLowerCase())
  );
};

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
    if (createsBuiltIn(node)) return null;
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
  },
  create(context) {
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
            walkPhase(phaseRoots(prop.value, sourceCode), sourceCode, (inner, via) => {
              const io = isHostIoNode(inner, sourceCode);
              if (io) {
                context.report({
                  node: inner,
                  message: `Keep host I/O (\`${io}\`) out of Effect UI \`${phase}\`${through(via)}; move it into a Command, Mount, Subscription, Query, or Layer.`,
                });
              }
              const escape = isEffectRunCall(inner);
              if (escape) {
                context.report({
                  node: inner,
                  message: `Do not call \`${escape}\` inside Effect UI \`${phase}\`${through(via)}; return a Command, Subscription, or Mount instead.`,
                });
              }
            });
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
        if (!boundary.startsWith("Layer.")) {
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

// --- 11. architecture/no-sleep-assertions ---
// No assertion or returned value follows a sleep, past assignments, in the same block
// (`tests/AGENTS.md`, "Absences").

const SLEEP_METHODS = new Set(["sleep", "waitForTimeout"]);
const ASSERTION_ROOTS = new Set(["expect", "assert"]);

const memberKeyName = (member) => {
  if (!member.computed) {
    return member.property.type === "Identifier" ? member.property.name : null;
  }
  return member.property.type === "Literal" && typeof member.property.value === "string"
    ? member.property.value
    : null;
};

function isSleepCall(node) {
  const expr = unwrap(node);
  if (expr?.type !== "CallExpression") return false;
  const callee = unwrap(expr.callee);
  if (callee?.type === "Identifier") return SLEEP_METHODS.has(callee.name);
  if (callee?.type !== "MemberExpression") return false;
  const name = memberKeyName(callee);
  if (name === "withLive" && expr.arguments.length >= 1) {
    return isSleepCall(expr.arguments[0]);
  }
  if (name !== null && SLEEP_METHODS.has(name)) return true;
  return isSleepCall(callee.object);
}

function isSleepStatement(stmt) {
  if (stmt?.type !== "ExpressionStatement") return false;
  let expr = unwrap(stmt.expression);
  if (expr?.type === "UnaryExpression" && expr.operator === "void") {
    expr = unwrap(expr.argument);
  }
  if (
    expr?.type === "AwaitExpression" ||
    (expr?.type === "YieldExpression" && expr.delegate)
  ) {
    return isSleepCall(expr.argument);
  }
  return false;
}

function isAssertionStatement(stmt) {
  if (stmt?.type !== "ExpressionStatement") return false;
  let expr = unwrap(stmt.expression);
  while (
    expr?.type === "AwaitExpression" ||
    (expr?.type === "YieldExpression" && expr.delegate) ||
    (expr?.type === "UnaryExpression" && expr.operator === "void")
  ) {
    expr = unwrap(expr.argument);
  }
  if (expr?.type !== "CallExpression" && expr?.type !== "MemberExpression") {
    return false;
  }
  let cur = expr;
  while (cur) {
    if (cur.type === "CallExpression") cur = unwrap(cur.callee);
    else if (cur.type === "MemberExpression") cur = unwrap(cur.object);
    else break;
  }
  return cur?.type === "Identifier" && ASSERTION_ROOTS.has(cur.name);
}

export const noSleepAssertionsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const check = (block) => {
      for (const [index, sleep] of block.entries()) {
        if (!isSleepStatement(sleep)) continue;
        const next = block
          .slice(index + 1)
          .find(
            (node) =>
              node.type !== "VariableDeclaration" &&
              !(
                node.type === "ExpressionStatement" &&
                unwrap(node.expression)?.type === "AssignmentExpression"
              ),
          );
        const rests =
          next?.type === "ReturnStatement"
            ? next.argument !== null
            : next !== undefined && isAssertionStatement(next);
        if (!rests) continue;
        context.report({
          node: sleep,
          message: `An assertion rests on \`${sourceCode.getText(sleep)}\`. Wait for the operation's completion or a later ordered event.`,
        });
      }
    };
    return {
      Program: ({ body }) => check(body),
      BlockStatement: ({ body }) => check(body),
    };
  },
};

// --- 12. architecture/no-literal-timeouts ---
// No E2E test or harness helper spells a nonzero literal timeout/deadline
// (`tests/AGENTS.md`, "Results do not depend on execution speed"). Zero asks without
// waiting; named suite constants (`SERVED_TIMEOUT_MS`, `HANDOVER_DEADLINE_MS`) bound
// hangs.

const TIMEOUT_KEYS = new Set(["timeout", "timeoutMs"]);
const DEADLINE_FIRST_METHODS = new Set([
  "setDefaultTimeout",
  "setDefaultNavigationTimeout",
]);

function staticNumberValue(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === "Literal" && typeof n.value === "number") {
    return Number.isFinite(n.value) ? n.value : null;
  }
  if (n.type === "UnaryExpression") {
    const arg = staticNumberValue(n.argument);
    if (arg === null) return null;
    if (n.operator === "+") return +arg;
    if (n.operator === "-") return -arg;
    return null;
  }
  if (n.type === "BinaryExpression") {
    const left = staticNumberValue(n.left);
    const right = staticNumberValue(n.right);
    if (left === null || right === null) return null;
    switch (n.operator) {
      case "+":
        return left + right;
      case "-":
        return left - right;
      case "*":
        return left * right;
      case "/":
        return right !== 0 ? left / right : null;
      case "**":
        return left ** right;
      default:
        return null;
    }
  }
  return null;
}

const isLiteralTimeout = (node) => {
  const value = staticNumberValue(node);
  return value !== null && value !== 0;
};

export const noLiteralTimeoutsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;
    const report = (node) => {
      context.report({
        node,
        message: `Literal timeout \`${sourceCode.getText(node)}\` — use SERVED_TIMEOUT_MS, HANDOVER_DEADLINE_MS, or 0.`,
      });
    };

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const firstArg = node.arguments[0];
        if (
          callee?.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          firstArg !== undefined &&
          firstArg.type !== "SpreadElement" &&
          isLiteralTimeout(firstArg)
        ) {
          const method = callee.property.name;
          const object = unwrap(callee.object);
          if (
            DEADLINE_FIRST_METHODS.has(method) ||
            (object?.type === "Identifier" &&
              object.name === "test" &&
              method === "setTimeout")
          ) {
            report(node);
            return;
          }
        }
        for (const arg of node.arguments) {
          if (arg.type !== "ObjectExpression") continue;
          for (const prop of arg.properties) {
            if (prop.type !== "Property" || prop.computed) continue;
            const key =
              prop.key.type === "Identifier"
                ? prop.key.name
                : prop.key.type === "Literal" && typeof prop.key.value === "string"
                  ? prop.key.value
                  : null;
            if (key !== null && TIMEOUT_KEYS.has(key) && isLiteralTimeout(prop.value)) {
              report(prop);
            }
          }
        }
      },
      AssignmentPattern(node) {
        if (
          node.left.type === "Identifier" &&
          TIMEOUT_KEYS.has(node.left.name) &&
          isLiteralTimeout(node.right)
        ) {
          report(node);
        }
      },
    };
  },
};

// --- 13. architecture/no-untyped-runtime-reach ---
// Page code held as text in TypeScript (Playwright page-script calls and `.js` fixture
// entries) or written in untyped JS (`tests/*.js`, `dev/scripts/*.js`) names nothing of
// the runtime, since nothing type-checks a name there (`dev/in_page/AGENTS.md`).

const RUNTIME_GLOBALS = [
  "browser/types/runtime-globals.ts",
  "browser/types/public-globals.ts",
];
// Playwright's calls that run a script, given as text or as a function, in the page.
const PAGE_SCRIPT_CALLS = new Set([
  "evaluate",
  "evaluateAll",
  "evaluateHandle",
  "waitForFunction",
  "addInitScript",
  "addScriptTag",
]);
const MODULE_FILE_RE = /\.m?js$/;

/**
 * What page code written as text names of the runtime: an import of a runtime module or
 * a render probe by its served path, or a name `runtime-globals.ts` or `public-globals.ts`
 * declares, which is a property Leaf hangs on a page's globals or elements (`lf…`) or an
 * event it dispatches.
 */
function runtimeReach(files) {
  const properties = new Set();
  const events = new Set();
  const visitor = new Visitor({
    TSInterfaceDeclaration({ id, body }) {
      const isEventMap = /^(?:Window|Document)EventMap$/.test(id.name);
      for (const member of body.body) {
        if (member.type !== "TSPropertySignature") continue;
        const { key } = member;
        if (key.type === "Identifier" && /^lf[A-Z]/.test(key.name)) {
          properties.add(key.name);
        } else if (isEventMap && key.type === "Literal") {
          events.add(String(key.value));
        }
      }
    },
  });
  for (const [name, declarations] of files) {
    visitor.visit(parseSync(name, declarations).program);
  }
  if (properties.size === 0 || events.size === 0) {
    throw new Error(
      `${RUNTIME_GLOBALS.join(", ")} declares no lf property or no event`,
    );
  }
  const regex = new RegExp(
    `(?:import\\s*\\(\\s*(?:new URL\\(\\s*)?["'\`]|(?:from|import)\\s*["'])/(?:runtime|probes)/` +
      `|\\.(?:${[...properties].join("|")})\\b` +
      `|["'\`](?:${[...events].join("|")})["'\`]`,
    "g",
  );
  return { properties, events, regex };
}

let cachedReach = null;
const getRuntimeReach = () =>
  (cachedReach ??= runtimeReach(
    RUNTIME_GLOBALS.map((name) => [
      name,
      fs.readFileSync(path.join(REPO_ROOT, name), "utf8"),
    ]),
  ));

const runtimeReachMessage = (name) =>
  `Page code names the runtime's ${name} where no type check reads it — put it in a typed module: tests/in_page/, dev/in_page/ or tests/fixtures/widgets/.`;

const isRuntimeSpecifier = (spec) =>
  spec.startsWith("/runtime/") || spec.startsWith("/probes/");

function staticStringOf(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && n.expressions.length === 0) {
    return n.quasis[0]?.value.cooked ?? n.quasis[0]?.value.raw ?? "";
  }
  if (n.type === "BinaryExpression" && n.operator === "+") {
    const left = staticStringOf(n.left);
    const right = staticStringOf(n.right);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

function leadingStringOf(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral") {
    return n.quasis[0]?.value.cooked ?? n.quasis[0]?.value.raw ?? "";
  }
  if (n.type === "BinaryExpression" && n.operator === "+") {
    const leftStatic = staticStringOf(n.left);
    if (leftStatic !== null) {
      const rightLeading = leadingStringOf(n.right);
      return rightLeading !== null ? leftStatic + rightLeading : leftStatic;
    }
    return leadingStringOf(n.left);
  }
  return null;
}

function runtimeImportSpecifier(node) {
  let target = unwrap(node);
  if (
    target?.type === "MemberExpression" &&
    !target.computed &&
    target.property.type === "Identifier" &&
    target.property.name === "href"
  ) {
    target = unwrap(target.object);
  }
  if (
    target?.type === "NewExpression" &&
    unwrap(target.callee)?.type === "Identifier" &&
    unwrap(target.callee).name === "URL" &&
    target.arguments.length >= 1
  ) {
    target = target.arguments[0];
  }
  const spec = leadingStringOf(target);
  return spec !== null && isRuntimeSpecifier(spec) ? spec : null;
}

export const noUntypedRuntimeReachRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { sourceCode } = context;

    if (context.filename.endsWith(".js")) {
      const { properties, events } = getRuntimeReach();
      const checkSource = (source) => {
        if (
          source?.type === "Literal" &&
          typeof source.value === "string" &&
          isRuntimeSpecifier(source.value)
        ) {
          context.report({
            node: source,
            message: runtimeReachMessage(source.value),
          });
        }
      };
      return {
        ImportDeclaration(node) {
          checkSource(node.source);
        },
        ExportNamedDeclaration(node) {
          checkSource(node.source);
        },
        ExportAllDeclaration(node) {
          checkSource(node.source);
        },
        ImportExpression(node) {
          const spec = runtimeImportSpecifier(node.source);
          if (spec !== null) {
            context.report({ node, message: runtimeReachMessage(spec) });
          }
        },
        MemberExpression(node) {
          if (!node.computed) {
            if (
              node.property.type === "Identifier" &&
              properties.has(node.property.name)
            ) {
              context.report({
                node: node.property,
                message: runtimeReachMessage(`.${node.property.name}`),
              });
            }
            return;
          }
          const key = staticStringOf(node.property);
          if (key !== null && properties.has(key)) {
            context.report({
              node,
              message: runtimeReachMessage(`[${JSON.stringify(key)}]`),
            });
          }
        },
        Identifier(node) {
          if (!properties.has(node.name)) return;
          const parent = node.parent;
          if (
            (parent?.type === "MemberExpression" &&
              !parent.computed &&
              parent.property === node) ||
            (parent?.type === "Property" &&
              parent.parent?.type === "ObjectExpression" &&
              !parent.computed &&
              parent.key === node &&
              parent.value !== node) ||
            ((parent?.type === "MethodDefinition" ||
              parent?.type === "PropertyDefinition") &&
              !parent.computed &&
              parent.key === node) ||
            parent?.type === "ExportSpecifier" ||
            parent?.type === "ImportSpecifier" ||
            (parent?.type === "VariableDeclarator" && parent.id === node) ||
            (parent?.type === "FunctionDeclaration" && parent.id === node) ||
            (parent?.type === "FunctionExpression" && parent.id === node) ||
            (parent?.type === "ClassDeclaration" && parent.id === node) ||
            (parent?.type === "ClassExpression" && parent.id === node)
          ) {
            return;
          }
          if (
            parent?.type === "Property" &&
            parent.parent?.type === "ObjectPattern" &&
            !parent.computed
          ) {
            if (parent.key === node) {
              context.report({
                node,
                message: runtimeReachMessage(`.${node.name}`),
              });
            }
            return;
          }
          if (resolveVariable(node.name, node, sourceCode)) return;
          context.report({ node, message: runtimeReachMessage(node.name) });
        },
        Literal(node) {
          if (typeof node.value === "string" && events.has(node.value)) {
            context.report({
              node,
              message: runtimeReachMessage(JSON.stringify(node.value)),
            });
          }
        },
        TemplateLiteral(node) {
          if (node.expressions.length !== 0) return;
          const text = node.quasis[0]?.value.cooked ?? node.quasis[0]?.value.raw ?? "";
          if (events.has(text)) {
            context.report({
              node,
              message: runtimeReachMessage(JSON.stringify(text)),
            });
          }
        },
      };
    }

    const { visitorKeys } = sourceCode;
    const bound = new Map();
    const scripts = [];

    return {
      VariableDeclarator({ id, init }) {
        if (id.type !== "Identifier" || init === null) return;
        const values = bound.get(id.name);
        if (values) values.push(init);
        else bound.set(id.name, [init]);
      },
      CallExpression({ callee, arguments: [script] }) {
        const target = unwrap(callee);
        if (
          script !== undefined &&
          target?.type === "MemberExpression" &&
          !target.computed &&
          PAGE_SCRIPT_CALLS.has(target.property.name)
        ) {
          scripts.push(script);
        }
      },
      Property({ key, value }) {
        const name =
          key.type === "Literal"
            ? String(key.value)
            : key.type === "TemplateLiteral"
              ? key.quasis.at(-1).value.raw
              : "";
        if (MODULE_FILE_RE.test(name)) scripts.push(value);
      },
      "Program:exit"() {
        if (scripts.length === 0) return;
        const { regex: reach } = getRuntimeReach();
        const seen = new Set();
        const read = (node) => {
          if (!node || seen.has(node)) return;
          seen.add(node);
          switch (node.type) {
            case "ArrowFunctionExpression":
            case "FunctionExpression":
              return;
            case "Identifier":
              for (const value of bound.get(node.name) ?? []) read(value);
              return;
            case "Literal":
            case "TemplateLiteral": {
              const text =
                node.type === "Literal"
                  ? typeof node.value === "string"
                    ? node.value
                    : ""
                  : node.quasis
                      .map(({ value }) => value.cooked ?? value.raw)
                      .join("\0");
              const names = Array.from(text.matchAll(reach), ([name]) => name);
              for (const name of new Set(names)) {
                context.report({ node, message: runtimeReachMessage(name) });
              }
            }
          }
          for (const key of visitorKeys[node.type] ?? []) {
            if (
              !node.computed &&
              ((node.type === "Property" && key === "key") ||
                (node.type === "MemberExpression" && key === "property"))
            ) {
              continue;
            }
            for (const child of [node[key]].flat()) read(child);
          }
        };
        for (const script of scripts) read(script);
      },
    };
  },
};

// --- 14. architecture/quoted-commands ---

const UNQUOTED = "\0";
// A code span that opens with a program's name, or a whole string that opens with one of
// Leaf's commands, with an unquoted value in it. `leaf ${name}` only names a command.
const UNQUOTED_COMMAND =
  /(?:`(?!leaf \0)[a-z][\w.-]* |^leaf (?:data|delivery|file|hook|package|page|server|session|task|thread|wait) )[^`\0]*\0/u;

/** Whether `node` is a call to `shellQuote`, or to Bun's `$.escape` in a package's script,
 *  which can't import Leaf's. */
const quotesForShell = (node) =>
  node.type === "CallExpression" &&
  (node.callee.name === "shellQuote" ||
    (node.callee.object?.name === "$" && node.callee.property.name === "escape"));

/** The text a string expression writes, with `UNQUOTED` for each value put into it that
 *  isn't quoted for the shell. */
const writtenText = (node) => {
  const expression = unwrap(node);
  if (quotesForShell(expression)) return "";
  if (expression.type === "ConditionalExpression") {
    const texts = [expression.consequent, expression.alternate].map(writtenText);
    return texts.find((text) => text.includes(UNQUOTED)) ?? texts[0];
  }
  if (expression.type === "Literal") return String(expression.value);
  if (expression.type === "BinaryExpression" && expression.operator === "+")
    return writtenText(expression.left) + writtenText(expression.right);
  if (expression.type === "TemplateLiteral")
    return expression.quasis
      .map(({ value }, at) => {
        const inserted = expression.expressions[at];
        return value.cooked + (inserted ? writtenText(inserted) : "");
      })
      .join("");
  return UNQUOTED;
};

const quotedCommandsRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const check = (node) => {
      if (node.parent.type === "BinaryExpression" && node.parent.operator === "+")
        return;
      if (UNQUOTED_COMMAND.test(writtenText(node)))
        context.report({
          node,
          message:
            "Quote each value in a command Leaf gives somebody to run with `shellQuote`.",
        });
    };
    return { TemplateLiteral: check, BinaryExpression: check };
  },
};

export const extraArchitectureRules = {
  "press-role": pressRoleRule,
  "kernel-selector-boundaries": kernelSelectorBoundariesJsRule,
  "motion-plays": motionPlaysRule,
  "no-ts-suppression": noTsSuppressionRule,
  "no-unsafe-cast": noUnsafeCastRule,
  "effect-component-hardening": effectComponentHardeningRule,
  "effect-purity": effectPurityRule,
  "no-get-animations-mutation": noGetAnimationsMutationRule,
  "no-sleep-assertions": noSleepAssertionsRule,
  "no-literal-timeouts": noLiteralTimeoutsRule,
  "no-untyped-runtime-reach": noUntypedRuntimeReachRule,
  "quoted-commands": quotedCommandsRule,
};
