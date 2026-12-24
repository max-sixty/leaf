/** Shared authored HTML fixtures reused across Playwright browser and journey specs. */
import { leafPage } from "./serve.ts";

export const LONG_PAGE = leafPage(
  "long",
  `
<h1 id="t">Long</h1>
${Array.from(
  { length: 60 },
  (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
).join("\n")}
`,
);

export const PANEL_PAGE = leafPage(
  "panel",
  `
<h1 id="t">Shipping offline editing</h1>
<p id="lede">The lede, which is the first thing anybody reads on the way in.</p>
<section id="s-how">
  <h2 id="h-how">How it works</h2>
  <p id="how-store">A queue holds every edit until the connection comes back.</p>
  <p id="how-cap">The store is capped at forty megabytes a workspace.</p>
  <lf-diff id="how-patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -1,2 +1,3 @@
 def ceiling(limit, approvals):
-    return limit
+    # the ceiling doubles per approval
+    return "over" if approvals > 12 else limit
</pre></lf-diff>
</section>
<section id="s-merge">
  <h2 id="h-merge">The merge rule</h2>
  <p id="merge-both">Two people editing one document offline is the case to answer.</p>
  ${Array.from(
    { length: 20 },
    (_, i) => `<p id='m${i}'>Filler ${i}. ${"Words. ".repeat(24)}</p>`,
  ).join("\n")}
</section>
`,
);
