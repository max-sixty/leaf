Name the page whose package broke, and hand over the session's other pages

A page's package can break after the page was made: uninstalled, deleted, cut short, or refused by a later Leaf. The prompt and Stop hooks then failed as they read the page. Of 17 kinds of damage, 15 kept the page's comments from the agent, 10 also kept those of the session's other pages, and nothing said why.

Such a page is now one more that Leaf can't read (`PageUnreadable`). The prompt names the page, what broke and the repair, and hands over the other pages' comments. The first prompt after the repair hands over the waiting ones, in all 17.

`reading_page` moves beside `held_pages`. Only once a reading has failed does it compose the layer, to tell a broken package from a fault of Leaf's. A batch's handling clauses are now read as it is captured, inside that guard.

For the maintainer: the comment waits for the repair, and an idle agent isn't woken for it. `claude/package-faults-52l1fl` hands it over at once, for 179 net lines in `src/` against 69 here.

> _This was written by Claude Code on behalf of max-sixty_
