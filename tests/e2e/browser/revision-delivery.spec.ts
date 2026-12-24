/** Captured dependency addresses are independent of the document's public URL. */
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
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
