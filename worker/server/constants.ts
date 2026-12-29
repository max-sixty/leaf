/**
 * Constants shared between leaf.page's Cloudflare Worker (`worker/src/`) and the
 * Bun container adapter (`worker/server/`).
 */
import { CODEX_MODEL } from "../../server/agents/inference/codex-model";

/** Manifest written by `leaf-dev site build`, relative to the site root. */
export const SITE_MANIFEST = "_leaf/site.json";

/** Public origin of the hosted Leaf site. */
export const SITE_ORIGIN = "https://leaf.page";

/** Display name of the hosted website agent. */
export const WEBSITE_AGENT = "Agent";

/** HTTP port the website container server listens on inside the container. */
export const PORT = 8080;

/** The model the hosted website runs and pays for (turns and thread titles). */
export const HOSTED_MODEL = CODEX_MODEL;
