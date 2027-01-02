# Code reviews on a page

A code review has two jobs: finding faults and showing the change. Do both yourself only
when you cannot start a subagent or every check runs at once from existing setup.
Otherwise delegate fault-finding to a fresh background subagent without this session's
history in the same turn, deciding from reading the change without running tests first so
neither review nor page stalls.

Give the subagent only the user's request in their own words and where the change is,
leaving out anything about showing it on a Leaf page. Have it message you each fault as
soon as it has shown it, with what shows it, before looking for the next, and send its
full review at the end. Meanwhile put the change on the page: what its author says it
does, presented as their claim, and the diff with the parts that matter first. You have tested
none of it, so state that there is no verdict yet and add nothing of your own about how it
works. Reserve places for the verdict and findings from the start so they fill in without
moving the reader. Check, serve, hand over the URL in one short line, and open a review
task. Add each fault as it arrives in your own voice without widening the subagent's
claims or redoing the review. Once the whole review is in, add the verdict, minor faults
in a collapsed list, what went unchecked, and any user decisions. Route follow-up
questions to the same subagent.
