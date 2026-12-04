# Committed bundles

This directory builds every browser file Leaf commits but doesn't write by hand: the
third-party bundles and stylesheets, the runtime's table of the bundles' grammars, and
the JavaScript each TypeScript module of the runtime and the bundled packages compiles
to (`typescript.mjs`). It also holds the kernel compiler (`runtime-bundle.mjs`), which
only a prepared installation runs.

A TypeScript module's edit reaches pages, Python tests and the kernel once
`node build/typescript.mjs`, which pre-commit also runs, writes its `.js`; the `.js` is
never edited by hand, and `pnpm run test:runtime` reads the `.ts` directly.
`browser/build.mjs` is the one builder, and its header lists every output and the
script that writes it. `pnpm run build:browser` type-checks and writes them all, and
`pnpm run check:browser`, part of `pnpm run check`, compares a fresh build with the
committed bytes. After `pnpm install --frozen-lockfile` a build reproduces those bytes,
so a diff after rebuilding means the lock, a build script or a registry input changed.
`package.json` pins each package an entry imports, and the lock pins the rest.
