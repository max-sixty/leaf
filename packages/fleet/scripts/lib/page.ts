/** The Fleet page a command works on, as its server gives it. */
import type { ServedState } from "../../../../browser/types/contract.js";
import { canonical, FleetError, message } from "./command.ts";
import { DIRECT, leaf, leafPages, type ListedPage } from "./harnesses.ts";

/** The URL a program on this machine reads the Fleet page at. */
export function fleetServer(page: string): string {
  const { server } = JSON.parse(leaf(["page", "state", page]));
  if (!server?.local_url) throw notServing(page);
  return server.local_url;
}

const notServing = (page: string) =>
  new FleetError(
    `${page} isn't serving; start it with \`leaf package run fleet start.ts\``,
  );

/** The serving Fleet page's own entry in `leaf page list`, and every listed page. */
export function fleetListing(page: string): Readonly<{
  own: ListedPage & { readonly local_url: string };
  pages: readonly ListedPage[];
}> {
  const pages = leafPages();
  const own = pages.find((entry) => canonical(entry.page) === canonical(page));
  if (!own?.local_url) throw notServing(page);
  return { own: { ...own, local_url: own.local_url }, pages };
}

/** `path` on the Fleet server at `url`, read with the key its URL carries, and held open
 *  as long as the server does. */
export async function fetchFleet(
  url: string,
  path: string,
  params: Readonly<Record<string, string>> = {},
): Promise<Response> {
  const address = new URL(url);
  address.pathname = path;
  address.hash = "";
  for (const [name, value] of Object.entries(params))
    address.searchParams.set(name, value);
  let failed: string;
  try {
    const response = await fetch(address, { timeout: false, ...DIRECT } as RequestInit);
    if (response.ok) return response;
    failed = `HTTP ${response.status}`;
  } catch (error) {
    failed = message(error);
  }
  throw new FleetError(`Fleet's server didn't answer ${path}: ${failed}`);
}

/** The value of one of the Fleet page's data sources, or undefined before it has one. */
export async function pageData<Value>(
  url: string,
  source: string,
): Promise<Value | undefined> {
  const state = (await (await fetchFleet(url, "/api/state")).json()) as ServedState;
  const entry = state.data.sources?.[source];
  return entry !== undefined && "value" in entry ? (entry.value as Value) : undefined;
}
