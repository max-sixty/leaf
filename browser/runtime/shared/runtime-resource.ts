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

const readDelivery = () => {
  const root = layerRoot(document);
  const marker = document.querySelector<HTMLScriptElement>(
    'script[type="application/json"][data-lf-runtime][data-lf-offline]',
  );
  /** What an interactive export carries for its runtime, or null on a served page. */
  const payload = marker && JSON.parse(marker.textContent || "null");
  return {
    marker,
    payload,
    /** The address of a file of Leaf's, undefined for one an export left out. */
    addressOf(path: string): string | undefined {
      if (payload === null)
        return root ? new URL(`.${path}`, new URL(root, document.baseURI)).href : path;
      const located = new URL(path, document.baseURI);
      const resource = payload.resources[located.pathname];
      return typeof resource === "string" ? resource + located.hash : undefined;
    },
  };
};

let delivery: ReturnType<typeof readDelivery> | undefined;
/** How this document is delivered: its offline marker and payload, and where Leaf's files
 *  are. Read at the first call, as a library that bundles this module loads without a
 *  document, and once, since an export's payload holds every file it carries. */
export const documentDelivery = () => (delivery ??= readDelivery());
