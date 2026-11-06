# The app server: Fastify, the built web app and Chromium for the agent's renders. Workers run in E2B's sandboxes
# (apps/server/src/e2b.ts), so there is no Python here; worker/ only comes along for building their template (deploy.sh).
#   docker build -f deploy/app.Dockerfile -t infill:dev .

FROM node:24-trixie-slim AS build
WORKDIR /app
COPY . .
# The web build is the one heavy step if this runs on a small server (deploy/README.md); this keeps it from taking all the memory.
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-trixie-slim
# CI reuses the next layer between builds, so a deploy doesn't download Chromium again. A new value brings security updates.
ARG APT_REFRESH
# Chromium renders in software (no GPU).
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
WORKDIR /app
RUN mkdir -p /data /backups && chown node:node /data /backups
ENV NODE_ENV=production INFILL_HOST=0.0.0.0 INFILL_HOME=/data INFILL_CHROME=/usr/bin/chromium INFILL_SANDBOX=e2b HOME=/tmp
USER node
EXPOSE 7777
CMD ["node_modules/.bin/tsx", "apps/server/src/main.ts"]
