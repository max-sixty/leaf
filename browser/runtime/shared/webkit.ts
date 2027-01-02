/* Whether the browser draws with WebKit, as Safari and every browser on an iPhone does,
   for a gap no feature check can see (browser-support.md), told as CodeMirror tells it. */
export const WEBKIT = /Apple Computer/.test(navigator.vendor);
