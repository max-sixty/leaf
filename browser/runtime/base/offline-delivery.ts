/* One offline document's resource addresses, allocated before native HTML parsing.

   The export's composed document, CSS resource bodies and runtime address table use
   the same tokens. The file holds them and each captured body as one gzipped JSON
   object, unpacked here; each token becomes one object URL shared by native elements,
   stylesheets and runtimeResource. A body stands after those it names. Module
   addresses and the import map share that allocator and module identity. document.write
   hands the existing composed source to the native parser, including classic scripts,
   import maps and declarative shadow trees; it creates no alternate renderer. */
type Resource = { mime: string; text: string } | { mime: string; base64: string };
(async () => {
  // Says the file's scripts never ran (server/serving/document-markers.ts).
  document.querySelector("style[data-lf-unstarted]")?.remove();
  const bundleScript = document.querySelector("script[data-lf-export]");
  if (!bundleScript) throw new Error("Offline delivery has no resource bundle");
  // Chrome before 140 has no `Uint8Array.fromBase64`, and Safari refuses to fetch a
  // `data:` address as long as a page of large pictures makes.
  const decode = (base64: string) => {
    const decoded = window.atob(base64);
    const bytes = new Uint8Array(decoded.length);
    for (let at = 0; at < decoded.length; at++) bytes[at] = decoded.charCodeAt(at);
    return new window.Blob([bytes]);
  };
  const exported: {
    prefix: string;
    document: string;
    resources: Record<string, Resource>;
  } = await new Response(
    decode(bundleScript.textContent)
      .stream()
      .pipeThrough(new window.DecompressionStream("gzip")),
  ).json();
  const addresses: Map<string, string> = new Map();
  const reference = new RegExp(`${exported.prefix}[a-f0-9]{64}`, "g");
  const rebase = (source: string): string =>
    source.replace(reference, (token) => addresses.get(token) ?? token);
  for (const [token, resource] of Object.entries(exported.resources)) {
    const body = "text" in resource ? rebase(resource.text) : decode(resource.base64);
    const file = new window.Blob([body], { type: resource.mime });
    addresses.set(token, URL.createObjectURL(file));
  }
  // The unpacking ends outside the parser's script nesting: document.open() then
  // retires the readable outer document before the composed source enters the native
  // parser.
  document.open();
  document.write(rebase(exported.document));
  document.close();
})().catch((error) => {
  document.documentElement.removeAttribute("data-lf-export-pending");
  throw error;
});
