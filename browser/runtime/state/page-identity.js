/* Compiled from page-identity.ts by build/typescript.mjs; edit that file. */ /* The document's rendering identity, captured as structured data before About this
 * page presents its diagnostics. */
import { DELIVERY, runtime } from "./context.js";

export function pageIdentity() {
  const state = runtime.state;
  const url = new URL(location.href);
  url.searchParams.delete("t");
  return structuredClone({
    url: String(url),
    delivery: DELIVERY,
    layer: state?.layer ?? null,
    preview: state?.preview ?? null,
    session_reference: runtime.sessionReference,
    browser: {
      user_agent: navigator.userAgent,
      webdriver: navigator.webdriver === true,
    },
  });
}
