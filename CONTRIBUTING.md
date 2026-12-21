# Contributing

Leaf is new and changes every day. What helps most is hearing where it got in your way,
even over something small.

## Issues

[Open an issue](https://github.com/max-sixty/leaf/issues/new) for a bug, a request or a
question.

For a bug, ask your agent to report it to Leaf. It runs `leaf bug`, which lists the
versions and the latest errors in Leaf's code, and leaves out your paths, page names and
anything written on the page. Please don't attach files from a page's folder, since the
logs there hold what you typed.

If you write the report yourself, say which agent and system you use, what you did, and
what you expected.

## Pull requests

Send small fixes and doc changes straight away. For anything larger, open an issue
first, because I may be about to change or delete the code you'd be working on.

Code written with an agent is fine, as most of Leaf is. Say how you tried the change and
what you saw. I'll probably close a large pull request that nobody asked for.

A new widget doesn't have to be in this repository. You can put it in
[a package of your own](https://leaf.page/extending/).

Working on Leaf needs [uv](https://docs.astral.sh/uv/),
[pnpm](https://pnpm.io/installation) and Node 22.18 or later:

```
uv run --frozen leaf-dev setup
uv run pytest -n0 tests/model/test_bug.py
uv run pre-commit run -a
```

[AGENTS.md](AGENTS.md) explains how the code is organized. It's written for agents, and
yours will read it. CI waits for me to start it on your first pull request.

## leaf-agent

`leaf-agent` is a bot that runs [Tend](https://github.com/max-sixty/tend). It answers most
issues and pull requests within an hour, and sometimes fixes a bug itself. It can be
wrong, so tell it when it is. I read them too, more slowly.
