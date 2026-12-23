# Make the first fault's fix much smaller

I read your first draft at 08bad156f7. The rule is the right one: judge an element by what its author wrote. But `drawn-source.ts` is 125 lines of its own, with lists of attributes, a reading of ids, a pattern for delivery addresses and a walk over registry declarations. Each is a place where a later change has to know why. Root `AGENTS.md` ("Weigh what a change adds") and `skills/leaf/SOUL.md` ("Keep Leaf's code plain") ask for less, even where the answer is then sometimes wrong.

So come at it from the other end:

1. **Start from the smallest version that could work:** the key of an opaque element is its authored markup (`outerHTML` of the source node) with runs of white space collapsed. No list of attributes, no reading of ids. Keep `diffOpaqueSel` as the selector, with the elements it misses (`img` and what is like it) added by one plain rule.
2. **Count its false marks** on pairs of revisions from `examples/` and `docs/`, and on pages an agent rewrites in ordinary ways: a chart's text reflowed, an `svg` drawn again by a tool, a picture under another delivery address.
3. **Add an exclusion only where that count shows a false mark that people would meet,** and say beside each what it saved, in numbers, in your report. One that saves nothing on real revisions goes. An `aria-label` that changed, for example, may as well count as a change.

Aim for at most 40 lines of code in all for the first fault, tests apart. If you can't reach it, report the smallest version, what it gets wrong with counts, and what each further part would buy, and leave the choice to the session that sent you.

The rest of the brief stands.

# On 1b613e4a0b

This is the right size: one key from the authored markup, one walk for both sides, and the Markdown formatting gone. Keep it. Prove or answer these before you hand it over:

- **The person's own acts mark nothing.** Both sides are painted with state (`paintBodies`, `placeCreated`, `stageAuthoredStates`). Show in a browser that moving a slider, typing in an input, picking an option, reordering a list and pressing Save between two versions leave each of those elements unmarked when the author changed nothing in them.
- **Data that lives outside the document.** A chart bound to a page source has no numbers in its markup. Say what a person sees when the author writes a new version and that file changed with it, and when only the file changed. If the first stays unmarked, say so plainly in the report. Don't build for it.
- **Edits that change nothing a person sees**: attributes in another order, an added `loading="lazy"`, `aria-label` or class, an id renamed inside an svg, a picture's file renamed with the same bytes. Count these as false marks in `count.py`, apart from the true ones, so that it's plain how often real authors do it.
- **`count.py` should run the browser's own comparison** over each pair of stored versions rather than a copy of its rule in Python. If it can't, say how the two could differ.
