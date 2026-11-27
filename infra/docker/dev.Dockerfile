# Development image: dependencies only. The source is bind-mounted by compose.dev.yml, so edits reload instantly (Next dev server, Nest/tsc watch).
FROM node:24-alpine
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/staff/package.json apps/staff/
COPY apps/menu/package.json apps/menu/
COPY apps/admin/package.json apps/admin/
COPY packages/contracts/package.json packages/contracts/
COPY e2e/package.json e2e/
RUN npm ci --ignore-scripts
