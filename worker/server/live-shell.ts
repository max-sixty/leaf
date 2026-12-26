/**
 * Materialize the immutable HTTP half of a published Leaf page (`writeLiveShell`)
 * and build the canonical pre-mutation state reading (`initialState`).
 */
import { Effect, FileSystem, Path } from "effect";
import * as parse5 from "parse5";
import { capturePageSnapshot } from "../../server/pages/snapshot";
import { RefusedError } from "../../server/platform/refusals";
import { readEvents } from "../../server/records/events";
import { boundData } from "../../server/records/page-data";
import {
  composeDocument,
  deliveredResource,
  deliveryAddress,
  pageDelivery,
} from "../../server/serving/delivery";
import { SERVED_PATH_RE } from "../../server/serving/routes";
import { ServingRuntime } from "../../server/serving/runtime";
import { PageServices } from "../../server/serving/service-record";
import { grantedFiles } from "../../server/source/file-bindings";
import {
  latestRevision,
  listRevisions,
  loadRevision,
  versionRevisions,
} from "../../server/source/revisions";
import { MEDIA_DIR } from "../../server/source/urls";
import {
  canonicalPath,
  statIfExists,
  walkDirectoryFiles,
} from "../../server/storage/files";
import { PUBLICATION } from "./manifest";

const textEncoder = new TextEncoder();

const SOURCE_TEMPLATE_OPEN = '<template id="lf-source">';
const SOURCE_TEMPLATE_CLOSE = "</template>";
const NOSCRIPT_STRIPPED = new Set(["script", "template"]);
const NOSCRIPT_RAWTEXT = new Set(["style", "iframe", "noembed", "noframes", "xmp"]);

const stripNoscriptUnsafe = (
  nodes: Array<parse5.DefaultTreeAdapterTypes.ChildNode>,
): Array<parse5.DefaultTreeAdapterTypes.ChildNode> => {
  const kept: Array<parse5.DefaultTreeAdapterTypes.ChildNode> = [];
  for (const node of nodes) {
    if (node.nodeName === "#comment") continue;
    if ("tagName" in node) {
      const tag = node.tagName.toLowerCase();
      if (NOSCRIPT_STRIPPED.has(tag)) continue;
      if (tag === "noscript") {
        kept.push(...stripNoscriptUnsafe(node.childNodes));
        continue;
      }
      if (Array.isArray(node.attrs)) {
        node.attrs = node.attrs.filter((attr) => !/^on/i.test(attr.name));
      }
      if (NOSCRIPT_RAWTEXT.has(tag)) {
        for (const child of node.childNodes) {
          if ("value" in child && typeof child.value === "string") {
            child.value = child.value.replace(/<\/(noscript|template)/gi, "<\\/$1");
          }
        }
      } else if ("childNodes" in node && Array.isArray(node.childNodes)) {
        node.childNodes = stripNoscriptUnsafe(node.childNodes);
      }
    }
    kept.push(node);
  }
  return kept;
};

/**
 * Derive a script-free `<noscript>` fallback from `composeDocument`'s rebased
 * `<template id="lf-source">` body so published pages remain readable without JS.
 * Unwraps author `<noscript>` elements to preserve their fallback HTML while
 * stripping `<script>`, `<template>`, inline `on*` event attributes, and comments,
 * and neutralizes closing tags in rawtext/attributes so the fallback neither ends
 * `<noscript>` early in scripting-enabled parsers nor moves `rawSourceTemplate`'s
 * final `</template>`.
 */
export const noscriptFallback = (composedHtml: string): string => {
  const start = composedHtml.indexOf(SOURCE_TEMPLATE_OPEN);
  const end = composedHtml.lastIndexOf(SOURCE_TEMPLATE_CLOSE);
  if (start < 0 || end <= start) return "";
  const inner = composedHtml.slice(start + SOURCE_TEMPLATE_OPEN.length, end);
  const fragment = parse5.parseFragment(inner, { scriptingEnabled: false });
  fragment.childNodes = stripNoscriptUnsafe(fragment.childNodes);
  const serialized = parse5
    .serialize(fragment)
    .replace(/<\/(noscript|template)/gi, "&lt;/$1")
    .trim();
  return serialized.length > 0
    ? `<noscript data-lf-runtime>${serialized}</noscript>`
    : "";
};

/**
 * Build the canonical initial `ServedState` shared by visitors before any
 * private session mutation.
 */
export const initialState = Effect.fn("liveShell.initialState")(function* (
  pageDir: string,
  release: string,
  viewRevision?: number,
) {
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const events = yield* readEvents(canonicalDir);
  const active = latestRevision(events);
  if (active === null) {
    return yield* new RefusedError({
      reason: `${canonicalDir} has no active revision`,
    });
  }
  const latest = yield* loadRevision(canonicalDir, active, events);
  const data = yield* boundData(canonicalDir, latest.reading.registry, events);
  const preview = yield* pageServices
    .readPreview(canonicalDir)
    .pipe(Effect.orElseSucceed(() => undefined));
  const files = yield* grantedFiles(canonicalDir);

  const captured = yield* capturePageSnapshot(
    canonicalDir,
    latest.reading.document,
    active,
    {
      url: `/revisions/${latest.name}.html`,
      process: false,
      data,
      publication: PUBLICATION,
      preview,
      release,
      files,
    },
  );
  return viewRevision !== undefined
    ? yield* captured.sourceInput.stateFor(viewRevision)
    : captured.state;
});

/**
 * Write static HTML documents, revision browser assets, and content-addressed
 * media into `destination` without copying private session state.
 */
export const writeLiveShell = Effect.fn("liveShell.writeLiveShell")(
  function* (options: {
    readonly pageDir: string;
    readonly destination: string;
    readonly readings: ReadonlyMap<number, unknown>;
    readonly pageRoot?: string | undefined;
    readonly serverId?: string | undefined;
    readonly releaseId?: string | undefined;
    readonly assetRoot?: string | undefined;
    readonly head?: string | undefined;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const runtime = yield* ServingRuntime;
    const canonicalDir = yield* canonicalPath(options.pageDir);
    const pageRoot = options.pageRoot ?? "";
    const serverId = options.serverId ?? "published";
    const head = options.head ?? "";

    const events = yield* readEvents(canonicalDir);
    const active = latestRevision(events);
    if (active === null) {
      return yield* new RefusedError({
        reason: `${canonicalDir} has no active revision`,
      });
    }
    const revisions = listRevisions(events);
    const versions = versionRevisions(events);
    const reverseVersions = new Map<number, number>();
    for (const [version, rev] of versions) {
      reverseVersions.set(rev, version);
    }

    const writeUnique = Effect.fnUntraced(function* (
      relativePosix: string,
      body: Uint8Array,
    ) {
      const target = pathService.join(options.destination, ...relativePosix.split("/"));
      yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
      if ((yield* statIfExists(target)) !== undefined) {
        return yield* new RefusedError({
          reason: `live shell path already exists: ${target}`,
        });
      }
      yield* fs.writeFile(target, body);
    });

    const documents = new Map<number, Uint8Array>();
    const revisionNames = new Map<number, string>();

    for (const revision of revisions) {
      const loaded = yield* loadRevision(canonicalDir, revision, events);
      const exec = yield* runtime.executing(loaded.artifact, canonicalDir);
      revisionNames.set(revision, loaded.name);

      const relativeRoot = `revisions/${loaded.name}`;
      const baseRoot = (options.assetRoot ?? pageRoot).replace(/\/+$/, "");
      const revisionRoot = `${baseRoot}/${relativeRoot}`;
      const version = reverseVersions.get(revision) ?? null;

      const delivery = pageDelivery(exec.resources, {
        serverId,
        layerId: exec.layerIdentity,
        releaseId: options.releaseId,
        pageRoot,
        assetRoot: revisionRoot,
        marks: exec.marks,
      });
      const html = composeDocument({
        document: exec.document,
        revision,
        version,
        executable: exec.executable,
        resources: exec.resources,
        registry: exec.registry,
        delivery: {
          ...delivery,
          head,
          answer: { status: 200, headers: {}, body: options.readings.get(revision) },
        },
      });
      documents.set(revision, textEncoder.encode(html + noscriptFallback(html)));

      const address = deliveryAddress(pageRoot, revisionRoot);
      const logicalPaths = [
        ...new Set([...exec.resources.keys(), ...Object.keys(exec.widgetAliases)]),
      ].sort();
      for (const logical of logicalPaths) {
        const resource = deliveredResource(exec, logical, address);
        if (resource === undefined) {
          return yield* new RefusedError({
            reason: `missing revision resource ${logical} for r${revision}`,
          });
        }
        yield* writeUnique(
          `${relativeRoot}/${logical.replace(/^\/+/, "")}`,
          resource.data,
        );
      }
    }

    yield* writeUnique("index.html", documents.get(active)!);
    for (const [version, revision] of versions) {
      yield* writeUnique(`versions/v${version}.html`, documents.get(revision)!);
    }
    for (const revision of revisions) {
      yield* writeUnique(
        `revisions/${revisionNames.get(revision)!}.html`,
        documents.get(revision)!,
      );
    }

    const mediaFiles = yield* walkDirectoryFiles(
      pathService.join(canonicalDir, MEDIA_DIR),
      {
        includeDotfiles: false,
        regularFilesOnly: true,
      },
    );
    for (const file of mediaFiles) {
      const relative = `${MEDIA_DIR}/${file.relPath}`;
      if (SERVED_PATH_RE.test(`/${relative}`)) {
        yield* writeUnique(relative, yield* fs.readFile(file.fullPath));
      }
    }
  },
);
