/**
 * `@types/bun` re-declares global `addEventListener<K extends keyof EventMap>` with
 * Bun's 4-key `EventMap`, hiding `lib.dom.d.ts`'s `WindowEventMap` when `dev/tsconfig.json`
 * transitively checks `dev/leaf_dev/in_page/*.ts` -> `browser/runtime/*.ts`. Merging
 * `WindowEventMap` restores DOM event inference without changing `browser/runtime/`.
 */
interface EventMap extends WindowEventMap {}
