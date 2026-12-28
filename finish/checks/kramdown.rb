# Run with -Ilib in the project's folder.
require 'kramdown'
def say(name, ok) puts((ok ? 'ok     ' : 'MISSED ') + name) end
def html(text, **o) Kramdown::Document.new(text, **o).to_html rescue "failed: #{$!.message}" end
LIST = "Text[^1]\n\n[^1]:\n    Para\n\n    * one\n    * two\n"
CODE = "Text[^1]\n\n[^1]:\n    Para\n\n        code here\n"
PARA = "Text[^1]\n\n[^1]: Para\n"
alone = /<p>\s*<a [^>]*class="reversefootnote"/
on = html(LIST, footnote_backlink_inline: true)
say 'a footnote ending in a list has its backlink in the last item', on =~ /two[^\n]*<a [^>]*reversefootnote/ && on !~ alone ? true : false
code = html(CODE, footnote_backlink_inline: true)
say 'a footnote ending in a code block keeps its own paragraph', code =~ alone && code !~ /<code>[^<]*<a/ ? true : false
say 'with no option, output is as today', (html(LIST) =~ alone && html(CODE) =~ alone && html(PARA) =~ /Para.*reversefootnote/ && html(LIST) == html(LIST, footnote_backlink_inline: false)) ? true : false
