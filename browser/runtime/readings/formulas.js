/* Compiled from formulas.ts by build/typescript.mjs; edit that file. */ /* The page's own formulas: LaTeX in a `<code class="language-math">`, typeset by Temml
   (`lib/formulas.js`) as the MathML the browser draws itself. A `<code>` among words is
   an inline formula, which wraps where TeX would break it, and the `<code>` alone in a
   `<pre>` a display one, as Markdown's math writes them (GitHub's ```math fence,
   remark-math's `$…$`), so a page writes a formula the way Markdown renders one, and a
   ```math fence in a Markdown body or message is a display formula. Without Leaf the
   source shows as code.

   The source stays the formula's words (`lib/formulas.js`): the typeset `<math>` stands
   in a shadow root on a span holding the source, so the browser reads a formula as its
   LaTeX exactly as the file does, with no fence, and a selection inside one takes all of
   it (`dom/native-selection.js`, `pageRange`). A display formula keeps a code block's
   Copy, which copies its LaTeX. A source Temml refuses keeps showing as written, and the
   refusal goes to the page's log, where its agent reads it (`reportPageError`). */
import { ServerClient } from "../transport/server-client.js";
import { getService } from "../base/document-context.js";
import { elementsIn } from "../base/elements-in.js";
import {
  FORMULA_CLASS,
  isFormulaCurrent,
  loadFormulas,
  typesetFormula,
} from "../lib/formulas.js";
import { DATA_BODY } from "./syntax.js";

const FORMULA = `code.${FORMULA_CLASS}`;

// A display formula is the whole of its `<pre>`; a `<code>` among other words in one
// is a formula in a line of them.
const displayed = (code         ) =>
  code.parentElement?.localName === "pre" &&
  [...code.parentElement.childNodes].every(
    (node) => node === code || (node instanceof Text && !node.data.trim()),
  );

export async function typesetFormulas(root                                       ) {
  // The root counts, as in every dressing pass: a revision that rewrote one formula
  // brings the `<code>` itself.
  const found = elementsIn(root, FORMULA);
  // A widget whose body is data draws its own `<pre>` (syntax.js, `DATA_BODY`).
  const formulas = found.filter(
    (code) =>
      !isFormulaCurrent(code, displayed(code)) && !code.matches(`${DATA_BODY} > code`),
  );
  if (!formulas.length) return;
  const loaded = await loadFormulas((err) => {
    getService(ServerClient).reportPageError(
      err,
      "Temml failed to load, so formulas show their LaTeX",
    );
  });
  if (!loaded) return;
  for (const code of formulas) {
    typesetFormula(code, displayed(code), (err) => {
      // A refusal of the source is the author's to fix, and its message, which quotes
      // the source, is the whole of what they need.
      getService(ServerClient).reportPageError(
        err instanceof Error && err.name === "ParseError" ? err.message.trim() : err,
        "A formula failed to typeset",
      );
    });
  }
}
