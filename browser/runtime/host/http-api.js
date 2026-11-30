/* Compiled from http-api.ts by build/typescript.mjs; edit that file. */ /* A page names an explicit host grant; credentials and HTTP policy stay there.
   Fetching neither changes page state nor retries a failed request. A widget asks
   through `FetchFromConnection` (widget-services.js). */
import { pageUrl, serverReachable } from "../state/context.js";
import { requestJson } from "../transport/layer-client.js";

export async function fetchConnection(name        , path        ) {
  if (!serverReachable())
    throw new Error("HTTP connections are available in live pages.");
  return requestJson                                                                   (
    pageUrl(`api/connections/${encodeURIComponent(name)}`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    },
    "HTTP connection",
  );
}
