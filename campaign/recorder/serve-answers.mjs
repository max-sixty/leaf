// Serves a page of this checkout through the tests' harness and acts as its agent.
import fs from "node:fs";
import path from "node:path";
const H = path.resolve(process.env.LEAF ?? process.cwd(), "tests/e2e/harness");
const { createIsolatedSession } = await import(`${H}/session.ts`);
const { startLeafHost } = await import(`${H}/leaf-host.ts`);
const { createPageTemplateCache, createServeFixture, authenticatedUrl } = await import(`${H}/serve.ts`);

export function open() {
  const session = createIsolatedSession();
  const host = startLeafHost(session.env);
  const serve = createServeFixture(session.dir, session.env, createPageTemplateCache(host, session), host);
  return {
    serve,
    host,
    async close() {
      await serve.stopAll().catch(() => {});
      host.dispose();
      session.cleanup();
    },
  };
}
export { authenticatedUrl, fs };
