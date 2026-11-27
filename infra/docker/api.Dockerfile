FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci -w apps/api --include-workspace-root --ignore-scripts

FROM deps AS build
COPY apps/api apps/api
RUN npm run build -w apps/api

FROM node:24-alpine AS prod-deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci -w apps/api --omit=dev --ignore-scripts

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
# a few packages npm cannot hoist to the root (version clashes, e.g. web-push) live in the workspace's own node_modules; Node finds them first from dist/
COPY --from=prod-deps /repo/apps/api/node_modules ./dist/node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY apps/api/migrations ./migrations
COPY apps/api/src/cli/seed-assets ./dist/cli/seed-assets
COPY apps/api/package.json ./
# photos live on a volume mounted here; created and owned by the runtime user so a fresh named volume is writable
RUN mkdir -p /data/media && chown -R node:node /data/media
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:3001/api/public/health || exit 1
CMD ["node", "dist/main.js"]
