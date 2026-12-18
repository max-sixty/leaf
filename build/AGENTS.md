# Committed bundles

This directory builds every browser file Leaf commits but doesn't write by hand: the
third-party bundles, the control-face stylesheets (`styles.mjs`), the runtime's table of
the bundles' grammars, and the JavaScript each TypeScript module of the runtime and the
bundled packages compiles to (`typescript.mjs`). It also holds the kernel compiler (`runtime-bundle.mjs`), which
only a prepared installation runs.

Pytest, `leaf-dev lint`, and `leaf-dev` arms auto-compile changed TypeScript modules to
their sibling `.js` (`node build/typescript.mjs --ensure`), refusing if a `.js` was
hand-edited or lacks the compiled banner; pre-commit runs `node build/typescript.mjs`,
`pnpm run test:runtime` reads the `.ts` directly, and `node build/typescript.mjs` writes
them on demand.
`build/browser/build.mjs` is the one builder, and its header lists every output and the
script that writes it. `pnpm run build:browser` type-checks and writes them all, and
`pnpm run check:browser`, part of `pnpm run check`, compares a fresh build with the
committed bytes. After `pnpm install --frozen-lockfile` a build reproduces those bytes,
so a diff after rebuilding means the lock, a build script or a registry input changed.
`package.json` pins each package an entry imports, and the lock pins the rest.
