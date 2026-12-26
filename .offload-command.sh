set -o pipefail
echo "=== 1. build:typescript ==="
node build/typescript.mjs
echo "=== 2. check:e2e & check:server ==="
pnpm run check:e2e
e2e_rc=$?
pnpm run check:server
srv_rc=$?
echo "=== 3. pre-commit ==="
uv run pre-commit run -a --hook-stage manual
lint_rc=$?
git diff > "$OFFLOAD_OUT/autofix.patch"
echo "check:e2e=$e2e_rc check:server=$srv_rc lint=$lint_rc"
if [ $e2e_rc -ne 0 ] || [ $srv_rc -ne 0 ]; then
  exit 1
fi
echo "=== 4. playwright browser (render-check + gate) ==="
pnpm run test:e2e --project=browser tests/e2e/browser/render-check.spec.ts tests/e2e/browser/check/gate.spec.ts
pw_rc=$?
echo "=== 5. playwright firefox-main (render-check) ==="
pnpm run test:e2e --project=firefox-main tests/e2e/browser/render-check.spec.ts
ff_rc=$?
echo "=== 6. playwright browser (4 representative fixtures) ==="
pnpm run test:e2e --project=browser tests/e2e/browser/render-check-fixtures.spec.ts --grep "page fixture renders: (file-tree|log-retention|pr-walkthrough|feature-gallery)$"
fix_rc=$?
echo "=== 7. pytest model check (test_interact_layer & test_suite_source) ==="
uv run pytest tests/model/test_interact_layer.py tests/model/test_suite_source.py -q
py_rc=$?
echo "SUMMARY: e2e=$e2e_rc srv=$srv_rc lint=$lint_rc pw=$pw_rc ff=$ff_rc fix=$fix_rc py=$py_rc"
[ $e2e_rc -eq 0 ] && [ $srv_rc -eq 0 ] && [ $pw_rc -eq 0 ] && [ $ff_rc -eq 0 ] && [ $fix_rc -eq 0 ] && [ $py_rc -eq 0 ]
