# The browser service: Chromium, and nothing of Studio's. Run it in its own container with no volumes and no secrets except
# BROWSER_TOKEN, on a network where it can reach the internet but not the database or other apps.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY gate.mjs server.mjs ./
ENV NODE_ENV=production CHROME_PATH=/usr/bin/chromium PORT=4400 HOME=/tmp
USER node
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
