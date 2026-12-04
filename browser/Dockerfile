# The browser service: Chromium, and nothing of Studio's. compose.yaml runs it closed off from everything else.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY gate.mjs door.mjs server.mjs ./
ENV NODE_ENV=production CHROME_PATH=/usr/bin/chromium PORT=4400 HOME=/tmp
USER node
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
