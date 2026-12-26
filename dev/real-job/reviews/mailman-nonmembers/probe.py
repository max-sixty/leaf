"""What Mailman does today with a post from somebody who isn't on the list.

Run in a checkout: .venv/bin/python -m nose2 -s <dir of this file> probe
"""

import unittest

from mailman.app.lifecycle import create_list
from mailman.config import config
from mailman.interfaces.action import Action
from mailman.interfaces.member import MemberRole
from mailman.interfaces.usermanager import IUserManager
from mailman.runners.incoming import IncomingRunner
from mailman.testing.helpers import (
    LogFileMark,
    get_queue_messages,
    make_testable_runner,
)
from mailman.testing.helpers import specialized_message_from_string as mfs
from mailman.testing.layers import ConfigLayer
from zope.component import getUtility


def msg(frm, extra=""):
    return mfs(
        f"From: {frm}\nTo: ant@example.com\nSubject: hi\nMessage-ID: <a{abs(hash(frm + extra))}>\n{extra}\nbody\n"
    )


class T(unittest.TestCase):
    layer = ConfigLayer
    maxDiff = None

    def setUp(self):
        self.m = create_list("ant@example.com")
        self.um = getUtility(IUserManager)

    def post(self, m):
        config.switchboards["in"].enqueue(m, listid="ant.example.com")
        make_testable_runner(IncomingRunner, "in").run()
        return {
            q: len(get_queue_messages(q))
            for q in ("pipeline", "virgin", "bad", "shunt")
        }

    def roster(self):
        return sorted(a.email for a in self.m.nonmembers.addresses)

    def test_actions(self):
        for a in ("hold", "reject", "discard", "defer", "accept"):
            self.m.default_nonmember_action = Action[a]
            q = self.post(msg(f"{a}@x.org"))
            print(
                a,
                q,
                self.roster(),
                "addr",
                self.um.get_address(f"{a}@x.org"),
                "user",
                self.um.get_user(f"{a}@x.org"),
            )

    def test_default(self):
        print("default", self.m.default_nonmember_action)

    def test_legacy(self):
        self.m.default_nonmember_action = Action.hold
        self.m.discard_these_nonmembers = ["^.*@spam.org"]
        print("legacy", self.post(msg("s@spam.org")), self.roster())

    def test_linked(self):
        u = self.um.create_user("anne@home.org")
        from mailman.utilities.datetime import now

        [a] = list(u.addresses)
        a.verified_on = now()
        self.m.subscribe(a)
        u.register("anne@work.org")
        self.m.default_nonmember_action = Action.reject
        print("linked", self.post(msg("anne@work.org")), self.roster())

    def test_twosenders(self):
        a = self.um.create_address("anne@home.org")
        self.m.subscribe(a)
        self.m.default_nonmember_action = Action.reject
        print(
            "two senders",
            self.post(msg("bob@x.org", "Reply-To: anne@home.org\n")),
            self.roster(),
        )

    def test_earlier_rule(self):
        self.m.emergency = True
        print("emergency", self.post(msg("e@x.org")), self.roster())
        self.m.emergency = False
        from mailman.interfaces.mailinglist import IHeaderMatchList

        self.m.default_nonmember_action = Action.accept
        IHeaderMatchList(self.m).append("subject", "hi", "discard")
        print("header", self.post(msg("h@x.org")), self.roster())

    def test_again(self):
        self.m.default_nonmember_action = Action.reject
        for i in range(2):
            self.post(msg("r@x.org", f"X-N: {i}\n"))
        n = self.m.nonmembers.get_member("r@x.org")
        print("again", self.roster(), "own action", n.moderation_action)
        n.unsubscribe()
        self.post(msg("r@x.org", "X-N: 9\n"))
        print("after removal", self.roster())

    def test_others(self):
        discards = self.m.default_nonmember_action = Action.discard
        self.m.accept_these_nonmembers = ["ok@x.org"]
        print("accept_these", self.post(msg("ok@x.org")), self.roster())
        self.m.hold_these_nonmembers = ["wait@x.org"]
        print("hold_these", self.post(msg("wait@x.org")), self.roster())
        self.m.default_nonmember_action = Action.hold
        self.m.reject_these_nonmembers = ["no@x.org"]
        print("reject_these", self.post(msg("no@x.org")), self.roster())
        known = self.um.create_address("known@x.org")
        self.m.subscribe(known, MemberRole.nonmember).moderation_action = discards
        print(
            "second sender discards",
            self.post(msg("new@x.org", "Reply-To: known@x.org\n")),
            self.roster(),
        )
        self.m.default_nonmember_action = discards
        usenet = msg("news@x.org")
        config.switchboards["in"].enqueue(
            usenet, listid="ant.example.com", fromusenet=True
        )
        make_testable_runner(IncomingRunner, "in").run()
        print("usenet", len(get_queue_messages("pipeline")), self.roster())
        moderated = self.um.create_user("mo@home.org")
        [address] = moderated.addresses
        self.m.subscribe(address).moderation_action = Action.hold
        moderated.register("mo@work.org")
        print("linked, moderated member", self.post(msg("mo@work.org")), self.roster())

    def test_log(self):
        for action in ("discard", "reject"):
            self.m.default_nonmember_action = Action[action]
            mark = LogFileMark("mailman.vette")
            self.post(msg(f"log-{action}@x.org"))
            print("log", action, mark.read().strip())
