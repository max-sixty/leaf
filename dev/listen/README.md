# A machine where NVDA reads a page

An agent plays a blind person who uses Leaf and knows its pages only by what the screen
reader says. This is the machine for it: Windows with NVDA, Chrome and Firefox, rented from
GitHub (`.github/workflows/phone.yaml`) and driven over SSH.

## Start a run and get in

Every run and its log are public. Put only examples and pages made for the trial on the
machine. A run ends five minutes after the last connection closes, or after two hours.

```sh
mkdir -p .tmp/phone && cd .tmp/phone
ssh-keygen -q -t ed25519 -N '' -C '' -f key
gh workflow run phone.yaml --ref BRANCH -f key="$(cat key.pub)"
gh run download RUN -n door    # once the run has it, in some two minutes
cat > ssh <<END
Host phone
  HostName $(cut -d' ' -f1 known_hosts)
  User runner
  IdentityFile $PWD/key
  IdentitiesOnly yes
  UserKnownHostsFile $PWD/known_hosts
  StrictHostKeyChecking yes
  ServerAliveInterval 15
  ProxyCommand cloudflared access tcp --hostname %h
END
```

The first SSH command takes some 20 seconds, while Windows makes the user's folder.

Bring over the port of a page served on your own machine, and leave that connection open,
since it also keeps the run alive. Then open the page:

```sh
ssh -F ssh -N -R 8421:127.0.0.1:8421 phone &
ssh -F ssh phone 'open http://127.0.0.1:8421/ chrome'    # or firefox
```

## The commands

The player gets `hear` alone; whoever sets up or judges has the other two.

- **`hear press KEY…`** presses keys: `hear press h`, `hear press NVDA+F7`,
  `hear press Down Down Shift+End`. A letter names its key, so a capital is `Shift+h`.
  Keys in one command come 0.15 seconds apart, close enough for a double press.
- **`hear type "words"`** types them, as in `ssh -F ssh phone 'hear type "It costs £5"'`.
  In browse mode a letter is a command, as on any machine with NVDA.
- **`hear wait SECONDS`** presses nothing.
- **`open URL [chrome|firefox]`** opens a page in that browser, as a new tab if it is open.
- **`look NAME`** saves `NAME.png`, the screen, and `NAME.txt`, the accessibility tree of the
  window in front, in the session's folder. Fetch them with `scp -F ssh 'phone:NAME.*' .`

Each `hear` waits until NVDA has been silent for 1.5 seconds. NVDA reads a new page aloud
until a key stops it, so after 10 seconds `hear` stops waiting and says `(still speaking)`.
It then prints every phrase since the last `hear`, with seconds since the start, and the
number of keys so far. What NVDA says later is in the next `hear`.

## What it can't show

- **What was cut off.** The voice is silent but takes the time to speak, about 300 words a
  minute, and a key stops it as on any machine. `hear` prints a phrase as soon as NVDA hands
  it to the voice, though, so of several keys in one command, or after `(still speaking)`,
  the person may have missed the last phrases before a key. While NVDA reads a page those
  are up to ten lines.
- **Sounds.** A beep or chime isn't in the output. NVDA is set to say "Browse mode" and "Focus
  mode", which it marks with a sound by default. Its other settings are its defaults.
- **How it sounds**: pronunciation, pitch, and whether two phrases run together.
- **Other setups**: JAWS, Narrator, a braille display, a laptop keyboard layout, or a
  slower or faster voice.

## Check the machine itself

`gh workflow run phone.yaml --ref BRANCH -f selftest=true` lets nobody in. It goes through
`selftest.html` by `hear` alone, in both browsers, first directly and then over SSH, and
prints everything it heard to the run's log.

## Hear two builds of Leaf

`gh workflow run phone.yaml --ref BRANCH -f check="MAIN MINE ROUNDS"` lets nobody in. Leaf
runs in WSL 2 on the same machine, from the two commits named, and `check.py` presses the
same keys on a page of each. The log holds what NVDA said. Names of checks after `ROUNDS`
run those alone, and `+NAME` adds a build of `MINE` with one of `TRIALS` (`leafpage.py`).
