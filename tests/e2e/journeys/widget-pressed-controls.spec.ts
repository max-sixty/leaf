/** A pressed control keeps its face while its gesture travels, and takes the next press.
 *
 *  Enforces root `AGENTS.md` ("Responsiveness"): a gesture draws its own result in the
 *  task that handles it, without flickering to a busy cursor or disabled face for one
 *  round trip, and without swallowing a second press in that window. Presses every
 *  control in every bundled package's worked examples with `/api/event` held. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { rendered, waitUntilReady } from "../harness/waits.ts";
import { solidPng } from "../browser/drafts/helpers.ts";
import { pressEachControl } from "./pressed-controls-helper.ts";

// Controls no worked example shows, by package directory: a `multiple` group's Done.
const STATES: Readonly<Record<string, string>> = {
  default: `<lf-group id="pressed-question" label="Which speedups?">
<lf-options id="pressed-many" multiple>
  <lf-option id="pressed-first" label="Cache the parsed config"><strong>Cache the parsed config</strong></lf-option>
  <lf-option id="pressed-second" label="Parse it lazily"><strong>Parse it lazily</strong></lf-option>
</lf-options></lf-group>`,
};

// What a worked example names and leaves to the page it is copied into: the diff a call diff is about.
const BESIDE: Readonly<Record<string, string>> = {
  diff: `<lf-diff id="request-patch"><pre>
diff --git a/request.js b/request.js
--- a/request.js
+++ b/request.js
@@ -1 +1 @@
-send(once);
+send(twice);
</pre></lf-diff>`,
};

// Packages whose worked examples show no pressable control, so losing controls elsewhere fails.
const UNPRESSABLE = new Set([
  "diagram",
  "file-tree",
  "inbox",
  "monitoring",
  "motion",
  "work",
]);

// Widgets whose presses could flicker, which the sweep must reach sending.
const REACHED = new Set(["lf-playground", "lf-options", "lf-suggestion"]);

const BUNDLED_PACKAGES: readonly { readonly name: string; readonly dir: string }[] = [
  { name: "browser", dir: path.join(REPO_ROOT, "browser") },
  ...fs
    .readdirSync(path.join(REPO_ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      dir: path.join(REPO_ROOT, "packages", entry.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
];

function ownRegistry(pkgDir: string): Record<string, { example?: string }> {
  const registryPath = path.join(pkgDir, "registry.json");
  if (!fs.existsSync(registryPath)) return {};
  const raw = JSON.parse(fs.readFileSync(registryPath, "utf8")) as Record<
    string,
    { example?: string }
  >;
  return Object.fromEntries(
    Object.entries(raw).filter(([tag]) => tag.startsWith("lf-")),
  );
}

function examplePages(
  pkgName: string,
  registry: Record<string, { example?: string }>,
): string[] {
  const groups: string[][] = [];
  let ids = new Set<string>();
  for (const entry of Object.values(registry)) {
    if (entry.example === undefined) continue;
    const own = new Set(
      [...entry.example.matchAll(/\sid=["']?([\w-]+)/g)].map((m) => m[1]!),
    );
    const collides = [...own].some((id) => ids.has(id));
    if (groups.length === 0 || collides) {
      groups.push([]);
      ids = new Set();
    }
    groups.at(-1)!.push(entry.example);
    for (const id of own) ids.add(id);
  }
  const beside = BESIDE[pkgName];
  if (groups.length > 0 && beside) groups.at(-1)!.push(beside);
  const state = STATES[pkgName];
  if (state) groups.push([state]);
  return groups.map((examples) => examples.join("\n"));
}

for (const pkg of BUNDLED_PACKAGES) {
  test(`a pressed control keeps its face and takes the next press (${pkg.name})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const registry = ownRegistry(pkg.dir);
    const tags = Object.keys(registry);
    const failures: string[] = [];
    const pressed = new Set<string>();
    const reached = new Set<string>();

    for (const body of examplePages(pkg.name, registry)) {
      const media = Object.fromEntries(
        [...new Set(body.match(/\/media\/[\w.-]+/g) ?? [])].map((ref) => [
          ref.slice(1),
          solidPng(1200, 750, [221, 221, 221]),
        ]),
      );
      const served = await serve(
        leafPage("Worked examples", `<h1>Worked examples</h1>${body}`),
        {
          packages: pkg.name === "browser" ? [] : [pkg.name],
          files: media,
          reading: false,
        },
      );
      const page = await watchedBrowser.unwatched.newPage({
        viewport: { width: 1200, height: 900 },
      });
      try {
        await page.goto(served.baseUrl);
        await waitUntilReady(page);
        await rendered(page);
        const sweep = await pressEachControl(page, tags.join(", "));
        for (const name of sweep.pressed) pressed.add(name);
        for (const { name } of sweep.sent) reached.add(name.split("#")[0]!);
        failures.push(...sweep.failures);
      } finally {
        await page.close();
      }
    }

    const expectNone = tags.length === 0 || UNPRESSABLE.has(pkg.name);
    expect(pressed.size > 0, JSON.stringify([...pressed].sort())).toBe(!expectNone);
    for (const tag of tags) {
      if (REACHED.has(tag)) {
        expect(reached.has(tag), `expected sweep to send a gesture from ${tag}`).toBe(
          true,
        );
      }
    }
    expect(failures).toEqual([]);
  });
}
