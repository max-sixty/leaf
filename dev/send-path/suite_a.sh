section() { echo; echo "######## $*"; }
section check:browser; pnpm run check:browser 2>&1 | tail -30
section runtime; pnpm run test:runtime 2>&1 | grep -v '^\s*✔\|^▶\|^﹣' | tail -80
section worker; pnpm run check:worker 2>&1 | tail -15
section model+process; uv run --frozen pytest -q -n 4 tests/model tests/process/test_interact_server.py tests/process/website_server tests/process/test_drafts.py tests/process/test_read_state.py --tb=short 2>&1 | tail -80
section browser chromium; uv run --frozen pytest -q -n 4 --tb=short tests/browser/startup tests/browser/drafts tests/browser/test_render_outbox.py tests/browser/test_render_application_boundary.py tests/browser/test_render_send_placement.py tests/browser/test_thread_response_continuity.py tests/browser/test_render_read_state.py tests/browser/threads/test_rewrites.py tests/browser/widgets/test_questions.py tests/browser/test_render_options.py tests/browser/test_render_options_addition.py 2>&1 | tail -150
section panel; uv run --frozen pytest -q -n 4 --tb=short tests/browser/test_render_floating_panel.py tests/smoke 2>&1 | tail -60
section lint; rm -r dev/send-path; git add -A; uv run --frozen pre-commit run -a --hook-stage manual 2>&1 | grep -v 'Passed$\|Skipped$' | tail -80
