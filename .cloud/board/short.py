import re, sys
for line in open(sys.argv[1]):
    line = line.rstrip()
    line = re.sub(r"last=action \{\"widget\": \"\w+\", \"verb\": \"(\w+)\", \"detail\": \{\"unit\": \"(\w+)\", \"value\": \"([\w-]+)\"[^|]*", r"\1 \2→\3", line)
    line = re.sub(r"last=action \{(.{0,90})[^|]*", r"{\1", line)
    line = re.sub(r"focus=button \"Move: ([\w' ]+?) — [^\"]*\"? in (c\d+)", r"focus=GRIP \2", line)
    line = re.sub(r" live=\[(.*?)\]", r" live=\1", line)
    print(line[:330])
