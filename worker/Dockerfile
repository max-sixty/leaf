# syntax=docker/dockerfile:1
# Each base follows its line's newest release: Node's LTS, Debian's stable release and
# uv's latest. No tag names a Debian release, since such a tag stops updating once
# Debian moves past it. Python stays on one minor version, because several
# dependencies ship compiled wheels for each minor version.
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

FROM python:3.14-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun

# Where Codex installs the Leaf plugin.
ENV LEAF_INSTALL=/codex-home/plugins/cache/leaf/leaf/local
WORKDIR /app
ENV LEAF_SITE_ROOT=/app/site \
    CODEX_HOME=/codex-home \
    PATH=/codex-bin:$LEAF_INSTALL/bin:$LEAF_INSTALL/.venv/bin:$PATH

COPY --from=codex /codex-bin /codex-bin
RUN ln -s /codex-bin/rg /usr/local/bin/rg

# Leaf and its website server run from the copy Codex installs, as a user's Codex runs
# the plugin it installed. The plugin is the installation `leaf-dev site build` built its
# pages with, a prepared one, so a revision a hosted session writes carries the same
# compiled kernel as the published pages. Building those pages ran its launcher, which
# left the build host's environment and bytecode in it; the image builds its own.
# `--exclude` needs Dockerfile syntax 1.19 or later, which the `syntax` line fetches on
# an older engine too.
COPY --exclude=**/.venv --exclude=**/__pycache__ .tmp/site-install/ /leaf-marketplace/
COPY worker/codex-config.toml /codex-home/config.toml
RUN codex plugin marketplace add /leaf-marketplace --json \
    && codex plugin add leaf@leaf --json \
    && test -f "$LEAF_INSTALL/pyproject.toml"
WORKDIR $LEAF_INSTALL
# Each Python hook, unported `leaf` command and the website's server is a Python
# process, which compiles each module it imports that has no bytecode. Every container
# starts from the image, so bytecode a process writes lasts only one container. The
# image therefore compiles every module: the dependencies, Leaf, the website's server
# and the standard library, which the base image ships without bytecode. `--no-cache`
# keeps uv's download cache out of the image.
RUN uv sync --frozen --no-dev --no-cache --package leaf-website --compile-bytecode \
    && .venv/bin/python -m compileall -q -j0 src/leaf worker/leaf_website \
        "$(.venv/bin/python -c 'import sysconfig; print(sysconfig.get_path("stdlib"))')" \
    && ln -s "$LEAF_INSTALL/bin/leaf" "$LEAF_INSTALL/.venv/bin/answer-choice" /usr/local/bin/ \
    && test "$(leaf --root)" = "$LEAF_INSTALL" \
    && test "$(/usr/local/bin/leaf --root)" = "$LEAF_INSTALL" \
    && leaf --version \
    && bash -lc 'answer-choice --help'

WORKDIR /app
COPY .tmp/site ./site

EXPOSE 8080
CMD ["python", "-m", "leaf_website"]
