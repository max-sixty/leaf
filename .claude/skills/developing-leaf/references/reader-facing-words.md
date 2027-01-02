# Reader-facing words

The user is talking with the agent on the page. Every visible string about the work has a
speaker, which its face shows (`base/voice.ts`):

| Voice      | Face                         | Says                                                                                                                                                                                                                                     |
| ---------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**  | Regular upright              | What the agent wrote (a message, a status line, a task's title), and a label that rests on a command it ran: “On it”, “Your turn”, “Still to do”, “Later”, “Waiting on CI”, “Answered”, and an own task's “Done”, “Failed” or “Dropped”  |
| **Leaf**   | Italic                       | What Leaf infers from the harness or the clock (“Queued for Claude”, “Not answered”, “Working” until the agent writes a status line), its notices and errors, unread counts, “Resolved”, and an empty field's prompt (“Reply…”, “Find…”) |
| **No one** | The interface's upright face | Names of controls, lists and threads, positions (“3 of 11”, or “3/11” between two arrows) and times. Beside the agent's words in one control, such as the comment field, they take Leaf's italic                                         |

- **Leaf's phrases are a state or a past participle** (“Stopped”, “Delivered”). Leaf
  doesn't put words in the agent's mouth (“Got it”, “Working on it”) or narrate it from
  outside (“Claude is working”, “Waiting for Claude”). It names the agent only where the
  agent isn't acting (“Queued for Claude”, “Claude went quiet”).
- **_Me_ and _my_ are the user** (“Waiting on me”, “my change”), since the agent's lines
  don't use the first person. Don't narrate what the user saw, decided or is doing.
  Instructions to the agent, and the website's prose to visitors, say _you_.
- **Visible copy speaks of the user, the agent and the page** (“Moved to Done”). Name the
  machinery, such as sending, storing or retrying, only where the user must act on it or
  could think their words were lost.
- **Name an update by its kind where the kind is known**: a comment, reply, choice or
  reaction. For several of mixed kinds, the page says _answers and comments_, or
  _answers_ where room is short; guidance and code say _updates_. _Input_ is a mass
  noun. What the agent owes on input whose kind isn't known is a _response_.
- **A list is named for what it holds**: Questions, Tasks, Threads. Its name takes a
  capital and a singular verb (“Questions lists what waits on the user”), and one entry
  is “a question”. A status says whose turn a question or thread is (“Waiting on me”),
  or names what it waits on (“Waiting on CI”).
