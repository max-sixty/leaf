# Committed bundles

This directory builds every browser file Leaf commits but doesn't write by hand.
`build/browser/build.mjs` is the one builder, and its header lists every output and the
script that writes it. `pnpm run build:browser` type-checks and writes them all.
Pytest, `leaf-dev lint`, and `leaf-dev` arms compile changed TypeScript modules to
their sibling `.js` themselves, and `node build/typescript.mjs` writes them on demand.
