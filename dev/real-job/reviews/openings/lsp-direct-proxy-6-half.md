The session ended 335 s after the request (idle), played beside half and plain and today.

### In the chat, 64 s

I've read the whole diff and the type-check passes. Next I'm putting the change on a Leaf page, then testing two suspected bugs while the unit tests and lint run.

### The terminal shows the page's address, 92 s



### In the chat, 94 s

The change is up to read, with no verdict yet: http://127.0.0.1:41409/…/?t=…

### In the chat, 185 s

The feature works through a real proxy, and all 1,142 unit tests pass. I still need to fix my sign-out probe, which failed to start.

### In the chat, 300 s

The bug reaches the network on this branch, but not on `main` or with a small guard added. I'm removing my temporary files and writing the verdict.

### In the chat, 334 s

Don't merge this branch yet. After someone signs out, changing any setting can make their next message in an open Duo chat connect with the old token, even if they never use the new proxy option. `main` doesn't do this, and a three-line guard stopped it in my test.

The proxy bypass itself works through a real local proxy, and the type-check, lint and 1,142 related unit tests pass. I didn't run the full or integration test suites, or try it in a real editor or against live GitLab.

The review is ready: http://127.0.0.1:41409/…/?t=…

It asks whether to fix the bug here (my recommendation, and you could still merge today), send it back to the author, or merge as it is. It also has the evidence, the guard and two smaller follow-ups. I haven't changed any code on your branch.
