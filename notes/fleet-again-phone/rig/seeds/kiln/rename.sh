#!/bin/sh
# Lower-case every file name in a folder.
for f in "$1"/*; do mv $f $(echo $f | tr A-Z a-z); done
