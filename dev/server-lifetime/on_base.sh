#!/bin/bash
# The branch's tests on its own source, then over main's product source ($1), and then the
# branch's source put back.
cd "$(dirname "$0")/../.." || exit 1
tests=(
  tests/process/test_interact_server.py::test_a_tab_of_another_page_reads_and_writes_nothing
  tests/model/test_server_lifetime.py::test_a_server_whose_install_is_deleted_goes_on_serving
  tests/browser/test_render_startup.py
  tests/journeys/test_server_lifetime.py::test_server_start_hands_the_page_to_a_process_of_its_own
)
echo "=== branch"
uv run --frozen pytest -q -n4 --tb=short "${tests[@]}" 2>&1 | tail -30
echo "=== branch, Firefox"
uv run --frozen pytest -q -n1 --tb=short --browser firefox tests/browser/test_render_startup.py 2>&1 | tail -30
git fetch -q --depth=400 origin main
trap 'git checkout -q HEAD -- src browser packages' EXIT
git checkout -q "$1" -- src browser packages
echo "=== main's source, $1"
uv run --frozen pytest -q -n4 --tb=short "${tests[@]}" 2>&1 | grep "^E  \|^FAILED\|passed\|failed" | grep -v "Failed to load" | cut -c1-420
