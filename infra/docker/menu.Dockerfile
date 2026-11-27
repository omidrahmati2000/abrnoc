FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci -w apps/menu -w packages/contracts --include-workspace-root --ignore-scripts
COPY packages/contracts packages/contracts
RUN npm run build -w packages/contracts
COPY apps/menu apps/menu
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w apps/menu

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3002 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/menu/.next/standalone ./
COPY --from=build /repo/apps/menu/.next/static ./apps/menu/.next/static
COPY --from=build /repo/apps/menu/public ./apps/menu/public
USER node
EXPOSE 3002
CMD ["node", "apps/menu/server.js"]
