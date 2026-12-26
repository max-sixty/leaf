### Person, 0 s after the request

How does zoxide decide which directory I meant? I'm about to change the ranking, so I need to know where everything happens. Make it a Leaf page.

### Agent, 13 s after the request

The scoring lives in one place, but the outcome is shaped in several others. I'm reading the remaining pieces: shell wrappers, importers and docs.

### Agent, 77 s after the request

The ranking answer: words only filter; the winner is simply the highest `rank × recency` among what's left. Now writing the page.

### Agent, 188 s after the request

The ranking page is ready: http://127.0.0.1:38619/…/?t=…

The words you type only rule directories out. Among those left, the highest rank × recency wins, and a closer match earns nothing. The page follows a query step by step, lists where to edit for each kind of change, and lets you try new recency multipliers on sample directories.

Before you edit:
- **Tests:** nothing covers scoring, sort order or aging, so a wrong ranking could still pass the suite.
- **Traps:** the page lists six, including `zi` cutting the score off by character count and a loop that only works when it walks backwards.

This comes from reading the source. There's no Rust toolchain here, so I haven't built zoxide or run its tests, and I haven't changed anything in the project. If you tell me the ranking change you have in mind, here or as a comment on the page, I can work out exactly what it touches.
