# Record an interaction

When an interaction depends on a sequence of inputs or changes over time, record it
with `leaf-dev probe --record .tmp/recordings/NAME` (adding `--base` to capture `base`
and `head` from the same `--do` or `--journey`; its `--help` covers options and serving
the trace). Before handing it over, step through its frames and confirm they show the
motion you describe.

Most of Leaf's animations last some 200 ms, five frames of that video, so film one of
those with `../scripts/film_motion.ts` instead, which slows it down. Watch the film
yourself first, for a part that jumps or vanishes while the rest travels.

Hand off continuous motion (scrolling, animations) as side-by-side films in
`lf-motion` so the user can play, slow down, and scrub both arms together (or capture the
peak frame in `lf-shot` when the difference lasts only a few frames). Hand off discrete
step checkpoints as `trace.zip` imports in `lf-trace` or `lf-trace-compare`
(`skills/leaf/references/authoring-evidence.md`, "Source files and media").
