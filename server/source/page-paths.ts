/**
 * The paths and route patterns beneath a page's root for stamped versions,
 * revisions, and live samples. The local server, static export, and hosted
 * Worker all share them here so every surface matches and builds the same paths.
 * Has no imports, so the Worker's edge handler can load it.
 */

const REVISION_NAME_PATTERN = "r([1-9][0-9]*)-[a-f0-9]{16}";
const SAMPLE_ID_PATTERN = "[a-f0-9]{32}";
const SAMPLE_OBJECT_PATTERN = "[a-f0-9]{64}";
const SAMPLE_SEGMENT_PATTERN = `${SAMPLE_ID_PATTERN}(?:~${SAMPLE_OBJECT_PATTERN})?`;

/** A stamped version's document: `versions/v3.html`. */
export const versionDocument = (version: number): string => `versions/v${version}.html`;

/** A path under the revisions directory, such as the root a revision's resources are
 * served under. */
export const revisionPath = (name: string): string => `revisions/${name}`;

/** A revision's document, from its name without the extension: `revisions/r2-….html`. */
export const revisionDocument = (name: string): string => revisionPath(`${name}.html`);

/** The directory a link's page files are served under, as the latest revision has them. */
export const LATEST_DIR = "latest";

/** Revision activation name without `.html` (`r2-<16hex>`), capturing the revision number. */
export const REVISION_NAME_RE = new RegExp(`^${REVISION_NAME_PATTERN}$`);

/** Revision document filename (`r2-<16hex>.html`), capturing the revision number. */
export const REVISION_DOC_RE = new RegExp(`^${REVISION_NAME_PATTERN}\\.html$`);

/** Version document filename (`v3.html`), capturing the version number. */
export const VERSION_DOC_RE = /^v([1-9][0-9]*)\.html$/;

/** One or more sample route segments, as an interaction `sample` address carries. */
export const SAMPLE_ADDRESS_RE = new RegExp(
  `^(?:/api/samples/${SAMPLE_SEGMENT_PATTERN})+$`,
);

/** Leading sample route prefix(es) on a page-relative path, for stripping to the inner route. */
export const SAMPLE_ROOTS_RE = new RegExp(
  `^(?:/api/samples/${SAMPLE_SEGMENT_PATTERN}(?=/|$))+`,
);

/** Page-relative path addressing a child sample (with or without an inner path). */
export const SAMPLE_ROUTE_RE = new RegExp(
  `^/api/samples/(${SAMPLE_SEGMENT_PATTERN})(/.*)?$`,
);

/** Hosted sample route, capturing its page's root, the path beneath that, and the Durable Object id. */
export const SAMPLE_OBJECT_ROUTE_RE = new RegExp(
  `^(.*?)(/api/samples/${SAMPLE_ID_PATTERN}~(${SAMPLE_OBJECT_PATTERN})(?:/.*)?)$`,
);
