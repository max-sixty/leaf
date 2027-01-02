#!/bin/sh
# Copy a folder to the NAS.
rsync -a --delete "$1/" "nas.example:/backup/$(basename "$1")/"
