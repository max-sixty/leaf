The session ended 35 s after the request (idle).

### In the chat, 14 s

The optimizer treats loop targets as always defined throughout the `for` node, including in `else`, where they were never assigned. I'll exclude `else` from that and add tests.

### In the chat, 28 s

The two remaining failures are filesystem permission tests, so I'll check whether they also fail without my change.

### In the chat, 34 s

Your template now prints `none` with no warning. Nothing is committed.

**Cause:** `OptimizerNodeVisitor` speeds up `for` loops by marking the loop's key and value variables as "always defined", so they compile to a bare `$context["item"]` with no existence check. It did this for the whole `for` tag, including the `else` clause. But `else` only runs when there were no iterations, so `item` was never assigned there. The same flag also makes `default`, `??` and `is defined` skip their checks, which is why `|default('none')` didn't help.

**Fix:** in `src/NodeVisitor/OptimizerNodeVisitor.php`, a loop's own variables no longer count as always defined inside its `else`. Variables from enclosing loops still do, and `loop` still works in `else` as before.

**Behaviour change:** with `strict_variables` on, a bare `{{ item }}` in `else` now throws Twig's usual "Variable "item" does not exist" error. With it off, it prints nothing. Before, both gave the PHP warning.

**Tests:** I added `tests/Fixtures/tags/for/else_targets.test`, which covers your case, key/value loops, `is defined`, `??` and nested loops. It fails without the fix and passes with it. I also added a changelog line.

In the full suite, everything passes except two `FilesystemTest` cases, `testWriteFailMkdir` and `testWriteFailDirWritable`. They fail without my changes too, most likely because I'm running as root here, which bypasses the directory permissions they rely on.
