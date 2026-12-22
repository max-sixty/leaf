# Tests of `d54e4ce1f`

Run on this branch, which adds only `dev/real-job/` to that commit, on Linux, 4 cores,
after the last session. The commit differs from `71a864223` in `skills/leaf/SKILL.md` alone.

- **The build** works.
- **Model tests** (`pytest tests/model`): 5,373 passed, 4 skipped, 6 failed. Five are the
  five that `results-3/tests.md` names. The sixth is
  `test_every_cited_section_is_in_the_file_it_names`: five places cite a section that its
  file no longer has. Four of them cite `SKILL.md` headings that `71a864223` lacks too, and the fifth is about
  `authoring-on-me.md`, which didn't change, so this version is not the cause.
- **Not run**: the server, runtime and browser tests, since no code differs from
  `71a864223`.
