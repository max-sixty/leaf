/* Compiled from http-api.ts by build/typescript.mjs; edit that file. */ /* A page names an explicit host grant; credentials and HTTP policy stay there.
   Fetching neither changes page state nor retries a failed request. A widget asks
   through `FetchFromConnection` (effect-widget.js). */
import { pageUrl, serverReachable } from "../state/context.js";
import { ServerClient } from "../transport/server-client.js";
import { getService } from "../base/document-context.js";

export async function fetchConnection(name        , path        ) {
  if (!serverReachable())
    throw new Error("HTTP connections are available in live pages.");
  return getService(ServerClient).requestJson



    (
    pageUrl(`api/connections/${encodeURIComponent(name)}`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    },
    "HTTP connection",
  );
}
