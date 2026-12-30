# Committed bundles

This directory builds every browser and server bundle Leaf commits rather than writing by
hand. `build/browser/build.mjs` is the one builder, and its header lists every output
and the script that writes it. `pnpm run build:browser` type-checks and writes them all.
Shipped TypeScript modules under `browser/` and `packages/` are stripped on demand by
the server (`server/platform/shipped-js.ts`), so no compiled `.js` siblings are committed.
