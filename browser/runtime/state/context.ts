/* Shared mechanical runtime context: which address this document is and how a server
   delivered it, the interactive export's payload, and read-only views of the semantic
   root. Accepted facts are never installed here independently of application
   publication. */
import { Context, Layer } from "/vendor/effect-ui.js";
import { selectPart } from "./semantic-state.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import type { AuthoredAllocations } from "../../types/contract.js";
import type { SemanticDocument } from "./semantic-application.js";

export type DocumentDelivery = Readonly<{
  layer: string | undefined;
  release: string | undefined;
  runtime: string | undefined;
  probe: string | undefined;
}>;

export type DocumentConfigShape = Readonly<{
  liveRoot: boolean;
  pageRoot: string | null;
  delivery: DocumentDelivery;
  shareRoot: string | undefined;
  annotationMode: AuthoredAllocations["data-annotations"];
  offlineInteractive: boolean;
  pageUrl: (path: string) => string;
  runtimeModule: (path: string) => string;
  runtimeResource: (path: string) => string;
  isOfflineMediaUrl: (url: string) => boolean;
  offlineState: () => Promise<any>;
}>;

// Where a delivered document's captured layer is addressed. The entry names an
// immutable address for what the document runs, which a page server shares among
// revisions that differ only in their document; the registry probe may instead name
// the mutable page root so startup can detect a newer layer. Empty where nothing
// declared an entry.
export const layerRoot = (doc: Document | DocumentFragment | Element) => {
  const entry: HTMLScriptElement | null = doc.querySelector(
    "script[data-lf-runtime][data-lf-entry]",
  );
  return entry?.dataset.lfEntry?.replace(/leaf\.js$/, "") ?? "";
};

export function shareUrl(root: string) {
  const url = new URL(root);
  url.pathname = location.pathname;
  const access = [...url.searchParams];
  url.search = location.search;
  for (const [key, value] of access) url.searchParams.set(key, value);
  url.hash = location.hash;
  return url.href;
}

/** Read a document's mechanical delivery and addressing configuration from its DOM markers. */
let cachedConfig: {
  doc: Document;
  signature: string;
  offlineMarker: HTMLScriptElement | null;
  offlineText: string;
  value: DocumentConfigShape;
} | null = null;

function readDocumentConfig(doc: Document = document): DocumentConfigShape {
  const pagePath = doc.location?.pathname ?? location.pathname;
  const liveRoot = pagePath.endsWith("/");
  const pageRoot =
    doc.querySelector<HTMLLinkElement>('link[rel="canonical"][data-lf-runtime]')
      ?.href ?? null;
  const served = doc.querySelector<HTMLScriptElement>(
    "script[data-lf-runtime][data-lf-server]",
  );
  const offlineMarker = doc.querySelector<HTMLScriptElement>(
    'script[type="application/json"][data-lf-runtime][data-lf-offline]',
  );
  const delivery: DocumentDelivery = Object.freeze({
    layer: (served ?? offlineMarker)?.dataset.lfLayer,
    release: served?.dataset.lfRelease,
    runtime: served?.dataset.lfRuntimeIdentity,
    probe: served?.dataset.lfProbe,
  });
  const shareRoot = served?.dataset.lfShareUrl;
  type Allocations = AuthoredAllocations;
  const allocation = <A extends keyof Allocations>(name: A): Allocations[A] | null =>
    doc.body?.getAttribute(name) as Allocations[A] | null;
  const annotationMode: Allocations["data-annotations"] =
    allocation("data-annotations") ?? "overlay";
  const servedLayerRoot = layerRoot(doc);
  const offlineText = offlineMarker?.textContent ?? "";
  const signature = [
    pagePath,
    doc.baseURI,
    pageRoot ?? "",
    delivery.layer ?? "",
    delivery.release ?? "",
    delivery.runtime ?? "",
    delivery.probe ?? "",
    shareRoot ?? "",
    annotationMode,
    servedLayerRoot ?? "",
  ].join("\0");
  if (
    cachedConfig &&
    cachedConfig.doc === doc &&
    cachedConfig.signature === signature &&
    cachedConfig.offlineMarker === offlineMarker &&
    cachedConfig.offlineText === offlineText
  ) {
    return cachedConfig.value;
  }
  const offlinePayload = offlineMarker
    ? JSON.parse(offlineText || "null")
    : null;
  const offlineInteractive = offlinePayload !== null;
  const offlineMediaUrls: ReadonlySet<string> = new Set(
    offlinePayload
      ? Object.entries(offlinePayload.resources as Record<string, string>)
          .filter(([path]) => path.startsWith("/media/"))
          .map(([, url]) => url)
      : [],
  );
  const pageUrl = (path: string) => new URL(path, pageRoot ?? undefined).href;
  const isOfflineMediaUrl = (url: string) => {
    if (!offlineMediaUrls.size) return false;
    const hash = url.indexOf("#");
    return offlineMediaUrls.has(hash === -1 ? url : url.slice(0, hash));
  };
  const offlineState = async () => {
    if (!offlineInteractive) return null;
    const state = structuredClone(offlinePayload.state);
    const { body } = await fetch(offlinePayload.data);
    const values = await new Response(
      (body as ReadableStream<BufferSource>).pipeThrough(
        new globalThis.DecompressionStream("gzip"),
      ),
    ).json();
    for (const [source, value] of Object.entries(values))
      state.data.sources[source].value = value;
    return state;
  };
  const runtimeModule = (path: string) =>
    offlineInteractive ? `leaf:${path.startsWith("/") ? path : `/${path}`}` : path;
  const runtimeResource = (path: string) => {
    if (!offlineInteractive)
      return servedLayerRoot
        ? new URL(`.${path}`, new URL(servedLayerRoot, doc.baseURI)).href
        : path;
    const located = new URL(path, doc.baseURI);
    const resource = offlinePayload.resources[located.pathname];
    if (typeof resource !== "string")
      throw new Error(`Leaf's interactive export is missing ${path}`);
    return resource + located.hash;
  };
  const value = Object.freeze({
    liveRoot,
    pageRoot,
    delivery,
    shareRoot,
    annotationMode,
    offlineInteractive,
    pageUrl,
    runtimeModule,
    runtimeResource,
    isOfflineMediaUrl,
    offlineState,
  });
  cachedConfig = {
    doc,
    signature,
    offlineMarker,
    offlineText,
    value,
  };
  return value;
}

export class DocumentConfig extends Context.Service<
  DocumentConfig,
  DocumentConfigShape
>()("leaf/DocumentConfig") {
  static readonly layer = Layer.sync(DocumentConfig, () =>
    readDocumentConfig(document),
  );
}

// ---------- unported module exports (until remaining chrome owners move onto DocumentConfig) ----------
// Read once for legacy synchronous imports; root Layers compose `DocumentConfig.layer`.
const initialConfig = readDocumentConfig(document);
export const LIVE_ROOT = initialConfig.liveRoot;
export const PAGE_ROOT = initialConfig.pageRoot;
export const DELIVERY = initialConfig.delivery;
export const SHARE_ROOT = initialConfig.shareRoot;
export const pageUrl = initialConfig.pageUrl;
export const annotationMode = initialConfig.annotationMode;
export const offlineInteractive = initialConfig.offlineInteractive;
export const isOfflineMediaUrl = initialConfig.isOfflineMediaUrl;
export const runtimeModule = initialConfig.runtimeModule;
export const runtimeResource = initialConfig.runtimeResource;

// Each part of the root the runtime reads, through its own selection (`selectPart`),
// which a reader follows through `get` (`runtimeAtoms`), and the getters of `runtime`
// read once (`readAtom`).
const activePart = selectPart((root) => root.authoritative?.active ?? null);
const browserPart = selectPart((root) => root.authoritative?.browser ?? null);
const revisionPart = selectPart((root) => root.document.revision);
const currentStampPart = selectPart((root) => {
  const active = root.authoritative?.active ?? null;
  const shown = active && root.document.revision === active.revision ? active : null;
  return root.document.live && shown ? shown.version : (root.document.stamp ?? null);
});
const currentLabelPart = selectPart((root) => {
  const active = root.authoritative?.active ?? null;
  const shown = active && root.document.revision === active.revision ? active : null;
  if (root.document.live && shown) return shown.label;
  const stamp = root.document.stamp ?? null;
  return stamp === null ? null : `v${stamp}`;
});
const statePart = selectPart((root) => root.authoritative);
const versionsPart = selectPart((root) => root.authoritative?.versions ?? []);
const revisionLabelsPart = selectPart((root) => root.authoritative?.revision_labels);
const seenPart = selectPart((root) => root.authoritative?.seen ?? null);
const viewPart = selectPart((root) => root.effective.view);
const undoPart = selectPart((root) => root.effective.view?.undo ?? []);
const unresolvedPart = selectPart((root) => root.unresolved);
const livePart = selectPart((root) => root.document.live);
const phasePart = selectPart((root) => root.phase);
const documentPart = selectPart((root) => root.document);
const workflowsPart = selectPart((root) => root.effective.workflows);
const dataPart = selectPart((root) => root.data);
const seqPart = selectPart(
  (root) => root.authoritative?.browser.basis.through_seq ?? null,
);
const readingPart = selectPart((root) => root.authoritative?.reading ?? null);

export const runtimeAtoms = Object.freeze({
  active: activePart.atom,
  browser: browserPart.atom,
  revision: revisionPart.atom,
  live: livePart.atom,
  currentStamp: currentStampPart.atom,
  currentLabel: currentLabelPart.atom,
  state: statePart.atom,
  versions: versionsPart.atom,
  revisionLabels: revisionLabelsPart.atom,
  seen: seenPart.atom,
  view: viewPart.atom,
  undo: undoPart.atom,
  unresolved: unresolvedPart.atom,
  phase: phasePart.atom,
  document: documentPart.atom,
  workflows: workflowsPart.atom,
  data: dataPart.atom,
  seq: seqPart.atom,
  reading: readingPart.atom,
});

// Whether a host capability, such as a bound file, a connection or the model, can
// reach the page's server: a live page's, not an export's or a capture's.
export const serverReachable = () =>
  !offlineInteractive && Boolean(readAtom(runtimeAtoms.live));
export const serverReachableWith = (get: AtomRead) =>
  !offlineInteractive && Boolean(get(runtimeAtoms.live));

// Capture the active reading together with the revision that qualifies it.
const shownActive = () => {
  const active = readAtom(runtimeAtoms.active);
  return active && readAtom(runtimeAtoms.revision) === active.revision ? active : null;
};

// Each getter reads its part once, as a press or a send reads it; a reader that follows
// one reads it through `get` (`runtimeAtoms`).
export const runtime = {
  get active() {
    return readAtom(runtimeAtoms.active);
  },
  get browser() {
    return readAtom(runtimeAtoms.browser);
  },
  // Whether the document shows the active revision. Activation only moves forward
  // (the publisher refuses an answer whose active revision went back), so a document
  // showing any other revision is behind it: an older pin, or a tab the agent has
  // since revised.
  get showsActive() {
    return shownActive() !== null;
  },
  get currentLabel() {
    return readAtom(runtimeAtoms.currentLabel);
  },
  get currentRevision() {
    return readAtom(runtimeAtoms.revision);
  },
  get currentStamp() {
    return readAtom(runtimeAtoms.currentStamp);
  },
  get data() {
    return readAtom(runtimeAtoms.data);
  },
  get lastEventSeq() {
    return readAtom(runtimeAtoms.seq);
  },
  get reading() {
    return readAtom(runtimeAtoms.reading);
  },
  sessionReference: null as string | null,
  // Whether the server's latest answer refused this tab's key (`transport/layer-client.js`).
  keyRefused: false,
  get state() {
    return readAtom(runtimeAtoms.state);
  },
  // The layer's `registry.json`, which fills this once it loads (registry.js).
  registry: {} as SemanticDocument["registry"] & Record<string, any>,
  get statePhase() {
    return readAtom(runtimeAtoms.phase);
  },
  get versions() {
    return readAtom(runtimeAtoms.versions);
  },
  // The newest revision any tab showed the page's user (host/since-seen.js), or null.
  get seen() {
    return readAtom(runtimeAtoms.seen);
  },
  get workflows() {
    return readAtom(runtimeAtoms.workflows);
  },
  // The shown revision's server view, less its basis, as the publisher resolved it.
  get view() {
    return readAtom(runtimeAtoms.view);
  },
  // The gestures that can still be taken back, newest first; empty between versions.
  get undo() {
    return readAtom(runtimeAtoms.undo);
  },
};
