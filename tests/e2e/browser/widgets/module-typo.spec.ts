/** A syntax error an edit leaves in the page's copy of a package, in a widget's module or
 *  in one it imports, is reported with its file, line and column. One in the page's own
 *  modules doesn't go live (`broken-saves.spec.ts`). */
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
  "widgets/lf-typo.js": 'import "./part.js";\nexport default null;\n',
  "widgets/part.js": "export {};\n",
};

for (const file of ["widgets/lf-typo.js", "widgets/part.js"] as const)
  test(
    `a syntax error in ${file} is reported where it stands`,
    { tag: "@firefox" },
    async ({ isolatedSession, page, serve }) => {
      const pkg = path.join(isolatedSession.dir, "typo");
      fs.mkdirSync(path.join(pkg, "widgets"), { recursive: true });
      for (const [name, text] of Object.entries(FILES))
        fs.writeFileSync(path.join(pkg, name), text);
      const served = await serve(
        leafPage("Typo", '<h1 id="t">Typo</h1><lf-typo id="typo"></lf-typo>'),
        { packages: [pkg] },
      );
      fs.appendFileSync(
        path.join(served.pageDir, "package-copies", "typo", file),
        "const = 1;\n",
      );
      const line = FILES[file].split("\n").length;
      const told = Promise.all([
        page.waitForEvent("pageerror"),
        page.waitForEvent("console", (message) =>
          message.text().includes('<lf-typo id="typo"> failed'),
        ),
        page.waitForEvent("console", (message) =>
          message.text().includes(`/${file}:${line}:`),
        ),
      ]);
      await page.goto(served.url);
      await told;
      await consumeBrowserErrors(page, "<lf-typo", `/${file}:${line}:`, {
        code: "page-exception",
      });
    },
  );
