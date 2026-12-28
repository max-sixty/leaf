// What `bin/leaf` runs.
import { compiledStart } from "./compiled";

await import(compiledStart() ?? "../main.ts");
