# syntax=docker/dockerfile:1
# Each base follows its line's newest release: Node's LTS and Debian's stable release.
# No tag names a Debian release, since such a tag stops updating once Debian moves
# past it. Python stays on one minor version for the short scripts that the
# hosted agent writes to read a page's data.
FROM node:lts-slim AS codex

# Installs only the Codex release that package.json pins among its development
# dependencies; tests/model/test_plugin_install.py says why it lists no runtime ones.
WORKDIR /codex
COPY package.json /leaf/package.json
RUN npm install --no-save --ignore-scripts --no-audit --no-fund \
        "@openai/codex@$(node -p 'require("/leaf/package.json").devDependencies["@openai/codex"]')" \
    && codex_vendor="$(node -e 'const { createRequire } = require("node:module"); const { dirname } = require("node:path"); const codex = createRequire(require.resolve("@openai/codex/package.json")); process.stdout.write(dirname(codex.resolve(`@openai/codex-linux-${process.arch}/package.json`)) + "/vendor")')" \
    && mkdir /codex-bin \
    && cp "$codex_vendor"/*/bin/codex /codex-bin/codex \
    && cp "$codex_vendor"/*/bin/codex-code-mode-host /codex-bin/codex-code-mode-host \
    && cp "$codex_vendor"/*/codex-path/rg /codex-bin/rg \
    && cp -R "$codex_vendor"/*/codex-resources /codex-bin/codex-resources \
    && test -x /codex-bin/codex-resources/bwrap
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /codex-bin/bun
# Leaf's skill has the agent read `leaf page reference` through it.
COPY --from=ghcr.io/jqlang/jq:1.8.2 /jq /codex-bin/jq
# These programs are most of the image, and stay the same from one upload to the next. A
# layer is new if any file's time in it is, and Cloudflare's machines fetch every new layer
# before a visitor's container can start on them, so give the files a fixed time.
RUN find /codex-bin -exec touch --no-dereference --date=@0 {} +

FROM python:3.14-slim

# Where Codex installs the Leaf plugin.
ENV LEAF_INSTALL=/codex-home/plugins/cache/leaf/leaf/local
WORKDIR /app
ENV LEAF_SITE_ROOT=/app/site \
    CODEX_HOME=/codex-home \
    PATH=/codex-bin:$LEAF_INSTALL/bin:$PATH

COPY --from=codex /codex-bin /codex-bin
RUN ln -s /codex-bin/rg /codex-bin/bun /codex-bin/jq /usr/local/bin/

# Leaf and its website server run from the copy Codex installs, as a user's Codex runs
# the plugin it installed. The plugin is the installation `leaf-dev site build` built its
# pages with, a prepared one, so a revision a hosted session writes carries the same
# compiled kernel as the published pages.
# `--exclude` needs Dockerfile syntax 1.19 or later, which the `syntax` line fetches on
# an older engine too.
COPY --exclude=**/.venv --exclude=**/__pycache__ .tmp/site-install/ /leaf-marketplace/
COPY worker/codex-config.toml /codex-home/config.toml
RUN codex plugin marketplace add /leaf-marketplace --json \
    && codex plugin add leaf@leaf --json \
    && test -f "$LEAF_INSTALL/server/main.ts" \
    && bun --no-install "$LEAF_INSTALL/server/platform/build.ts" \
    && test -s "$LEAF_INSTALL/server/platform/start.js.jsc"
WORKDIR $LEAF_INSTALL
RUN ln -s "$LEAF_INSTALL/bin/leaf" "$LEAF_INSTALL/worker/server/answer-choice" /usr/local/bin/ \
    && test "$(leaf --root)" = "$LEAF_INSTALL" \
    && test "$(/usr/local/bin/leaf --root)" = "$LEAF_INSTALL" \
    && leaf --version \
    && bash -lc 'answer-choice --help'

WORKDIR /app
COPY .tmp/site ./site

EXPOSE 8080
CMD ["bun", "--no-install", "--no-env-file", "--config=/dev/null", "--tsconfig-override=/codex-home/plugins/cache/leaf/leaf/local/server/vendor/tsconfig.json", "/codex-home/plugins/cache/leaf/leaf/local/worker/server/main.ts", "serve", "--port", "8080"]
