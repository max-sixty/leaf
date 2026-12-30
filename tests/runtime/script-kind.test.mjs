/* `<script>` classification (`shared/script-kind.ts`), shared by server and browser. */
import assert from "node:assert/strict";
import test from "node:test";
import { isExecutableScript, scriptKind } from "/runtime/shared/script-kind.js";

test("scriptKind and isExecutableScript classify script types per HTML", () => {
  for (const [attrs, kind, executable] of [
    [{}, "classic", true],
    [{ type: "" }, "classic", true],
    [{ type: "  TEXT/JavaScript " }, "classic", true],
    [{ type: "application/ecmascript" }, "classic", true],
    [{ type: " Module " }, "module", true],
    [{ type: " IMPORTMAP " }, "importmap", false],
    [{ type: " SpeculationRules " }, "speculationrules", false],
    // HTML matches JS MIME essence strings without parameters.
    [{ type: "text/javascript; charset=utf-8" }, "data", false],
    [{ type: "application/json" }, "data", false],
    [{ nomodule: "" }, "classic", false],
  ]) {
    assert.equal(scriptKind(attrs), kind, JSON.stringify(attrs));
    assert.equal(isExecutableScript(attrs), executable, JSON.stringify(attrs));
  }
});
