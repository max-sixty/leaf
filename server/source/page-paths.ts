/**
 * The paths beneath a page's root where it serves a stamped version's document and
 * each revision's document and resources. The local server, the static export and the
 * hosted Worker all build them here, so a page answers at the same paths wherever it is
 * served. Has no imports, so the Worker's edge handler can load it.
 */

/** A stamped version's document: `versions/v3.html`. */
export const versionDocument = (version: number): string => `versions/v${version}.html`;

/** A path under the revisions directory, such as the root a revision's resources are
 * served under. */
export const revisionPath = (name: string): string => `revisions/${name}`;

/** A revision's document, from its name without the extension: `revisions/r2-….html`. */
export const revisionDocument = (name: string): string => revisionPath(`${name}.html`);
