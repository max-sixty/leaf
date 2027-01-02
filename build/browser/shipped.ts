/**
 * What every third-party bundle Leaf commits must be, and what it must carry.
 *
 * Every bundle `build/vendor.ts` writes passes through this module, so one parser
 * decides whether an output loads in an export, and one writer states the licenses of
 * the packages that reached it.
 *
 * An export loads only the modules it embeds, and a module it cannot embed is one
 * careless import away: a bundler splits a chunk out behind every `import()`, and a
 * CommonJS dependency left unbundled reaches for `require`. A bundle that does either
 * draws in a developer's served page, which serves every module, and fails in a user's
 * export. So the check reads the parsed module rather than its text: a grammar that
 * carries `import(` as data, as Pierre's TextMate grammars do, is ordinary.
 *
 * A static import may name only a local path. Whether its target exists is a fact of
 * the served layout rather than of the bundle, and capturing a revision refuses a
 * missing one (server/source/revisions.ts, `captureCandidateArtifact`).
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { parse, type AnyNode } from "acorn";

const LOCAL = /^(?:\/(?!\/)|\.{1,2}\/)/;

interface PackageManifest {
  readonly name: string;
  readonly version?: string;
  readonly license?: string;
  readonly repository?: string | { readonly url: string };
  readonly dependencies?: Readonly<Record<string, string>>;
}

export interface BundleMetafile {
  readonly outputs: Readonly<
    Record<
      string,
      {
        readonly inputs: Readonly<Record<string, { readonly bytesInOutput: number }>>;
      }
    >
  >;
}

export const isNode = (value: unknown): value is AnyNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

/** Refuse a module that loads another at run time or imports what no page serves. */
export function checkModule(source: string, name = "<module>"): void {
  const parsed = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
  });
  const refuse = (node: AnyNode, reason: string): never => {
    const line = node.loc?.start.line ?? 0;
    throw new Error(`${name}:${line}: ${reason}, which an export cannot load`);
  };
  function visit(node: AnyNode): void {
    if (node.type === "ImportExpression")
      refuse(node, "import() loads a module at run time");
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source &&
      !LOCAL.test(String(node.source.value))
    )
      refuse(node, `it imports ${JSON.stringify(node.source.value)}, not a local path`);
    if (
      node.type === "CallExpression" &&
      node.callee.type === "Identifier" &&
      node.callee.name === "require"
    )
      refuse(node, "require() loads a module at run time");
    Object.values(node).flat().filter(isNode).forEach(visit);
  }
  visit(parsed);
}

/** The package directory an input path sits in, or undefined outside `node_modules`. */
function packageRoot(input: string, cwd: string): string | undefined {
  const at = input.lastIndexOf("node_modules/");
  if (at === -1) return undefined;
  const parts = input.slice(at).split("/");
  const name = parts.slice(0, parts[1]?.startsWith("@") ? 3 : 2);
  return path.resolve(cwd, input.slice(0, at), ...name);
}

/** The directory Node resolves a dependency `name` of the package at `root` to. */
function dependencyRoot(root: string, name: string): string | undefined {
  for (let dir = root; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const candidate =
      path.basename(dir) === "node_modules"
        ? path.join(dir, name)
        : path.join(dir, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json")))
      return realpathSync(candidate);
  }
  return undefined;
}

/**
 * Each package directory whose code an esbuild metafile says reached an output.
 *
 * The metafile's top-level `inputs` also lists every file the bundler read and then
 * shook out entirely, such as the HTML, CSS, and JavaScript grammars CodeMirror's
 * Markdown package imports; an output's own `inputs` with bytes in it does not.
 *
 * A package can also ship a prebuilt file with its dependencies already inlined, as
 * Plot's `dist/plot.js` carries `interval-tree-1d` and `d3-array`'s carries
 * `internmap`. The bundler never opens such a dependency, so no input names it, and
 * nothing in the build tells it apart from a declared dependency that ships nowhere,
 * such as the server shim `lit-element` declares. So the caller names the inlined
 * packages in `inlined`, and a package it names counts as reached wherever a reached
 * package declares it.
 */
export function bundledPackages(
  metafile: BundleMetafile,
  cwd: string,
  inlined: readonly string[] = [],
): string[] {
  const roots = new Set<string>(
    Object.values(metafile.outputs).flatMap((output) =>
      Object.entries(output.inputs)
        .filter(([, input]) => input.bytesInOutput > 0)
        .map(([name]) => packageRoot(name, cwd))
        .filter((dir): dir is string => dir !== undefined),
    ),
  );
  const wanted = new Set(inlined);
  const found = new Set<string>();
  const pending = wanted.size > 0 ? [...roots] : [];
  while (pending.length > 0) {
    const root = pending.pop();
    if (root === undefined) continue;
    const manifest = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as PackageManifest;
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (!wanted.has(name)) continue;
      const dependency = dependencyRoot(root, name);
      if (dependency === undefined) continue;
      found.add(name);
      if (roots.has(dependency)) continue;
      roots.add(dependency);
      pending.push(dependency);
    }
  }
  const missing = [...wanted].filter((name) => !found.has(name));
  if (missing.length > 0)
    throw new Error(`no reached package depends on the inlined ${missing.join(", ")}`);
  return [...roots].sort();
}

/** The web address of a package's repository, which MPL-2.0 has a bundle state. npm takes
 * any Git address there, or `owner/name` for one on GitHub. */
function repositoryUrl({ repository }: PackageManifest): string | undefined {
  const address = typeof repository === "string" ? repository : repository?.url;
  const [, host = "github.com", name] =
    address?.match(/^(?:.*?(?:\/\/|@)(?:git@)?([^/:]+)[/:])?(.+?)(?:\.git)?$/) ?? [];
  return name && `https://${host}/${name}`;
}

const LICENSE = /^(?:licen[cs]e|copying)(?:[.-]|$)/i;
const NOTICE = /^(?:notice|third[-_]party[-_]notices)(?:\.|$)/i;

/**
 * The license text of each package, and every other notice it ships to be passed on.
 *
 * A package's license file comes first under its name, version, declared license, and
 * the address of its source where its manifest gives one.
 * Package sections sort by name and version, independent of installation paths.
 * Further documents follow under their path: a second license file, an Apache NOTICE,
 * and a renderer's own `THIRD_PARTY_NOTICES` with the texts it keeps in `LICENSES/`.
 */
export function licenseNotices(
  title: string,
  packageRoots: readonly string[],
  fallbacks: Readonly<Record<string, string>> = {},
): string {
  const sections = packageRoots
    .map((root) => {
      const manifest = JSON.parse(
        readFileSync(path.join(root, "package.json"), "utf8"),
      ) as PackageManifest;
      const files = readdirSync(root)
        .filter((file) => statSync(path.join(root, file)).isFile())
        .sort();
      const [license, ...licenses] = files.filter((file) => LICENSE.test(file));
      const fallback = license === undefined ? fallbacks[manifest.name] : undefined;
      if (license === undefined && fallback === undefined)
        throw new Error(`no license file shipped by ${manifest.name}`);
      const bundled = path.join(root, "LICENSES");
      const documents = [
        ...licenses,
        ...files.filter((file) => NOTICE.test(file)),
        ...(statSync(bundled, { throwIfNoEntry: false })?.isDirectory()
          ? readdirSync(bundled)
              .sort()
              .map((file) => `LICENSES/${file}`)
          : []),
      ];
      const text = (filePath: string) =>
        readFileSync(filePath, "utf8").replaceAll("\r\n", "\n").trim();
      const licenseText = text(
        license !== undefined ? path.join(root, license) : fallback!,
      );
      const source = repositoryUrl(manifest);
      return [
        `===== ${manifest.name} ${manifest.version} (${manifest.license}) =====\n` +
          (source ? `Source: ${source}\n\n` : "") +
          licenseText,
        ...documents.map(
          (file) =>
            `===== ${manifest.name}: ${file} =====\n${text(path.join(root, file))}`,
        ),
      ].join("\n\n");
    })
    .sort();
  return `Third-party licenses for ${title}\n\n${sections.join("\n\n")}\n`;
}
