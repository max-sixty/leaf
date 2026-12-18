/* Compiled from website_server.ts by build/typescript.mjs; edit that file. */ /* What dev/tests/browser/test_website_server.py does inside a stand-in page that has an
   entry script and no runtime: it answers readiness as the runtime's entry does
   (readings/presentation.ts, `pageReadiness`), which the release verifier reads. */

/** Have the page's entry script answer readiness as a runtime's would whose page has
 *  finished presenting where `presented`, and has yet to otherwise. */
export function standReadiness(presented         )       {
  const script = document.querySelector("script[data-lf-entry]");
  if (!(script instanceof HTMLScriptElement))
    throw new Error("the page has no entry script");
  script.lfReadiness = () => (presented ? null : "presented");
}
