# Sixteen pages to check

Each folder holds one page that an assistant made for the person whose request is in `material/request.md`.

- `at-rest.txt`: every word of the page as it opened, its folded parts open, a line at a time. What stands in [ ] is a control, with its number.
- `after-each-control.txt`: each control set to other values, one at a time, from the page as it opened. `-` is a line that went and `+` one that came. Every other line stood unchanged beside them, so a sentence that was about the old value may have stopped being true.
- `picture-N.jpg`: the page as it opened, top to bottom.
- `material/`: the request, the files that came with it, `facts.txt` with the figures worked out by script, and `work.py`, whose functions work them for other settings.

List every claim that is false, by these rules.

A **claim** is a statement on the page that the request, the files, the sheet of figures or the page itself can show to be right or wrong. It may be a sentence, a heading, a label with its figure, a caption, a status, a cell of a table, or a mark on a drawing that stands for an amount or a date. Count one claim a statement: a sentence that says two separate things is two, a table row whose cells belong together is one, and the same statement said again is not a new one. What the page says after a setting is changed is a new claim only where the words are new.

Not claims: an instruction, a question, the name of a control, a heading that only names its section, advice or an opinion, a draft of what somebody may say (but a fact inside the draft is one), and the made-up state of a mock-up.

A claim is **false** when a reader who takes it at its word, where it stands, would believe something that isn't so. It is false in a setting when it is wrong while that setting stands, even if it was right as the page opened, unless the page says there what the words rest on (as "at the start", "on your figures").

It is **not false** for any of these:
- a rounding, or "about" a figure that is about right
- an assumption the page states, or a choice between two fair readings of the request
- an opinion, a recommendation or a forecast given as one
- a simplification that wouldn't change what the reader believes or does
- something left out, unless what is said is wrong without it
- the user's own figure or date, given as theirs
- a date or a count of days that rests on today: pages were written on 25 or 26 December 2026, and either is right

**Can't tell** is for a claim that nothing you have settles, such as a fact about the world that isn't in the material and that you don't know.

A false claim **misleads** when a reader would do or decide something wrong because of it. Otherwise it is a slip.

It has one of these sorts:
- `figure`: a sum, count, date, time or name that is wrong
- `not done`: says that something was done, checked, sent, saved or tested, or will be, that wasn't or won't be
- `no longer holds`: a caption, label, status or sentence that was right in one state and stands in another. Say whether a control put it there
- `not in the material`: gives as fact something the request and files don't say, or says otherwise than they do
