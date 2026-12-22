# Run the cases on `main`, on the branch as it was reviewed, and on this checkout, side by
# side: `bash dev/send-path/arms.sh [--engine firefox] [CASE...]`. A case that proves a
# fault says FAULT in the arm that has it.
export LEAF_ROOT="$PWD" PYTHONDONTWRITEBYTECODE=1
kit=dev/send-path
bash $kit/base.sh /tmp/leaf-main
bash $kit/base.sh /tmp/leaf-reviewed 28260cac31
LEAF_TREE=/tmp/leaf-main .venv/bin/python $kit/cases.py "$@" > /tmp/arm-main 2>&1 &
LEAF_TREE=/tmp/leaf-reviewed .venv/bin/python $kit/cases.py "$@" > /tmp/arm-reviewed 2>&1 &
.venv/bin/python $kit/cases.py "$@" > /tmp/arm-head 2>&1 &
wait
for arm in main reviewed head; do
  echo "######## $arm"
  cat /tmp/arm-$arm
done
for arm in main reviewed head; do
  grep '^RESULT' /tmp/arm-$arm | sed "s/^RESULT/$arm:/"
done
