/**
 * Count remaining imperative bridges and Effect UI anti-idioms in browser runtime and
 * widget TypeScript (`notes/effect-ui-transition.md`), and refuse a total past the base
 * revision's.
 *
 * Each entry identifies a class, module path, and top-level declaration with its site
 * count across `browser/**\/*.ts` and `packages/*\/widgets/**\/*.ts`.
 *
 * Imperative bridges:
 * - `chrome-root`: `mountChrome(...)`, a separate Effect UI root mounted by an imperative
 *   owner.
 * - `stage`: a claim on the page's presentation (`attachApplicationPresentation`).
 * - `bus`: an internal `Event` or `CustomEvent` under an `lf-` name outside `OPEN_EVENTS`.
 * - `hand-runtime`: an Effect launched imperatively via `Effect.run*`,
 *   `Scope.makeUnsafe`, or `ManagedRuntime`.
 * - `atom-pump`: `subscribe` on an imperative atom registry or `applicationState`
 *   selection outside an Effect owner (`Html.component`, `Component.*`, `Mount.*`,
 *   `Command.*`, `Subscription.*`, `Layer.*`, `*.toLayer`). A registry yielded from
 *   `AtomRegistry.AtomRegistry` inside an `Effect` is excluded.
 * - `atom-read`: `readAtom`, `.get` on an imperative atom registry, a `.peek()` call,
 *   or a reference to a name bound to such a `peek` itself (`readApplication`), anywhere
 *   outside `Mount.make`. A registry yielded from `AtomRegistry.AtomRegistry` inside an
 *   `Effect` is excluded.
 * - `service-lookup`: `documentCapability(...)` or legacy `getService(...)` (or
 *   another value reference to either, including import aliases), fetching a capability
 *   from the document's synchronous boundary instead of yielding it in Effect.
 * - `draw-wait`: a wait or hold around a draw or presentation pass (`afterDraw`,
 *   `.committed()`, `when*Presented`, `holdFocus`, `keepAcross`, `holdRendering`,
 *   `askWidget(..., null)`).
 *
 * Effect UI anti-idioms:
 * - `ref-escape`: `strictRef` or `elementRef`, smuggling live DOM handles
 *   or callbacks through Schema-checked component/Mount data.
 * - `headless-mount`: `Mount.make` or `Mount.makeStream` whose callback ignores the
 *   element it stands on (a lifecycle parked on an unrelated sibling node instead of a
 *   `Layer.effect` host service).
 * - `module-state`: a top-level `let` in a module or in a classic script's IIFE.
 * - `module-read`: a read of such a `let` in its own file, anywhere outside `Mount.make`.
 *
 * Parses each module once with the Babel TypeScript parser (`@babel/eslint-parser`) and
 * ESLint scope analysis so calls under import aliases resolve to their imported names.
 * Without `--check`, prints the current table; `--check` compares the total of every class
 * with that at `EFFECT_CENSUS_BASE` (or the merge base with `origin/main`) and prints what
 * each class gained and lost, with no committed inventory file. A class may grow where the
 * others fall by as much, the maintainer's choice: moving state from variables into atoms
 * turns `module-state` and `module-read` sites into fewer `atom-read` ones.
 */
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import parser from "@babel/eslint-parser";
import { Config, Console, Effect, FileSystem } from "effect";
import { Command, Flag } from "effect/cli";
import type { Scope } from "eslint";
import { asUserError, tryAsync, userError } from "../lib/cli.ts";
import { toPosix } from "../lib/paths.ts";
import { mergeBase, runCheckedBytes } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const options = {
  requireConfigFile: false,
  sourceType: "module",
  ecmaVersion: 2024,
  babelOptions: {
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript"] },
  },
} as const;
const visitorKeys = parser.parseForESLint("", { ...options, filePath: "empty.ts" })
  .visitorKeys as Record<string, ReadonlyArray<string>>;

// A Babel node, read by the fields its `type` has.
interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  parent: Node;
  readonly [field: string]: any;
}
type Visit = (node: Node, above: ReadonlyArray<Node>) => void;
/** A constant's text, or the import it arrives through. */
type Constant = string | { readonly file: string; readonly name: string };
/** What the census keeps of a module. A site is its `class, file, declaration`. */
interface Scan {
  readonly source: string;
  readonly sites: ReadonlyArray<string>;
  /** Names bound to a state's `peek` method itself, such as `readApplication =
   * applicationState.peek`, whose every reference reads the state as a `peek()` does. */
  readonly peeks: ReadonlyArray<string>;
  /** Each name read where an `atom-read` counts, for the names other modules bind. */
  readonly reads: ReadonlyArray<readonly [name: string, site: string]>;
  readonly events: ReadonlyArray<readonly [name: Constant, site: string]>;
  readonly constants: ReadonlyMap<string, Constant>;
}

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
const REF_ESCAPES = new Set(["strictRef", "elementRef"]);
const MOUNTS = /^Mount\.make(Stream)?$/;
const REGISTRY = /^(documentRuntime|documentRuntimeFor\(.*\))\.registry$/s;
const SELECTIONS = /^(applicationState\.select|selectPart)$/;
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression"]);

const children = function* (node: Node): Generator<Node> {
  for (const key of visitorKeys[node.type] ?? []) {
    const child = node[key];
    if (Array.isArray(child)) yield* child.filter(Boolean);
    else if (child) yield child;
  }
};
const walk = (node: Node, visit: Visit, above: ReadonlyArray<Node> = []): void => {
  visit(node, above);
  const inner = [...above, node];
  for (const child of children(node)) walk(child, visit, inner);
};

function bindings(pattern: Node | null | undefined): Array<Node> {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern];
    case "ObjectPattern":
      return pattern.properties.flatMap((property: Node) =>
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
const names = (pattern: Node | null | undefined): Array<string> =>
  bindings(pattern).map((identifier) => identifier.name);

function runsBody(statement: Node): Node | null {
  const call = statement.type === "ExpressionStatement" ? statement.expression : null;
  return call?.type === "CallExpression" &&
    FUNCTIONS.has(call.callee.type) &&
    call.callee.body.type === "BlockStatement"
    ? call.callee
    : null;
}
const bodyFunctions = (program: Node): Array<Node> =>
  program["body"].map(runsBody).filter(Boolean);
const topLevel = (program: Node): Array<Node> =>
  program["body"].flatMap(
    (statement: Node) => runsBody(statement)?.body.body ?? [statement],
  );

function declaration(statement: Node, node: Node): string {
  const declared = statement.declaration ?? statement;
  if (declared.id?.name) return declared.id.name;
  if (declared.type === "VariableDeclaration") {
    const holder = declared.declarations.find(
      ({ start, end }: Node) => start <= node.start && node.end <= end,
    );
    return names(holder?.id).join(",") || "<module>";
  }
  return statement.type === "ExportDefaultDeclaration" ? "default" : "<module>";
}

/** Reads one module alone, so its syntax tree is freed before the next is parsed. */
const scan = (file: string, source: string): Scan => {
  const { ast: program, scopeManager } = parser.parseForESLint(source, {
    ...options,
    filePath: file,
  }) as unknown as { ast: Node; scopeManager: Scope.ScopeManager };
  const sites: Array<string> = [];
  const peeks: Array<string> = [];
  const reads: Array<readonly [string, string]> = [];
  const events: Array<readonly [Constant, string]> = [];
  const constants = new Map<string, Constant>();

  walk(program, (node, above) => {
    if (above.length > 0) node.parent = above.at(-1)!;
    if (
      node.type === "VariableDeclarator" &&
      node.id.type === "Identifier" &&
      node.init?.type === "MemberExpression" &&
      !node.init.computed &&
      node.init.property.type === "Identifier" &&
      node.init.property.name === "peek"
    )
      peeks.push(node.id.name);
  });

  const constant = (node: Node | null | undefined): Constant | undefined =>
    node?.type === "Literal" && typeof node.value === "string"
      ? node.value
      : node?.type === "TemplateLiteral" && !node.expressions.length
        ? node.quasis[0].value.cooked
        : node?.type === "Identifier"
          ? constants.get(node.name)
          : undefined;
  for (const statement of topLevel(program)) {
    const declared = statement.declaration ?? statement;
    if (declared.type === "VariableDeclaration" && declared.kind === "const")
      for (const { id, init } of declared.declarations) {
        const value = constant(init);
        if (id.name && value !== undefined) constants.set(id.name, value);
      }
    if (statement.type === "ImportDeclaration") {
      const from = statement.source.value.replace(/^\/runtime\//, "/browser/runtime/");
      const module = (
        from.startsWith("/")
          ? from.slice(1)
          : path.posix.join(path.posix.dirname(file), from)
      ).replace(/\.js$/, ".ts");
      for (const { local, imported } of statement.specifiers)
        if (imported) constants.set(local.name, { file: module, name: imported.name });
    }
  }

  const text = (node: Node): string => source.slice(node.start, node.end);
  const tops = new Set([program, ...bodyFunctions(program).map((fn) => fn["body"])]);
  const site = (kind: string, node: Node): string => {
    let statement = node;
    while (!tops.has(statement.parent)) statement = statement.parent;
    return [kind, file, declaration(statement, node)].join("\t");
  };
  const add = (kind: string, node: Node): void => {
    sites.push(site(kind, node));
  };

  const references = new WeakMap<object, Scope.Reference>(
    scopeManager.scopes.flatMap((scope) =>
      scope.references.map((ref) => [ref.identifier, ref] as const),
    ),
  );
  const referenceOf = (identifier: Node) => references.get(identifier);
  const moduleScope = scopeManager.acquire(program as never, true)!;

  const nameOf = (identifier: Node): string => {
    const resolved = referenceOf(identifier)?.resolved;
    const def = resolved?.defs[0];
    if (def?.type === "ImportBinding" && def.node.type === "ImportSpecifier") {
      const { imported } = def.node;
      return imported.type === "Identifier" ? imported.name : String(imported.value);
    }
    const outer = moduleScope.set.get(identifier.name);
    return resolved && resolved !== outer && outer?.defs[0]?.type === "ImportBinding"
      ? `local ${identifier.name}`
      : identifier.name;
  };
  const canonical = (node: Node): string =>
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
  const inside = (above: ReadonlyArray<Node>, pattern: RegExp): boolean =>
    above.some(
      (node) => node.type === "CallExpression" && pattern.test(canonical(node.callee)),
    );

  const isSelection = (node: Node): boolean =>
    node.type === "CallExpression" && SELECTIONS.test(canonical(node.callee));
  // Registries taken from imperative runtime singletons or selections. A registry
  // obtained from `yield* AtomRegistry.AtomRegistry` only exists inside an Effect
  // (such as a named helper passed to `Layer.effect`), so it is excluded here.
  const isRegistrySource = (node: Node): boolean =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "CallExpression" && canonical(node.callee) === "AtomRegistry.make");

  const registries = new Set<unknown>();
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
  const isRegistry = (node: Node): boolean =>
    REGISTRY.test(canonical(node)) ||
    isSelection(node) ||
    (node.type === "Identifier" &&
      !!referenceOf(node)?.resolved?.identifiers.some((id) => registries.has(id)));

  // Whether a Mount callback ignores the element it stands on (no parameter or unused
  // first identifier parameter): a Mount parked on an unrelated node for its lifecycle.
  const ignoresMountElement = (cb: Node | undefined): boolean => {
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
    const fnScope = scopeManager.acquire(cb as never, true);
    const variable = fnScope?.variables.find((v) => v.name === firstId.name);
    return !variable?.references.some((ref) => !ref.init);
  };

  const lets = new Set<unknown>();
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
      if (refName === "getService" || refName === "documentCapability")
        add("service-lookup", node);
      else if (!inside(above, MOUNT_MAKE))
        reads.push([refName, site("atom-read", node)]);
      return;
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
          ? constant(node.arguments[0])
          : undefined;
      if (name !== undefined) events.push([name, site("bus", node)]);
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
  return { source, sites, peeks, reads, events, constants };
};

// Each module's latest scan, which `--check` reuses for the modules its two trees share.
const scanned = new Map<string, Scan>();

/** Counts sites under `root` by `class, file, declaration`, joined by tabs and sorted. */
export const census = (root: string): ReadonlyMap<string, number> => {
  const modules = new Map<string, Scan>();
  for (const name of globSync(["browser/**/*.ts", "packages/*/widgets/**/*.ts"], {
    cwd: root,
  })) {
    const file = toPosix(name);
    if (file.endsWith(".d.ts")) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    const known = scanned.get(file);
    const module = known?.source === source ? known : scan(file, source);
    scanned.set(file, module);
    modules.set(file, module);
  }

  const text = (constant: Constant | undefined): string | undefined =>
    typeof constant === "object"
      ? text(modules.get(constant.file)?.constants.get(constant.name))
      : constant;
  const peeks = new Set([...modules.values()].flatMap((module) => module.peeks));
  const counts = new Map<string, number>();
  const count = (site: string): void => {
    counts.set(site, (counts.get(site) ?? 0) + 1);
  };
  for (const { sites, reads, events } of modules.values()) {
    sites.forEach(count);
    for (const [name, site] of reads)
      if (name === "readAtom" || peeks.has(name)) count(site);
    for (const [name, site] of events) {
      const event = text(name);
      if (event?.startsWith("lf-") && !OPEN_EVENTS.has(event)) count(site);
    }
  }
  return new Map([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
};

/** The census of `revision`'s modules, by this tree's scanner. */
const censusAt = (root: string, revision: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const tree = yield* files
        .makeTempDirectoryScoped({ prefix: "leaf-effect-census-" })
        .pipe(Effect.mapError(asUserError));
      const archive = yield* runCheckedBytes(
        "git",
        ["-C", root, "archive", revision, "--", "*.ts"],
        { cwd: root },
      );
      yield* tryAsync(() => new Bun.Archive(archive).extract(tree));
      return census(tree);
    }),
  );

const signed = (n: number): string => (n < 0 ? `${n}` : `+${n}`);
const total = (counts: ReadonlyMap<string, number>): number =>
  [...counts.values()].reduce((sum, n) => sum + n, 0);

/** Each class's net change, with every declaration that gained sites. */
const changes = (
  baseline: ReadonlyMap<string, number>,
  current: ReadonlyMap<string, number>,
): string => {
  const net = new Map<string, number>();
  const grown = new Map<string, string>();
  for (const entry of [...new Set([...baseline.keys(), ...current.keys()])].sort()) {
    const more = (current.get(entry) ?? 0) - (baseline.get(entry) ?? 0);
    const [kind = "", ...where] = entry.split("\t");
    net.set(kind, (net.get(kind) ?? 0) + more);
    if (more > 0)
      grown.set(kind, `${grown.get(kind) ?? ""}    ${where.join("\t")}\t+${more}\n`);
  }
  return [...net]
    .filter(([kind, n]) => n !== 0 || grown.has(kind))
    .map(([kind, n]) => `  ${kind}: ${signed(n)}\n${grown.get(kind) ?? ""}`)
    .join("");
};

/** Compare `root`'s current census with `revision`, returning its diff or failing on growth. */
export const checkEffectCensus = (root: string, revision: string) =>
  Effect.gen(function* () {
    const current = census(root);
    const baseline = yield* censusAt(root, revision).pipe(
      Effect.mapError((cause) =>
        userError(
          `No modules at EFFECT_CENSUS_BASE ${revision}: ${cause.message}`,
          cause,
        ),
      ),
    );
    const changed = changes(baseline, current);
    const more = total(current) - total(baseline);
    if (more > 0)
      return yield* userError(
        "The total of imperative bridges and Effect UI anti-idioms cannot grow, and " +
          `this change adds ${more}:\n\n${changed}\n` +
          "Fix an unported surface in its existing owner without adding a new " +
          "bridge. New work goes in an Effect UI view or a `Layer.effect` host " +
          "service, keeps its state there, and yields its services and " +
          "`AtomRegistry.AtomRegistry` instead of calling `documentCapability`, `readAtom` " +
          'or `.peek()` (`browser/AGENTS.md`, "Renderers").',
      );
    return changed ? `Total: ${signed(more)}\n${changed.trimEnd()}` : "";
  });

export default Command.make(
  "effect-census",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withDescription(
        "Refuse a change that raises the total of all sites past EFFECT_CENSUS_BASE.",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ check }) {
    if (!check) {
      const rows = [...census(REPO_ROOT)].map(([entry, n]) => `${entry}\t${n}`);
      return yield* Console.log(
        ["class\tfile\tdeclaration\tsites", ...rows].join("\n"),
      );
    }
    const base = yield* Config.String("EFFECT_CENSUS_BASE").pipe(
      Config.withDefault(""),
    );
    const report = yield* checkEffectCensus(REPO_ROOT, base || (yield* mergeBase()));
    if (report) yield* Console.log(report);
  }),
).pipe(
  Command.withDescription(
    "Print remaining imperative bridges and anti-idioms, or refuse growth past base.",
  ),
);
