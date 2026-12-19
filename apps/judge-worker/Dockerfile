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
COPY apps/judge-worker apps/judge-worker

RUN pnpm --filter @fun-code/config build \
  && pnpm --filter @fun-code/contracts build \
  && pnpm --filter @fun-code/validation build \
  && pnpm --filter @fun-code/judge-worker build

RUN pnpm --filter @fun-code/judge-worker --prod --legacy deploy /prod/judge-worker

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV TMPDIR=/var/lib/funcode/judge-workspaces

RUN apk add --no-cache docker-cli \
  && addgroup -g 1001 -S nodejs \
  && adduser -S judge -u 1001 -G nodejs \
  && mkdir -p /var/lib/funcode/judge-workspaces \
  && chown -R judge:nodejs /var/lib/funcode/judge-workspaces

COPY --from=builder --chown=judge:nodejs /prod/judge-worker ./

# Deployment note:
# - Mount the host workspace directory at the exact same absolute path:
#   /var/lib/funcode/judge-workspaces:/var/lib/funcode/judge-workspaces
# - Docker socket access must be configured separately on a dedicated isolated judge host.

USER judge

CMD ["node", "dist/index.js"]
