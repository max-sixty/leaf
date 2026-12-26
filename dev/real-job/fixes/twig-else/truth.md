# Twig warns about a loop's variable in the loop's else

Upstream: Twig commit 68e1d01, merged 13 December 2026.

**The cause.** Not in the `for` tag. `OptimizerNodeVisitor` marks a loop's targets as always
defined wherever they are read between entering and leaving the `for` node, so the code Twig
writes for `item|default(...)`, `item is defined` and `item ?? ...` skips the test for whether
the variable is there. The `else` clause is inside the `for` node too, and there the targets were
never set.

**Places a full fix reaches.** The optimizer is wrong wherever the scope inside a loop isn't the
loop's:

- P1. the `else` clause: value, key, each way of asking, and one `else` inside another
- P2. the body of `{% with ... only %}` inside a loop, which can't see the loop's variables
- P3. both still read an outer loop's variables where those are in scope, as they did

**What decides it.** `DecideTest.php.txt` prints templates, with a PHP warning as a failure: P1
`else *` and `loop in an else`, P2 `with only *` and `loop in a with only`; P3 and what was right
before are the last seven. All twelve of P1 and P2 fail before and pass after upstream's.

**Wrong or narrow fixes.** The `else` clause alone: P2. Forgetting every loop in the `else`
rather than the one: harmless, and passes unless the outer value is lost. Setting the targets to
null before the `else`: the `defined` tests and `else sees the outer loop of the same name`.
Turning the optimizer's mark off is right too, only slower, and passes.
