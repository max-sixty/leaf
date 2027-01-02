# Installing Bun

Leaf runs on [Bun](https://bun.sh/docs/installation), and its message says from which
version. The user asked for something only Leaf does, so installing Bun is part of that
work: install it, then carry on. A harness that asks the user before such a command gives
them their chance to refuse. Ask them yourself only where their instructions keep installs
for them, or where the install needs an administrator's password.

Install it as this machine gets its other tools, so that the user can update and remove it
as they do those. That takes a look before you choose: which tool managers are here, such as
Homebrew, mise, asdf or Nix, and what the user's instructions and global configuration say
about them. Bun's own installer, `https://bun.sh/install`, is for a machine where nothing
manages tools.

- **Version**: a manager's package can be older than Leaf needs. Where it is, look for
  Bun's own source for that manager, such as the Homebrew formula `oven-sh/bun/bun`.
- **Reach**: `leaf` runs the first Bun that is new enough on `PATH` or in `~/.bun/bin`.
  Codex's `run` tool and the hooks that bring you the user's comments look too, each time
  they run, from any directory and with the `PATH` your harness started with, so nothing has
  to restart. Install Bun for the user rather than for one project, and leave a project's
  older pinned Bun as it is. Where the new one is in none of those directories, as when a
  version manager adds each tool's own to `PATH` in new shells,
  link it into `~/.bun/bin`.

Where a permission rule or the computer's policy refuses the install, whoever set the rule
decides, and it covers the user as much as you. So don't look for another way in, and don't
give the user the refused install to run themselves, in a terminal or after `!`, which
skips the rules on your commands. Tell them Leaf can't run until Bun is installed, and give
them a message for whoever manages the computer, or for themselves if the rule is theirs:
Leaf needs [Bun](https://bun.sh), from the version its message names, as the JavaScript
runtime for its commands and the page's server on this computer. It can be installed for
this user alone, in `~/.bun/bin` or anywhere on `PATH`, without administrator access. Stop
there.

`leaf page list` succeeds once Leaf can run. When you hand over the page, tell the user
that you installed Bun and with what.
