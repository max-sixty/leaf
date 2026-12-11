# Datastore review

This note considers editable table rows and externally supplied records. The current
storage contract is [page-storage.md](../src/leaf/page-storage.md):
authored markup supplies initial values, the event log records user and agent changes,
and `data/` holds external values. A row feature should use those owners.

A creating action (`creates`, [events.md](../src/leaf/events.md)) sets only the new
child's id and words, so it cannot create a record with several fields. No bundled
widget's state unit names an external record, such as a file path, rather than an
element.

## Proposal

Before extending the protocol, build a concrete table task that needs editable rows.
Use it to test these requirements:

- Identify a state unit as an authored element or a record in a declared data input.
  A possible declaration is `{element: FIELD}` or
  `{record: FIELD, input: X-DATA-INPUT}`; this is a proposal, not accepted registry syntax.
- Add or remove a row independently of its cell values. Undoing a removal should
  restore the row and its earlier edits; removing an authored row needs an explicit
  action as well.
- Create a row from fields validated against its declaration, and materialize it
  through one shared runtime path.
- Let one gesture change several cells while each field retains its own state key.
  A pasted patch should be withdrawn by one undo.
- Give edits to externally supplied rows a declared source and record identity.
  Test how those edits behave when the external source changes.

An `exists` value on a row action and a per-field `set` action are candidate designs.
The first task should establish whether these fit the existing action model before
introducing new verbs, a record schema, or a generic child renderer.
