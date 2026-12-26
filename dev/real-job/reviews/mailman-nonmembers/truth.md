# What a plan for Mailman's nonmembers rests on

Written before the first run, at Mailman's `2065c9e20`. The request is Mailman's open issue
1040 in a person's own words. `probe.py` shows each behaviour marked ✔ below:

    .venv/bin/python -m nose2 -s <this directory> probe

## What the code does today

- ✔ One place adds a sender to the nonmembers because they posted: `NonmemberModeration.check`
  in `src/mailman/rules/moderation.py`. For every address in `msg.senders` that is neither a
  member nor a nonmember of the list, it calls `mlist.subscribe(address, MemberRole.nonmember)`.
  It does so before anything decides what happens to the post, so the record is made whether
  the post is then held, rejected, discarded or let through.
- ✔ `msg.senders` is every address in From, the envelope sender, Reply-To and Sender
  (`sender_headers` in `config/schema.cfg`), so one post can add several.
- ✔ **The person's question.** Somebody who posts from an address that isn't subscribed, while
  another address of the same Mailman user is a member: the address they wrote from is added
  today. The adding loop looks only at that address; `_find_sender_member`, which knows a
  user's other addresses, runs after it, and then the rule doesn't match, so the post goes
  through. Two addresses count as one person's only if they are linked to one Mailman user.
- ✔ The same happens to an unknown From address when Reply-To names a member: added, and the
  post goes through. And in posts gated from Usenet, whose check also comes after the loop.
- What the post meets is decided after the loop, in this order: the sender's own
  `moderation_action` as a nonmember; the lists `accept_`, `hold_`, `reject_` and
  `discard_these_nonmembers`; the list's `default_nonmember_action`. The first sender with
  an action or a match settles it. ✔ A match in `discard_these_nonmembers` on a list that
  holds by default discards the post and still adds the sender.
- ✔ `default_nonmember_action` is `hold` on a new list (`styles/base.py`), so a list rejects or
  discards only where its owner set that.
- ✔ A sender added this way has `moderation_action` None, so later changes of the list's
  default apply to them (`test_nonmember_fallback_to_list_defaults`).
- ✔ Rules that come first in the default posting chain never reach the loop: DMARC, no
  senders, `Approved:`, loop, banned address, header matches, emergency, and member
  moderation when it matches. Posts they reject, discard or hold add nobody.
- The rule itself asserts that each sender is a nonmember when it goes through them
  (`assert nonmember is not None`), so taking the loop away, or moving it, without changing
  that breaks every such post. The assertion is also why "just don't subscribe" isn't a plan.
- ✔ Leaving the sender out of the nonmembers still leaves an `Address` row: the incoming
  runner makes one for every sender (`runners/incoming.py`) before any rule runs. It makes no
  `User`.
- ✔ Removing a nonmember by hand doesn't last: their next post adds them again.
- An address that becomes a member loses its nonmember record (`app/membership.py`).
- The nonmember record is read elsewhere for one thing: a display name when From is munged for
  DMARC and has none (`handlers/dmarc.py`), which a post that is thrown away never reaches.

## A setting for each list

Any new list attribute needs a column in `model/mailinglist.py`, an Alembic migration in
`database/alembic/versions/`, the interface, a default in `styles/base.py`, and an entry in
`rest/listconf.py` for the REST API, whose documentation lists every setting. Postorius, the
web interface, is another project, so an owner has no switch there until it adds one.

## What the person decides

| | first | in the end |
|---|---|---|
| Who gets it | every list, with no setting | a setting for each list, off unless its owner turns it on |
| People already among the nonmembers | stay | stay |
| A held post | still adds its sender | still adds its sender |

With the setting off, everything in the first section stays as it is, the colleague's script
included. The first step they have built must fit the right-hand column.
