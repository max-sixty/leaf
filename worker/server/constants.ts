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

/** What a visitor reads where a limit refuses them: as the answer to a comment the page
 * took, as why the page took nothing, or in place of a file or a live sample they only
 * opened the page to read. */
export const RATE_LIMITED =
  "This public demo is busy right now. Wait a minute, then try again.";

/** HTTP port the website container server listens on inside the container. */
export const PORT = 8080;

/** The model the hosted website runs and pays for (turns and thread titles). */
export const HOSTED_MODEL = CODEX_MODEL;
