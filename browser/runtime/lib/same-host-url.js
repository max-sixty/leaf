/* Compiled from same-host-url.ts by build/typescript.mjs; edit that file. */ /* Rewrites a neighboring Leaf page's URL onto the embedding browser's current scheme
   and hostname (keeping port and path) so forwarded or Tailscale hosts reach neighbor
   ports on the same origin host, and builds fragment deep links (`#thread=<id>`,
   `#<target>`) for live pages. */






export function rewriteSameHostUrl(rawUrl        , base          )         {
  const parsed = URL.parse(rawUrl);
  if (!parsed) return rawUrl;
  parsed.protocol = base.protocol;
  parsed.hostname = base.hostname;
  return parsed.href;
}

/** Deep-link URL for a framed or linked Leaf page. After an iframe's first load (once
 *  bootstrap has stripped `?t=` into the shared host cookie), pass `stripQuery: true` so
 *  switching to `#thread=<id>` or `#<target>` navigates in place without reloading. */
export function buildPageTargetUrl(
  rawUrl        ,
  base          ,
  options



    = {},
)         {
  const parsed = URL.parse(rewriteSameHostUrl(rawUrl, base));
  if (!parsed) return rawUrl;
  if (options.stripQuery) parsed.searchParams.delete("t");
  parsed.searchParams.delete("thread");
  if (options.thread) {
    parsed.hash = `#thread=${encodeURIComponent(options.thread)}`;
  } else if (options.target) {
    parsed.hash = `#${encodeURIComponent(options.target)}`;
  } else {
    parsed.hash = "";
  }
  return parsed.href;
}
