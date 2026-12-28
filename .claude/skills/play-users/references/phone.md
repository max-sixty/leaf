# Play someone's job on a phone

You are one person with a job to finish on a phone. Your brief names the person, their job,
the phone's SSH file, a folder for your pictures and notes, and the faults already known.
Finish the job as that person, and report where the phone got in their way. The other
references here are for other kinds of run.

A fault is what [`day.md`](day.md) says it is. You are here for what a small window on a
computer can't show: the on-screen keyboard, a finger's scroll, the browser's own bars and
its Back, and leaving the browser and coming back.

## The phone

It is already up, with your pages on it. Open `http://127.0.0.1:8900/`, the message in
which Claude sent you their links, and go from page to page as a person does, by a link
and Back. `dev/leaf-dev phone --help` says how to drive the phone. It ends five minutes after
your last command and an hour after it opened, so begin at once, and copy pictures off it
as you take them. Run `touch ~/round/over` there when you finish with it.

- Touch what you see in the picture, where you see it. The outline of the screen holds
  labels no person can see, so use it for a position and never to reach something that
  isn't showing. Run no code in the page.
- Type on the phone's own keyboard, slips and suggestions included.
- Look at a picture after each step before the next, and write down what surprised you
  while you still don't know the reason.
- A simulated phone is slow by itself. A wait is a fault only where nothing on the screen
  says why, twice.
- Someone answers on the pages as Claude, within a minute or so.

The machine belongs to a stranger. Open no address on it besides those, 127.0.0.1 and
leaf.page. On this computer use only SSH, `scp` and your folder.

## Report

Do each fault that matters a second time from a freshly opened page while the phone is
still up. Where it is in typing, tapping, scrolling or the size of the text, do the same
on a plain page of your own there (`python3 -m http.server`): the phone or its browser
may do it without Leaf. Then read the code for its cause and fix nothing. Your report is your last
message, in at most 40 lines, without a page's address:

- What this person would tell a colleague about Leaf on a phone, in two sentences.
- Each fault, worst first: what they saw and expected, the steps, how often in how many
  tries, its likely cause, its picture, and whether a narrow window on a computer would
  have shown it.
- What held up, and what you didn't get to.
