# Play someone's job on a phone

Read [`common.md`](common.md) first. You use a phone where it says to open a window, and
your brief names the person, their job, the phone, their pages and the faults already
known. Finish the job as that person, and report where the phone got in their way.

A fault is what [`day.md`](day.md) says it is. You are here for what a small window on a
computer can't show: the on-screen keyboard, a finger's scroll, the browser's own bars and
its Back, and leaving the browser and coming back.

## The phone

`dev/leaf-dev phone --help` says how to start one, reach it and drive it. It ends five
minutes after your last command and an hour after it opened, so keep going, and copy
pictures off it as you take them. Cancel its run when you finish.

- Touch what you see in the picture, where you see it. The outline of the screen holds
  labels no person can see, so use it for a position and never to reach something that
  isn't showing. Run no code in the page.
- Type on the phone's own keyboard, slips and suggestions included.
- Look at a picture after each step before the next, and write down what surprised you
  while you still don't know the reason.
- A simulated phone is slow by itself. A wait is a fault only where nothing on the screen
  says why, twice.

The machine belongs to a stranger. Put only made-up pages on it, and open no address
besides those, 127.0.0.1 and leaf.page.

## Report

Do each fault that matters a second time from a freshly opened page while the phone is
still up. Then read the code for its cause and fix nothing. In at most 40 lines:

- What this person would tell a colleague about Leaf on a phone, in two sentences.
- Each fault, worst first: what they saw and expected, the steps, how often in how many
  tries, its likely cause, its picture, and whether a narrow window on a computer would
  have shown it.
- What held up, and what you didn't get to.
