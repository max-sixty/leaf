# How to run these

`env.sh` starts each `claude` in a home of its own with Leaf installed as a plugin from a bare clone;
`NOBUN=1` leaves Bun off its PATH. `serve.py <name> <port> <display>` opens a stock Firefox (conda-forge)
under Xvfb and openbox; its keys and presses are X events, so its tabs are really hidden, and Marionette
only reads and photographs. `./w <name> < code.py` runs code there with the helpers of `hand.py`.
`lab.sh <new|old> <source page> <name>` makes a fresh page with no Claude, for trying a fault again on either Leaf.
The scripts expect to stand in `/srv/day/bin`.

`eng.sh <new|old> <seed> <seconds>` runs `engine.py`: random acts over six such pages while `agent.py` lands versions and replies,
each act checked against the boxes, the log and the place. `cmp.py` holds the person's list against the logs and what Claude was given.
`reboot.sh <home> <window>` ends every process at once.
