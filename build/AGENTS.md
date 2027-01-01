# Committed bundles

This directory builds every browser and server bundle Leaf commits rather than writing by
hand. `build/browser/build.ts` is the one builder, and its header lists every output
and the script that writes it. `pnpm run build:browser` type-checks and writes them all.
Shipped TypeScript modules under `browser/` and `packages/` are stripped on demand by
the server (`server/platform/shipped-js.ts`), so no compiled `.js` siblings are committed.

# npm packages

`pnpm run build:npm` builds each package under `libraries/` into `dist/npm/`, which Git ignores.
Leaf runs the same modules from source, so a change to one needs no release, and reaches
the apps that install the package only when the maintainer publishes it:

```bash
pnpm run build:npm && npm publish dist/npm/<name>
```

A package's interface is its `index.ts`, and apps outside this repository rely on it. So
unlike the rest of Leaf's contracts (root `AGENTS.md`, "Stage"), a change that breaks it
raises the package's version as npm's readers expect, and its README says what the
package now does.
