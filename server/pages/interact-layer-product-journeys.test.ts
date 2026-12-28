/**
 * Plugin payload, layer/package composition, protocol renewal, export,
 * settled-group, reply-markup, and wire-fidelity journey tests.
 */
import { Effect, FileSystem, Path } from "effect";
import { describe, expect, it } from "vitest";
import { Claims } from "../agents/claims";
import { appendRawRecord } from "../records/test-helpers";
import { runProcess } from "../commands/cli-test-helpers";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { markupFindings } from "../records/markup-checks";
import { cmdStamp } from "../records/stamping";
import { startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { parseSourceDocument } from "../source/html";
import * as J from "../source/journey-test-helpers";
import {
  LAYER_FILE,
  namedPackage,
  readLayerPackages,
  readLayerRecord,
} from "../source/layer";
import { composeLayerFiles } from "../source/layer-sheets";
import { KERNEL_PROTOCOL } from "../source/registry";
import { listRevisions, loadRevision, versionRevisions } from "../source/revisions";
import { canonicalPath, walkDirectoryFiles } from "../storage/files";
import { cmdExport } from "./exporting";
import { checkPageStatic } from "./page-check";
import { cmdPackageInit, cmdPackageInstall } from "./packages";
import { renewLayer } from "./renewal";
import { cmdInit } from "./vendoring";

const dec = new TextDecoder();
const decodeUtf8 = (b: Uint8Array) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
};
const leafPage = (t: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${t}</title></head><body><main>${body}</main></body></html>`;
const PLAIN = leafPage("t", "<h1>Title</h1><p>words</p>");

const layerFiles = (p: string) =>
  Effect.gen(function* () {
    const rec = yield* readLayerRecord(p);
    return yield* composeLayerFiles(yield* readLayerPackages(rec!, p));
  });
const revLayerFiles = (p: string, rev: number) =>
  Effect.gen(function* () {
    const a = (yield* loadRevision(p, rev, yield* readEvents(p))).artifact;
    return yield* composeLayerFiles(
      yield* readLayerPackages({ packages: a.packages }, p),
    );
  });
const walkFiles = (d: string, includeDotfiles = false) =>
  walkDirectoryFiles(d, { includeDotfiles, regularFilesOnly: true });

const copyTree = (src: string, dest: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (!(yield* fs.exists(src))) return;
    for (const f of yield* walkFiles(src, true)) {
      const t = path.join(dest, f.relPath);
      yield* fs.makeDirectory(path.dirname(t), { recursive: true });
      yield* fs.writeFile(t, yield* fs.readFile(f.fullPath));
    }
  });

const editPkgReg = (
  fs: FileSystem.FileSystem,
  dir: string,
  fn: (r: Record<string, any>) => void,
) =>
  Effect.gen(function* () {
    const r = JSON.parse(
      yield* fs.readFileString(`${dir}/.leaf/registry.json`),
    ) as Record<string, any>;
    fn(r);
    yield* J.writeFiles(dir, { ".leaf/registry.json": JSON.stringify(r) });
  });

const s1Env = { CLAUDE_CODE_SESSION_ID: "s1", CLAUDE_PID: String(process.pid) };
const s1Harness = {
  name: "claude-code" as const,
  session: "s1",
  agent: "Claude",
};
const setupOldProtocol = (p: string, dir: string) =>
  Effect.gen(function* () {
    const claims = yield* Claims;
    yield* claims.publish(p, yield* claims.prepare(s1Harness, p, dir));
    yield* cmdStamp(p, "stamped");
    const srv = yield* startPageServer({ pageDir: p });
    const downgrade = () =>
      Effect.gen(function* () {
        const r = yield* readLayerRecord(p);
        const txt = `${JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL - 1}`, ...r })}\n`;
        yield* J.writeFiles(p, { [LAYER_FILE]: txt });
      });
    return { srv, downgrade };
  });

describe("Plugin payload, layer, and package journeys", () => {
  it("ships a conflict-free plugin payload that launches cleanly outside the checkout", () =>
    J.withTempDir("leaf-payload-", (c) =>
      Effect.gen(function* () {
        const inst = `${c.dir}/host/.claude/plugins/cache/leaf/leaf/4cb17dc60870`;
        yield* c.fs.makeDirectory(inst, { recursive: true });
        const tar = `${c.dir}/payload.tar`;
        const arArgs = ["-C", J.REPO_ROOT, "archive", `--output=${tar}`, "HEAD"];
        expect((yield* runProcess("git", arArgs)).exitCode).toBe(0);
        expect((yield* runProcess("tar", ["-xf", tar, "-C", inst])).exitCode).toBe(0);
        const conflicts: string[] = [];
        for (const f of yield* walkFiles(inst, true)) {
          if (f.relPath.split("/").includes("vendor")) continue;
          decodeUtf8(yield* c.fs.readFile(f.fullPath))
            ?.split("\n")
            .forEach((l, i) => {
              if (/^(<{7}|={7}|>{7})(?: |$)/.test(l))
                conflicts.push(`${f.relPath}:${i + 1}`);
            });
        }
        expect(conflicts).toEqual([]);

        const elsewhere = `${c.dir}/unrelated`;
        yield* copyTree(J.COMMAND_HUB_PACKAGE, `${elsewhere}/work`);
        const opts = { cwd: elsewhere, launcher: `${inst}/bin/leaf` };
        const page = `${c.dir}/state-pages/page`;
        const help = yield* c.ok(["--help"], opts);
        expect(help.stderr).toBe("");
        expect(help.stdout).toContain(
          "Build and run interactive pages a session shares with its user.",
        );
        yield* c.ok(
          ["page", "init", ...J.pkgFlags(["./work", "diagram", "diff"]), page],
          opts,
        );
        const reg = yield* c.json(["page", "reference", page], opts);
        expect("lf-test-plan" in reg).toBe(true);
        expect(reg.$layer.packages).toEqual([
          "./package-copies/work",
          "diagram",
          "diff",
        ]);
        yield* J.writeFiles(page, { "index.html": J.PAGE });
        yield* c.ok(["page", "stamp", page, "--text", "smoke"], opts);
        expect(versionRevisions(yield* readEvents(page))).toEqual(new Map([[1, 1]]));
      }),
    ));

  it("keeps page packages explicit across HOME/XDG configs and preserves them on reinit", () =>
    J.withTempDir("leaf-explicit-pkgs-", (c) =>
      Effect.gen(function* () {
        const [home, cfg] = [`${c.dir}/home`, `${c.dir}/config`];
        const opts = { env: { HOME: home, XDG_CONFIG_HOME: cfg } };
        const base = `${c.dir}/baseline`;
        yield* c.ok(["page", "init", base], opts);
        for (const [d, m] of [
          [`${home}/.config/leaf`, "user"],
          [`${c.dir}/.leaf`, "project"],
          [`${cfg}/leaf`, "xdg"],
        ] as const) {
          yield* J.writeFiles(d, {
            "overrides.css": `:root { --${m}-package: 1; }\n`,
            [`widgets/${m}.js`]: `// ${m}\n`,
          });
        }
        const p = `${c.dir}/page`;
        yield* c.ok(["page", "init", p], opts);
        const baseLayer = yield* layerFiles(base);
        const init = yield* layerFiles(p);
        expect(init).toEqual(baseLayer);
        expect(init.has("/widgets/user.js")).toBe(false);
        expect((yield* readLayerRecord(p))?.packages).toEqual([]);

        yield* c.ok(
          ["page", "init", "--package", "~/.config/leaf", "--package", "./.leaf", p],
          opts,
        );
        const fs1 = yield* layerFiles(p);
        const theme = dec.decode(fs1.get("/theme.css")!.data);
        const [u, pr, lay] = [
          theme.indexOf("--user-package"),
          theme.indexOf("--project-package"),
          theme.indexOf("@layer lf-layouts"),
        ];
        expect([u > -1, u < pr, pr < lay]).toEqual([true, true, true]);
        expect([
          fs1.has("/widgets/user.js"),
          fs1.has("/widgets/project.js"),
          fs1.has("/widgets/xdg.js"),
        ]).toEqual([true, true, false]);

        yield* c.ok(["page", "init", p], opts);
        expect((yield* readLayerRecord(p))?.packages).toEqual([
          "./package-copies/leaf",
          "./package-copies/.leaf",
        ]);
        expect(dec.decode((yield* layerFiles(p)).get("/theme.css")!.data)).toBe(theme);
        yield* c.ok(["page", "init", "--no-packages", p], opts);
        expect(yield* layerFiles(p)).toEqual(baseLayer);
      }),
    ));

  it("leaves a root-as-page layer record intact when checking its package", () =>
    J.withTempDir("leaf-root-page-", (c) =>
      Effect.gen(function* () {
        yield* c.ok(["package", "init", ".leaf"]);
        yield* c.ok(["page", "init", "--package", "./.leaf", "."]);
        const rec0 = yield* readLayerRecord(c.dir);
        yield* J.addTestWidget(`${c.dir}/.leaf`, "lf-after-init", true);
        yield* c.ok(["package", "check", ".leaf"]);
        expect(yield* readLayerRecord(c.dir)).toEqual(rec0);
        expect(yield* c.fs.exists(`${c.dir}/.leaf/widgets/lf-after-init.js`)).toBe(
          true,
        );
      }),
    ));

  it("initializes, checks, and vendors a custom package with widgets, instructions, and assets", () =>
    J.withTempDir("leaf-pkg-vendor-", (c) =>
      Effect.gen(function* () {
        yield* c.ok(["package", "init", ".leaf"]);
        const pkg = `${c.dir}/.leaf`;
        expect((yield* c.fs.readDirectory(pkg)).sort()).toEqual([
          "defaults.css",
          "registry.json",
        ]);
        expect(JSON.parse(yield* c.fs.readFileString(`${pkg}/registry.json`))).toEqual(
          {},
        );
        yield* J.addTestWidget(pkg, "lf-callout", true);
        yield* J.writeFiles(pkg, {
          "overrides.css": ".callout-note { font-weight: bold; }\n",
          "instructions/author.md": "# Callouts\n\nUse them for short notices.\n",
          "widgets/callout-format.js": 'export const label = "Heads up";\n',
          "vendor/callout-schema.json": '{"kind":"callout"}\n',
        });
        yield* c.ok(["package", "check", ".leaf"]);
        const unitP = `${c.dir}/page`;
        yield* c.ok(["page", "init", "--package", "./.leaf", unitP]);
        const lf = yield* layerFiles(unitP);
        const theme = dec.decode(lf.get("/theme.css")!.data);
        expect(theme).toContain("lf-callout { display: block;");
        expect(theme.indexOf("lf-callout {")).toBeLessThan(
          theme.indexOf("@layer lf-overrides"),
        );
        expect(lf.has("/widgets/lf-callout.js")).toBe(true);
        expect(dec.decode(lf.get("/widgets/callout-format.js")!.data)).toBe(
          'export const label = "Heads up";\n',
        );
        expect(dec.decode(lf.get("/vendor/callout-schema.json")!.data)).toBe(
          '{"kind":"callout"}\n',
        );
        const ref = yield* c.json(["page", "reference", unitP]);
        expect(ref.$instructions.author[".leaf"]).toContain(
          "Use them for short notices.",
        );
        const html = J.inPlan(
          '<lf-callout id="custom-note"><strong>Heads up</strong> Custom.</lf-callout>',
        );
        yield* J.writeFiles(unitP, { "index.html": html });
        expect((yield* checkPageStatic(unitP)).status).toBe(0);
      }),
    ));

  it("refuses missing or unreferenced widget modules and blank descriptions in packages", () =>
    J.withTempDir("leaf-pkg-invalid-", (c) =>
      Effect.gen(function* () {
        const failBoth = (cwd: string, needle: string) =>
          Effect.gen(function* () {
            const cmds = [
              ["package", "check", ".leaf"],
              ["page", "init", "--package", "./.leaf", `${cwd}/page`],
            ];
            for (const a of cmds) {
              const r = yield* c.cli(a, { cwd });
              expect(r.exitCode).not.toBe(0);
              expect(`${r.stdout}${r.stderr}`).toContain(needle);
            }
          });

        const missDir = `${c.dir}/missing-mod`;
        yield* J.addTestWidget(`${missDir}/.leaf`, "lf-unfinished", false);
        yield* editPkgReg(c.fs, missDir, (r) => {
          r["lf-unfinished"].verbatim = true;
        });
        yield* failBoth(missDir, "widgets/lf-unfinished.js");

        const typoDir = `${c.dir}/typo-mod`;
        const typoPkg = `${typoDir}/.leaf`;
        yield* J.addTestWidget(typoPkg, "lf-callout", false);
        const mod = yield* c.fs.readFileString(
          `${J.WIDGET_FIXTURES}/authored-wrapper.js`,
        );
        yield* J.writeFiles(typoPkg, { "widgets/lf-calout.js": mod });
        yield* failBoth(typoDir, "widgets/lf-calout.js");
        yield* c.fs.rename(
          `${typoPkg}/widgets/lf-calout.js`,
          `${typoPkg}/widgets/lf-callout.js`,
        );
        yield* J.writeFiles(typoPkg, {
          "widgets/lf-callout-parts.js": "export const parts = [];\n",
        });
        const unref = yield* c.cli(["package", "check", ".leaf"], { cwd: typoDir });
        expect(unref.stdout).toContain("widgets/lf-callout-parts.js");
        const impMod = `import { parts } from "./lf-callout-parts.js";\nvoid parts;\n${mod}`;
        yield* J.writeFiles(typoPkg, { "widgets/lf-callout.js": impMod });
        expect(
          (yield* c.json(["package", "check", ".leaf"], { cwd: typoDir })).status,
        ).toBe(0);

        const blankDir = `${c.dir}/blank-desc`;
        yield* J.addTestWidget(`${blankDir}/.leaf`, "lf-toned-note", false);
        yield* editPkgReg(c.fs, blankDir, (r) => {
          r["lf-toned-note"].description = "   ";
        });
        const bRes = yield* c.cli(["package", "check", ".leaf"], { cwd: blankDir });
        const rep = JSON.parse(bRes.stdout) as {
          status: number;
          browser: unknown;
          findings: any[];
        };
        expect([bRes.exitCode !== 0, rep.status, rep.browser]).toEqual([true, 1, null]);
        expect(rep.findings.map((f) => [f.code, f.at, f.severity])).toEqual([
          ["invalid-declaration", "<lf-toned-note>", "error"],
        ]);
      }),
    ));

  it("reloads live server tabs when an installed package changes and enforces the new verb contract", () =>
    J.withTempDir("leaf-live-install-", (c) =>
      Effect.gen(function* () {
        const src = `${c.dir}/ui`;
        yield* cmdPackageInit(src, ["lf-signal"]);
        const reg = JSON.parse(
          yield* c.fs.readFileString(`${src}/registry.json`),
        ) as Record<string, any>;
        const mod = yield* c.fs.readFileString(`${src}/widgets/lf-signal.js`);
        const setVerb = (v: string) =>
          Effect.gen(function* () {
            reg["lf-signal"].verbs = { [v]: Object.values(reg["lf-signal"].verbs)[0] };
            reg["lf-signal"].question = v;
            const files = {
              "registry.json": JSON.stringify(reg),
              "widgets/lf-signal.js": mod.replaceAll("choose", v),
            };
            yield* J.writeFiles(src, files);
            yield* cmdPackageInstall(src);
          });

        const p = `${c.dir}/page`;
        yield* cmdInit(p, { selected: ["ui"] });
        const canon = yield* canonicalPath(p);
        yield* J.writeFiles(canon, {
          "index.html": leafPage("Installed", "<p>Words.</p>"),
        });
        expect((yield* activateSource(canon)).error).toBeNull();
        const srv = yield* startPageServer({ pageDir: canon });

        const idOf = () =>
          Effect.gen(function* () {
            const [s, r, h] = yield* Effect.all([
              J.apiReq(srv, "/api/state"),
              J.apiReq(srv, "/registry.json"),
              J.apiReq(srv, "/"),
            ]);
            const ids = [
              s.layer,
              JSON.parse(s.text).layer.identity,
              r.layer,
              JSON.parse(r.text).$layer.identity,
            ];
            const htmlId = /data-lf-layer="([^"]+)"/.exec(h.text)?.[1];
            const set = new Set([...ids, htmlId]);
            expect(set.size).toBe(1);
            return [...set][0]!;
          });
        let n = 0;
        const act = (verb: string) => {
          const attempt = `press-${String(n++).padStart(11, "0")}`;
          const body = {
            kind: "action",
            widget: "signal",
            verb,
            detail: { value: "yes" },
            revision: 2,
            attempt,
          };
          return J.apiReq(srv, "/api/event", body);
        };
        const inForce = () =>
          Effect.map(J.apiReq(srv, "/api/state"), (r) => {
            const es: any[] = JSON.parse(r.text).browser.views["2"].document.projection
              .entries;
            return es.filter((e) => e.in_force).map((e) => e.event.verb);
          });

        const bundled = yield* idOf();
        yield* setVerb("first");
        const inst = yield* idOf();
        expect(inst).not.toBe(bundled);
        yield* cmdPackageInstall(src);
        expect(yield* idOf()).toBe(inst);

        yield* J.writeFiles(canon, {
          "index.html": leafPage(
            "Installed",
            '<p>Words.</p><lf-group id="ask" label="Go ahead?"><lf-signal id="signal"></lf-signal></lf-group>',
          ),
        });
        expect((yield* activateSource(canon)).revision).toBe(2);
        expect((yield* act("first")).status).toBe(200);
        expect(yield* inForce()).toEqual(["first"]);

        yield* setVerb("second");
        const id2 = yield* idOf();
        expect(id2).not.toBe(inst);
        expect(id2).not.toBe(bundled);
        expect(yield* inForce()).toEqual([]);
        const bad = yield* act("first");
        expect([bad.status, JSON.parse(bad.text).findings[0]?.code]).toEqual([
          400,
          "undeclared-verb",
        ]);
        expect((yield* act("second")).status).toBe(200);
        expect(yield* inForce()).toEqual(["second"]);
      }),
    ));

  it("re-vendors an older-protocol page on its owning session's write", () =>
    J.withJourneyPage(
      "leaf-renew-write-",
      (c) =>
        Effect.gen(function* () {
          const { srv, downgrade } = yield* setupOldProtocol(c.pageDir, c.dir);
          const evRes = yield* J.apiReq(srv, "/api/event", {
            kind: "comment",
            revision: 1,
            text: "Hello",
          });
          expect(evRes.status).toBe(200);
          const ref = yield* J.responseRef(c.pageDir, JSON.parse(evRes.text).event.id);
          yield* downgrade();

          const repArgs = ["thread", "reply", ref, "--ephemeral", "--text", "Hi"];
          const rep = yield* c.cli(repArgs);
          expect(rep.exitCode).not.toBe(0);
          expect(JSON.parse(rep.stdout).error).toContain(`leaf page init ${c.pageDir}`);

          const layerPath = `${c.pageDir}/${LAYER_FILE}`;
          const rec = Array.from(yield* c.fs.readFile(layerPath));
          const rd = yield* c.cli(["page", "state", c.pageDir]);
          expect(rd.exitCode).not.toBe(0);
          expect(`${rd.stdout}${rd.stderr}`).toContain("page protocol");
          const expArgs = [
            "page",
            "export",
            c.pageDir,
            "--out",
            `${c.dir}/export.html`,
            "--runtime",
          ];
          yield* c.cli(expArgs);
          expect(Array.from(yield* c.fs.readFile(layerPath))).toEqual(rec);

          for (const cmd of [["page", "claim", c.pageDir], repArgs]) {
            const ran = yield* c.ok(cmd);
            expect(`${ran.stdout}${ran.stderr}`).not.toMatch(
              /re-initialized|older page protocol/,
            );
          }
          expect((yield* J.apiReq(srv, "/api/state")).status).toBe(200);
        }),
      { env: s1Env },
    ));

  it("leaves an older-protocol page untouched during read commands", () =>
    J.withJourneyPage(
      "leaf-renew-read-",
      (c) =>
        Effect.gen(function* () {
          const { srv, downgrade } = yield* setupOldProtocol(c.pageDir, c.dir);
          yield* downgrade();
          const revs = listRevisions(yield* c.events());
          const layerPath = `${c.pageDir}/${LAYER_FILE}`;
          const rec = Array.from(yield* c.fs.readFile(layerPath));
          for (const sub of ["state", "events", "reference", "check"]) {
            yield* c.cli(["page", sub, c.pageDir], {
              env: { CLAUDE_CODE_SESSION_ID: "s2" },
            });
            expect(Array.from(yield* c.fs.readFile(layerPath)), sub).toEqual(rec);
            expect(listRevisions(yield* c.events())).toEqual(revs);
            expect((yield* J.apiReq(srv, "/api/state")).status).toBe(200);
          }
          expect(yield* renewLayer(c.pageDir, null)).toBeNull();
          expect(Array.from(yield* c.fs.readFile(layerPath))).toEqual(rec);
        }),
      { env: s1Env },
    ));

  it("installs packages selectable by name after source deletion and shadows bundled names in list", () =>
    J.withTempDir("leaf-install-list-", (c) =>
      Effect.gen(function* () {
        const src = `${c.dir}/src/callout`;
        yield* cmdPackageInit(src);
        yield* J.addTestWidget(src, "lf-callout", true);
        yield* J.writeFiles(src, {
          "README.md": "Ignore.\n",
          "spec/case.txt": "test\n",
        });
        const inst = yield* cmdPackageInstall(src);
        expect(yield* namedPackage("callout")).toBe(inst.package);
        expect((yield* c.fs.readDirectory(inst.package)).sort()).toEqual([
          "defaults.css",
          "registry.json",
          "widgets",
        ]);
        yield* c.fs.remove(src, { recursive: true });
        const iPage = `${c.dir}/installed-page`;
        yield* cmdInit(iPage, { selected: ["callout"] });
        const reg = yield* J.candidateReg(iPage);
        expect([reg.$layer.packages, "lf-callout" in reg]).toEqual([["callout"], true]);
        expect((yield* layerFiles(iPage)).has("/widgets/lf-callout.js")).toBe(true);

        const diag = `${c.dir}/src/diagram`;
        yield* cmdPackageInit(diag);
        yield* cmdPackageInstall(diag);
        const listed: any[] = (yield* c.json(["package", "list"])).packages;
        const byName = new Map(listed.map((p) => [p.name, p]));
        expect(byName.get("diagram")).toMatchObject({
          installed: true,
          always: false,
          entries: [],
        });
        const pw = byName.get("playwright");
        expect(pw?.installed).toBe(false);
        expect(pw?.entries).toContain("lf-trace");
        expect(pw?.contracts).toContain("playwright-trace");
      }),
    ));

  it("keeps revision package copies across re-init and preserves executing identity across instruction edits", () =>
    J.withTempDir("leaf-rev-copies-", (c) =>
      Effect.gen(function* () {
        const rt = yield* ServingRuntime;
        const initPlain = (name: string, selected: string[]) =>
          Effect.gen(function* () {
            const p = `${c.dir}/${name}`;
            yield* cmdInit(p, { selected });
            const canon = yield* canonicalPath(p);
            yield* J.writeFiles(canon, { "index.html": PLAIN });
            expect((yield* activateSource(canon)).error).toBeNull();
            return canon;
          });

        const custom = `${c.dir}/custom`;
        yield* J.writeFiles(custom, {
          "widgets/helper.js": "export const value = 1;\n",
        });
        const cSel = c.path.relative(process.cwd(), custom);
        const canon = yield* initPlain("page-copy", [cSel]);
        const art1 = (yield* loadRevision(canon, 1, yield* readEvents(canon))).artifact;
        const e1 = yield* rt.executing(art1, canon);
        yield* J.writeFiles(custom, {
          "widgets/helper.js": "export const value = 2;\n",
        });
        yield* cmdInit(canon, { selected: [cSel] });
        const art2 = (yield* loadRevision(canon, 1, yield* readEvents(canon))).artifact;
        const e2 = yield* rt.executing(art2, canon);
        expect(e2.identity).not.toBe(e1.identity);
        expect(e2.layerIdentity).not.toBe(e1.layerIdentity);
        yield* cmdInit(canon, { selected: [] });
        expect((yield* readLayerRecord(canon))?.packages).toEqual([]);
        expect((yield* revLayerFiles(canon, 1)).has("/widgets/helper.js")).toBe(true);

        const iPkg = `${c.dir}/instr-pkg`;
        yield* J.writeFiles(iPkg, { "instructions/author.md": "Initial.\n" });
        const iSel = c.path.relative(process.cwd(), iPkg);
        const ci = yield* initPlain("page-instr", [iSel]);
        const iArt = (yield* loadRevision(ci, 1, yield* readEvents(ci))).artifact;
        const ie1 = yield* rt.executing(iArt, ci);
        yield* J.writeFiles(iPkg, { "instructions/author.md": "Revised.\n" });
        yield* cmdInit(ci, { selected: [iSel] });
        const ie2 = yield* rt.executing(iArt, ci);
        expect(ie2.packageCopies).not.toEqual(ie1.packageCopies);
        expect([ie2.resources, ie2.identity]).toEqual([ie1.resources, ie1.identity]);
      }),
    ));

  it("exports review evidence packages independently with --runtime", async () => {
    const diffM =
      '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff><lf-diff id="patch"><pre>diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-o()\n+n()\n</pre></lf-diff>';
    const cases = [
      [
        `${J.REPO_ROOT}/examples/pr-walkthrough.page`,
        '<lf-pr-brief id="pr" source="pr-data"></lf-pr-brief>',
      ],
      ["diff", diffM],
    ] as const;
    for (const [pkg, markup] of cases) {
      await J.withTempDir("leaf-review-exp-", (c) =>
        Effect.gen(function* () {
          const p = `${c.dir}/review`;
          const sel = pkg.startsWith("/")
            ? `./${c.path.relative(process.cwd(), pkg)}`
            : pkg;
          yield* cmdInit(p, { selected: [sel] });
          yield* J.writeFiles(p, {
            "index.html": leafPage("Review", `<h1 id="title">Review</h1>${markup}`),
          });
          yield* cmdStamp(p, "Review");
          const exp = yield* cmdExport(p, `${c.dir}/export.html`, {
            runtime: true,
          });
          expect(exp.bytes).toBeGreaterThan(1000);
        }),
      );
    }
  });
});

describe("Settled groups, reply markup, and wire journeys", () => {
  it("requires an id on a settled group while letting an unreferenced group leave later", () =>
    J.withJourneyPage("leaf-settled-group-", (c) =>
      Effect.gen(function* () {
        const doc = parseSourceDocument(
          '<lf-options settled><lf-option id="o1" label="A"><strong>A</strong></lf-option></lf-options>',
        );
        const bad = markupFindings(doc, yield* J.candidateReg(c.pageDir));
        expect(
          J.found(bad, "attribute-schema", null, { keyword: "required" }).length,
        ).toBeGreaterThan(0);
        const grp = (o: string, s: string) =>
          `<lf-group id="pick-decision" label="W?"><h2 id="pick-h">W?</h2><lf-options id="pick"${o}><lf-option id="opt-a" label="A"${s}><strong>A</strong></lf-option><lf-option id="opt-b" label="B"><strong>B</strong></lf-option></lf-options></lf-group>`;
        yield* c.writeHtml(J.inMain(grp("", "")));
        yield* c.stamp();
        for (const h of [J.inMain(grp(" settled", " selected")), J.PAGE])
          expect((yield* c.chk(h)).status).toBe(0);
      }),
    ));

  it(
    "validates reply widget markup against the current layer",
    { tags: ["integration"] },
    () =>
      J.withJourneyPage("leaf-reply-markup-", (c) =>
        Effect.gen(function* () {
          const noDiag = J.pagePackages().filter((p) => p !== "diagram");
          yield* c.ok(["page", "init", c.pageDir, ...J.pkgFlags(noDiag)]);
          yield* c.stamp();
          yield* c.ok(["page", "init", c.pageDir, ...J.pkgFlags(J.pagePackages())]);
          yield* c.stamp();
          yield* appendRawRecord(c.pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            attention: true,
            text: "hm",
          });
          const ref = yield* J.responseRef(c.pageDir, "c1");
          const reply = (m: string) =>
            c.cli(["thread", "reply", "--done", ref, "--text", `See:\n\n${m}`]);
          const bads = [
            [
              '<lf-diagram id="f">\n<pre>graph LR</pre><b>x</b></lf-diagram>',
              'its body is one <pre> (escape < and >) or <script type="text/plain"> holding the text',
            ],
            [
              '<lf-diagram id="f-raw">\n<script type="text/plain">\ngraph LR\n  A --> B\n</script></lf-diagram>',
              'a thread message can\'t hold a <script type="text/plain"> body',
            ],
          ] as const;
          for (const [m, msg] of bads) {
            const r = yield* reply(m);
            expect(r.exitCode).not.toBe(0);
            expect(JSON.parse(r.stdout).error).toContain(msg);
          }
          const good = yield* reply(
            '<lf-diagram id="f">\n<pre>\ngraph LR\n  A --> B\n</pre></lf-diagram>',
          );
          expect(good.exitCode, good.stdout + good.stderr).toBe(0);
          const last = (yield* c.events()).at(-1)!;
          expect([last.kind, last.author]).toEqual(["reply", "agent"]);
          expect(last.kind === "reply" && last.text).toMatch(/^See:\n\n<lf-diagram/);
        }),
      ),
  );

  it(
    "ships messages verbatim over /api/state without duplicating them in wire events",
    { tags: ["integration"] },
    () =>
      J.withJourneyPage("leaf-wire-msg-", (c) =>
        Effect.gen(function* () {
          yield* c.stamp();
          yield* appendRawRecord(c.pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            attention: true,
            text: "two things:\n\n- one\n- **two**",
          });
          const ref = yield* J.responseRef(c.pageDir, "c1");
          const body =
            'Fixed in `poll()`.\n\n<lf-diagram id="fix">\n<pre>\ngraph LR\n  A --> B\n</pre></lf-diagram>';
          yield* c.ok(["thread", "reply", "--done", ref, "--text", body]);
          const srv = yield* startPageServer({ pageDir: c.pageDir });
          const res = yield* J.apiReq(srv, "/api/state");
          expect(res.status).toBe(200);
          const state = JSON.parse(res.text);
          const [cm, rm] = state.browser.views["1"].thread.threads[0].msgs;
          expect(cm.text).toBe("two things:\n\n- one\n- **two**");
          expect(rm.text).toMatch(/^Fixed in `poll\(\)`\.\n\n<lf-diagram/);
          const wireIds = new Set(state.events.map((e: { id: string }) => e.id));
          expect([wireIds.has(cm.id), wireIds.has(rm.id)]).toEqual([false, false]);
        }),
      ),
  );
});
