/** Captured dependency addresses are independent of the document's public URL. */
import { expect, test } from "../harness/fixtures.ts";
import { execLeaf, leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

test("a written address decodes once when the browser loads it", async ({
  page,
  serve,
}) => {
  const modules: Readonly<Record<string, readonly [filename: string, src: string]>> = {
    encoded: ["my 100%20state.mjs", "page/encoded.mjs"],
    spaced: ["?state.mjs", " \tpage/spa\nced.mjs \t"],
    backslashed: ["#state.mjs", "page\\backslashed.mjs"],
  };

  let source = leafPage(
    "Written addresses",
    '<h1 id="title">Written addresses</h1>' +
      Object.keys(modules)
        .map((key) => `<p id="${key}">Waiting</p>`)
        .join("") +
      '<img id="image-spaced" src=" page/image.svg " alt="Image">' +
      '<img id="image-backslashed" src="page\\image.svg" alt="Image">',
  );
  source = source.replace(
    "</head>",
    Object.values(modules)
      .map(([, src]) => `<script type="module" src="${src}"></script>`)
      .join("") + "</head>",
  );

  const files: Record<string, string> = {
    "page/image.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="7"/>',
  };
  for (const [key, [name]] of Object.entries(modules)) {
    files[`page/${key}.mjs`] =
      `import { title } from "./${encodeURIComponent(name)}"; ` +
      `document.getElementById("${key}").textContent = title;`;
    files[`page/${name}`] = 'export const title = "Exact file loaded";';
  }

  const served = await serve(source, { packages: [], files });
  await openPage(page, served.url);

  for (const key of Object.keys(modules)) {
    await test.step(`module=${key}`, async () => {
      await expect(page.locator(`#${key}`)).toHaveText("Exact file loaded");
    });
  }
  for (const image of ["image-spaced", "image-backslashed"]) {
    await test.step(`image=${image}`, async () => {
      await expect(page.locator(`#${image}`)).toHaveJSProperty("naturalWidth", 13);
    });
  }
});

test("page code fetches a page file nothing names", async ({
  browserName,
  isolatedSession,
  page,
  serve,
}) => {
  const source = leafPage(
    "Page data",
    '<h1 id="title">Page data</h1><p id="message">Waiting</p>',
    { head: '<script type="module" src="/page/app.js"></script>' },
  );
  const served = await serve(source, {
    packages: [],
    files: {
      "page/app.js":
        'const url = new URL("./tables/data.json", import.meta.url);\n' +
        "const response = await fetch(url);\n" +
        "if (!response.ok) throw new Error(`${url}: ${response.status}`);\n" +
        'document.getElementById("message").textContent = (await response.json()).message;\n',
      "page/tables/data.json": '{"message": "Drawn from page data"}',
    },
  });
  await openPage(page, served.url);
  await expect(page.locator("#message")).toHaveText("Drawn from page data");

  if (browserName === "chromium") {
    const checked = await execLeaf(
      ["page", "check", served.pageDir, "--render"],
      isolatedSession.env,
    );
    const report = JSON.parse(checked.stdout) as {
      browser: { ran: string[] };
      findings: Array<{ severity: string }>;
    };
    expect(report.browser.ran).toEqual(["page code", "render check"]);
    expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
  }
});
