/* Compiled from drafts_revisions.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/drafts/test_revisions.py does inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** Whether the application reads revision `revision` of the document. */
export function readsRevision(revision        )          {
  return readApplication().document.revision === revision;
}

const INTERFACE = "lf-page-interface"                                 ;
let caretFailed = false;

/** Once the page next says its interface stands, make the caret of `#draft-root`'s
 *  editor fail as a mechanical fault would, as soon as that editor exists, since the
 *  interface can stand before the editor's paint. */
export function failCaretOnInterface()       {
  caretFailed = false;
  const install = () => {
    const editor = document.getElementById("draft-root")?.querySelector("leaf-text");
    if (!editor) return false;
    editor.setSelectionRange = () => {
      caretFailed = true;
      throw new Error("mechanical caret fixture failed");
    };
    return true;
  };
  document.addEventListener(
    INTERFACE,
    () => {
      if (install()) return;
      const observer = new MutationObserver(() => {
        if (install()) observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    },
    { once: true },
  );
}

/** Whether the page's runtime has revision `revision` and the failing caret has been
 *  tried. */
export function caretFailedAt(revision        )          {
  const meta = document.querySelector                 (
    "meta[name=lf-revision][data-lf-runtime]",
  );
  return meta?.content === String(revision) && caretFailed;
}
