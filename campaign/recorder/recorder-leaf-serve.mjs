// Serves one of Leaf's authored pages as the browser tests do, with the agent's side to act.
import { startLeafHost } from "../../tests/e2e/harness/leaf-host.ts";
import { createPageTemplateCache, createServeFixture } from "../../tests/e2e/harness/serve.ts";
import { createIsolatedSession, FIREFOX_PREFS, LINUX_FONTCONFIG } from "../../tests/e2e/harness/session.ts";
import * as pw from "playwright-core";
export async function leaf() {
  const s = createIsolatedSession();
  const host = startLeafHost(s.env);
  const templates = createPageTemplateCache(host, s);
  /** Serve one page in a session of its own, since a session claims one page. */
  const open = async (name) => {
    const own = createIsolatedSession();
    const serve = createServeFixture(own.dir, own.env, templates, host);
    const served = await serve.authored(name);
    const reply = await served.claimForCodex();
    return { ...served, served, reply, close: async () => { await serve.stopAll(); own.cleanup(); } };
  };
  return { open, host, close: async () => { host.dispose(); s.cleanup(); } };
}
export const launch = (name) =>
  pw[name].launch({ env: { ...process.env, FONTCONFIG_FILE: LINUX_FONTCONFIG }, ...(name === "firefox" && { firefoxUserPrefs: { ...FIREFOX_PREFS } }) });
