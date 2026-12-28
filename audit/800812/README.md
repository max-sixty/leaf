# History 800812: a letter's words lost

`history.json` is the history as the player saved it, cut down to the three steps that
still lose the words. The player is `dev/history_fuzz/mixed.sh` at
e9d8e696157ac6b2c53de30f55cffdbad8921251, on `claude/task-399v7g`. To replay it from the
root of this checkout:

```sh
git fetch origin claude/task-399v7g && git worktree add --detach ../leaf-player e9d8e696157ac6b2c53de30f55cffdbad8921251 && ../leaf-player/dev/history_fuzz/mixed.sh main --replay "$PWD/audit/800812/history.json" --times 5
```

`main` there is the branch as it is on GitHub. Name a commit or another branch in its place
to play that one. A run that loses the words prints `STOPPED words lost` and what it found.

| Played on                                              | Lost the words |
| ------------------------------------------------------ | -------------- |
| `main` at 44ebbaf2d                                    | 5 of 5         |
| `main` at f761b91eed, the newest when this was written | 5 of 5         |
| the rebuilt draft store, on 44ebbaf2d                  | 5 of 5         |

#12305 mended it. `main` at e478ba9880 and this branch at cc9246de2b, which has #12305,
each held 5 of 5. What follows is what happened before.

Device A types on in a letter while device B, back on the network, saves the same draft and
undoes that save. A's editor closes without saving, and nothing is said. The draft still
holds A's words, but the letter's Edit opens on the text that stands, and typing there
writes over them.
