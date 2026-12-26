/** Shared fixtures and Effect helpers for server journey tests. */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, type Layer, Path, type Scope } from "effect";
import { revisionAdvice } from "../agents/advice";
import { Delivery } from "../agents/delivery";
import { runProcess } from "../commands/cli-test-helpers";
import { cmdLintPagePackages } from "../pages/packages";
import {
  type SourceFinding,
  type StructuredFinding,
  localNowIso,
  toStructuredFinding,
} from "../platform/refusals";
import { randomHex } from "../platform/util";
import { activateSource, prospectiveActivation } from "../records/activation";
import {
  type InitializedPageContext,
  SESSIONLESS_ENV,
  makeServingTestLayer,
  withInitializedPage,
} from "../records/contract-test-helpers";
import { loggedIds, readEvents, toEventRecord } from "../records/events";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import type { PageServerHandle } from "../serving/page-server";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import {
  type ComposedRegistry,
  type RegistryObject,
  kernelEventKinds,
  mergeLayerDeclarations,
} from "../source/registry";
import { latestRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";

export const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const BIN_LEAF = `${REPO_ROOT}/bin/leaf`;
export const COMMAND_HUB_PACKAGE = `${REPO_ROOT}/tests/fixtures/packages/work`;
export const WIDGET_FIXTURES = `${REPO_ROOT}/tests/fixtures/widgets`;
export const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
export const PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main>\n' +
  '<lf-group id="plan-questions" label="Open questions"><section id="plan">\n  <h2>Plan</h2>\n' +
  '  <p>Cutoff in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>\n' +
  `  <lf-group id="plan-choice-decision" label="Which plan should lead?">\n    <h3 id="plan-choice-question">Which plan should lead?</h3>\n    ${PAGE_GROUP}\n` +
  '      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>\n' +
  '      <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>\n' +
  "    </lf-options>\n  </lf-group>\n</section></lf-group>\n</main></body></html>\n";

export const inMain = (m: string, p = PAGE) => p.replace("</main>", `${m}</main>`);
export const inPlan = (m: string, p = PAGE) =>
  p.replace("<h2>Plan</h2>", `<h2>Plan</h2>${m}`);
export const pkgFlags = (ps: ReadonlyArray<string>) =>
  ps.flatMap((p) => ["--package", p]);
export const relSel = (from: string, to: string): string => {
  const a = from.replace(/\/+$/, "").split("/").filter(Boolean);
  const b = to.replace(/\/+$/, "").split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rel = [...Array<string>(a.length - i).fill(".."), ...b.slice(i)].join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
};
export const pagePackages = (from = process.cwd()) => [
  "reading",
  relSel(from, COMMAND_HUB_PACKAGE),
  "diagram",
  "diff",
];

type StrMap = Readonly<Record<string, string | undefined>>;
type Obj = Record<string, unknown>;
type Finding = StructuredFinding | SourceFinding;
interface CliOpts {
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
    const env = { ...SESSIONLESS_ENV, ...xdg, ...base.env, ...ex?.env };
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

export const writeFiles = (root: string, files: Record<string, string | Uint8Array>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (const [rel, body] of Object.entries(files)) {
      const dest = path.join(root, rel);
      yield* fs.makeDirectory(path.dirname(dest), { recursive: true });
      if (typeof body === "string") yield* fs.writeFileString(dest, body);
      else yield* fs.writeFile(dest, body);
    }
  });

export type JourneyLayerEnv = Layer.Success<ReturnType<typeof makeServingTestLayer>>;

/** Static half of `cmdPageCheck` (without launching a headless browser). */
export const staticCheck = (pageDir: string) =>
  Effect.gen(function* () {
    const dir = yield* canonicalPath(pageDir);
    const events = yield* readEvents(dir);
    const res = yield* checkSource(dir, events);
    const linted = res.registry
      ? (yield* cmdLintPagePackages(dir)).findings.map(toStructuredFinding)
      : [];
    const act = yield* prospectiveActivation(dir, events, res).pipe(
      Effect.orElseSucceed(() => null),
    );
    const after = (latestRevision(events) ?? 0) - 1;
    const advice = yield* revisionAdvice(dir, res, { events, activation: act, after });
    return {
      status: res.errors.length > 0 ? 1 : 0,
      findings: [...res.errors, ...advice, ...linted],
      errors: res.errors,
    };
  });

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

export const appendCarried = (p: string, ev: Obj) =>
  Effect.gen(function* () {
    const spec = kernelEventKinds()[String(ev["kind"])] as
      | { record?: { required?: string[] } }
      | undefined;
    const needsRev = spec?.record?.required?.includes("revision") ?? false;
    const now = yield* localNowIso;
    return yield* withPageTransaction(p, {}, (tx) =>
      Effect.gen(function* () {
        const used = loggedIds(tx.events);
        let id = typeof ev["id"] === "string" ? ev["id"] : randomHex(4);
        while (typeof ev["id"] !== "string" && used.has(id)) id = randomHex(4);
        const ts = typeof ev["ts"] === "string" ? ev["ts"] : now;
        const rev = needsRev && ev["revision"] === undefined ? { revision: 1 } : {};
        const rec: Obj = { attention: true, ...ev, id, ts, ...rev };
        return (yield* tx.appendRecords([
          toEventRecord(rec, tx.events.length + 1),
        ]))[0]!;
      }),
    );
  });

const appendCmd = (p: string, cmd: Obj) =>
  withPageTransaction(p, {}, (tx) =>
    Effect.map(tx.appendAdmitted(cmd), (r) => r.record),
  );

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
      files[`widgets/${tag}.js`] = yield* fs.readFileString(
        `${WIDGET_FIXTURES}/authored-wrapper.js`,
      );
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
  const cli = bindCli({ cwd: init.dir, stateHome, ...(env ? { env } : {}) });
  const ra = (id: string, text: string, ex: string[]) =>
    ["thread", "reply", p, id].concat(ex, "--text", text);
  return {
    ...init,
    stateHome,
    ...cli,
    check: () => staticCheck(p),
    chk: (h: string) => init.writeHtml(h).pipe(Effect.andThen(staticCheck(p))),
    stamp: (text = "stamped") => cmdStamp(p, text),
    events: () => readEvents(p),
    latestRev: () => Effect.map(readEvents(p), latestRevision),
    patchReg: (fn: (r: Record<string, any>) => Obj) => patchPageReg(p, fn),
    carried: (ev: Obj) => appendCarried(p, ev),
    cmd: (ev: Obj) => appendCmd(p, ev),
    act: (widget: string, verb: string, detail: Obj, ex?: Obj) =>
      appendCmd(p, {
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
      html: o?.html ?? PAGE,
      packages: o?.packages ?? pagePackages(),
      layer: (stateHome) => makeServingTestLayer(stateHome, o?.env),
    },
    (init) => use(makePageCtx(init, o?.env)),
  );
