/* Compiled from document-identity.ts by build/typescript.mjs; edit that file. */ /* The immutable identity delivered with this document.
 *
 * The server's runtime markers say which revision and stamp the document is
 * (every delivery of a stamped revision writes `lf-version`, whatever its address,
 * so the address is never read for it),
 * and whether its executable graph can take a revision in place. Boot initializes the
 * single semantic publisher from this reading once `coreServicesLayer` supplies
 * `DocumentConfig`, before document preparation or root mount. Each sample receives its
 * own served identity through the same document delivery as an ordinary page.
 */
import { applicationState } from "./semantic-state.js";


const doc = typeof document !== "undefined" ? document : null;
const servedRevisionText = doc?.querySelector                 (
  'meta[name="lf-revision"][data-lf-runtime]',
)?.content;
export const servedRevision = servedRevisionText
  ? parseInt(servedRevisionText, 10)
  : null;
const servedStampMarker = doc?.querySelector                 (
  'meta[name="lf-version"][data-lf-runtime]',
);

export const servedReloadDigest = doc?.querySelector                 (
  'meta[name="lf-reload-digest"][data-lf-runtime]',
)?.content;

export function initializeServedDocument(
  config                                                              ,
) {
  applicationState.identify(
    servedRevision,
    servedStampMarker ? parseInt(servedStampMarker.content, 10) : null,
    config.liveRoot,
  );
  if (config.offlineInteractive) applicationState.setHostAvailable(false);
  servedStampMarker?.remove();
}
