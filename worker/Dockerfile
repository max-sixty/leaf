# syntax=docker/dockerfile:1
# The Codex build stage follows Node's LTS release; the runtime stage uses the pinned Bun
# slim image that matches CI (Debian-based, with CA certificates and Bun). Neither tag
# names a Debian release, since such a tag stops updating once Debian moves past it.
FROM node:lts-slim AS codex

# Installs only the Codex release that package.json pins among its development
# dependencies; build/repo-contracts.test.mjs keeps it listing no runtime ones.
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
# Codex is a large part of the image and stays the same from one upload to the next. A
# layer is new if any file's time in it is, and Cloudflare's machines fetch every new layer
# before a visitor's container can start on them, so give the files a fixed time.
RUN find /codex-bin -exec touch --no-dereference --date=@0 {} +

FROM oven/bun:1.5.0-slim
# Start Bun directly as PID 1 instead of through the base image's shell wrapper.
ENTRYPOINT []

# Where Codex installs the Leaf plugin.
ENV LEAF_INSTALL=/codex-home/plugins/cache/leaf/leaf/local
WORKDIR /app
ENV LANG=C.UTF-8 \
    LEAF_SITE_ROOT=/app/site \
    CODEX_HOME=/codex-home \
    PATH=/codex-bin:$LEAF_INSTALL/bin:$PATH

COPY --from=codex /codex-bin /codex-bin
RUN ln -s /codex-bin/rg /usr/local/bin/

# Leaf and its website server run from the copy Codex installs, as a user's Codex runs
# the plugin it installed. The plugin is the installation `leaf-dev site build` built its
# pages with, a prepared one, so a revision a hosted session writes carries the same
# compiled kernel as the published pages.
COPY .tmp/site-install/ /leaf-marketplace/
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
