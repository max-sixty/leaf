// What `bin/leaf` runs.
import { runCompiled } from "./run-compiled";

if (!(await runCompiled())) await import("../main.ts");
