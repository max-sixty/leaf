# Task prints a secret given on the command line

Upstream: go-task pull request 3155, merged 20 December 2026.

**The cause.** Whether a variable is secret is kept with its value. Every override puts another
variable in its place, which was never marked, so the mark goes with the value it replaced. The
command is then printed with nothing to mask.

**Places a full fix reaches.**

- P1. Variables from the command line, which `Vars.Merge` puts over the Taskfile's.
- P2. Variables a calling or depending task gives, which `getVariables` in `compiler.go` sets.
- P3. Variables of an included Taskfile, over which the command line's are merged, or which the
  `includes` entry gives.
- P4. The task's own `vars`, over the Taskfile's.

**What decides it.** `decide_test.go.txt` builds the command and reads what it prints, for
commands that print nothing themselves. P1: `on the command line*`. P2: `by a task that*`. P3: `in
an included Taskfile*`. P4: `by the task's own vars`. The last two cases check that the value still
reaches the command, and that what isn't secret still shows.

**Wrong or narrow fixes.** Marking only the variables of the command line: P2, P3 and P4. Marking
only in `compiler.go`: P1. Masking the value wherever it appears in the output isn't wrong, and
passes.

Beyond: with `-v`, a calling task's `TOKEN: {sh: …}` is still printed as it is worked out, before
the mark is carried over. Upstream's mend leaves that too, so it decides nothing
(`by a task that calls it, from a command, verbose`).
