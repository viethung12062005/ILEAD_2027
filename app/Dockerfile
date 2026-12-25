# syntax=docker/dockerfile:1

FROM node:24-slim AS web-build
ARG APP_VERSION=dev
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json ./api/
COPY web/package.json ./web/
RUN npm ci
COPY shared ./shared
COPY web ./web
RUN VITE_APP_VERSION="${APP_VERSION}" npm run build -w web

FROM node:24-slim AS api-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json ./api/
COPY web/package.json ./web/
RUN npm ci --omit=dev --workspace=api && mkdir -p /app/api/node_modules

FROM node:24-slim AS runtime
ARG APP_VERSION=dev
ARG VCS_REF=unknown
ARG CREATED=unknown

LABEL org.opencontainers.image.title="ILEAD 2027 Onsite App" \
      org.opencontainers.image.description="Combined API and PWA bundle for the ILEAD 2027 onsite app" \
      org.opencontainers.image.vendor="AIESEC in Vietnam" \
      org.opencontainers.image.source="https://github.com/viethung12062005/ILEAD_2027" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${CREATED}"

ENV NODE_ENV=production \
    PORT=8090 \
    WEB_DIR=/app/web/dist \
    APP_VERSION="${APP_VERSION}"

WORKDIR /app
COPY --chown=1000:1000 package.json ./
COPY --chown=1000:1000 --from=api-deps /app/node_modules ./node_modules
COPY --chown=1000:1000 --from=api-deps /app/api/node_modules ./api/node_modules
COPY --chown=1000:1000 api/package.json ./api/
COPY --chown=1000:1000 api/src ./api/src
COPY --chown=1000:1000 api/migrations ./api/migrations
COPY --chown=1000:1000 shared ./shared
COPY --chown=1000:1000 --from=web-build /app/web/dist ./web/dist

USER 1000:1000
EXPOSE 8090

HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=12 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8090/api/app/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "api/src/main.ts"]
