FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci -w apps/admin -w packages/contracts --include-workspace-root --ignore-scripts
COPY packages/contracts packages/contracts
RUN npm run build -w packages/contracts
COPY apps/admin apps/admin
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w apps/admin

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3003 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/admin/.next/standalone ./
COPY --from=build /repo/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build /repo/apps/admin/public ./apps/admin/public
USER node
EXPOSE 3003
CMD ["node", "apps/admin/server.js"]
