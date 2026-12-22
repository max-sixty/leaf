# Three additions to the landing part

A test run on top of `ac97987682` passed everything a page does. It found two repository checks that fail, and one sentence to cut:

- No example uses `settled`, and `test_every_declared_attribute_and_enum_stands_in_an_example` (`tests/model/test_interact_document.py`) asks for one. Put it where a reader of the examples would learn when to use it: a playground whose answer has been acted on, with the page saying what came of it. Prefer an example page that already has such a playground to a new page.
- `tests/browser/widgets/test_playgrounds.py` dispatches `lf-page-interface` from a string it gives `page.evaluate`, and `tests/model/test_suite_source.py` refuses a runtime event's name there. Take the event out of the test's string if the test proves the same thing without it, for example by having the page's own script draw its rows. Otherwise put the script in an in-page module, as that check's message says.
- In the playground's instructions in `packages/playground/registry.json`, cut "A field with no `name` isn't sent, and `leaf page check` lists it" to "A field with no `name` isn't sent." Authors run a command they see named, and here the run finds nothing.

# Two more tests fail, both in the playground's own files

- `tests/journeys/widgets/test_playgrounds.py`, `test_playground_candidates_keep_previews_operable_and_submit_one_choice`: it expects a sent choice without the list of changed fields. The form now sends `"changed": ["format"]`, as intended, so correct the expected value.
- `tests/browser/widgets/test_playgrounds.py`, `test_a_script_has_the_last_word_on_what_it_works_out`: its assertions pass, then the check for writes that change nothing names a `value` write on an input in `#order-form`. Trace which code makes that write before you change anything. It may be the test page's own script setting `instead.value = ""` on an empty field, which is the test's to fix. If the playground makes it, fix the playground.

Search the rest of `tests/` for other expected values that lack `changed`, and run every test file that names `lf-playground`.

# Say when the code stops moving

Another change is being built on top of yours. As soon as you expect no more edits to the playground's code, styles, registry entry or instructions, push a commit whose subject is "playground code settled" (empty if need be), even while tests or the review still run. Do the registry sentence above before it. If a test or the review then makes you change one of those files, push the fix and a new commit with the same subject.

Run both model test files whole before you call the landing part ready.

Delete this file in your last commit.
