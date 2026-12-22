# Tests of `8eeffe426`, the joined version

Run in a checkout of that commit alone, on Linux, 4 cores. This branch also merges it, on
top of `main`'s newest ten commits. That merge met conflicts in three skill references,
where the joined version's text stands, and no test or session here ran on the merge.

## Before any session

- **The build** works. It changes one file, `browser/types/contract.d.ts` (8 lines), which
  the join had left as it was before. The new file is committed on this branch.
- **Model tests**: 455 passed, 4 failed, no snapshot changed.
- **Server tests**: 286 passed, 3 skipped, 2 failed. The two are
  `test_a_page_whose_directory_cant_be_read_whole_is_not_published`, which fails for a root
  user and says nothing about Leaf.
- **`leaf-faults.py`**: all three faults of the first runs are gone. The next question's
  field is `''`, Leaf's comment box holds `['']`, and On Me offers both answers for the jar.

The four model failures, all in `tests/model/test_interact_layer.py`. None stops a session,
and none is a mistake of the join, so nothing was changed.

| test                                                                | on `5c07dd9537` | what it says                                                                                                                          |
| ------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `test_the_skill_routes_every_reference_it_ships`                    | fails too       | `SKILL.md` never names `references/authoring-on-me.md`, though other references do                                                    |
| `test_an_author_reads_a_pages_reference_in_one_command[diff]`       | fails too       | the reference is 34,347 characters, and the test's limit is 29,000 (34,022 before)                                                    |
| `test_an_author_reads_a_pages_reference_in_one_command[playground]` | fails too       | the same, 31,395 characters                                                                                                           |
| `test_a_press_wears_its_role_s_face_alone`                          | passes          | `.lf-playground-undo` in `packages/playground/defaults.css`, the new Undo beside Sent, draws its own look instead of a control role's |

The last came with the playground's first round (`7caedfc4a`). Whoever owns that work can
fix it, by drawing Undo as one of the roles in `controls.css`.

## After the last session

- **Runtime tests** (`node tests/runtime/run.mjs`): 2,071 passed, none failed.
- **Browser tests: not finished.** They were stopped at 13:31 UTC, when the task moved to a
  newer commit whose browser tests another machine runs. The widget and export files had
  got about 40% of the way, with 33 errors in one stretch, and I stopped them before pytest
  printed why. The machine was overloaded at that point (four cores, a load of 14), and I
  haven't looked into them. Nothing there was seen to pass or fail for certain. The file
  panel, live version and Firefox tests hadn't given a result either.
