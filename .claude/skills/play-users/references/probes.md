# Test one promise across many cases

A played day meets a fault once, in its setting. These three each take one promise Leaf
makes and test it across a hundred or more cases, by script, so they find what no single
person would reach and show how common it is. Each suits one agent on a machine of its
own for about an hour, after a large change to what it covers.

Whichever you run:

- Write down what should be true before looking at what is. Most of the first differences
  are the script's own faults, so set those aside quickly.
- Act by real pointer, keyboard and touch, on served pages.
- Reduce each fault to the fewest steps that repeat it, in Chromium and in Firefox, and
  report one line for each cause, with how often it came up.
- Leave out of later cases any gesture that sets off a fault already found, since it hides
  the ones behind it.
- Fix nothing. Push `lost:` and `fault:` commits as `day.md` says.

## The agent is told what the person did

An act on a page reaches the agent as text, and the page can look right while that text is
wrong, late or empty.

List every act the agent should hear about: each widget verb that a package's
`registry.json` declares, comments and reactions on every kind of target, replies, drafts,
suggestions, resolving, and an undo of each. Add the pairs that overlap, such as a second
pick before the first was answered, or a comment after Done. Do each one and record in a
sentence what the person did, what they meant, and what now waits on whom. Then read the
text beside that sentence, in each form the agent can meet it:

- the delivery, as the harness hands it over;
- the line that wakes the session, by itself, since Claude Code's auto mode judges the
  user's wishes by that line;
- the last delivery by itself, as after a compaction.

Reading these beside the record finds most of the faults. To learn which of them mislead,
give the text alone to a small model and ask what the person did, wants and still waits
for. Give the large model only the cases the small one gets wrong.

## A page looks and works as its author wrote it

Agents that have read Leaf's instructions write nearly every page tested here, so HTML
from anyone else is untried.

Start with small pages of your own, one feature of HTML, CSS or script in each: they find
the most in the least time. Then take fifty or more published pages, from the examples and
documentation inside npm and PyPI packages, to learn how common each fault is. Draw each
page twice, as a plain file and served by Leaf, at 1440 and 390 wide, and compare what a
reader sees and what each control does. Comment on several kinds of thing, and let a new
version arrive while something is open or half typed. Note what `leaf page check` refuses,
and which differences it says nothing about.

## Nothing a person did is lost

Draw runs of 20 to 60 ordinary gestures from a seed, by one person on two devices, on a
page that holds a table, questions, a form, drafts and a diff. A stand-in agent answers,
publishes versions and marks work done in between. Weight the runs toward starting
something and being interrupted, and let each run favor a few gestures and places, so that
both devices and the agent meet there. When all is quiet, judge each run by a few
sentences:

- Every word the person typed and didn't delete is in a message, an answer or a draft
  they can find.
- An answer is what they last saw their own press leave, unless a version changed what it
  was about.
- Both devices and a freshly opened page agree.
- The agent last heard the answer that stands, and the person is asked only what the page
  shows as open.
