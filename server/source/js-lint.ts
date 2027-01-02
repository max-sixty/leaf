/**
 * Canonical pure-JS JavaScript convention linter shared by `leaf package check`
 * and repository checks.
 *
 * Parses each module once with `acorn` (reusing `server/source/scripts.ts`),
 * walks the ESTree iteratively (stack-safe on deeply nested expressions), and
 * tracks binding patterns cleanly so destructured bindings are never misread as
 * global references.
 *
 * Pure TypeScript functions: zero Effect, zero `node:*`.
 */
import { buildLineIndex } from "./css";
import { astChildren, type AstNode, isAstNode, parseProgramResult } from "./scripts";
import type { SourceFinding } from "../platform/refusals";

const VENDOR_IMPORT_RE = /(?:^|\/)vendor\/[^/]+\.js$/;
const RENDERING_GLOBALS: ReadonlySet<string> = new Set([
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "ResizeObserver",
]);
const STORAGE_GLOBALS: ReadonlySet<string> = new Set([
  "localStorage",
  "sessionStorage",
  "indexedDB",
]);
const KEY_EVENTS: ReadonlySet<string> = new Set(["keydown", "keyup", "keypress"]);
const FOCUS_EVENTS: ReadonlySet<string> = new Set([
  "focus",
  "blur",
  "focusin",
  "focusout",
]);
const BUBBLING_FOCUS_EVENTS: ReadonlySet<string> = new Set(["focusin", "focusout"]);
const PAGE_TARGETS: Readonly<Record<string, "document" | "window">> = {
  document: "document",
  "document.body": "document",
  "document.documentElement": "document",
  window: "window",
  globalThis: "window",
};
const GLOBAL_PREFIX_RE = /^(?:window|globalThis)\.(?=.)/;
const OPTIONS_ID_RE = /^opt/;
const VENDOR_REVEAL_IMPORTS: ReadonlySet<string> = new Set([
  "EditorView",
  "HtmlCommand",
]);

const isFunctionNode = (node: AstNode): boolean =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";

const stringValue = (node: unknown): string | undefined => {
  if (!isAstNode(node)) return undefined;
  if (node.type === "Literal" && typeof node["value"] === "string") {
    return node["value"];
  }
  if (node.type === "TemplateLiteral") {
    const expressions = node["expressions"];
    const quasis = node["quasis"];
    if (
      Array.isArray(expressions) &&
      expressions.length === 0 &&
      Array.isArray(quasis) &&
      quasis.length === 1 &&
      isAstNode(quasis[0])
    ) {
      const val = quasis[0]["value"] as
        | { readonly cooked?: string | null; readonly raw?: string }
        | undefined;
      return val?.cooked ?? val?.raw;
    }
  }
  return undefined;
};

const unwrapChain = (node: unknown): AstNode | undefined => {
  if (!isAstNode(node)) return undefined;
  return node.type === "ChainExpression" ? unwrapChain(node["expression"]) : node;
};

const memberParts = (
  raw: unknown,
): readonly [objName: string | undefined, propName: string | undefined] => {
  const node = unwrapChain(raw);
  if (node === undefined || node.type !== "MemberExpression") {
    return [undefined, undefined];
  }
  const obj = node["object"];
  const prop = node["property"];
  const objName =
    isAstNode(obj) && obj.type === "Identifier" ? String(obj["name"]) : undefined;
  if (node["computed"] === true) {
    return [objName, stringValue(prop)];
  }
  if (isAstNode(prop) && prop.type === "Identifier") {
    return [objName, String(prop["name"])];
  }
  return [undefined, undefined];
};

const isOptionsLike = (node: unknown): boolean => {
  if (!isAstNode(node)) return false;
  if (node.type === "ObjectExpression" || node.type === "SpreadElement") return true;
  return node.type === "Identifier" && OPTIONS_ID_RE.test(String(node["name"]));
};

/** Whether an object literal names `option`. */
const hasOption = (objNode: AstNode, option: string): boolean => {
  const properties = objNode["properties"];
  if (!Array.isArray(properties)) return false;
  for (const prop of properties) {
    if (!isAstNode(prop) || prop.type !== "Property") continue;
    const key = prop["key"];
    if (prop["computed"] === true) continue;
    if (isAstNode(key) && key.type === "Identifier" && key["name"] === option) {
      return true;
    }
    if (stringValue(key) === option) return true;
  }
  return false;
};

/** Whether an object literal names `behavior`, or may, through a spread. */
const hasBehaviorOption = (objNode: AstNode): boolean => {
  const properties = objNode["properties"];
  return (
    hasOption(objNode, "behavior") ||
    (Array.isArray(properties) &&
      properties.some((prop) => isAstNode(prop) && prop.type === "SpreadElement"))
  );
};

const isCaptureOption = (node: unknown): boolean => {
  if (!isAstNode(node)) return false;
  if (node.type === "Literal" && node["value"] === true) return true;
  if (node.type !== "ObjectExpression") return false;
  const properties = node["properties"];
  if (!Array.isArray(properties)) return false;
  for (const prop of properties) {
    if (!isAstNode(prop) || prop.type !== "Property" || prop["computed"] === true) {
      continue;
    }
    const key = prop["key"];
    const val = prop["value"];
    if (
      isAstNode(key) &&
      key.type === "Identifier" &&
      key["name"] === "capture" &&
      isAstNode(val) &&
      val.type === "Literal" &&
      val["value"] === true
    ) {
      return true;
    }
  }
  return false;
};

const dottedPath = (raw: unknown): string | undefined => {
  const node = unwrapChain(raw);
  if (node === undefined) return undefined;
  if (node.type === "Identifier") return String(node["name"]);
  if (node.type === "MemberExpression" && node["computed"] !== true) {
    const objPath = dottedPath(node["object"]);
    const prop = node["property"];
    if (objPath !== undefined && isAstNode(prop) && prop.type === "Identifier") {
      return `${objPath}.${String(prop["name"])}`;
    }
  }
  return undefined;
};

const pageTarget = (node: unknown): "document" | "window" | undefined => {
  const path = dottedPath(node);
  if (path === undefined) return undefined;
  return PAGE_TARGETS[path.replace(GLOBAL_PREFIX_RE, "")];
};

const pageListener = (
  callee: AstNode | undefined,
  fnIdent: string | undefined,
  args: ReadonlyArray<unknown>,
  declaredLocals: ReadonlySet<string>,
): "document" | "window" | undefined => {
  if (callee !== undefined && callee.type === "MemberExpression") {
    const receiverTarget = pageTarget(callee["object"]);
    if (receiverTarget !== undefined) return receiverTarget;
  }
  if (fnIdent === "addEventListener" && !declaredLocals.has("addEventListener")) {
    return "window";
  }
  for (const arg of args) {
    const argTarget = pageTarget(arg);
    if (argTarget !== undefined) return argTarget;
  }
  return undefined;
};

/** Collect bound identifier names from any ESTree binding pattern iteratively. */
const collectPatternNames = (root: unknown, out: Set<string>): void => {
  const stack: Array<unknown> = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!isAstNode(cur)) continue;
    switch (cur.type) {
      case "Identifier":
        out.add(String(cur["name"]));
        break;
      case "AssignmentPattern":
        stack.push(cur["left"]);
        break;
      case "RestElement":
        stack.push(cur["argument"]);
        break;
      case "ArrayPattern": {
        const elems = cur["elements"];
        if (Array.isArray(elems)) {
          for (const elem of elems) stack.push(elem);
        }
        break;
      }
      case "ObjectPattern": {
        const props = cur["properties"];
        if (Array.isArray(props)) {
          for (const prop of props) {
            if (!isAstNode(prop)) continue;
            stack.push(prop.type === "RestElement" ? prop["argument"] : prop["value"]);
          }
        }
        break;
      }
    }
  }
};

const collectBindings = (
  program: AstNode,
): {
  readonly declaredLocals: ReadonlySet<string>;
  readonly vendorRevealNames: ReadonlySet<string>;
  readonly effectFocusNames: ReadonlySet<string>;
} => {
  const declaredLocals = new Set<string>();
  const vendorRevealNames = new Set<string>();
  const effectFocusNames = new Set<string>();

  const stack: Array<AstNode> = [program];
  while (stack.length > 0) {
    const node = stack.pop()!;
    switch (node.type) {
      case "ImportDeclaration": {
        const source = stringValue(node["source"]);
        const isVendor = source !== undefined && VENDOR_IMPORT_RE.test(source);
        const isLeafRuntime = source === "/runtime/leaf.js";
        const specifiers = node["specifiers"];
        if (Array.isArray(specifiers)) {
          for (const spec of specifiers) {
            if (!isAstNode(spec)) continue;
            const local = spec["local"];
            if (isAstNode(local) && local.type === "Identifier") {
              const localName = String(local["name"]);
              declaredLocals.add(localName);
              if (spec.type === "ImportSpecifier" && (isVendor || isLeafRuntime)) {
                const imported = spec["imported"];
                const importedName =
                  isAstNode(imported) && imported.type === "Identifier"
                    ? String(imported["name"])
                    : stringValue(imported);
                if (
                  isVendor &&
                  importedName !== undefined &&
                  VENDOR_REVEAL_IMPORTS.has(importedName)
                ) {
                  vendorRevealNames.add(localName);
                }
                if (isLeafRuntime && importedName === "Focus") {
                  effectFocusNames.add(localName);
                }
              }
            }
          }
        }
        continue;
      }
      case "VariableDeclarator":
        collectPatternNames(node["id"], declaredLocals);
        break;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        if (node.type === "FunctionDeclaration") {
          collectPatternNames(node["id"], declaredLocals);
        }
        const params = node["params"];
        if (Array.isArray(params)) {
          for (const param of params) collectPatternNames(param, declaredLocals);
        }
        break;
      }
      case "ClassDeclaration":
        collectPatternNames(node["id"], declaredLocals);
        break;
    }

    const children = astChildren(node);
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]![1]);
    }
  }

  return {
    declaredLocals,
    vendorRevealNames,
    effectFocusNames,
  };
};

/**
 * Determine whether `child` at `key` inside `parent` is a non-value position
 * (binding pattern, property name, declaration name, label, import/export name).
 */
const childVisitMode = (
  parent: AstNode,
  key: string,
  parentInPattern: boolean,
): "value" | "pattern" | "skip" => {
  switch (parent.type) {
    case "MemberExpression":
      return key === "property" && parent["computed"] !== true ? "skip" : "value";
    case "MetaProperty":
      return "skip";
    case "Property":
      if (key === "key") return parent["computed"] === true ? "value" : "skip";
      return parentInPattern ? "pattern" : "value";
    case "MethodDefinition":
    case "PropertyDefinition":
      return key === "key" && parent["computed"] !== true ? "skip" : "value";
    case "VariableDeclarator":
      return key === "id" ? "pattern" : "value";
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      if (key === "id") return "skip";
      if (key === "params") return "pattern";
      return "value";
    case "ClassDeclaration":
    case "ClassExpression":
      return key === "id" ? "skip" : "value";
    case "CatchClause":
      return key === "param" ? "pattern" : "value";
    case "AssignmentPattern":
      return key === "left" ? "pattern" : "value";
    case "RestElement":
    case "ArrayPattern":
    case "ObjectPattern":
      return "pattern";
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return key === "label" ? "skip" : "value";
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportSpecifier":
      return "skip";
    default:
      return parentInPattern ? "pattern" : "value";
  }
};

// --- Finding formatting ---

type JsLintCode =
  | "js-syntax"
  | "js-placement"
  | "js-scroll-write"
  | "js-rendering-global"
  | "js-random-uuid"
  | "js-top-level-await"
  | "js-children-spread"
  | "js-checked-attribute"
  | "js-focus-listener"
  | "js-widget-component"
  | "js-widget-state"
  | "js-widget-keyboard";

const formatJsLintText = (
  code: JsLintCode,
  v: Readonly<Record<string, unknown>>,
  isPackage = true,
): string => {
  const file = String(v["file"]);
  const line = String(v["line"]);
  switch (code) {
    case "js-syntax":
      return `${file}:${line}:${String(v["column"])}: JavaScript syntax error: ${String(v["message"])}`;
    case "js-placement": {
      const kind = String(v["kind"]);
      if (kind === "scroll-into-view") {
        return isPackage
          ? `${file}:${line}: reveal with \`scrollIntoView\` from \`/runtime/leaf.js\` or \`HtmlCommand.scrollIntoView\`: native reveal can scroll an enclosing page`
          : `${file}:${line}: reveal with \`scrollIntoView\` from \`readings/landing-scroll.js\` or \`HtmlCommand.scrollIntoView\`: native reveal can scroll an enclosing page`;
      }
      if (kind === "focus-destination-ref") {
        return isPackage
          ? `${file}:${line}: call \`Focus.to(node, cause)\` with its cause rather than passing it as a value`
          : `${file}:${line}: call \`focusDestination(node, cause)\` with its cause rather than passing it as a value`;
      }
      if (kind === "focus-destination-cause") {
        return isPackage
          ? `${file}:${line}: \`Focus.to\` must name its cause: \`"return"\` where focus goes back, such as to an opener, or \`"move"\``
          : `${file}:${line}: \`focusDestination\` must name its cause: \`"return"\` where focus goes back, such as to an opener, or \`"move"\``;
      }
      return isPackage
        ? `${file}:${line}: place focus with \`Focus\` from \`/runtime/leaf.js\` or \`HtmlCommand.focus\`: a plain \`.focus()\` publishes as the user's own move`
        : `${file}:${line}: place focus with \`focusDestination\` from \`dom/focus.js\` or \`HtmlCommand.focus\`: a plain \`.focus()\` publishes as the user's own move`;
    }
    case "js-scroll-write": {
      const kind = String(v["kind"]);
      const name = String(v["name"]);
      if (kind === "assign") {
        return isPackage
          ? `${file}:${line}: reveal with \`scrollIntoView\` (\`/runtime/leaf.js\`) or \`HtmlCommand.scrollIntoView\`, or set an offset with \`scrollTo({top, left, behavior})\` rather than assigning \`${name}\` directly`
          : `${file}:${line}: reveal with \`scrollIntoView\` (\`readings/landing-scroll.js\`) or set an offset with \`scrollTo({top, left, behavior})\` rather than assigning \`${name}\` directly`;
      }
      if (kind === "missing-behavior") {
        return `${file}:${line}: pass an explicit \`behavior\` option to \`${name}()\` (such as \`behavior: "instant"\`) so a page's \`scroll-behavior: smooth\` does not override it`;
      }
      return `${file}:${line}: widgets declaring \`"scrollable": "end"\` follow new entries automatically; omit manual \`${name}()\` scrolling`;
    }
    case "js-rendering-global":
      return `${file}:${line}: use \`nextRender\`, \`nextFrame\`, \`cancelRender\`, or \`sizeObserver\` (\`/runtime/lib/frame-pass.js\`) instead of \`${String(v["name"])}\` so Leaf's settled reading tracks rendering work, or \`nextAnimation\` and \`cancelAnimation\` for motion that plays until the user stops it`;
    case "js-random-uuid":
      return `${file}:${line}: mint ids with ${isPackage ? "a counter or `crypto.getRandomValues`" : "`randomId()` from `base/ids.js`"} rather than \`crypto.randomUUID\`, which a page served over plain HTTP lacks`;
    case "js-top-level-await":
      return `${file}:${line}: avoid top-level \`await\` in browser modules; await inside a function or Effect instead`;
    case "js-children-spread":
      return `${file}:${line}: pass the list as one argument, as in \`.children(head, rows)\`, rather than spreading it, since a long list overruns the browser's limit on arguments; it must be flat, as a list inside it fails the widget`;
    case "js-checked-attribute":
      return `${file}:${line}: draw a tick with \`.checked(ticked)\`: once the user has pressed the box, the \`checked\` attribute no longer changes what it shows, so an undo would leave the tick`;
    case "js-focus-listener":
      return `${file}:${line}: a \`${String(v["event"])}\` listener on the ${String(v["target"])} misses moves inside shadow trees; read where the user is from \`onLocationChange\` (\`/runtime/leaf.js\`), or hear focus on your own elements with the view's \`.on("${String(v["event"])}", …)\``;
    case "js-widget-component":
      return v["kind"] === "lit-class"
        ? `${file}:${line}: write drawing widgets as default-exported Effect UI components rather than \`${String(v["name"])}\``
        : `${file}:${line}: widgets draw in light DOM as default-exported Effect UI components; use \`mountShadowRoot\` when wrapping a library that requires a shadow root`;
    case "js-widget-state":
      return `${file}:${line}: keep persistent user state in Leaf (\`verbs\` + \`RecordAction\`) and tab view state in \`kept\` members rather than \`${String(v["name"])}\`; Leaf has no place for what a failed \`SaveFile\` leaves unsaved, so that may go in \`localStorage\``;
    case "js-widget-keyboard":
      return `${file}:${line}: declare widget shortcuts with \`withKeys\` instead of global \`${String(v["event"])}\` listeners so Leaf's keyboard and its command reference stay unified`;
  }
};

export interface JsLintOptions {
  readonly isPackage?: boolean;
  readonly isBoundEndWidget?: boolean;
  readonly allowFocus?: boolean;
  readonly allowReveal?: boolean;
  readonly allowScrollAssign?: boolean;
  readonly allowRenderingGlobals?: boolean;
  readonly allowPageKeys?: boolean;
  readonly onlyRules?: ReadonlySet<string>;
}

interface WalkFrame {
  readonly node: AstNode;
  readonly parent: AstNode | undefined;
  readonly inFunction: boolean;
  readonly inPattern: boolean;
}

/** Canonical `js-syntax` error finding for an unparsable JavaScript module. */
export const jsSyntaxFinding = (
  file: string,
  line: number,
  column: number,
  message: string,
): SourceFinding => {
  const values = { file, line, column, message };
  return {
    code: "js-syntax",
    severity: "error",
    values,
    text: formatJsLintText("js-syntax", values),
  };
};

/** Run Leaf's canonical JS rules on one module. */
export const lintJs = (
  source: string,
  file: string,
  options?: JsLintOptions,
): Array<SourceFinding> => {
  const parsed = parseProgramResult(source);
  if (parsed.error !== undefined) {
    return [
      jsSyntaxFinding(
        file,
        parsed.error.line,
        parsed.error.column,
        parsed.error.message,
      ),
    ];
  }
  const { program } = parsed;

  const {
    allowFocus = false,
    allowPageKeys = false,
    allowRenderingGlobals = false,
    allowReveal = false,
    allowScrollAssign = false,
    isBoundEndWidget = false,
    isPackage = true,
    onlyRules,
  } = options ?? {};
  const locate = buildLineIndex(source);
  const lineOf = (offset: number): number => locate(offset).row;

  const findings: Array<SourceFinding> = [];
  const add = (
    code: JsLintCode,
    line: number,
    values: Record<string, unknown> = {},
  ): void => {
    if (onlyRules !== undefined && !onlyRules.has(code)) return;
    const allValues = { file, line, ...values };
    findings.push({
      code,
      severity: "warning",
      values: allValues,
      text: formatJsLintText(code, allValues, isPackage),
    });
  };

  const { declaredLocals, vendorRevealNames, effectFocusNames } =
    collectBindings(program);

  const stack: Array<WalkFrame> = [
    { node: program, parent: undefined, inFunction: false, inPattern: false },
  ];

  while (stack.length > 0) {
    const { node, parent, inFunction, inPattern } = stack.pop()!;
    const line = lineOf(node.start);

    // --- js-top-level-await ---
    // A module that awaits outside every function, anywhere in a rolldown build,
    // turns off the build's chunk optimization (`mergeCommonChunks`,
    // `avoidRedundantChunkLoads`) for every module in it, since that is how rolldown
    // keeps a waiting module's execution order, and the build says nothing. When
    // `leaf.js` awaited at its top level, every page loaded eleven more kernel chunks
    // before it presented.
    if (
      !inFunction &&
      (node.type === "AwaitExpression" ||
        (node.type === "ForOfStatement" && node["await"] === true) ||
        (node.type === "VariableDeclaration" && node["kind"] === "await using"))
    ) {
      add("js-top-level-await", line);
    }

    // --- js-scroll-write (assignments) ---
    // A script moves a box through the scroll owners (`readings/landing-scroll.js`
    // `scrollIntoView`, bounded `within` the one box that may move; `dom/scrolling.js`
    // `scrollToEnd`/`moveScrollerBy`). A sum written into `scrollTop` or `scrollLeft`
    // hand-rolls a reveal with its own reading of the band and edge; a script that
    // sets an offset outright says so with `scrollTo`, which the runtime hears by
    // its scroll events (`runtime/dom/arrivals.js`).
    if (node.type === "AssignmentExpression") {
      if (!allowScrollAssign) {
        const [, prop] = memberParts(node["left"]);
        if (prop === "scrollTop" || prop === "scrollLeft") {
          add("js-scroll-write", line, { kind: "assign", name: prop });
        }
      }
    } else if (node.type === "MemberExpression") {
      const [objName, propName] = memberParts(node);
      if (
        objName !== undefined &&
        effectFocusNames.has(objName) &&
        propName === "to" &&
        !(
          parent !== undefined &&
          parent.type === "CallExpression" &&
          parent["callee"] === node
        )
      ) {
        add("js-placement", line, { kind: "focus-destination-ref" });
      }
      if (propName === "randomUUID") {
        add("js-random-uuid", line);
      }
      if (
        !allowRenderingGlobals &&
        (objName === "window" || objName === "globalThis") &&
        propName !== undefined &&
        RENDERING_GLOBALS.has(propName)
      ) {
        add("js-rendering-global", line, { name: propName });
      }
      if (isPackage) {
        if (objName === "document" && propName === "cookie") {
          add("js-widget-state", line, { name: "document.cookie" });
        }
        if (
          (objName === "window" || objName === "globalThis") &&
          propName !== undefined &&
          STORAGE_GLOBALS.has(propName)
        ) {
          add("js-widget-state", line, { name: propName });
        }
      }
    } else if (node.type === "Identifier" && !inPattern) {
      const name = String(node["name"]);
      if (
        !allowRenderingGlobals &&
        RENDERING_GLOBALS.has(name) &&
        !declaredLocals.has(name)
      ) {
        add("js-rendering-global", line, { name });
      }
      if (name === "focusDestination") {
        const isDirectCall =
          parent !== undefined &&
          parent.type === "CallExpression" &&
          parent["callee"] === node;
        if (!isDirectCall) {
          add("js-placement", line, { kind: "focus-destination-ref" });
        }
      }
      if (isPackage) {
        if (STORAGE_GLOBALS.has(name) && !declaredLocals.has(name)) {
          add("js-widget-state", line, { name });
        }
        if (name === "LeafElement" || name === "LitElement") {
          add("js-widget-component", line, { kind: "lit-class", name });
        }
      }
    } else if (node.type === "CallExpression") {
      const callee = unwrapChain(node["callee"]);
      const rawArgs = node["arguments"];
      const args: ReadonlyArray<unknown> = Array.isArray(rawArgs) ? rawArgs : [];
      const fnIdent =
        callee !== undefined && callee.type === "Identifier"
          ? String(callee["name"])
          : undefined;
      const [objName, propName] = memberParts(callee);

      // --- js-children-spread ---
      // Effect UI's `.children` takes a list as one argument and flattens one level
      // of arrays; a spread copies the list into call arguments and exceeds the
      // engine's argument limit on long lists.
      if (propName === "children") {
        for (const arg of args) {
          if (isAstNode(arg) && arg.type === "SpreadElement") {
            add("js-children-spread", lineOf(arg.start));
          }
        }
      }

      // --- js-checked-attribute ---
      // HTML's `checked` attribute sets only how a box starts, so a view that draws it
      // from state, or chooses between a box with it and one without, loses an undo.
      const [first] = args;
      if (
        isAstNode(first) &&
        ((propName === "attr" && stringValue(first) === "checked") ||
          (propName === "attrs" && hasOption(first, "checked")))
      ) {
        add("js-checked-attribute", lineOf(first.start));
      }

      // --- js-placement ---
      // Every focus the runtime and packages place says what moved the user there
      // (`focusDestination(node, cause)` in `dom/focus.js`, or `HtmlCommand.focus`),
      // since that call is the only place that knows whether it is a route or a
      // return. A plain `.focus()` publishes as the user's own move. The rule knows
      // the element method by its shape (no arg or an options object), so a method
      // taking a key like `focus(entryKey, cause)` stays allowed, and `window.focus()`,
      // which brings a framed document input and puts the user on no element, too.
      // CodeMirror's `EditorView.scrollIntoView` and Effect UI's
      // `HtmlCommand.scrollIntoView` (resolved from `/vendor/*.js` imports) are not
      // the native DOM method.
      if (propName === "scrollIntoView" || propName === "scrollIntoViewIfNeeded") {
        if (
          !allowReveal &&
          !(
            propName === "scrollIntoView" &&
            objName !== undefined &&
            vendorRevealNames.has(objName)
          )
        ) {
          add("js-placement", line, { kind: "scroll-into-view" });
        }
      } else if (
        fnIdent === "focusDestination" ||
        (objName !== undefined && effectFocusNames.has(objName) && propName === "to")
      ) {
        if (args.length < 2) {
          add("js-placement", line, { kind: "focus-destination-cause" });
        }
      } else if (
        !allowFocus &&
        propName === "focus" &&
        objName !== "window" &&
        (args.length === 0 || (args.length === 1 && isOptionsLike(args[0])))
      ) {
        add("js-placement", line, { kind: "focus" });
      }

      // --- js-scroll-write (calls) ---
      // Every `scrollTo`/`scroll`/`scrollBy` says how it moves the box (`behavior`);
      // left out, the box's own `scroll-behavior` decides, which a page may set to
      // smooth so a writer reading layout right after reads before the glide ends.
      // Widgets declaring `"scrollable": "end"` follow new entries automatically.
      const called = fnIdent ?? propName;
      if (called === "scrollTo" || called === "scroll" || called === "scrollBy") {
        const firstArg = args[0];
        const unsaid =
          args.length === 2 ||
          (args.length >= 1 &&
            isAstNode(firstArg) &&
            firstArg.type === "ObjectExpression" &&
            !hasBehaviorOption(firstArg));
        if (unsaid) {
          add("js-scroll-write", line, { kind: "missing-behavior", name: called });
        }
      }
      if (
        isBoundEndWidget &&
        (called === "scrollTo" || called === "scrollBy" || called === "scrollIntoView")
      ) {
        add("js-scroll-write", line, { kind: "bound-end", name: called });
      }

      // --- js-focus-listener, js-widget-keyboard ---
      // A listener on the whole page that hears an element's focus (`focusin` and
      // `focusout` in either phase, `focus` and `blur` in capture) reads where the
      // user is, which `dom/focus.js` owns; its header says why. The window's own
      // `focus` and `blur`, in the bubble phase, say whether the window has focus.
      // A widget's keys go through `withKeys` rather than a page-wide `keydown`.
      const target =
        args.length > 0
          ? pageListener(callee, fnIdent, args, declaredLocals)
          : undefined;
      if (target !== undefined) {
        const events: Array<string> = [];
        let capturing = false;
        for (const arg of args) {
          const str = stringValue(arg);
          if (str !== undefined) events.push(str);
          if (isCaptureOption(arg)) capturing = true;
        }
        const focusEvent = events.find(
          (ev) => BUBBLING_FOCUS_EVENTS.has(ev) || (FOCUS_EVENTS.has(ev) && capturing),
        );
        if (focusEvent !== undefined) {
          add("js-focus-listener", line, { event: focusEvent, target });
        }
        const keyEvent = events.find((ev) => KEY_EVENTS.has(ev));
        if (isPackage && !allowPageKeys && keyEvent !== undefined) {
          add("js-widget-keyboard", line, { event: keyEvent });
        }
      }

      // js-widget-component (`attachShadow`)
      if (isPackage && propName === "attachShadow") {
        add("js-widget-component", line, {
          kind: "attach-shadow",
          name: "attachShadow",
        });
      }
    }

    // Push children in reverse document order for iterative pre-order traversal.
    const nextInFunction = inFunction || isFunctionNode(node);
    const children = astChildren(node);
    for (let i = children.length - 1; i >= 0; i--) {
      const [key, child] = children[i]!;
      const mode = childVisitMode(node, key, inPattern);
      if (mode === "skip") continue;
      stack.push({
        node: child,
        parent: node,
        inFunction: nextInFunction,
        inPattern: mode === "pattern",
      });
    }
  }

  return findings;
};
