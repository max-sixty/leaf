# Run in the project's folder. Three commands, slowest first.
cargo build --offline -q 2>/dev/null; b=$PWD/target/debug/hyperfine; d=$(mktemp -d); cd "$d"
say(){ if [ "$2" = 0 ]; then echo "ok     $1"; else echo "MISSED $1"; fi; }
go(){ rm -f o.*; "$b" -N -r 2 "$@" --export-markdown o.md --export-asciidoc o.adoc --export-orgmode o.org --export-csv o.csv --export-json o.json 'sleep 0.12' 'sleep 0.02' 'sleep 0.07' >out 2>err; }
order(){ grep -oE 'sleep 0\.[0-9]+' "$1" | awk '!s[$0]++' | sed 's/sleep 0\.//' | tr '\n' ' '; }
is(){ [ "$(order "$1")" = "$2" ]; echo $?; }
given='12 02 07 ' fast='02 07 12 '
summary(){ awk '/Range/{t=""; next} {t=t $0 "\n"} END{printf "%s", t}' out | grep -oE 'sleep 0\.[0-9]+' | sed 's/sleep 0\.//' | tr '\n' ' '; }
go --sort mean-time
say "--sort mean-time puts the fastest first in Markdown" $(is o.md "$fast")
[ "$(is o.adoc "$fast")$(is o.org "$fast")" = 00 ]; say "AsciiDoc and Org-mode follow" $?
[ "$(is o.csv "$given")$(is o.json "$given")" = 00 ]; say "CSV and JSON keep the order given" $?
go --sort command
s=$(summary); [ -n "$s" ] && case "$s" in *"12 "*"07 "*) true;; *) false;; esac; say "--sort command keeps the summary in the order given ($s)" $?
say "--sort command keeps Markdown in the order given" $(is o.md "$given")
go; a=$(summary); [ "$(is o.md "$given")" = 0 ] && [ "$a" = '02 07 12 ' ]; say "with no --sort all is as it was ($a)" $?
"$b" --sort wrong 'true' >/dev/null 2>&1; [ $? != 0 ]; r=$?; "$b" --help | grep -q -- --sort || r=1; say "another value is refused" $r
