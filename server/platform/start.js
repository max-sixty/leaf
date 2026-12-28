// What `bin/leaf` runs.
import { runCompiled } from "./compiled";

if (!(await runCompiled())) await import("../main.ts");
