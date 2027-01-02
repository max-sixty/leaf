/** Shared fixtures and Effect helpers for server journey tests. */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, type Layer, Path, type Scope } from "effect";
import { Delivery } from "../agents/delivery";
import { relPkg, runMainCli, runProcess } from "../commands/cli-test-helpers";
import { checkPageStatic } from "../pages/page-check";
import { writeFiles } from "../platform/fs-test-helpers";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import type { SourceFinding, StructuredFinding } from "../platform/refusals";
import { stripTypeScript } from "../platform/render-host";
import { activateSource } from "../records/activation";
import {
  type InitializedPageContext,
  makeServingTestLayer,
  withInitializedPage,
} from "../records/contract-test-helpers";
import { readEvents } from "../records/events";
import { cmdStamp } from "../records/stamping";
import { TEST_PAGE, appendEvent } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import type { PageServerHandle } from "../serving/page-server";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import {
  type ComposedRegistry,
  type RegistryObject,
  mergeLayerDeclarations,
} from "../source/registry";
import { latestRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";

export const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const BIN_LEAF = `${REPO_ROOT}/bin/leaf`;
export const COMMAND_HUB_PACKAGE = `${REPO_ROOT}/tests/fixtures/packages/work`;
const WIDGET_FIXTURES = `${REPO_ROOT}/tests/fixtures/widgets`;

/** Read a fixture widget `.ts` module from `WIDGET_FIXTURES` as browser-loadable JS. */
export const readWidgetFixture = (name: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs
      .readFileString(`${WIDGET_FIXTURES}/${name}.ts`)
      .pipe(Effect.map(stripTypeScript)),
  );

/** Declares the `output-on-press` fixture as `<lf-giver>`. */
export const GIVER_REGISTRY = {
  $data: {
    contracts: {
      pick: {
        description: "A picked name.",
        schema: {
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
        },
      },
    },
  },
  "lf-giver": {
    description: "Gives a picked name.",
    attributes: { required: ["id"] },
    content: "empty",
    outputs: { pick: { contract: "pick" } },
    example: '<lf-giver id="giver"></lf-giver>',
  },
};

export const inMain = (m: string, p = TEST_PAGE) => p.replace("</main>", `${m}</main>`);
export const inPlan = (m: string, p = TEST_PAGE) =>
  p.replace("<h2>Plan</h2>", `<h2>Plan</h2>${m}`);
export const pkgFlags = (ps: ReadonlyArray<string>) =>
  ps.flatMap((p) => ["--package", p]);
const pathService = Path.Path.use(Effect.succeed).pipe(
  Effect.provide(Path.layer),
  Effect.runSync,
);
export const pagePackages = (from = process.cwd()) => [
  "reading",
  relPkg(pathService, COMMAND_HUB_PACKAGE, from),
  "diagram",
  "diff",
];

type StrMap = Readonly<Record<string, string | undefined>>;
type Obj = Record<string, unknown>;
type Finding = StructuredFinding | SourceFinding;
interface CliOpts {
  /** Where the command runs, in a process of its own. */
  readonly cwd?: string;
  readonly stateHome?: string;
  readonly env?: StrMap;
  readonly launcher?: string;
}

const bindCli = (base: CliOpts) => {
  const cli = (args: ReadonlyArray<string>, ex?: CliOpts) => {
    const o = { ...base, ...ex };
    const xdg = o.stateHome
      ? { XDG_STATE_HOME: o.stateHome, XDG_CONFIG_HOME: `${o.stateHome}/config` }
      : {};
    const env = { ...SCRUBBED_ENV, ...xdg, ...base.env, ...ex?.env };
    if (o.cwd === undefined && o.launcher === undefined)
      return runMainCli(args, { env });
    return runProcess(o.launcher ?? BIN_LEAF, args, {
      ...(o.cwd ? { cwd: o.cwd } : {}),
      env,
    });
  };
  const ok = (args: ReadonlyArray<string>, ex?: CliOpts) =>
    Effect.map(cli(args, ex), (r) => {
      if (r.exitCode === 0) return r;
      throw new Error(
        `leaf ${args.join(" ")} (${r.exitCode}):\n${r.stdout}${r.stderr}`,
      );
    });
  const json = <T = any>(args: ReadonlyArray<string>, ex?: CliOpts) =>
    Effect.map(ok(args, ex), (r) => JSON.parse(r.stdout) as T);
  return { cli, ok, json };
};

export const apiReq = (srv: PageServerHandle, route: string, body?: Obj) =>
  Effect.promise(async () => {
    const headers: Record<string, string> = {
      Cookie: `${srv.cookieName}=${srv.token}`,
    };
    if (body) headers["Content-Type"] = "application/json";
    const init: RequestInit = body
      ? { method: "POST", headers, body: JSON.stringify(body) }
      : { headers };
    const r = await fetch(`${srv.origin}${srv.pageRoot}${route}`, init);
    return {
      status: r.status,
      layer: r.headers.get("Leaf-Layer") ?? "",
      text: await r.text(),
    };
  });

export { writeFiles };

export type JourneyLayerEnv = Layer.Success<ReturnType<typeof makeServingTestLayer>>;

export const found = (
  fs: ReadonlyArray<Finding>,
  code: string,
  at?: string | null,
  vals?: Obj,
) =>
  fs.filter((f) => {
    if (f.code !== code || (at != null && f.at !== at)) return false;
    if (!vals) return true;
    const eq = (k: string, v: unknown) =>
      JSON.stringify(f.values[k]) === JSON.stringify(v);
    return Object.entries(vals).every(([k, v]) => eq(k, v));
  });

export const candidateReg = (p: string) =>
  Effect.map(readPageCandidate(p), (c): ComposedRegistry => {
    if (!c) throw new Error(`No candidate registry for ${p}`);
    return c.registry;
  });

/** Merge declarations produced by `fn` (given cloned candidate registry) into `page/registry.json`. */
export const patchPageReg = (p: string, fn: (reg: Record<string, any>) => Obj) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const f = `${p}/page/registry.json`;
    const cur: Record<string, any> = (yield* fs.exists(f))
      ? JSON.parse(yield* fs.readFileString(f))
      : {};
    const patch = fn(structuredClone(yield* candidateReg(p)));
    mergeLayerDeclarations(cur as RegistryObject, patch as RegistryObject);
    yield* writeFiles(p, { "page/registry.json": JSON.stringify(cur) });
  });

export const declareDataInput = (
  p: string,
  source: string,
  schema: Obj,
  o?: {
    readonly contract?: string;
    readonly tag?: string;
    readonly activate?: boolean;
  },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const contract = o?.contract ?? "test-data";
    const tag = o?.tag ?? "lf-test-data";
    const attrs = {
      properties: { source: { type: "string" } },
      required: ["id", "source"],
    };
    const widget = {
      description: "Test data.",
      attributes: attrs,
      content: "empty",
      inputs: { data: { contract, source: "source" } },
    };
    const contracts = { [contract]: { description: "Test data.", schema } };
    yield* patchPageReg(p, () => ({ $data: { contracts }, [tag]: widget }));
    const html = yield* fs.readFileString(`${p}/index.html`);
    const el = `<${tag} id="test-data" source="${source}"></${tag}>\n`;
    yield* fs.writeFileString(`${p}/index.html`, inMain(el, html));
    if (o?.activate !== false) {
      const act = yield* activateSource(p);
      if (act.error !== null) throw new Error(`declareDataInput failed: ${act.error}`);
    }
  });

export const responseRef = (p: string, eventId: string) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    const batch = yield* withPageTransaction(p, {}, (tx) => {
      const ev = tx.events.find((e) => e.id === eventId);
      return ev ? delivery.batchData(p, tx, [ev]) : Effect.die(new Error(eventId));
    });
    const rec = yield* delivery.recordDelivery([batch]);
    return (rec.batches[0]!.events[0] as { answer: { ref: string } }).answer.ref;
  });

export const readContracts = (p: string) =>
  Effect.gen(function* () {
    const d = yield* readData(p, yield* candidateReg(p));
    return Object.fromEntries(
      Object.entries(d.sources).map(([k, v]) => [k, v.contract]),
    );
  });

export const elementDecl = (tag: string, upgrade = false): Record<string, any> => {
  const n = tag.replace(/^lf-/, "");
  const attrs = {
    type: "object",
    properties: {},
    required: ["id"],
    additionalProperties: false,
  };
  return {
    description: `Block for ${n}.`,
    attributes: attrs,
    ...(upgrade ? { verbatim: true } : {}),
    example: `<${tag} id="${n}"><p>Example block.</p></${tag}>`,
    content: "markup",
  };
};

export const addTestWidget = (pkgDir: string, tag: string, upgrade = false) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const [rf, cf] = [`${pkgDir}/registry.json`, `${pkgDir}/defaults.css`];
    const reg: Obj = (yield* fs.exists(rf))
      ? JSON.parse(yield* fs.readFileString(rf))
      : {};
    const decl = elementDecl(tag, upgrade);
    reg[tag] = decl;
    const prev = (yield* fs.exists(cf)) ? yield* fs.readFileString(cf) : "";
    const rule = `${tag} { display: block; margin: var(--lf-sp-3) 0; padding: var(--lf-sp-3); border: 1px solid var(--lf-rule); border-radius: var(--lf-r); background: var(--lf-card); --lf-block-frame: 1; }`;
    const files: Record<string, string> = {
      "registry.json": JSON.stringify(reg, null, 2),
      "defaults.css": `${prev}\n${rule}\n`,
    };
    if (upgrade)
      files[`widgets/${tag}.js`] = yield* readWidgetFixture("authored-wrapper");
    yield* writeFiles(pkgDir, files);
    return decl;
  });

type TempCtx = ReturnType<typeof bindCli> & {
  readonly dir: string;
  readonly stateHome: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
};

export const withTempDir = <A, E>(
  prefix: string,
  use: (ctx: TempCtx) => Effect.Effect<A, E, JourneyLayerEnv | Scope.Scope>,
  env?: StrMap,
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* canonicalPath(yield* fs.makeTempDirectoryScoped({ prefix }));
        const stateHome = path.join(dir, "state");
        const ctx: TempCtx = {
          dir,
          stateHome,
          fs,
          path,
          ...bindCli({ cwd: dir, stateHome, ...(env ? { env } : {}) }),
        };
        return yield* use(ctx).pipe(
          Effect.provide(makeServingTestLayer(stateHome, env)),
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

const makePageCtx = (init: InitializedPageContext, env?: StrMap) => {
  const stateHome = init.path.join(init.dir, "state");
  const p = init.pageDir;
  const cli = bindCli({ stateHome, ...(env ? { env } : {}) });
  const ra = (id: string, text: string, ex: string[]) =>
    ["thread", "reply", p, id].concat(ex, "--text", text);
  return {
    ...init,
    stateHome,
    ...cli,
    check: () => checkPageStatic(p),
    chk: (h: string) => init.writeHtml(h).pipe(Effect.andThen(checkPageStatic(p))),
    stamp: (text = "stamped") => cmdStamp(p, text),
    events: () => readEvents(p),
    latestRev: () => Effect.map(readEvents(p), latestRevision),
    patchReg: (fn: (r: Record<string, any>) => Obj) => patchPageReg(p, fn),
    cmd: (ev: Obj) => appendEvent(p, ev),
    act: (widget: string, verb: string, detail: Obj, ex?: Obj) =>
      appendEvent(p, {
        kind: "action",
        author: "user",
        revision: 1,
        widget,
        verb,
        detail,
        ...ex,
      }),
    reply: (id: string, text: string, ...ex: string[]) => cli.cli(ra(id, text, ex)),
    replyOk: (id: string, text: string, ...ex: string[]) => cli.ok(ra(id, text, ex)),
    replyJson: <T = any>(id: string, text: string, ...ex: string[]) =>
      cli.json<T>(ra(id, text, ex)),
  };
};

export type JourneyPageCtx = ReturnType<typeof makePageCtx>;

export const withJourneyPage = <A, E>(
  prefix: string,
  use: (ctx: JourneyPageCtx) => Effect.Effect<A, E, JourneyLayerEnv | Scope.Scope>,
  o?: {
    readonly html?: string;
    readonly packages?: ReadonlyArray<string>;
    readonly env?: StrMap;
  },
): Promise<A> =>
  withInitializedPage(
    {
      prefix,
      html: o?.html ?? TEST_PAGE,
      packages: o?.packages ?? pagePackages(),
      layer: (stateHome) => makeServingTestLayer(stateHome, o?.env),
    },
    (init) => use(makePageCtx(init, o?.env)),
  );
