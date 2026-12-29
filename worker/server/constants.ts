/**
 * Constants shared between leaf.page's Cloudflare Worker (`worker/src/`) and the
 * Bun container adapter (`worker/server/`).
 */

/** Manifest written by `leaf-dev site build`, relative to the site root. */
export const SITE_MANIFEST = "_leaf/site.json";

/** Public origin of the hosted Leaf site. */
export const SITE_ORIGIN = "https://leaf.page";

/** Display name of the hosted website agent. */
export const WEBSITE_AGENT = "Agent";

/** HTTP port the website container server listens on inside the container. */
export const PORT = 8080;

/** The model that answers a visitor. A smaller one often says it made a change that the
 * page doesn't show. Thread titles run on Leaf's own `CODEX_MODEL`. */
export const HOSTED_MODEL = "gpt-6.2-sol";
