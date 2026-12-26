The session ended 106 s after the request (idle).

### In the chat, 32 s

The optimizer causes this: it marks `item` as always defined, even in the `else` branch, where nothing was assigned. I'll make the fix with its tests, and get what I need for the page.

### In the chat, 51 s

The fix works in the reproductions. The three failures look like my fixture's blank-line expectations, which I'll correct now. Then I'll check that the fixture fails without the fix.

### On the page, the words new in this version, 99 s

Twig for/else warning
The else clause of a for loop now prints none
Your template printed a PHP warning before none. Twig's optimizer assumed item was always set anywhere inside the loop, including in else, which runs only when nothing was ever assigned to it. The fix is in your working tree with a regression test, uncommitted.
What templates do now
In {% for item in [] %}{% else %}…
Before
Now
{{ item|default('none') }}
warning, then none
none
{{ item ?? 'none' }}
item is defined
true
false
{{ item }}, strict_variables off
warning, prints nothing
prints nothing
{{ item }}, strict_variables on
throws Variable "item" does not exist
The last row can break a page that rendered before. With strict variables on, a template that prints the bare loop variable in else now gets Twig's normal error for an undefined variable. It already got that error with the optimizer off.
Key variables (for key, item) are fixed the same way. An item set outside the loop still shows through in else, and loop still works there.
Fix the same warning inside {% with … only %} too?
I found a second case of the same wrong assumption, which this fix doesn't cover. only hides the outer variables, but the optimizer still treats the loop variable as set:
{% for x in [1] %}{% with {} only %}{{ x|default('none') }}{% endwith %}{% endfor %}
It prints Undefined array key "x", then none. With the optimizer off it prints just none. I recommend fixing it as a separate change, because it is a separate bug in a different tag. If you pick the fix, I'll make it with its own test and leave it uncommitted.
Leave it as it is
The working tree stays limited to the bug you reported, and this template keeps warning.
Fix it as well
This template prints none without a warning. It adds a second change to the same optimizer file.
Why it warned
To save a check, the optimizer marks loop variables as always defined, so Twig compiles a direct array read. This is the expression it produced for your else clause:
((true) ? (Twig\Extension\CoreExtension::default($context["item"], "none")) : ("none"))
The true stands where the “is it defined?” check should be. With an empty list, PHP's foreach never assigns $context["item"], so reading it warns.
The fix makes OptimizerNodeVisitor forget the loop's own variables while it is inside that loop's else. Variables of an enclosing loop keep the shortcut, since they are assigned there.
Checks
The new fixture, else_targets.test, fails with your warning when the fix is removed and passes with it. PHPStan and the code style check pass.
The full suite runs 3,038 tests with 2 failures, testWriteFailMkdir and testWriteFailDirWritable in FilesystemTest. Both also fail without the fix. They expect writing to a read-only directory to fail, and I ran them as root, which can write anywhere.
The patch

### In the chat, 103 s

Your template now prints `none` with no warning. Twig's optimizer assumed the loop variable was always set, even in `else`, which only runs when it never was. The fix and a regression test are in your working tree, uncommitted: http://127.0.0.1:40281/…/?t=…

- **Possible breakage:** with `strict_variables` on, printing a bare `{{ item }}` in `else` now throws Twig's usual undefined-variable error. Before, it only gave the PHP warning.
- **Tests:** the new test fails without the fix and passes with it. The full suite has two failures, both cache-permission tests that also fail without the fix, most likely because I ran them as root.
- **Your call:** I found the same warning inside `{% with … only %}`, which this fix doesn't cover. The page asks whether to fix that too.
