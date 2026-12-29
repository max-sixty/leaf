/**
 * Shared fixture builders and assertion helpers for registry and recorded-state
 * contract tests.
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import { Effect, Equal, Layer, Path, Result } from "effect";
import browserJson from "../../browser/registry.json";
import defaultJson from "../../packages/default/registry.json";
import workJson from "../../tests/fixtures/packages/work/registry.json";
import { FileLock } from "../platform/file-lock";
import {
  writeFile as writeAbsoluteFile,
  writeFiles,
  writeJsonFile,
} from "../platform/fs-test-helpers";
import type { SourceFinding } from "../platform/refusals";
import { EVENTS_FILE } from "../storage/files";
import { LAYER_FILE } from "./layer";
import {
  type ComposedRegistry,
  composeRegistry,
  formatFindingsRefusal,
  isElementName,
  KERNEL_PROTOCOL,
  type RegistryFinding,
  type RegistryObject,
  validateRegistry,
} from "./registry";
import { RevisionCache } from "./revisions";

export type Obj = RegistryObject;
export const DEL = Symbol("del");
export const STR = { type: "string" } as const;
export const CLOSED = { type: "object", additionalProperties: false } as const;

export const LAYERS: ReadonlyArray<Obj> = [
  browserJson as Obj,
  defaultJson as Obj,
  workJson as Obj,
];
export const WIDGETS: ReadonlyArray<string> = LAYERS.flatMap((l) =>
  Object.keys(l)
    .filter(isElementName)
    .map((t) => `widgets/${t}.js`),
);
export const TestLayer = FileLock.layer.pipe(
  Layer.provideMerge(RevisionCache.layer),
  Layer.provideMerge(BunServices.layer),
);

const DEFAULT_HTML =
  '<!doctype html><html><head><title>Page</title></head><body><main><section id="s1"><p>Words.</p></section></main></body></html>';

export const patch = (root: Obj, ops: Record<string, unknown>) => {
  for (const [p, v] of Object.entries(ops)) {
    const ks = p.split(".");
    const leaf = ks.pop()!;
    const target = ks.reduce<Obj>((c, k) => c[k] as Obj, root);
    if (v === DEL) delete target[leaf];
    else target[leaf] = v;
  }
};

export const ok = <T>(res: Result.Result<T, ReadonlyArray<RegistryFinding>>): T => {
  if (Result.isFailure(res)) assert.fail(formatFindingsRefusal(res.failure));
  return res.success;
};

export const refused = (
  res: Result.Result<unknown, ReadonlyArray<RegistryFinding>>,
) => {
  if (Result.isSuccess(res)) assert.fail("Expected registry refusal");
  return res.failure;
};

export const findFinding = (
  findings: ReadonlyArray<RegistryFinding>,
  code: string,
  tag?: string,
  values?: Obj,
) =>
  findings.find(
    (f) =>
      f.code === code &&
      (tag === undefined || f.at === `<${tag}>`) &&
      Object.entries(values ?? {}).every(([k, v]) => {
        const actual = (f.values as Obj)[k];
        return Array.isArray(v) && Array.isArray(actual)
          ? Equal.equals([...actual].sort(), [...v].sort())
          : Equal.equals(actual, v);
      }),
  );

export const composeBase = (
  pageDeclarations?: Obj,
  extra: ReadonlyArray<string> = [],
) =>
  ok(
    composeRegistry({
      layerDeclarations: LAYERS,
      ...(pageDeclarations !== undefined ? { pageDeclarations } : {}),
      packageNames: [],
      widgetPaths: [...WIDGETS, ...extra],
      source: "test registry",
    }),
  ).registry;

export const mutateRegistry = (fn: ((r: Obj) => unknown) | Record<string, unknown>) => {
  const r = structuredClone(composeBase()) as Obj;
  if (typeof fn === "function") fn(r);
  else patch(r, fn);
  return validateRegistry(r, "test registry");
};

export const refuseRegistry = (
  fn: ((r: Obj) => unknown) | Record<string, unknown>,
  code: string,
  tag?: string,
  values?: Obj,
) => {
  const findings = refused(mutateRegistry(fn));
  const hit = findFinding(findings, code, tag, values);
  assert.isDefined(hit, `${code}: ${formatFindingsRefusal(findings)}`);
  return hit!;
};

export const stateful = (tag = "lf-local"): Obj => ({
  description: `Test ${tag}.`,
  verbatim: true,
  attributes: { properties: { value: STR } },
  verbs: { first: { record: { kind: "value", attr: "value" } } },
});

const DEFAULT_WIDGETS: ReadonlyArray<string> = [
  "widgets/lf-suggestion.js",
  ...Object.keys(defaultJson)
    .filter(isElementName)
    .map((t) => `widgets/${t}.js`),
];

export const composeDefaultRegistryResult = (
  extra: ReadonlyArray<Obj> = [],
  extraWidgets: ReadonlyArray<string> = [],
  source = "test-layer",
  pageDeclarations?: Obj,
) =>
  composeRegistry({
    layerDeclarations: [browserJson as Obj, defaultJson as Obj, ...extra],
    ...(pageDeclarations !== undefined ? { pageDeclarations } : {}),
    packageNames: ["default"],
    widgetPaths: [...DEFAULT_WIDGETS, ...extraWidgets],
    source,
  });

export const composeDefaultLayer = (
  extra: ReadonlyArray<Obj> = [],
  extraWidgets: ReadonlyArray<string> = [],
  pageDeclarations?: Obj,
): ComposedRegistry => {
  const res = composeDefaultRegistryResult(
    extra,
    extraWidgets,
    "test-layer",
    pageDeclarations,
  );
  if (Result.isFailure(res)) {
    throw new Error(res.failure.map((f) => f.text).join("; "));
  }
  return res.success.registry as unknown as ComposedRegistry;
};

/** Drop the `registry` origin field from a finding so package and page findings compare equal. */
export const stripRegistryOrigin = (
  finding: Pick<SourceFinding | RegistryFinding, "code" | "severity" | "at" | "values">,
): Record<string, unknown> => {
  const values = finding.values as Record<string, unknown> | undefined;
  const rest: Record<string, unknown> = {};
  if (values !== undefined) {
    for (const [k, v] of Object.entries(values)) {
      if (k !== "registry") rest[k] = v;
    }
  }
  return {
    code: finding.code,
    severity: finding.severity,
    ...(finding.at !== undefined ? { at: finding.at } : {}),
    ...(Object.keys(rest).length > 0 ? { values: rest } : {}),
  };
};

export const elementDecl = (tag: string, upgrade = false): Record<string, any> => {
  const n = tag.replace(/^lf-/, "");
  return {
    description: `Block for ${n}.`,
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    ...(upgrade ? { verbatim: true } : {}),
    example: `<${tag} id="${n}"><p>Example block.</p></${tag}>`,
    content: "markup",
  };
};

export const writeFile = (dir: string, rel: string, body: string) =>
  Path.Path.use((p) => writeAbsoluteFile(p.join(dir, rel), body));

export const writeJson = (dir: string, rel: string, value: unknown) =>
  Path.Path.use((p) => writeJsonFile(p.join(dir, rel), value));

export const writePage = Effect.fnUntraced(function* (
  dir: string,
  opts: {
    readonly html?: string;
    readonly packages?: ReadonlyArray<string>;
    readonly files?: Readonly<Record<string, string>>;
  } = {},
) {
  const layer = {
    format: `leaf-layer/${KERNEL_PROTOCOL}`,
    packages: opts.packages ?? ["default"],
  };
  yield* writeFiles(dir, {
    [LAYER_FILE]: JSON.stringify(layer),
    [EVENTS_FILE]: "",
    "index.html": opts.html ?? DEFAULT_HTML,
    ...opts.files,
  });
});
