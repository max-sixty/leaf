#!/bin/bash
# The runner has no font like a Mac's: draw system-ui and its fallbacks in Inter, the nearest in width to San Francisco.
sudo apt-get install -y -q fonts-inter >/dev/null 2>&1
mkdir -p ~/.config/fontconfig
{ echo '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>'
for f in sans-serif sans system-ui ui-sans-serif -apple-system BlinkMacSystemFont "Segoe UI" "Helvetica Neue" Helvetica Arial Roboto "DejaVu Sans"; do echo "<match target=\"pattern\"><test qual=\"any\" name=\"family\"><string>$f</string></test><edit name=\"family\" mode=\"assign\" binding=\"strong\"><string>Inter</string></edit></match>"; done
echo '</fontconfig>'; } > ~/.config/fontconfig/fonts.conf
fc-cache -f; for f in sans-serif system-ui Arial monospace Georgia; do echo "$f -> $(fc-match "$f")"; done
