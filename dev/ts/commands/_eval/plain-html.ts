/**
 * Serve and load ordinary HTML, with no Leaf payload, server or runtime: the plain-HTML
 * control of the authoring evals, a file a browser opens as written.
 *
 * The server answers with the directory's files and nothing else. A browser's own favicon
 * request answers 204 where the page brings none, so a page's request failures are its
 * own.
 */
import path from "node:path";
import { Effect } from "effect";
import type { Page } from "playwright-core";
import { isDir, isFile } from "../../lib/fixtures.ts";

const decoded = (pathname: string): string | null => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
};

const answer = (directory: string, request: Request): Response => {
  const { pathname, search } = new URL(request.url);
  const missing = new Response(null, {
    status: pathname === "/favicon.ico" ? 204 : 404,
  });
  const asked = decoded(pathname);
  if (asked === null || asked.includes("\0")) return missing;
  const target = path.join(directory, asked);
  // An encoded slash hides a `..` from the URL parser.
  if (path.relative(directory, target).split(path.sep)[0] === "..") return missing;
  const index = path.join(target, "index.html");
  if (isDir(target) && !asked.endsWith("/") && isFile(index)) {
    return new Response(null, {
      status: 301,
      headers: { location: `${pathname}/${search}` },
    });
  }
  const file = isDir(target) ? index : target;
  if (!isFile(file)) return missing;
  const body = Bun.file(file);
  // Bun's type names UTF-8, which would stand in for a declaration the page left out.
  return new Response(body, {
    headers: { "content-type": body.type.split(";", 1)[0]! },
  });
};

/** Serve `directory` until the scope closes, and return its root URL, ending in `/`. */
export const servePlainHtml = (directory: string) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => answer(directory, request),
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${server.port}/`));

/** Wait for the fonts and images an ordinary document declares. */
const settlePlainHtml = async (view: Page): Promise<void> => {
  await view.evaluate(() => document.fonts.ready.then(() => undefined));
  await view.waitForFunction(() =>
    Array.from(document.images).every((image) => image.complete),
  );
};

export const loadPlainHtml = async (view: Page, url: string): Promise<void> => {
  await view.goto(url, { waitUntil: "load" });
  await settlePlainHtml(view);
};
