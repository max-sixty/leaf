# Find Leaf's poor motions

Does everything that one key or press moves go together, and does it look good? Nobody can
see this in a still, in the code, or in the browser's list of what animated, so a poor
motion passes review and reaches the maintainer.

Code can find a motion made by halves, where one part travels and another beside it jumps
into place. `tests/e2e/journeys/whole-motions.spec.ts` looks for those each day, pressing
the keys of a few worked examples. Look wider than it does: other examples, the pointer,
a phone, several presses in a row, and lists of one thing and of many. Read `jumps` from
`leaf-dev probe --animations` for each, and watch the act before you call a jump a fault.

Film the motions people see most, slowed (`/developing-leaf`, `references/recordings.md`),
and go through each film's frames as stills. In every one, a user should be able to tell
what is leaving from what they are on now, and nothing should lie over its neighbor or
stop to wait. Compare the motion's curves and times with what an established system, such
as Material's or Apple's motion guidance, advises for the same act. Mend what falls short,
and have a fresh agent that hasn't read the code judge the new film's frames. Look also
for a change that plays no motion where a user would lose track of what went where.

Then put a few on the maintainer's page at a time, each as one finished film they can
comment on. Whether a motion looks good is theirs to say, since agents judging looks have
often preferred what the maintainer didn't, but tuning its curves and times isn't their
work. Show a motion you would add beside what happens now.

What the maintainer says about one motion often holds for others. Work out which, and
write the rule in `browser/AGENTS.md`, "Motion is brief and keeps the user oriented", so
that the next motion is built to it. Where code can tell a motion that breaks the rule,
have the daily test look for it too.
