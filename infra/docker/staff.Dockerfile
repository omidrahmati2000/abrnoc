FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci -w apps/staff -w packages/contracts --include-workspace-root --ignore-scripts
COPY packages/contracts packages/contracts
RUN npm run build -w packages/contracts
COPY apps/staff apps/staff
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w apps/staff

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/staff/.next/standalone ./
COPY --from=build /repo/apps/staff/.next/static ./apps/staff/.next/static
COPY --from=build /repo/apps/staff/public ./apps/staff/public
USER node
EXPOSE 3000
CMD ["node", "apps/staff/server.js"]
