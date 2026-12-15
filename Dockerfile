# Hosted Social MCP Studio (STUDIO_ROLE=cloud): API + dashboard + MCP endpoint on one port.
# No render engines in this image: renders are pulled and done by the render PC (server/src/remote-render.ts),
# so it stays small and light on CPU. Data (database, uploads, rendered media) lives in the /data volume.
FROM node:24-slim AS build
WORKDIR /app
COPY shared ./shared
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
COPY web ./web
RUN cd web && npm run build

FROM node:24-slim
ENV NODE_ENV=production \
    STUDIO_ROLE=cloud \
    PORT=4300 \
    DATA_DIR=/data \
    AUTOPILOT=on
WORKDIR /app
# Claude Code CLI: only used when the owner saves a Claude subscription token in Settings (server/src/llm.ts runs
# `claude -p` with every tool switched off; the company agents get web search and Studio tools only). Pinned; an API key needs none of this.
# Web search on the 5.5 models needs a newer version than 2.1.227: the API refuses the way that one asks.
ARG CLAUDE_CODE_VERSION=2.1.336
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force && claude --version
ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
# Everything under /app and /data belongs to the node user. Files get that owner as they are copied in and
# npm ci runs as node, so no "chown -R" over node_modules is needed: that step took 20 minutes on a busy disk.
RUN mkdir -p /data && chown node:node /data /app
USER node
COPY --chown=node:node server/package.json server/package-lock.json ./server/
COPY --chown=node:node mcp/package.json mcp/package-lock.json ./mcp/
# tsx runs the TypeScript sources directly, so dev dependencies are needed at runtime
RUN cd server && npm ci --no-audit --no-fund --include=dev && cd ../mcp && npm ci --no-audit --no-fund --include=dev && npm cache clean --force
COPY --chown=node:node shared ./shared
COPY --chown=node:node server ./server
COPY --chown=node:node mcp ./mcp
# HyperFrames templates build their HTML here (no npm deps needed for that); the worker renders it
COPY --chown=node:node hyperframes/package.json ./hyperframes/package.json
COPY --chown=node:node hyperframes/src ./hyperframes/src
COPY --chown=node:node --from=build /app/web/dist ./web/dist
# The commit this image was built from (Coolify passes SOURCE_COMMIT), so Studio can tell which ideas are live. Last, so it doesn't undo the cache.
ARG SOURCE_COMMIT=
ENV STUDIO_COMMIT=${SOURCE_COMMIT}
# When this image was built (sidebar tooltip; the deploy time shown is when the server started on it). It uses SOURCE_COMMIT, so every new commit rebuilds this step.
RUN echo "build ${SOURCE_COMMIT}" && date -u +%Y-%m-%dT%H:%M:%SZ > /app/.build-time
VOLUME /data
EXPOSE 4300
# Roomy on purpose: a deploy builds on this 2-core server, and a slow start or a busy second must not fail it and roll it back.
HEALTHCHECK --interval=30s --timeout=15s --start-period=120s --retries=4 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4300)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
WORKDIR /app/server
CMD ["node", "--import", "tsx", "src/index.ts"]
