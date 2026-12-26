#!/bin/bash
# Which commit of main made the playground's Undo test fail.
git clone -q https://github.com/max-sixty/leaf /tmp/bis || exit 3
cd /tmp/bis || exit 3
cat > /tmp/one.sh <<'I'
#!/bin/bash
cd /tmp/bis
pnpm install --frozen-lockfile >/tmp/i.log 2>&1 || { tail -3 /tmp/i.log; exit 125; }
timeout 170 pnpm run test:e2e tests/e2e/browser/widgets/playgrounds.spec.ts -g "sent means every field the form has" --project browser --reporter=list --workers 1 --timeout 20000 >/tmp/t.log 2>&1
r=$?
echo "RESULT $(git log --oneline -1) exit $r: $(grep -E 'passed|failed|Error:' /tmp/t.log | head -3 | tr '\n' ' ')"
[ $r = 0 ] && exit 0
grep -q 'toBeChecked' /tmp/t.log && exit 1
exit 125
I
chmod +x /tmp/one.sh
git checkout -q f4c175ea49 && /tmp/one.sh
git checkout -q 5524712774 && /tmp/one.sh
git bisect start f4c175ea49 5524712774 >/dev/null
git bisect run /tmp/one.sh | grep "RESULT\|first bad\|^[0-9a-f]* is"
