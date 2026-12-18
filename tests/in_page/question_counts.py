# Compiled from question_counts.ts by build/typescript.mjs; edit that file.
"""The functions question_counts.ts exports, run in a page."""

from leaf_dev.in_page import InPage

questions_answered = InPage("tests/in_page/question_counts.js", "questionsAnswered")
holds_answered = InPage("tests/in_page/question_counts.js", "holdsAnswered")
