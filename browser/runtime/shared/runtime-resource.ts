/* Where this document's delivery put Leaf's own files: under the layer's address on a
   page server, and in the table an interactive export carries. */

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

/** What an interactive export carries for its runtime, or null on a served page. */
export const offlinePayload = (doc: Document) => {
  const marker = doc.querySelector(
    'script[type="application/json"][data-lf-runtime][data-lf-offline]',
  );
  return marker && JSON.parse(marker.textContent || "null");
};

/** Reads the address of a file of Leaf's by its path, undefined for one an export left
 *  out. */
export const resourceAddress = (doc: Document, offline = offlinePayload(doc)) => {
  const root = layerRoot(doc);
  return (path: string): string | undefined => {
    if (offline === null)
      return root ? new URL(`.${path}`, new URL(root, doc.baseURI)).href : path;
    const located = new URL(path, doc.baseURI);
    const resource = offline.resources[located.pathname];
    return typeof resource === "string" ? resource + located.hash : undefined;
  };
};
