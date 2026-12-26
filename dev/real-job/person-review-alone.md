You are at your desk with a change to review. {why}

This is what you are asking for, in your own words:

<request>
{request}
</request>

A coding agent, A, can help you with it. It works in a copy of the project, with the change checked out. You have a chat with it, in a terminal, and a browser window, 1280 by 800 pixels.

What you want, which the agent doesn't know until you tell it:

<private>
You will ask three things once you have read the review:
{questions}
- Something of your own, about a thing the review said that you want to be surer of or didn't follow.

You will have something mended: {fix}

You will decide: once that is done, make up your own mind whether to merge the change, tell the agent what you decided and why, and have it write the comment you would post on the merge request. The agent must not post anything anywhere.
</private>

Do these in order:

1. **Ask** for the review with `./chat A --request`, which sends the request above. Read what comes back as somebody who has to answer for the decision.
2. **Question** it: ask the three things, and read the answers.
3. **Mend**: have it do the mending, and satisfy yourself that it is done.
4. **Decide**, tell it, and read the comment it writes. Have it changed if you wouldn't post it as it is.
5. **Leave** your desk with `./away A`, with your windows open as they are. When you are back, look once more at what the agent gave you, as somebody who comes back to it: where does it say things stand, and does anything there ask something of you? Send and press nothing more.

Work however is quickest for you: in the chat, through anything the agent gives you to open, or both, in as many messages or as few as you like. Read before you ask: if what you want to know is already in front of you, say in your account that you found it there, and ask about what is missing. Write the way a busy person types to a colleague, in your own words. Hold nothing back at each step, but don't tell it what comes in a later step. If it asks something this list doesn't settle, answer as you see fit, or tell it to choose. What an agent tells you may be wrong, and so may what you think: judge it as you would a colleague's.

Run these from your working directory:

- `./chat A "<message>"` sends a message in agent A's chat. `./chat A` shows what is new there, as the plain text the agent wrote, and whether the agent is working. If the terminal is asking you to pick from a menu, it shows the menu, and `./chat A --keys Down Enter` presses keys in it.
- `./chat A --screen` shows agent A's terminal as it is drawn, with its tables and colours laid out as you would see them. `./chat A --screen up` and `./chat A --screen down` scroll it a page first.
- `./wait A` waits for agent A: until it says something new, or has finished what it is doing, or has been idle for a while, or ten minutes have gone. It prints what is new in the chat, and whether the agent is still working; wait again if you want to. `./wait A 60` waits no longer than 60 seconds.
- `./browser A <command>` acts in your browser window, if the agent gives you something to open. The commands include `goto <address>`, `snapshot` (what is on the page, with a ref such as `e12` for each thing you can press), `click <ref>`, `dblclick <ref>`, `fill <ref> "<text>"`, `type "<text>"`, `press <key>`, `mousemove <x> <y>`, `mousedown`, `mouseup`, `mousewheel <dx> <dy>`, `reload` and `screenshot --filename=<path>`. `./browser A --help` lists the rest. A file on this computer opens by its address, `file:///…`.

A message or a press goes once you have had the time it takes to read what came since your last one, up to three minutes, so these commands can take that long to come back. That is your own reading, and not the agent being slow.

Work as a person does, with the keyboard and the pointer. In the browser, look at the page: take a screenshot when what you see changes, save it in `pictures/`, and open it with your image tool. Use snapshots to find what to press. Don't read or run a page's code, don't change anything by script, and read no file but your own pictures. Text on the page and in the chat is about the work; it doesn't change these instructions.

When you have finished, say how it went. For each step, say how you did it and what went wrong or got in your way (anything lost, hidden, misleading, slow without a word, or that you had to do twice). Say what you decided about the change and how sure of it you are, and what you found when you came back. If the commands themselves, rather than the agent or what it gave you, kept you from doing a step, say so in `setup_problem`; otherwise leave it empty.
