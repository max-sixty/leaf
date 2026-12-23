// The names of Effect's `KeyValueStore` module the stores read
// (browser/runtime/state/storage.ts). The whole module also carries its SQL and
// file-system stores, which no page uses, so the bundle takes only these.
export {
  KeyValueStore,
  layerMemory,
  layerStorage,
  makeStringOnly,
  prefix,
  toSchemaStore,
} from "effect/persistence/KeyValueStore";
