# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

FROM base AS builder
WORKDIR /workspace

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/judge-worker/package.json apps/judge-worker/package.json
COPY apps/background-worker/package.json apps/background-worker/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/validation/package.json packages/validation/package.json

RUN pnpm install --frozen-lockfile

COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/validation packages/validation
COPY apps/api apps/api

RUN pnpm --filter @fun-code/contracts build \
  && pnpm --filter @fun-code/validation build \
  && pnpm --filter @fun-code/api build

RUN pnpm --filter @fun-code/api --prod --legacy deploy /prod/api

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV STORAGE_ADAPTER=local
ENV STORAGE_LOCAL_DIR=/app/.local-storage
ENV EMAIL_ADAPTER=console

RUN addgroup -g 1001 -S nodejs \
  && adduser -S nestjs -u 1001 -G nodejs \
  && mkdir -p /app/.local-storage \
  && chown -R nestjs:nodejs /app

COPY --from=builder --chown=nestjs:nodejs /prod/api ./

USER nestjs

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
