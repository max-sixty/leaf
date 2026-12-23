# Make the first fault's fix much smaller

I read your first draft at 08bad156f7. The rule is the right one: judge an element by what its author wrote. But `drawn-source.ts` is 125 lines of its own, with lists of attributes, a reading of ids, a pattern for delivery addresses and a walk over registry declarations. Each is a place where a later change has to know why. Root `AGENTS.md` ("Weigh what a change adds") and `skills/leaf/SOUL.md` ("Keep Leaf's code plain") ask for less, even where the answer is then sometimes wrong.

So come at it from the other end:

1. **Start from the smallest version that could work:** the key of an opaque element is its authored markup (`outerHTML` of the source node) with runs of white space collapsed. No list of attributes, no reading of ids. Keep `diffOpaqueSel` as the selector, with the elements it misses (`img` and what is like it) added by one plain rule.
2. **Count its false marks** on pairs of revisions from `examples/` and `docs/`, and on pages an agent rewrites in ordinary ways: a chart's text reflowed, an `svg` drawn again by a tool, a picture under another delivery address.
3. **Add an exclusion only where that count shows a false mark that people would meet,** and say beside each what it saved, in numbers, in your report. One that saves nothing on real revisions goes. An `aria-label` that changed, for example, may as well count as a change.

Aim for at most 40 lines of code in all for the first fault, tests apart. If you can't reach it, report the smallest version, what it gets wrong with counts, and what each further part would buy, and leave the choice to the session that sent you.

The rest of the brief stands.
