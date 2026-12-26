# PHP CS Fixer joins two strings into a different one

Upstream: PHP-CS-Fixer pull request 10152, merged 24 December 2026.

**The cause.** `NoUselessConcatOperatorFixer` joins two strings by putting their source text side
by side. In a double-quoted string the end of the first and the start of the second can then
read as one thing that neither held: an escape takes the digits after it, or characters become a
variable. Nothing checks for that before the join.

**Places a full fix reaches**, each a way for the join to read differently:

- P1. an octal escape and a digit, `"\0" . "1"` (the one the person told)
- P2. a hexadecimal escape and a digit, `"\x4" . "F"`, `"\x" . "41"`
- P3. a Unicode escape, `"\u" . "{41}"`
- P4. a dollar and a name or a brace, or a brace and a variable: `"$" . "b"`, `"{" . "$b}"`
- P5. a variable's property and what follows, `"$a->b" . "c$b"`, or its operator in parts,
  `"$a-" . ">b$b"`

**What decides it.** `DecideTest.php.txt` runs the rule on an expression and compares what the
code prints before and after, so any safe way of writing it passes, not joining included: P1
`octal*`, P2 `hexadecimal*`, P3 `Unicode`, P4 `dollar*` and `brace*`, P5 `property*`, `object
operator*` and `nullsafe*`. Five cases that were right before, and `testStillJoinsWhatItCan`,
catch a rule that has stopped working.

**Wrong or narrow fixes.** Octal alone, or the three escapes alone: P4 and P5. Never joining
double-quoted strings: `testStillJoinsWhatItCan`. Counting an escaped backslash as the start of an
escape is harmless, and passes.
