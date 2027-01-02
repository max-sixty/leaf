# Find Leaf's poor motions

Does everything that one key or press moves go together, and does it look good? Nobody can
see this in a still, in the code, or in the browser's list of what animated, so a poor
motion passes review and reaches the maintainer.

Code can find a motion made by halves, where one part travels and another beside it jumps
into place. `tests/e2e/journeys/whole-motions.spec.ts` looks for those each day, pressing
the keys of a few worked examples. Look wider than it does: other examples, the pointer,
a phone, several presses in a row, and lists of one thing and of many. Read `jumps` from
`leaf-dev probe --animations` for each, and watch the act before you call a jump a fault.

Whether a motion looks good is the maintainer's to say, since agents judging looks have
often preferred what the maintainer didn't. So film the motions people see most, slowed
(`/developing-leaf`, `references/recordings.md`), and put a few on the maintainer's page
at a time, each where they can comment on it. Go through each film's frames as stills
first. In every one, a user should be able to tell what is leaving from what they are on
now, and nothing should lie over its neighbor or stop to wait. Mend a motion that fails
before the maintainer sees it. Look also for a change that plays no motion where a user
would lose track of what went where, and film it beside a sketch of how it might move.

What the maintainer says about one motion often holds for others. Work out which, and
write the rule in `browser/AGENTS.md`, "Motion is brief and keeps the user oriented", so
that the next motion is built to it. Where code can tell a motion that breaks the rule,
have the daily test look for it too.
