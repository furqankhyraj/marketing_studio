# The fixer's own container (scripts/fixer/run.mjs). Build from the repo root:
#   docker build -f scripts/fixer/Dockerfile -t studio-fixer .
# No Studio data and no Studio secrets in here. Root runs the gate; Claude and the tests run as "agent".
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates && rm -rf /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash agent
# dependencies for running Studio's tests on a fix (the fixer may never change package files, so these stay right)
COPY server/package.json server/package-lock.json /deps/server/
COPY web/package.json web/package-lock.json /deps/web/
COPY mcp/package.json mcp/package-lock.json /deps/mcp/
RUN cd /deps/server && npm ci --no-audit --no-fund --include=dev \
 && cd /deps/web && npm ci --no-audit --no-fund \
 && cd /deps/mcp && npm ci --no-audit --no-fund --include=dev && npm cache clean --force
ARG CLAUDE_CODE_VERSION=2.1.336
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force && claude --version
ENV DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 FIXER_DEPS=/deps FIXER_WORK=/work FIXER_STATE=/state/fixer.json
COPY scripts/fixer/run.mjs /fixer/run.mjs
RUN mkdir -p /work /state && chmod 755 /work && chmod 700 /state
# once an hour; a run that finds nothing to fix ends at once
CMD ["sh", "-c", "while true; do node /fixer/run.mjs; sleep 3600; done"]
