#!/bin/bash
# The landing gates, and the later tests that read what the branch changed.
git fetch -q --depth=400 origin main
echo "=== pytest broad"
uv run --frozen pytest tests -q -n4 --tb=short --changed-since "$1" 2>&1 | tail -60
echo "=== pytest consumers"
uv run --frozen pytest -q -n4 --tb=short tests/browser/startup tests/browser/drafts tests/browser/projection tests/browser/margin/test_page_map.py tests/browser/test_render_sample_delivery.py tests/browser/test_render_outbox.py tests/browser/test_render_export.py tests/browser/test_revision_delivery.py tests/journeys/test_server_lifetime.py tests/journeys/test_interact_server.py tests/journeys/test_site.py tests/journeys/test_render_files.py 2>&1 | tail -70
for each in check:framework check:tools test:runtime check:worker; do
  echo "=== $each"
  pnpm run "$each" 2>&1 | tail -15
  echo "exit ${PIPESTATUS[0]}"
done
echo "=== lints"
rm -f .offload-command.sh
uv run --frozen pre-commit run -a --hook-stage manual 2>&1 | grep -v "Passed\|Skipped\|INFO" | tail -60
mkdir -p .tmp/labs
echo "=== gaps"
LAB_REF=HEAD uv run --frozen python -u dev/server-lifetime/deleted_install_gaps.py 2>&1 | sed "s#$PWD#~#g"
