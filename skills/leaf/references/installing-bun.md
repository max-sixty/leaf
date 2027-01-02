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
- **Reach**: `leaf` runs the first Bun that is new enough on `PATH` or in `~/.bun/bin`. The
  hooks that bring you the user's comments and Codex's `run` tool look too, each time they
  run, from any directory and with the `PATH` your harness started with, so nothing has to
  restart. So install Bun for the user rather than for one project, and
  leave a project's older pinned Bun as it is. Where the new one is in none of those
  directories, as when a version manager adds each tool's own to `PATH` in new shells,
  link it into `~/.bun/bin`.

`leaf page list` succeeds once Leaf can run. When you hand over the page, tell the user
that you installed Bun and with what.
