/* One offline document's resource addresses, allocated before native HTML parsing.

   The export's composed document, CSS resource bodies and runtime address table use
   the same tokens. Each captured body appears once in the file, the page's data
   values together as one; each token becomes one object URL shared by native
   elements, stylesheets, runtimeResource and the runtime's data reads. Module
   addresses and the import map share that allocator and module identity. document.write
   hands the existing composed source to the native parser, including classic scripts,
   import maps and declarative shadow trees; it creates no alternate renderer. */
type Resource = { mime: string; base64: string };
window.setTimeout(() => {
  const bundleScript = document.querySelector("script[data-lf-export]");
  if (!bundleScript) throw new Error("Offline delivery has no resource bundle");
  const exported: {
    prefix: string;
    document: string;
    resources: Record<string, Resource>;
  } = JSON.parse(bundleScript.textContent);
  const addresses: Map<string, string> = new Map();
  const reference = new RegExp(`${exported.prefix}[a-f0-9]{64}`, "g");
  const rebase = (source: string): string =>
    source.replace(reference, (token) => {
      const resource = exported.resources[token];
      return resource ? address(token, resource) : token;
    });
  function address(token: string, resource: Resource): string {
    const held = addresses.get(token);
    if (held !== undefined) return held;
    // Chrome before 140 has no `Uint8Array.fromBase64`.
    const decoded = window.atob(resource.base64);
    const bytes = new Uint8Array(decoded.length);
    for (let at = 0; at < decoded.length; at++) bytes[at] = decoded.charCodeAt(at);
    const body =
      resource.mime === "text/css"
        ? rebase(new window.TextDecoder().decode(bytes))
        : bytes;
    const url = URL.createObjectURL(new window.Blob([body], { type: resource.mime }));
    addresses.set(token, url);
    return url;
  }
  const source = rebase(exported.document);
  // Run outside the parser's script nesting: document.open() then retires the
  // readable outer document before the composed source enters the native parser.
  document.open();
  document.write(source);
  document.close();
}, 0);
