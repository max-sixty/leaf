/** A syntax error in a widget's module, or in one it imports, is reported with its file,
 *  line and column, as one in the page's own script is. */
import fs from "node:fs";
import path from "node:path";
import { test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

const FILES = {
  "registry.json": JSON.stringify({
    "lf-typo": {
      description: "A widget.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
    },
  }),
  "widgets/lf-typo.js": 'import "../part.js";\nexport default null;\n',
  "part.js": "export {};\n",
};

for (const file of ["widgets/lf-typo.js", "part.js"] as const)
  test(
    `a syntax error in ${file} is reported where it stands`,
    { tag: "@firefox" },
    async ({ isolatedSession, page, serve }) => {
      const pageFilesDir = path.join(isolatedSession.dir, "typo");
      fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
      for (const [name, text] of Object.entries(FILES))
        fs.writeFileSync(
          path.join(pageFilesDir, name),
          name === file ? `${text}const = 1;\n` : text,
        );
      const served = await serve(
        leafPage("Typo", '<h1 id="t">Typo</h1><lf-typo id="typo"></lf-typo>'),
        { pageFilesDir },
      );
      const line = FILES[file].split("\n").length;
      const told = Promise.all([
        page.waitForEvent("pageerror"),
        page.waitForEvent("console", (message) =>
          message.text().includes('<lf-typo id="typo"> failed'),
        ),
        page.waitForEvent("console", (message) =>
          message.text().includes(`/page/${file}:${line}:`),
        ),
      ]);
      await page.goto(served.url);
      await told;
      await consumeBrowserErrors(page, "<lf-typo", `/page/${file}:${line}:`, {
        code: "page-exception",
      });
    },
  );
