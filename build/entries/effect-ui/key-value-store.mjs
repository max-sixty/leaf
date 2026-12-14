// The names of Effect's `KeyValueStore` module the user's store reads
// (browser/runtime/state/storage.ts). The whole module also carries its SQL and
// file-system stores, which no page uses, so the bundle takes only these.
export {
  KeyValueStore,
  layerMemory,
  layerStorage,
  toSchemaStore,
} from "effect/persistence/KeyValueStore";
