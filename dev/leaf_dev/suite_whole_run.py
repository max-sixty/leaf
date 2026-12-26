"""A pytest plugin that carries a run past a test that ends its worker, and says when
the run ended with tests that never ran.

A hung test takes its worker with it (pyproject.toml, `faulthandler_timeout`). xdist
starts another worker and puts that worker's unfinished tests back in its queue, the
hung one among them, where it would hang a second worker. So the test keeps the failure
it has and leaves the queue.

A run cut short, as by CI's deadline, still ends in a count of tests passed and failed.
The same line counts the tests with no result, so it can't be read as the whole suite's.
"""

import pytest


def pytest_configure(config):
    if not hasattr(config, "workerinput"):
        config.pluginmanager.register(_Controller())


class _Controller:
    def __init__(self):
        self.collected = set()
        self.reported = set()

    @pytest.hookimpl(optionalhook=True)
    def pytest_xdist_node_collection_finished(self, ids):
        self.collected = set(ids)

    @pytest.hookimpl(optionalhook=True)
    def pytest_handlecrashitem(self, crashitem, sched):
        for scope, unit in list(sched.workqueue.items()):
            if crashitem in unit:
                del unit[crashitem]
                if all(unit.values()):
                    del sched.workqueue[scope]

    def pytest_runtest_logreport(self, report):
        # xdist names a test that ended its worker with its group, `<id>@<group>`.
        self.reported |= {report.nodeid, report.nodeid.rpartition("@")[0]}

    def pytest_terminal_summary(self, terminalreporter):
        never_ran = [
            pytest.TestReport(test, (test, None, test), {}, "skipped", None, "setup")
            for test in sorted(self.collected - self.reported)
        ]
        if never_ran:
            terminalreporter._add_stats("never ran", never_ran)
