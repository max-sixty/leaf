# Three additions to the landing part

A test run on top of `ac97987682` passed everything a page does. It found two repository checks that fail, and one sentence to cut:

- No example uses `settled`, and `test_every_declared_attribute_and_enum_stands_in_an_example` (`tests/model/test_interact_document.py`) asks for one. Put it where a reader of the examples would learn when to use it: a playground whose answer has been acted on, with the page saying what came of it. Prefer an example page that already has such a playground to a new page.
- `tests/browser/widgets/test_playgrounds.py` dispatches `lf-page-interface` from a string it gives `page.evaluate`, and `tests/model/test_suite_source.py` refuses a runtime event's name there. Take the event out of the test's string if the test proves the same thing without it, for example by having the page's own script draw its rows. Otherwise put the script in an in-page module, as that check's message says.
- In the playground's instructions in `packages/playground/registry.json`, cut "A field with no `name` isn't sent, and `leaf page check` lists it" to "A field with no `name` isn't sent." Authors run a command they see named, and here the run finds nothing.

Run both model test files whole before you call the landing part ready.

Delete this file in your last commit.
